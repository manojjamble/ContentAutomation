// Posting-schedule helpers shared by server and dashboard. Pure functions, no dependencies.
// Understands channel schedules like "Mon/Wed/Fri 18:00", "Daily 10:00", "Tue, Thu 4pm", "Weekdays 9:30 & 17:00".

export interface PostingSchedule {
  days: number[]; // 0 = Sunday … 6 = Saturday
  times: { h: number; m: number }[];
}

const DAY: Record<string, number[]> = {
  sun: [0], mon: [1], tue: [2], tues: [2], wed: [3], thu: [4], thur: [4], thurs: [4], fri: [5], sat: [6],
  daily: [0, 1, 2, 3, 4, 5, 6], everyday: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekends: [0, 6], weekend: [0, 6],
};

export function parseSchedule(text: string): PostingSchedule | null {
  const s = text.toLowerCase().replace(/every\s*day/g, 'everyday');
  const days = new Set<number>();
  for (const w of s.match(/[a-z]+/g) ?? []) {
    const key = Object.keys(DAY).find((k) => w === k || (k.length === 3 && w.startsWith(k) && w.length > 3 && 'sunday monday tuesday wednesday thursday friday saturday'.includes(w)));
    if (key) DAY[key].forEach((d) => days.add(d));
  }
  const times: PostingSchedule['times'] = [];
  for (const m of s.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/g)) {
    if (!m[2] && !m[3]) continue; // bare numbers aren't times
    let h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    if (h < 24 && min < 60) times.push({ h, m: min });
  }
  if (!times.length) return null;
  return { days: days.size ? [...days].sort() : [0, 1, 2, 3, 4, 5, 6], times: times.sort((a, b) => a.h * 60 + a.m - (b.h * 60 + b.m)) };
}

/**
 * Next `count` slots after `from` (local time) that aren't within `gapHours` of an already-taken time.
 * Looks ahead up to 60 days.
 */
export function nextSlots(schedule: PostingSchedule, from: Date, taken: Date[], count = 1, gapHours = 1): Date[] {
  const out: Date[] = [];
  const gap = gapHours * 3600_000;
  const day = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (let i = 0; i < 60 && out.length < count; i++, day.setDate(day.getDate() + 1)) {
    if (!schedule.days.includes(day.getDay())) continue;
    for (const t of schedule.times) {
      const slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), t.h, t.m);
      if (slot <= from) continue;
      if ([...taken, ...out].some((x) => Math.abs(x.getTime() - slot.getTime()) < gap)) continue;
      out.push(slot);
      if (out.length >= count) break;
    }
  }
  return out;
}
