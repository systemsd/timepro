import { describe, expect, it } from 'vitest';
import { findFreeSlot, placeManualEntry } from './manual-slot';

const H = 3_600_000;
const day = Date.UTC(2026, 11, 22);
const end = day + 24 * H;
const now = end + H;

describe('placeManualEntry', () => {
  it('starts at 09:00 on an empty day', () => {
    expect(placeManualEntry({ intervals: [], dayStart: day, dayEnd: end, now, durMs: 2 * H })).toBe(day + 9 * H);
  });
  it('never overlaps tracked time', () => {
    const tracked = [[day + 9 * H, day + 12 * H]] as const;
    const start = placeManualEntry({ intervals: tracked, dayStart: day, dayEnd: end, now, durMs: H })!;
    expect(start).toBe(day + 12 * H);
    expect(start >= tracked[0][1] || start + H <= tracked[0][0]).toBe(true);
  });
  it('uses the morning when the rest of the day is full', () => {
    expect(placeManualEntry({ intervals: [[day + 9 * H, end]], dayStart: day, dayEnd: end, now, durMs: 3 * H })).toBe(day);
  });
  it('does not run past now', () => {
    expect(placeManualEntry({ intervals: [], dayStart: day, dayEnd: end, now: day + 10 * H, durMs: 11 * H })).toBeNull();
  });
  it('a repeated entry goes after the first one (no stacking)', () => {
    const first = placeManualEntry({ intervals: [], dayStart: day, dayEnd: end, now, durMs: H })!;
    expect(placeManualEntry({ intervals: [[first, first + H]], dayStart: day, dayEnd: end, now, durMs: H })).toBe(first + H);
  });
  it('returns null when the day is full', () => {
    expect(placeManualEntry({ intervals: [[day, end]], dayStart: day, dayEnd: end, now, durMs: 60_000 })).toBeNull();
  });
});

describe('findFreeSlot', () => {
  it('handles unsorted overlapping intervals', () => {
    expect(findFreeSlot([[5, 8], [0, 3], [2, 6]], 0, 2, 100)).toBe(8);
  });
});
