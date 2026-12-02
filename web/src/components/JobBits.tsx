import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Job, JobEvent, JobEventPayload, JobStatus } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

const statusStyle: Record<JobStatus, string> = {
  queued: 'bg-slate-800 text-slate-300',
  running: 'bg-indigo-900 text-indigo-200 animate-pulse',
  waiting_human: 'bg-amber-900 text-amber-200',
  succeeded: 'bg-emerald-900 text-emerald-200',
  failed: 'bg-red-900 text-red-200',
  cancelled: 'bg-slate-800 text-slate-400',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${statusStyle[status]}`}>{status}</span>;
}

export function formatDuration(job: Pick<Job, 'duration_ms' | 'started_at' | 'status'>, now = Date.now()): string {
  const ms = job.duration_ms ?? (job.started_at && job.status === 'running' ? now - Date.parse(job.started_at) : null);
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function JobActions({ job, onRetried }: { job: Job; onRetried?: (j: Job) => void }) {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ['jobs'] });
    qc.invalidateQueries({ queryKey: ['research'] });
  };
  const retry = useMutation({
    mutationFn: () => api.jobs.retry(job.id),
    onSuccess: (j) => {
      done();
      onRetried?.(j);
    },
  });
  const cancel = useMutation({ mutationFn: () => api.jobs.cancel(job.id), onSuccess: done });
  const err = retry.error ?? cancel.error;
  return (
    <div className="flex items-center gap-2">
      {(job.status === 'queued' || job.status === 'running') && (
        <button className="btn-ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          Cancel
        </button>
      )}
      {(job.status === 'failed' || job.status === 'cancelled') && (
        <button className="btn-primary" disabled={retry.isPending} onClick={() => retry.mutate()}>
          Retry
        </button>
      )}
      {err && <span className="text-xs text-red-400">{errorMessage(err)}</span>}
    </div>
  );
}

function EventLine({ e }: { e: JobEvent }) {
  const p = e.payload as JobEventPayload;
  const time = <span className="mr-2 text-slate-600">{e.ts.slice(11, 19)}</span>;
  switch (p.type) {
    case 'init':
      return (
        <div className="text-slate-500">
          {time}session started · model {p.model} · tools {p.tools?.join(', ') || 'none'}
        </div>
      );
    case 'text':
      return (
        <div className="whitespace-pre-wrap text-slate-100">
          {time}
          {p.text}
        </div>
      );
    case 'tool_use':
      return (
        <div className="text-sky-300">
          {time}→ {p.name} <span className="text-sky-500/80">{JSON.stringify(p.input).slice(0, 200)}</span>
        </div>
      );
    case 'tool_result':
      return (
        <div className={`whitespace-pre-wrap pl-4 ${p.isError ? 'text-red-300' : 'text-slate-500'}`}>
          {time}← {p.preview.slice(0, 300)}
        </div>
      );
    case 'result':
      return (
        <div className={p.isError ? 'text-red-300' : 'text-emerald-300'}>
          {time}■ {p.subtype} · {p.numTurns ?? '?'} turns
          {p.costUsd != null ? ` · ~$${p.costUsd.toFixed(3)}` : ''}
          {p.errors?.length ? ` · ${p.errors.join('; ')}` : ''}
        </div>
      );
    case 'stderr':
      return (
        <div className="whitespace-pre-wrap text-amber-400/80">
          {time}
          {p.text}
        </div>
      );
    case 'log':
      return (
        <div className={p.level === 'error' ? 'text-red-400' : p.level === 'warn' ? 'text-amber-300' : 'text-slate-400'}>
          {time}
          {p.message}
        </div>
      );
    default:
      return (
        <div className="text-slate-600">
          {time}
          {JSON.stringify(p)}
        </div>
      );
  }
}

export function JobLog({ events, className = 'h-96' }: { events: JobEvent[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [events]);
  return (
    <div
      ref={ref}
      onScroll={(ev) => {
        const el = ev.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={`${className} space-y-1 overflow-y-auto rounded-md border border-slate-800 bg-black/60 p-3 font-mono text-xs`}
    >
      {events.length === 0 ? (
        <div className="text-slate-600">Waiting for output…</div>
      ) : (
        events.map((e) => <EventLine key={e.id} e={e} />)
      )}
    </div>
  );
}
