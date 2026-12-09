"use client";

import { Suspense, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useRouter, useSearchParams } from 'next/navigation';
import { LoaderIcon } from 'lucide-react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { TranscriptPanel } from '@/components/MeetingDetails/TranscriptPanel';
import { usePaginatedTranscripts } from '@/hooks/usePaginatedTranscripts';
import { useCopyOperations } from '@/hooks/meeting-details/useCopyOperations';
import { useMeetingOperations } from '@/hooks/meeting-details/useMeetingOperations';
import Analytics from '@/lib/analytics';

function LoadingMeeting() {
  return (
    <div className="flex items-center justify-center h-screen" role="status" aria-label="Loading meeting">
      <LoaderIcon className="animate-spin size-6" />
    </div>
  );
}

function MeetingDetailsContent() {
  const meetingId = useSearchParams().get('id');
  const router = useRouter();
  const { meetings, setCurrentMeeting } = useSidebar();
  const validMeetingId = meetingId && meetingId !== 'intro-call' ? meetingId : null;
  const {
    metadata, transcripts, segments, isLoading, isLoadingMore,
    hasMore, totalCount, loadedCount, loadMore, refetch, error,
  } = usePaginatedTranscripts({ meetingId: validMeetingId });
  const title = meetings.find(meeting => meeting.id === validMeetingId)?.title ?? metadata?.title;
  const { handleCopyTranscript } = useCopyOperations({ meeting: metadata, meetingTitle: title });
  const { handleOpenMeetingFolder } = useMeetingOperations({ meeting: metadata });
  const [refinementFailedFor, setRefinementFailedFor] = useState<string | null>(null);
  const [refinementProgress, setRefinementProgress] = useState<{ meeting_id: string; progress_percentage: number } | null>(null);

  useEffect(() => {
    if (!validMeetingId) return;
    let active = true;
    const finished = listen<{ meeting_id: string; refined: boolean }>(
      'recording-refinement-finished',
      ({ payload }) => {
        if (!active || payload.meeting_id !== validMeetingId) return;
        setRefinementProgress(null);
        if (payload.refined) {
          setRefinementFailedFor(null);
          void refetch();
        } else {
          setRefinementFailedFor(validMeetingId);
        }
      }
    ).catch(() => () => {});
    const progress = listen<{ meeting_id: string; automatic: boolean; progress_percentage: number }>(
      'retranscription-progress', ({ payload }) => {
        if (active && payload.automatic && payload.meeting_id === validMeetingId) {
          setRefinementProgress(payload);
        }
      }
    ).catch(() => () => {});
    return () => {
      active = false;
      void finished.then(unlisten => unlisten());
      void progress.then(unlisten => unlisten());
    };
  }, [refetch, validMeetingId]);

  useEffect(() => {
    Analytics.trackPageView('meeting_details');
  }, []);

  useEffect(() => {
    if (validMeetingId && metadata?.id === validMeetingId && title !== undefined) {
      setCurrentMeeting({ id: validMeetingId, title });
    }
  }, [metadata?.id, setCurrentMeeting, title, validMeetingId]);

  if (!validMeetingId || error) {
    return (
      <div className="flex flex-col items-center justify-center h-screen gap-4">
        <p>{validMeetingId ? error : 'No meeting selected'}</p>
        <button onClick={() => router.push('/')} className="underline">Go Back</button>
      </div>
    );
  }
  if (isLoading || metadata?.id !== validMeetingId) return <LoadingMeeting />;

  return (
    <main className="flex h-screen min-w-0 flex-col overflow-hidden bg-white">
      <h1 className="px-4 pt-4 text-xl font-semibold">{title}</h1>
      {refinementProgress?.meeting_id === validMeetingId && (
        <p className="px-4 pt-2 text-sm text-gray-600" role="status">
          Refining with full Large V3 · {refinementProgress.progress_percentage}%
        </p>
      )}
      {refinementFailedFor === validMeetingId && (
        <p className="px-4 pt-2 text-sm text-gray-600" role="status">
          The second pass did not finish. The live transcript is available below.
        </p>
      )}
      <TranscriptPanel
        transcripts={transcripts}
        onCopyTranscript={handleCopyTranscript}
        onOpenMeetingFolder={handleOpenMeetingFolder}
        isRecording={false}
        disableAutoScroll
        usePagination
        segments={segments}
        hasMore={hasMore}
        isLoadingMore={isLoadingMore}
        totalCount={totalCount}
        loadedCount={loadedCount}
        onLoadMore={loadMore}
        meetingId={metadata.id}
        meetingFolderPath={metadata.folder_path}
        onRefetchTranscripts={refetch}
      />
    </main>
  );
}

export default function MeetingDetails() {
  return (
    <Suspense fallback={<LoadingMeeting />}>
      <MeetingDetailsContent />
    </Suspense>
  );
}
