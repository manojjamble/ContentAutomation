import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';

export function OverviewPage() {
  const { data: channels, isLoading, error } = useQuery({ queryKey: ['channels'], queryFn: api.channels.list });
  const { data: waiting = [] } = useQuery({ queryKey: ['needs-action'], queryFn: api.needsAction });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Overview</h1>
        <Link to="/channels/new" className="btn-primary">
          + New channel
        </Link>
      </div>

      <section className="card border-amber-900/60">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-amber-300">Needs your action</h2>
        {waiting.length === 0 ? (
          <p className="text-sm text-slate-400">Nothing waiting on you.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {waiting.map((w) => (
              <li key={w.video_id} className="flex flex-wrap items-baseline gap-2">
                <span className="rounded bg-amber-900/60 px-1.5 text-xs text-amber-200">{w.callToAction}</span>
                <Link to={`/videos/${w.video_id}`} className="text-amber-100 hover:underline">
                  {w.video_title}
                </Link>
                <span className="text-xs text-slate-500">{w.channel_name}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {isLoading && <p className="text-slate-400">Loading…</p>}
      {error && <p className="text-red-400">{(error as Error).message}</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {channels?.map((c) => (
          <Link key={c.id} to={`/channels/${c.slug}`} className="card block transition hover:border-indigo-600">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">{c.name}</h3>
                <p className="line-clamp-2 text-sm text-slate-400">{c.niche}</p>
              </div>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">{c.default_video_type}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              {c.platforms.map((p) => (
                <span key={p} className="rounded-full bg-indigo-950 px-2 py-0.5 text-xs capitalize text-indigo-300">
                  {p}
                </span>
              ))}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <Stat label="Last video" value={c.last_video_title ?? '—'} />
              <Stat label="Next scheduled" value={c.next_scheduled_at?.slice(0, 16).replace('T', ' ') ?? '—'} />
              <Stat label="Jobs running" value={c.jobs_running} />
              <Stat label="Waiting on me" value={c.waiting_on_me} highlight={c.waiting_on_me > 0} />
            </dl>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string | number; highlight?: boolean }) {
  return (
    <div>
      <dt className="text-slate-500">{label}</dt>
      <dd className={`truncate ${highlight ? 'font-semibold text-amber-300' : 'text-slate-200'}`}>{value}</dd>
    </div>
  );
}
