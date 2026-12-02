import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { VIDEO_STATUSES } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { STATUS_LABEL } from '../components/PipelineBoard.tsx';

const mins = (ms: number | null) => (ms == null ? '—' : ms < 60000 ? `${Math.round(ms / 1000)}s` : `${(ms / 60000).toFixed(1)} min`);
const usd = (n: number) => (n ? `$${n.toFixed(2)}` : '—');

export function StatsPage() {
  const [days, setDays] = useState(14);
  const { data } = useQuery({ queryKey: ['stats', days], queryFn: () => api.stats(days) });
  if (!data) return <p className="text-slate-400">Loading…</p>;
  const totalJobs = data.byAgent.reduce((a, r) => a + r.jobs, 0);
  const totalMs = data.byAgent.reduce((a, r) => a + r.total_ms, 0);
  const failed = data.byAgent.reduce((a, r) => a + r.failed, 0);
  const counts = new Map(data.videosByStatus.map((s) => [s.status, s.n]));

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Stats</h1>
        <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 14, 30, 90].map((d) => (
            <option key={d} value={d}>
              Last {d} days
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ['Jobs', String(totalJobs)],
          ['Agent time', mins(totalMs)],
          ['Failed jobs', totalJobs ? `${failed} (${Math.round((failed / totalJobs) * 100)}%)` : '0'],
          ['Published (7d / 30d)', `${data.published.last7 ?? 0} / ${data.published.last30 ?? 0}`],
          ['Avg idea → published', data.published.avg_hours_to_publish == null ? '—' : `${(data.published.avg_hours_to_publish / 24).toFixed(1)} days`],
        ].map(([k, v]) => (
          <div key={k} className="card">
            <div className="text-xs uppercase tracking-wide text-slate-500">{k}</div>
            <div className="mt-1 text-xl font-semibold">{v}</div>
          </div>
        ))}
      </div>

      <section className="card overflow-x-auto">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">By agent / phase</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500">
            <tr>
              <th className="py-1.5">Agent</th>
              <th className="text-right">Jobs</th>
              <th className="text-right">Succeeded</th>
              <th className="text-right">Failed</th>
              <th className="text-right">Avg duration</th>
              <th className="text-right">Total time</th>
              <th className="text-right">Est. cost</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {data.byAgent.map((r) => (
              <tr key={r.agent}>
                <td className="py-1.5 font-mono">{r.agent}</td>
                <td className="text-right">{r.jobs}</td>
                <td className="text-right text-emerald-400">{r.succeeded}</td>
                <td className={`text-right ${r.failed ? 'text-red-400' : 'text-slate-500'}`}>{r.failed}</td>
                <td className="text-right">{mins(r.avg_ms)}</td>
                <td className="text-right">{mins(r.total_ms)}</td>
                <td className="text-right text-slate-400">{usd(r.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">Cost is the agent-reported estimate; on a Claude subscription it's notional but useful to compare runs.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card overflow-x-auto">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">By channel</h2>
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="py-1.5">Channel</th>
                <th className="text-right">Jobs</th>
                <th className="text-right">Time</th>
                <th className="text-right">Est. cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {data.byChannel.map((r) => (
                <tr key={r.slug}>
                  <td className="py-1.5">{r.channel}</td>
                  <td className="text-right">{r.jobs}</td>
                  <td className="text-right">{mins(r.total_ms)}</td>
                  <td className="text-right text-slate-400">{usd(r.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card overflow-x-auto">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">By day</h2>
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="py-1.5">Day</th>
                <th className="text-right">Jobs</th>
                <th className="text-right">Failed</th>
                <th className="text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {data.daily.map((r) => (
                <tr key={r.day}>
                  <td className="py-1.5">{r.day}</td>
                  <td className="text-right">{r.jobs}</td>
                  <td className={`text-right ${r.failed ? 'text-red-400' : 'text-slate-500'}`}>{r.failed}</td>
                  <td className="text-right">{mins(r.total_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="card">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Videos by stage (all time)</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          {VIDEO_STATUSES.filter((s) => counts.get(s)).map((s) => (
            <span key={s} className="rounded bg-slate-800 px-2 py-1">
              {STATUS_LABEL[s]} <span className="font-semibold">{counts.get(s)}</span>
            </span>
          ))}
          {counts.size === 0 && <span className="text-slate-500">No videos yet.</span>}
        </div>
      </section>
    </div>
  );
}
