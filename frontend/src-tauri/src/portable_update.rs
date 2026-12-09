use tauri::{ipc::Channel, AppHandle};

#[tauri::command]
pub fn is_portable_build() -> bool {
    #[cfg(windows)]
    return windows::portable_root().is_ok();

    #[cfg(not(windows))]
    false
}

#[tauri::command]
pub fn portable_update_error() -> Option<String> {
    #[cfg(windows)]
    return windows::previous_failure();

    #[cfg(not(windows))]
    None
}

#[tauri::command]
pub async fn install_portable_update(
    app: AppHandle,
    version: String,
    on_progress: Channel<serde_json::Value>,
) -> Result<(), String> {
    #[cfg(windows)]
    return windows::install(app, version, on_progress)
        .await
        .map_err(|error| error.to_string());

    #[cfg(not(windows))]
    {
        let _ = (app, version, on_progress);
        Err("ZIP updates are available for the Windows ZIP edition.".into())
    }
}

#[cfg(windows)]
pub use windows::run_worker;

#[cfg(windows)]
mod windows {
    use anyhow::{anyhow, bail, Context, Result};
    use serde_json::{json, Value};
    use std::{
        env, fs,
        io::{self, Cursor},
        os::windows::fs::MetadataExt,
        path::{Component, Path, PathBuf},
        process::{self, Command},
        thread,
        time::Duration,
    };
    use tauri::{ipc::Channel, AppHandle};
    use tauri_plugin_updater::UpdaterExt;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
    };

    const MARKER: &str = "meetily-portable";
    const TARGET: &str = "windows-x86_64-portable";
    const STAGE_PREFIX: &str = ".meetily-update-";
    const WORKER_FLAG: &str = "--apply-meetily-portable-update";
    const FAILURE: &str = ".meetily-update-error";
    static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    const FILES: &[&str] = &[
        "meetily.exe",
        "ffmpeg.exe",
        "llama-helper.exe",
        "onnxruntime.dll",
        "onnxruntime_providers_shared.dll",
        "vulkan-1.dll",
        "ffmpeg-LICENSE.txt",
        "onnxruntime-LICENSE.txt",
        "vulkan-loader-LICENSE.txt",
        "START HERE.txt",
        MARKER,
    ];

    pub(super) fn portable_root() -> Result<PathBuf> {
        let executable = env::current_exe()?.canonicalize()?;
        let root = executable
            .parent()
            .context("Meetily’s folder is unavailable.")?;
        if !root.join(MARKER).is_file() {
            bail!("This copy of Meetily was installed using Setup.");
        }
        Ok(root.to_owned())
    }

    pub(super) fn previous_failure() -> Option<String> {
        let root = portable_root().ok()?;
        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                if entry
                    .file_name()
                    .to_str()
                    .is_some_and(|name| name.starts_with(STAGE_PREFIX))
                    && entry.file_type().is_ok_and(|kind| kind.is_dir())
                    && entry.path().join("complete").is_file()
                {
                    let _ = fs::remove_dir_all(entry.path());
                }
            }
        }
        let path = root.join(FAILURE);
        let error = fs::read_to_string(&path).ok()?;
        let _ = fs::remove_file(path);
        Some(error)
    }

    pub(super) async fn install(
        app: AppHandle,
        version: String,
        on_progress: Channel<Value>,
    ) -> Result<()> {
        let _install = INSTALLING
            .try_lock()
            .context("Meetily is already applying an update.")?;
        let root = portable_root()?;
        if crate::audio::recording_commands::is_recording().await {
            bail!("Finish the recording before updating Meetily.");
        }
        let stage = tempfile::Builder::new()
            .prefix(STAGE_PREFIX)
            .tempdir_in(&root)
            .context("Meetily needs write access to its extracted folder to update.")?;
        let update = app
            .updater_builder()
            .target(TARGET)
            .build()?
            .check()
            .await?
            .context("The ZIP update is no longer available.")?;
        if update.version != version {
            bail!("A different version is available. Check for updates again.");
        }
        let mut started = false;
        let bytes = update
            .download(
                |chunk_length, content_length| {
                    if !started {
                        let _ = on_progress.send(
                            json!({"event": "Started", "data": {"contentLength": content_length}}),
                        );
                        started = true;
                    }
                    let _ = on_progress
                        .send(json!({"event": "Progress", "data": {"chunkLength": chunk_length}}));
                },
                || {},
            )
            .await
            .context("The ZIP could not be downloaded or its signature was invalid.")?;

        let (stage, root) = tokio::task::spawn_blocking(move || -> Result<_> {
            extract_zip(&bytes, &stage.path().join("payload"), &version)?;
            fs::copy(root.join("meetily.exe"), stage.path().join("worker.exe"))?;
            if root.join("vulkan-1.dll").is_file() {
                fs::copy(root.join("vulkan-1.dll"), stage.path().join("vulkan-1.dll"))?;
            }
            Ok((stage, root))
        })
        .await??;
        let _guard = crate::audio::common::try_acquire_engine_lifecycle_lock()
            .context("Wait for transcription to finish before updating Meetily.")?;
        if crate::audio::recording_commands::is_recording().await {
            bail!("Finish the recording before updating Meetily.");
        }
        let _ = on_progress.send(json!({"event": "Finished"}));
        Command::new(stage.path().join("worker.exe"))
            .current_dir(&root)
            .arg(WORKER_FLAG)
            .arg(process::id().to_string())
            .spawn()
            .context("Meetily could not start the ZIP updater.")?;
        let _ = stage.keep();
        app.exit(0);
        Ok(())
    }

    fn allowed_file(path: &Path) -> bool {
        let parts: Vec<_> = path.components().collect();
        match parts.as_slice() {
            [Component::Normal(name)] => name.to_str().is_some_and(|name| FILES.contains(&name)),
            [Component::Normal(dir), Component::Normal(name)] if *dir == "templates" => {
                let name = Path::new(name);
                name == Path::new("README.md") || name.extension().is_some_and(|ext| ext == "json")
            }
            _ => false,
        }
    }

    fn extract_zip(bytes: &[u8], destination: &Path, version: &str) -> Result<()> {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
        fs::create_dir(destination)?;
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index)?;
            let enclosed = entry.enclosed_name().context("Invalid ZIP path.")?;
            let path = enclosed
                .strip_prefix("Meetily - EC")
                .context("Unexpected ZIP folder.")?;
            if entry.is_dir() {
                continue;
            }
            if !allowed_file(path) {
                bail!("Unexpected entry in the Meetily ZIP.");
            }
            let entry_path = destination.join(path);
            fs::create_dir_all(entry_path.parent().context("ZIP entry has no parent.")?)?;
            let mut output = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(entry_path)?;
            io::copy(&mut entry, &mut output)?;
        }
        if FILES.iter().any(|name| !destination.join(name).is_file())
            || !destination
                .join("templates/standard_meeting.json")
                .is_file()
        {
            bail!("The ZIP is missing required Meetily files.");
        }
        if fs::read_to_string(destination.join(MARKER))?.trim() != version {
            bail!("The signed ZIP does not match the advertised version.");
        }
        Ok(())
    }

    fn wait_for_exit(pid: u32) -> Result<()> {
        // The helper may start after the parent has already exited.
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if handle.is_null() {
            let error = io::Error::last_os_error();
            return if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
                Ok(())
            } else {
                Err(error.into())
            };
        }
        let status = unsafe { WaitForSingleObject(handle, 30_000) };
        unsafe { CloseHandle(handle) };
        if status != WAIT_OBJECT_0 {
            bail!("Meetily did not close in time to apply the ZIP update.");
        }
        Ok(())
    }

    fn ensure_regular(path: &Path, directory: bool) -> Result<()> {
        match fs::symlink_metadata(path) {
            Ok(metadata)
                if metadata.file_attributes() & 0x400 == 0
                    && (if directory {
                        metadata.is_dir()
                    } else {
                        metadata.is_file()
                    }) =>
            {
                Ok(())
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            _ => Err(anyhow!(
                "The portable folder contains an unexpected link or file at {}.",
                path.display()
            )),
        }
    }

    fn apply(stage: &Path, root: &Path) -> Result<()> {
        let payload = stage.join("payload");
        let backup = stage.join("backup");
        let mut files: Vec<PathBuf> = FILES.iter().map(PathBuf::from).collect();
        for entry in fs::read_dir(payload.join("templates"))? {
            let entry = entry?;
            files.push(Path::new("templates").join(entry.file_name()));
        }
        ensure_regular(&root.join("templates"), true)?;
        for file in &files {
            if !allowed_file(file) || !payload.join(file).is_file() {
                bail!("The staged ZIP contents are incomplete.");
            }
            ensure_regular(&root.join(file), false)?;
        }
        fs::create_dir_all(root.join("templates"))?;
        fs::create_dir_all(backup.join("templates"))?;
        let mut replaced = Vec::new();
        let result = (|| -> Result<()> {
            for file in &files {
                let original = root.join(file);
                let existed = original.exists();
                if existed {
                    fs::rename(&original, backup.join(file))?;
                }
                replaced.push((file, existed));
                fs::rename(payload.join(file), original)?;
            }
            let mut app = Command::new(root.join("meetily.exe"))
                .current_dir(root)
                .spawn()?;
            thread::sleep(Duration::from_secs(2));
            if app.try_wait()?.is_some() {
                bail!("The updated Meetily did not stay open.");
            }
            Ok(())
        })();
        if let Err(error) = result {
            for (file, existed) in replaced.into_iter().rev() {
                let destination = root.join(file);
                if destination.exists() {
                    fs::rename(&destination, payload.join(file))
                        .context("Restoring the previous version failed.")?;
                }
                if existed {
                    fs::rename(backup.join(file), destination)
                        .context("Restoring the previous version failed.")?;
                }
            }
            return Err(error);
        }
        let _ = fs::remove_dir_all(backup);
        let _ = fs::remove_dir_all(payload);
        let _ = fs::write(stage.join("complete"), []);
        Ok(())
    }

    pub fn run_worker() -> Option<i32> {
        let mut args = env::args_os().skip(1);
        if args.next().as_deref()?.to_str()? != WORKER_FLAG {
            return None;
        }
        let pid = args.next().and_then(|arg| arg.to_str()?.parse().ok());
        let run = || -> Result<()> {
            let executable = env::current_exe()?.canonicalize()?;
            let stage = executable
                .parent()
                .context("The ZIP updater folder is missing.")?;
            let root = stage.parent().context("The Meetily folder is missing.")?;
            if executable.file_name().and_then(|name| name.to_str()) != Some("worker.exe")
                || !stage
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(STAGE_PREFIX))
                || !root.join(MARKER).is_file()
            {
                bail!("The ZIP updater must be launched by a portable copy of Meetily.");
            }
            wait_for_exit(pid.context("Meetily’s process ID is missing.")?)?;
            if let Err(error) = apply(stage, root) {
                let _ = fs::write(
                    root.join(FAILURE),
                    format!("The ZIP update could not be applied. {error}"),
                );
                let _ = Command::new(root.join("meetily.exe"))
                    .current_dir(root)
                    .spawn();
                return Err(error);
            }
            Ok(())
        };
        Some(if run().is_ok() { 0 } else { 1 })
    }
}
