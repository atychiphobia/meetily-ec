#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

fn main() {
    #[cfg(target_os = "windows")]
    if let Some(code) = app_lib::portable_update::run_worker() {
        std::process::exit(code);
    }
    app_lib::run();
}
