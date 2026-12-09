import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const originalCore = { ...await import('@tauri-apps/api/core') };
const originalEvent = { ...await import('@tauri-apps/api/event') };
const originalAnalytics = { ...await import('../../src/lib/analytics') };
const originalPreferences = { ...await import('../../src/lib/summary-language-preferences') };
const originalNavigation = { ...await import('next/navigation') };
const originalRecording = { ...await import('../../src/contexts/RecordingStateContext') };

let selectedMeeting = 'meeting-a';
let savedTitle = '';
let titleEvent: (() => void) | undefined;
let refinementEvent: ((event: { payload: { meeting_id: string; refined: boolean } }) => void) | undefined;
const metadata = (id: string) => ({
  id, title: id, created_at: '2026-09-01', updated_at: '2026-09-01',
});
const transcriptPage = {
  transcripts: [{ id: 'transcript', text: 'Meeting transcript', timestamp: '00:00' }],
  total_count: 1,
  has_more: false,
};
let readTranscripts: () => Promise<unknown>;

const invoke = mock(async (command: string, args?: Record<string, unknown>) => {
  if (command === 'api_get_meetings') return savedTitle ? [{ id: 'meeting-a', title: savedTitle }] : [];
  if (command === 'doodle_sync') return null;
  if (command === 'api_get_meeting_metadata') return metadata(args!.meetingId as string);
  if (command === 'api_get_meeting_transcripts') return readTranscripts();
  throw new Error(`Unexpected command: ${command}`);
});
mock.module('@tauri-apps/api/core', () => ({ ...originalCore, invoke }));
mock.module('@tauri-apps/api/event', () => ({
  ...originalEvent,
  listen: async (name: string, callback: NonNullable<typeof refinementEvent>) => {
    if (name === 'meeting-title-generated') {
      const onTitle = () => callback({ payload: { meeting_id: '', refined: false } });
      titleEvent = onTitle;
      return () => { if (titleEvent === onTitle) titleEvent = undefined; };
    }
    if (name === 'recording-refinement-finished') refinementEvent = callback;
    return () => { if (refinementEvent === callback) refinementEvent = undefined; };
  },
}));
mock.module('next/navigation', () => ({
  ...originalNavigation,
  usePathname: () => '/meeting-details',
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams({ id: selectedMeeting }),
}));
mock.module('../../src/contexts/RecordingStateContext', () => ({
  ...originalRecording, useRecordingState: () => ({ isRecording: false }),
}));
mock.module('../../src/lib/analytics', () => ({
  default: { trackPageView() {}, trackBackendConnection() {} },
}));
mock.module('../../src/lib/summary-language-preferences', () => originalPreferences);
mock.module('../../src/components/MeetingDetails/TranscriptPanel', () => ({
  TranscriptPanel: ({ meetingId }: { meetingId: string }) => <output>{meetingId}</output>,
}));

const { SidebarProvider } = await import('../../src/components/Sidebar/SidebarProvider');
const { default: MeetingDetails } = await import('../../src/app/meeting-details/page');
// Keep the legacy hook in Bun's module cache before the other suites replace their Tauri mocks.
await import('../../src/hooks/meeting-details/useSummaryGeneration');

afterAll(() => {
  mock.module('@tauri-apps/api/core', () => originalCore);
  mock.module('@tauri-apps/api/event', () => originalEvent);
  mock.module('../../src/lib/analytics', () => originalAnalytics);
  mock.module('../../src/lib/summary-language-preferences', () => originalPreferences);
  mock.module('next/navigation', () => originalNavigation);
  mock.module('../../src/contexts/RecordingStateContext', () => originalRecording);
});

let renderer: ReactTestRenderer | undefined;
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
beforeEach(() => {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  });
  selectedMeeting = 'meeting-a';
  savedTitle = '';
  readTranscripts = async () => transcriptPage;
  invoke.mockClear();
});
afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = undefined;
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
  else Reflect.deleteProperty(globalThis, 'document');
});

async function show() {
  await act(async () => {
    const view = <SidebarProvider><MeetingDetails /></SidebarProvider>;
    if (renderer) renderer.update(view); else renderer = create(view);
  });
}

describe('transcript-only meeting route', () => {
  test('navigation waits for the selected meeting first transcript page', async () => {
    await show();
    expect(renderer!.root.findByType('output').children).toEqual(['meeting-a']);

    selectedMeeting = 'meeting-b';
    let resolvePage!: (value: unknown) => void;
    readTranscripts = () => new Promise(resolve => { resolvePage = resolve; });
    await show();
    expect(renderer!.root.findAllByType('output')).toHaveLength(0);

    await act(async () => { resolvePage(transcriptPage); });
    expect(renderer!.root.findByType('output').children).toEqual(['meeting-b']);
    expect(invoke.mock.calls.some(([command]) => command.includes('summary'))).toBe(false);
  });

  test('a generated title updates the open meeting and preserves its loaded transcript', async () => {
    await show();
    expect(renderer!.root.findByType('h1').children).toEqual(['meeting-a']);
    invoke.mockClear();

    savedTitle = 'Quarterly planning';
    await act(async () => { titleEvent!(); });
    expect(renderer!.root.findByType('h1').children).toEqual(['Quarterly planning']);
    expect(renderer!.root.findByType('output').children).toEqual(['meeting-a']);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['api_get_meetings']);
  });

  test('reloads only the meeting whose second pass completed and keeps a failed draft visible', async () => {
    await show();
    invoke.mockClear();
    await act(async () => {
      refinementEvent!({ payload: { meeting_id: 'another-meeting', refined: true } });
      refinementEvent!({ payload: { meeting_id: 'meeting-a', refined: false } });
    });
    expect(invoke.mock.calls).toHaveLength(0);
    expect(renderer!.root.findByType('output').children).toEqual(['meeting-a']);
    expect(JSON.stringify(renderer!.toJSON())).toContain('The live transcript is available');

    await act(async () => {
      refinementEvent!({ payload: { meeting_id: 'meeting-a', refined: true } });
    });
    expect(invoke.mock.calls.map(([command]) => command)).toContain('api_get_meeting_transcripts');
  });
});
