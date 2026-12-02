import { describe, expect, it } from 'vitest';
import { nextSlots, parseSchedule } from '../../shared/schedule.ts';

describe('posting schedule', () => {
  it('parses the seed channel formats and variants', () => {
    expect(parseSchedule('Mon/Wed/Fri 18:00')).toEqual({ days: [1, 3, 5], times: [{ h: 18, m: 0 }] });
    expect(parseSchedule('Daily 10:00')?.days).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(parseSchedule('Tue, Thursday 4pm')).toEqual({ days: [2, 4], times: [{ h: 16, m: 0 }] });
    expect(parseSchedule('Weekdays 9:30 & 17:00')).toEqual({ days: [1, 2, 3, 4, 5], times: [{ h: 9, m: 30 }, { h: 17, m: 0 }] });
    expect(parseSchedule('whenever')).toBeNull();
  });

  it('finds the next free slots, skipping taken ones', () => {
    const s = parseSchedule('Mon/Wed/Fri 18:00')!;
    const wed = new Date(2026, 11, 2, 12, 0); // Wed 2 Dec 2026, noon local
    const [a, b] = nextSlots(s, wed, [], 2);
    expect([a.getDate(), a.getHours()]).toEqual([2, 18]); // today 18:00
    expect(b.getDate()).toBe(4); // Friday
    const [c] = nextSlots(s, wed, [new Date(2026, 11, 2, 18, 30)]);
    expect(c.getDate()).toBe(4); // Wednesday's slot is taken (within 1h)
    const [d] = nextSlots(s, new Date(2026, 11, 2, 19, 0), []);
    expect(d.getDate()).toBe(4); // past today's slot
  });
});
