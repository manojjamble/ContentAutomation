import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type ScheduleItem } from '../api.ts';
import { STATUS_LABEL } from '../components/PipelineBoard.tsx';
import { suggestSlot } from '../components/ScheduleControl.tsx';

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function Item({ v, overdue }: { v: ScheduleItem; overdue?: boolean }) {
  return (
    <Link
      to={`/videos/${v.id}`}
      className={`block rounded border p-2 text-xs hover:border-indigo-500 ${overdue ? 'border-red-800 bg-red-950/30' : v.status === 'PUBLISHED' ? 'border-emerald-900 bg-emerald-950/20' : 'border-slate-800 bg-slate-900'}`}
    >
      <div className="flex justify-between text-slate-500">
        <span>{v.scheduled_at ? time(v.scheduled_at) : ''}</span>
        <span>{v.channel_name}</span>
      </div>
      <div className="line-clamp-2 font-medium text-slate-100">{v.title}</div>
      <div className={v.status === 'PUBLISH_READY' || v.status === 'PUBLISHED' ? 'text-emerald-400' : 'text-amber-300'}>{STATUS_LABEL[v.status]}</div>
    </Link>
  );
}

export function SchedulePage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['schedule'], queryFn: api.schedule });
  const book = useMutation({
    mutationFn: ({ id, at }: { id: string; at: string }) => api.videos.update(id, { scheduled_at: at }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schedule'] }),
  });
  if (!data) return <p className="text-slate-400">Loading…</p>;

  const now = new Date();
  const days = Array.from({ length: 14 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
  const overdue = data.scheduled.filter((v) => v.status !== 'PUBLISHED' && new Date(v.scheduled_at!) < now);
  const byDay = new Map<string, ScheduleItem[]>();
  for (const v of data.scheduled) {
    const k = dayKey(new Date(v.scheduled_at!));
    byDay.set(k, [...(byDay.get(k) ?? []), v]);
  }
  const bookedFor = (channelId: number) => data.scheduled.filter((s) => s.channel_id === channelId).map((s) => s.scheduled_at);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Schedule</h1>

      {overdue.length > 0 && (
        <section className="card border-red-900">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-red-300">Overdue — scheduled but not published</h2>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {overdue.map((v) => (
              <Item key={v.id} v={v} overdue />
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Next 14 days</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {days.map((d) => (
            <div key={d.toISOString()} className="min-h-28 rounded-md bg-slate-950/60 p-1.5">
              <div className={`mb-1 text-xs ${dayKey(d) === dayKey(now) ? 'font-semibold text-indigo-300' : 'text-slate-500'}`}>
                {d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
              </div>
              <div className="space-y-1.5">
                {(byDay.get(dayKey(d)) ?? []).map((v) => (
                  <Item key={v.id} v={v} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Ready, not scheduled</h2>
        {data.unscheduled.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing waiting for a date.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {data.unscheduled.map((v) => {
              const slot = suggestSlot(v.posting_schedule, bookedFor(v.channel_id));
              return (
                <li key={v.id} className="flex flex-wrap items-center gap-3">
                  <Link to={`/videos/${v.id}`} className="font-medium hover:underline">
                    {v.title}
                  </Link>
                  <span className="text-xs text-slate-500">
                    {v.channel_name} · {STATUS_LABEL[v.status]} · posts {v.posting_schedule || '—'}
                  </span>
                  {slot ? (
                    <button className="btn-ghost px-2 py-1 text-xs" disabled={book.isPending} onClick={() => book.mutate({ id: v.id, at: slot.toISOString() })}>
                      Book {slot.toLocaleString(undefined, { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </button>
                  ) : (
                    <span className="text-xs text-slate-600">set a posting schedule on the channel to get slots</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
