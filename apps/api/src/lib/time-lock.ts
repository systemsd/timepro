import type { DB } from '@timepro/db';
import { isAdmin, type VisibleUsers } from './access';
import { getEffectiveForUser } from './settings';

/**
 * Closed-week lock for manual time (daily accountability).
 *
 * Employees may add, edit, split or delete their OWN time only for **today and
 * yesterday**, and never for a closed week. Weeks run Monday–Sunday and close at
 * Sunday midnight (in the org's `time.lock_timezone`), so:
 *   - Tue–Sun: yesterday + today are open
 *   - Monday : only Monday — yesterday (Sunday) belongs to the closed week
 * Anything earlier (older days, previous weeks, month-end bulk backfill) is
 * read-only to them.
 *
 * Enforced server-side in every time-entry write route — the web UI only mirrors
 * it. The day boundary comes from an org setting, never from the client, so a
 * forged tz offset can't widen the window.
 *
 * Exempt: owners/admins (always), and managers acting on someone in their team
 * (the correction path). A manager editing their OWN time is locked like anyone.
 * `time.lock_past_days` (default ON, per-user overridable) can switch it off.
 */
export const TIME_LOCK_KEY = 'time.lock_past_days';
export const TIME_LOCK_TZ_KEY = 'time.lock_timezone';

/** (local wall-clock − UTC) in ms for an IANA zone at a given instant. DST-aware. */
export function tzOffsetMs(timeZone: string, atMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(atMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(atMs / 1000) * 1000;
}

/** Real UTC ms of local midnight starting local date (y, m0, d) in `timeZone`. d may under/overflow. */
function localMidnightUtcMs(y: number, m0: number, d: number, timeZone: string): number {
  const asUtc = Date.UTC(y, m0, d);
  const off = tzOffsetMs(timeZone, asUtc);
  let ms = asUtc - off;
  // A DST shift near midnight changes the offset — correct once.
  const off2 = tzOffsetMs(timeZone, ms);
  if (off2 !== off) ms = asUtc - off2;
  return ms;
}

function localFields(nowMs: number, timeZone: string) {
  const local = new Date(nowMs + tzOffsetMs(timeZone, nowMs));
  return { y: local.getUTCFullYear(), m0: local.getUTCMonth(), d: local.getUTCDate(), dow: local.getUTCDay() };
}

/** Real UTC ms of local midnight that starts "today" in `timeZone`. */
export function localDayStartMs(nowMs: number, timeZone: string): number {
  const { y, m0, d } = localFields(nowMs, timeZone);
  return localMidnightUtcMs(y, m0, d, timeZone);
}

/**
 * Earliest instant an employee may still write: start of yesterday, but never
 * before Monday 00:00 of the current week (the previous week is closed).
 */
export function editableFromMs(nowMs: number, timeZone: string): number {
  const { y, m0, d, dow } = localFields(nowMs, timeZone);
  const daysSinceMonday = (dow + 6) % 7;
  return localMidnightUtcMs(y, m0, d - Math.min(1, daysSinceMonday), timeZone);
}

/** Whether the requester bypasses the lock when writing `targetUserId`'s time. */
export function isExemptFromTimeLock(visible: VisibleUsers, requesterId: string, targetUserId: string): boolean {
  if (isAdmin(visible.role)) return true;
  if (visible.role === 'manager' && targetUserId !== requesterId) return true;
  return false;
}

/**
 * Throw 403 `time_locked` if a non-exempt requester touches time starting before
 * the editable window (yesterday, capped at this week's Monday). Pass every instant the write involves (the entry's current start AND any
 * new start), so neither moving an old entry into today nor a new one into the
 * past slips through.
 */
export async function assertTimeUnlocked(
  tx: DB,
  orgId: string,
  requesterId: string,
  visible: VisibleUsers,
  targetUserId: string,
  instants: Date[],
  nowMs = Date.now(),
): Promise<void> {
  if (isExemptFromTimeLock(visible, requesterId, targetUserId)) return;
  const { effective } = await getEffectiveForUser(tx, orgId, targetUserId);
  if (effective[TIME_LOCK_KEY] === false) return;
  const tz = String(effective[TIME_LOCK_TZ_KEY] ?? 'UTC');
  const editableFrom = editableFromMs(nowMs, tz);
  if (instants.some((d) => d.getTime() < editableFrom)) {
    throw Object.assign(
      new Error(
        'Time can only be added or changed for today and yesterday, and not for a closed week. Ask your manager or an admin to correct older entries.',
      ),
      { statusCode: 403, code: 'time_locked' },
    );
  }
}
