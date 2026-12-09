'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Store } from '@tauri-apps/plugin-store';
import { Button } from '@/components/ui/button';
import { WhisperAPI } from '@/lib/whisper';
import type { TranscriptModelProps } from './TranscriptSettings';

const profiles = [
  { name: 'Compact', model: 'small-q5_1', detail: 'Small Q5 · about 181 MiB', twoPass: false },
  { name: 'Compressed Turbo', model: 'large-v3-turbo-q5_0', detail: 'Turbo Q5 · about 547 MiB', twoPass: false },
  { name: 'Two-pass', model: 'large-v3-turbo-q5_0', detail: 'Compressed Turbo live, full Large V3 after recording · about 3.4 GiB total', twoPass: true },
] as const;

type ComputeMode = 'cpu' | 'gpu';
type ComputeStatus = {
  selected: ComputeMode;
  gpu_available: boolean;
  gpu_load_failed: boolean;
};

export function WhisperProfiles({ config, onApplied }: {
  config: TranscriptModelProps;
  onApplied: (config: TranscriptModelProps) => void;
}) {
  const [twoPass, setTwoPass] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [compute, setCompute] = useState<ComputeStatus | null>(null);
  const [switchingCompute, setSwitchingCompute] = useState(false);
  const [computeError, setComputeError] = useState('');
  const [sharedFolder, setSharedFolder] = useState<string | null>(null);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [folderError, setFolderError] = useState('');

  useEffect(() => {
    let active = true;
    void Store.load('preferences.json')
      .then(store => store.get<boolean>('whisper_two_pass'))
      .then(enabled => { if (active) setTwoPass(enabled === true); })
      .catch(() => { if (active) setError('Could not load the two-pass preference.'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void invoke<string | null>('whisper_get_shared_folder')
      .then(folder => { if (active) setSharedFolder(folder); })
      .catch(() => { if (active) setFolderError('Could not read the shared model setting.'); });
    return () => { active = false; };
  }, []);

  async function changeSharedFolder(clear: boolean) {
    setChoosingFolder(true);
    setFolderError('');
    try {
      setSharedFolder(await invoke<string | null>('whisper_choose_shared_folder', { clear }));
    } catch (error) {
      setFolderError(typeof error === 'string' ? error : 'Could not change the shared model folder.');
    } finally {
      setChoosingFolder(false);
    }
  }

  useEffect(() => {
    let active = true;
    void invoke<ComputeStatus>('whisper_get_compute')
      .then(status => { if (active) setCompute(status); })
      .catch(() => { if (active) setComputeError('Could not load the processor setting.'); });
    return () => { active = false; };
  }, []);

  async function switchCompute(mode: ComputeMode) {
    setComputeError('');
    setSwitchingCompute(true);
    try {
      await invoke('whisper_set_compute', { mode });
      setCompute(await invoke<ComputeStatus>('whisper_get_compute'));
    } catch (error) {
      setComputeError(typeof error === 'string' ? error : 'Could not switch transcription processors.');
    } finally {
      setSwitchingCompute(false);
    }
  }

  async function apply(profile: typeof profiles[number]) {
    setError('');
    setBusy(profile.name);
    try {
      if (profile.twoPass) {
        const recording = await invoke<{ auto_save: boolean }>('get_recording_preferences');
        if (!recording.auto_save) {
          setError('Turn on automatic audio saving in Settings → Recordings before enabling two-pass transcription.');
          return;
        }
      }

      await WhisperAPI.init();
      const required = profile.twoPass ? [profile.model, 'large-v3'] : [profile.model];
      const models = await WhisperAPI.getAvailableModels();
      for (const name of required) {
        if (!models.some(model => model.name === name && model.status === 'Available')) {
          await WhisperAPI.downloadModel(name);
        }
      }
      const ready = await WhisperAPI.getAvailableModels();
      if (!required.every(name => ready.some(model => model.name === name && model.status === 'Available'))) {
        setError('The selected models are unavailable. Check their downloads and try again.');
        return;
      }
      if (await invoke<boolean>('is_recording')) {
        setError('Finish the current recording before switching transcription presets.');
        return;
      }

      const selection = { provider: 'localWhisper' as const, model: profile.model, apiKey: null };
      await invoke('api_save_transcript_config', selection);
      onApplied(selection);
      const store = await Store.load('preferences.json');
      await store.set('whisper_two_pass', profile.twoPass);
      await store.save();
      setTwoPass(profile.twoPass);
    } catch {
      setError('Could not apply the Whisper preset. Check the model downloads and try again.');
    } finally {
      setBusy(null);
    }
  }

  async function disableTwoPass() {
    try {
      const store = await Store.load('preferences.json');
      await store.set('whisper_two_pass', false);
      await store.save();
      setTwoPass(false);
    } catch {
      setError('Could not turn off the second pass.');
    }
  }

  return (
    <section className="mb-5 rounded-lg border bg-white p-4">
      <h2 className="font-semibold">Whisper presets</h2>
      <div className="mt-3 border-b pb-3">
        <p className="text-sm font-medium">Existing Whisper models</p>
        <p className="text-sm text-gray-600">
          Models in Meetily’s standard folder are detected automatically. You can also use compatible models from another folder without copying them.
        </p>
        {sharedFolder && <p className="mt-1 break-all text-sm text-gray-600">{sharedFolder}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={choosingFolder || busy !== null}
            onClick={() => void changeSharedFolder(false)}>Choose model folder</Button>
          {sharedFolder && <Button size="sm" variant="ghost" disabled={choosingFolder || busy !== null}
            onClick={() => void changeSharedFolder(true)}>Forget folder</Button>}
        </div>
        {folderError && <p className="mt-2 text-sm text-red-600" role="alert">{folderError}</p>}
      </div>
      <div className="mt-3 border-b pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Transcription processor</p>
            <p className="text-sm text-gray-600">
              Applies to live transcription and the second pass.
            </p>
          </div>
          <div role="group" aria-label="Transcription processor" className="flex gap-2">
            {(['cpu', 'gpu'] as const).map(mode => (
              <Button key={mode} size="sm"
                variant={compute?.selected === mode ? 'default' : 'outline'}
                aria-pressed={compute?.selected === mode}
                disabled={!compute || switchingCompute || (mode === 'gpu' && !compute.gpu_available)}
                onClick={() => void switchCompute(mode)}>
                {mode.toUpperCase()}
              </Button>
            ))}
          </div>
        </div>
        {compute && !compute.gpu_available && (
          <p className="mt-2 text-sm text-gray-600">GPU acceleration is unavailable. Whisper uses the CPU.</p>
        )}
        {compute?.gpu_available && compute.selected === 'gpu' && compute.gpu_load_failed && (
          <p className="mt-2 text-sm text-gray-600">A model fell back to the CPU after GPU initialization failed.</p>
        )}
        {computeError && <p className="mt-2 text-sm text-red-600" role="alert">{computeError}</p>}
      </div>
      <div className="mt-3 space-y-3">
        {profiles.map(profile => {
          const selected = config.provider === 'localWhisper' && config.model === profile.model
            && (profile.name === 'Compact' || profile.twoPass === twoPass);
          return (
            <div key={profile.name} className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">{profile.name}</p>
                <p className="text-sm text-gray-600">{profile.detail}</p>
              </div>
              {selected && profile.twoPass ? (
                <Button size="sm" variant="outline" disabled={busy !== null}
                  onClick={() => void disableTwoPass()}>Turn off second pass</Button>
              ) : (
                <Button size="sm" variant="outline" aria-label={`Use ${profile.name}`}
                  disabled={selected || busy !== null} onClick={() => void apply(profile)}>
                  {busy === profile.name ? 'Preparing…' : selected ? 'Selected' : 'Use'}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
    </section>
  );
}
