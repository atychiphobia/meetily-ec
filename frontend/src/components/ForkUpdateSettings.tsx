'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { UpdateDialog } from '@/components/UpdateDialog';
import { updateService, type UpdateInfo } from '@/services/updateService';

export function ForkUpdateSettings() {
  const [checking, setChecking] = useState(false);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('');

  async function check() {
    setChecking(true);
    setStatus('');
    try {
      const result = await updateService.checkForUpdates(true);
      setInfo(result);
      if (result.configured === false) setStatus('No update source is configured for this build.');
      else if (result.available) setOpen(true);
      else setStatus(`Meetily - EC ${result.currentVersion} is up to date.`);
    } catch {
      setStatus('Could not check for updates. Try again later.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="rounded-lg border p-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-medium">Software updates</h2>
        <Button size="sm" variant="outline" disabled={checking} onClick={() => void check()}>
          {checking ? 'Checking…' : 'Check for updates'}
        </Button>
      </div>
      {status && <p className="mt-2 text-sm text-muted-foreground" role="status">{status}</p>}
      <UpdateDialog open={open} onOpenChange={setOpen} updateInfo={info} />
    </section>
  );
}
