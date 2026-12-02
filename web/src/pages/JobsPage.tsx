import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import { formatDuration, JobActions, JobLog, StatusBadge } from '../components/JobBits.tsx';
import { useJobStream } from '../hooks/useStreams.ts';

/** Re-render every second while something is running so durations tick. */
function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function JobsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: jobs = [] } = useQuery({ queryKey: ['jobs'], queryFn: () => api.jobs.list() });
  const { data: channels = [] } = useQuery({ queryKey: ['channels'], queryFn: api.channels.list });
  const channelName = (cid: number | null) => channels.find((c) => c.id === cid)?.name ?? '—';
  const selectedId = id ?? jobs[0]?.id;
  const { events, job: liveJob, connected } = useJobStream(selectedId);
  const selected = liveJob ?? jobs.find((j) => j.id === selectedId) ?? null;
  const now = useNow(jobs.some((j) => j.status === 'running'));

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Live jobs</h1>
      <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_1fr]">
        <div className="card max-h-[75vh] overflow-y-auto p-0">
          {jobs.length === 0 && <p className="p-4 text-sm text-slate-400">No jobs yet. Start one from a channel page.</p>}
          <ul className="divide-y divide-slate-800">
            {jobs.map((j) => (
              <li key={j.id}>
                <Link
                  to={`/jobs/${j.id}`}
                  className={`block px-4 py-3 text-sm hover:bg-slate-800/60 ${j.id === selectedId ? 'bg-slate-800' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{j.agent}</span>
                    <StatusBadge status={j.status} />
                  </div>
                  <div className="mt-1 flex justify-between text-xs text-slate-500">
                    <span>
                      {channelName(j.channel_id)} · {j.phase}
                    </span>
                    <span>
                      {formatDuration(j, now)} · {j.created_at.slice(5, 16).replace('T', ' ')}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="card space-y-3">
          {!selected ? (
            <p className="text-sm text-slate-400">Select a job.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold">{selected.agent}</h2>
                    <StatusBadge status={selected.status} />
                    <span
                      title={connected ? 'Live' : 'Reconnecting…'}
                      className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-slate-600'}`}
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    {selected.id} · {channelName(selected.channel_id)} · {formatDuration(selected, now)}
                    {selected.cost_estimate != null ? ` · ~$${selected.cost_estimate.toFixed(3)}` : ''}
                  </p>
                </div>
                <JobActions job={selected} onRetried={(j) => navigate(`/jobs/${j.id}`)} />
              </div>
              {selected.error && (
                <p className="rounded-md border border-red-900 bg-red-950/50 p-2 text-sm text-red-300">{selected.error}</p>
              )}
              <JobLog events={events} className="h-[60vh]" />
              {selected.log_path && <p className="text-xs text-slate-600">Raw transcript: {selected.log_path}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
