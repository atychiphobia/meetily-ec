'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Store } from '@tauri-apps/plugin-store';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';

export function MeetingIntegrationSettings() {
  const [model, setModel] = useState<string | null>(null);
  const [titlesEnabled, setTitlesEnabled] = useState<boolean | null>(null);
  const [savingPreference, setSavingPreference] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'downloading' | 'error'>('loading');

  useEffect(() => {
    let active = true;
    void Store.load('preferences.json')
      .then(store => store.get<boolean>('automatic_meeting_titles'))
      .then(enabled => { if (active) setTitlesEnabled(enabled !== false); })
      .catch(() => { if (active) toast.error('Could not load the automatic title preference.'); });
    void invoke<string | null>('builtin_ai_get_available_summary_model').then(available => {
      if (!active) return;
      setModel(available);
      setStatus(available ? 'ready' : 'missing');
    }).catch(() => {
      if (active) setStatus('error');
    });
    return () => { active = false; };
  }, []);

  async function setAutomaticTitles(enabled: boolean) {
    setSavingPreference(true);
    try {
      const store = await Store.load('preferences.json');
      await store.set('automatic_meeting_titles', enabled);
      await store.save();
      setTitlesEnabled(enabled);
    } catch {
      toast.error('Could not save the automatic title preference.');
    } finally {
      setSavingPreference(false);
    }
  }

  async function downloadTitleModel() {
    setStatus('downloading');
    try {
      const recommended = await invoke<string>('builtin_ai_get_recommended_model');
      await invoke('builtin_ai_download_model', { modelName: recommended });
      setModel(recommended);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-lg border bg-white p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-semibold">Automatic meeting titles</h2>
          <Switch aria-label="Automatic meeting titles" checked={titlesEnabled === true}
            disabled={titlesEnabled === null || savingPreference}
            onCheckedChange={enabled => void setAutomaticTitles(enabled)} />
        </div>
        <p className="mt-2 text-sm text-gray-600">
          Meetily - EC uses a separate local model for titles. Turn this off to save resources on a slower laptop.
        </p>
        {titlesEnabled && <p className="mt-2 text-sm" role="status">
          {status === 'loading' && 'Checking the local model…'}
          {status === 'ready' && `Ready · ${model}`}
          {status === 'missing' && 'Download a local model to enable automatic titles.'}
          {status === 'downloading' && 'Downloading the local model…'}
          {status === 'error' && 'The local title model could not be prepared.'}
        </p>}
        {titlesEnabled && (status === 'missing' || status === 'error') && (
          <Button className="mt-3" onClick={downloadTitleModel}>Download title model</Button>
        )}
      </section>
      <section className="rounded-lg border bg-white p-6">
        <h2 className="font-semibold">Meeting notes in Claude or ChatGPT</h2>
        <p className="mt-2 text-sm text-gray-600">
          Connect the Meetily MCP server using the setup guide. Then ask for clean notes from
          your latest Meetily meeting. The connector reads saved transcripts on request.
        </p>
      </section>
    </div>
  );
}
