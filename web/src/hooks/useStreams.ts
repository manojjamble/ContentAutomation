import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Job, JobEvent } from '../../../shared/types.ts';

/** Global SSE feed: any job status change refreshes job/channel queries everywhere. */
export function useGlobalJobStream() {
  const qc = useQueryClient();
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.addEventListener('job', (msg) => {
      const job = JSON.parse((msg as MessageEvent).data) as Job;
      qc.setQueryData(['job', job.id], job);
      qc.invalidateQueries({ queryKey: ['jobs'] });
      qc.invalidateQueries({ queryKey: ['channels'] });
      qc.invalidateQueries({ queryKey: ['research'] });
      qc.invalidateQueries({ queryKey: ['videos'] });
      qc.invalidateQueries({ queryKey: ['needs-action'] });
      qc.invalidateQueries({ queryKey: ['schedule'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
      if (job.video_id) {
        qc.invalidateQueries({ queryKey: ['video', job.video_id] });
        qc.invalidateQueries({ queryKey: ['assets', job.video_id] });
      }
    });
    es.addEventListener('video', (msg) => {
      const { videoId } = JSON.parse((msg as MessageEvent).data) as { videoId: string };
      qc.invalidateQueries({ queryKey: ['video', videoId] });
      qc.invalidateQueries({ queryKey: ['assets', videoId] });
      qc.invalidateQueries({ queryKey: ['videos'] });
      qc.invalidateQueries({ queryKey: ['needs-action'] });
    });
    return () => es.close();
  }, [qc]);
}

/** Live log for one job. EventSource resends Last-Event-ID on reconnect, so nothing is duplicated. */
export function useJobStream(jobId: string | null | undefined) {
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    setEvents([]);
    setJob(null);
    if (!jobId) return;
    const es = new EventSource(`/api/jobs/${jobId}/stream`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener('event', (msg) => {
      const e = JSON.parse((msg as MessageEvent).data) as JobEvent;
      setEvents((prev) => (prev.length && prev[prev.length - 1].id >= e.id ? prev : [...prev, e]));
    });
    es.addEventListener('job', (msg) => setJob(JSON.parse((msg as MessageEvent).data)));
    return () => es.close();
  }, [jobId]);

  return { events, job, connected };
}
