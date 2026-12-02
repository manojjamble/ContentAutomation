import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { nextSlots, parseSchedule } from '../../../shared/schedule.ts';
import type { VideoDetail } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

/** ISO → value for <input type="datetime-local"> in local time. */
export const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/** Next free slot for a channel given its posting schedule and what's already booked. */
export function suggestSlot(postingSchedule: string, booked: (string | null)[]): Date | null {
  const s = parseSchedule(postingSchedule);
  if (!s) return null;
  return nextSlots(s, new Date(), booked.filter(Boolean).map((x) => new Date(x!)))[0] ?? null;
}

export function ScheduleControl({ video }: { video: VideoDetail }) {
  const qc = useQueryClient();
  const { data: channel } = useQuery({ queryKey: ['channel', video.channel_slug], queryFn: () => api.channels.get(video.channel_slug) });
  const { data: siblings = [] } = useQuery({ queryKey: ['videos', video.channel_slug], queryFn: () => api.videos.list(video.channel_slug) });
  const save = useMutation({
    mutationFn: (iso: string | null) => api.videos.update(video.id, { scheduled_at: iso }),
    onSuccess: (v) => {
      qc.setQueryData(['video', video.id], v);
      qc.invalidateQueries({ queryKey: ['videos'] });
    },
  });
  if (video.status === 'PUBLISHED') return null;
  const slot = channel && suggestSlot(channel.posting_schedule, siblings.filter((s) => s.id !== video.id).map((s) => s.scheduled_at));
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-slate-400">Scheduled</span>
      <input
        type="datetime-local"
        className="input w-auto"
        value={toLocalInput(video.scheduled_at)}
        onChange={(e) => save.mutate(e.target.value ? new Date(e.target.value).toISOString() : null)}
      />
      {slot && (
        <button className="btn-ghost px-2 py-1 text-xs" title={channel?.posting_schedule} onClick={() => save.mutate(slot.toISOString())}>
          Next slot: {slot.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
        </button>
      )}
      {video.scheduled_at && (
        <button className="text-xs text-slate-500 hover:text-slate-300" onClick={() => save.mutate(null)}>
          clear
        </button>
      )}
      {save.error && <span className="text-xs text-red-400">{errorMessage(save.error)}</span>}
    </div>
  );
}
