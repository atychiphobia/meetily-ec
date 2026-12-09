'use client';

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Button } from '@/components/ui/button';
import { Toaster } from 'sonner';

type Theme = 'dark' | 'light';
const STORAGE_KEY = 'meetily-ec-appearance';
const ThemeContext = createContext<{ theme: Theme; selectTheme: (theme: Theme) => void }>({
  theme: 'dark', selectTheme: () => {},
});

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark');

  function applyTheme(next: Theme) {
    document.documentElement.classList.toggle('dark', next === 'dark');
    setTheme(next);
    if ('__TAURI_INTERNALS__' in window) {
      void getCurrentWindow().setTheme(next).catch(() => {});
    }
  }

  useLayoutEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch {}
    applyTheme(saved === 'light' ? 'light' : 'dark');
  }, []);

  function selectTheme(next: Theme) {
    applyTheme(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch {}
  }

  return (
    <ThemeContext.Provider value={{ theme, selectTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function AppearanceToaster() {
  const { theme } = useContext(ThemeContext);
  return <Toaster theme={theme} position="bottom-center" richColors closeButton />;
}

export function AppearanceSettings() {
  const { theme, selectTheme } = useContext(ThemeContext);
  return (
    <section className="flex items-center justify-between gap-4 rounded-lg border p-4">
      <h2 className="font-medium">Appearance</h2>
      <div role="group" aria-label="Color theme" className="flex gap-2">
        <Button size="sm" variant={theme === 'dark' ? 'default' : 'outline'}
          aria-pressed={theme === 'dark'} onClick={() => selectTheme('dark')}>Dark</Button>
        <Button size="sm" variant={theme === 'light' ? 'default' : 'outline'}
          aria-pressed={theme === 'light'} onClick={() => selectTheme('light')}>Light</Button>
      </div>
    </section>
  );
}
