/**
 * Placement of a manual entry sent by OpsCore ("Add manual time"): the first
 * free slot of the requested length on that day — from 09:00, else from
 * midnight — ending by min(end of day, now). Busy = the user's existing
 * entries, so manual time can never overlap (double-count) tracked time.
 * Pure; unit-tested in manual-slot.test.ts. OpsCore mirrors the same rule in
 * lib/manual-time-rules.ts for its local mock.
 */
export const MANUAL_DAY_START_HOUR = 9;

export function findFreeSlot(
  intervals: ReadonlyArray<readonly [number, number]>,
  from: number,
  durMs: number,
  limit: number,
): number | null {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let cursor = from;
  for (const [s, e] of sorted) {
    if (e <= cursor) continue;
    if (s - cursor >= durMs) break;
    cursor = Math.max(cursor, e);
  }
  return cursor + durMs <= limit ? cursor : null;
}

export function placeManualEntry(input: {
  intervals: ReadonlyArray<readonly [number, number]>;
  dayStart: number;
  dayEnd: number;
  now: number;
  durMs: number;
}): number | null {
  const limit = Math.min(input.dayEnd, input.now);
  return (
    findFreeSlot(input.intervals, input.dayStart + MANUAL_DAY_START_HOUR * 3600_000, input.durMs, limit) ??
    findFreeSlot(input.intervals, input.dayStart, input.durMs, limit)
  );
}
