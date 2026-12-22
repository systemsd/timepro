import { describe, expect, it } from 'vitest';
import { editableFromMs, isExemptFromTimeLock, localDayStartMs, tzOffsetMs } from './time-lock';

describe('time-lock day boundary', () => {
  it('Karachi (UTC+5): local midnight is 19:00 UTC the previous day', () => {
    const now = Date.parse('2026-12-22T10:00:00Z'); // 15:00 PKT
    expect(new Date(localDayStartMs(now, 'Asia/Karachi')).toISOString()).toBe('2026-12-21T19:00:00.000Z');
  });

  it('just after local midnight belongs to the new day', () => {
    const now = Date.parse('2026-12-22T19:05:00Z'); // 00:05 PKT on the 23rd
    expect(new Date(localDayStartMs(now, 'Asia/Karachi')).toISOString()).toBe('2026-12-22T19:00:00.000Z');
  });

  it('UTC is plain midnight', () => {
    expect(new Date(localDayStartMs(Date.parse('2026-12-22T23:59:00Z'), 'UTC')).toISOString()).toBe(
      '2026-12-22T00:00:00.000Z',
    );
  });

  it('handles DST (New York, day of spring-forward)', () => {
    const now = Date.parse('2026-03-08T15:00:00Z'); // 11:00 EDT
    expect(new Date(localDayStartMs(now, 'America/New_York')).toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(tzOffsetMs('America/New_York', now)).toBe(-4 * 3600_000);
  });

});

describe('time-lock editable window (yesterday, never a closed week)', () => {
  const K = 'Asia/Karachi';
  const from = (now: string) => new Date(editableFromMs(Date.parse(now), K)).toISOString();

  it('Tuesday: yesterday (Monday) is open', () => {
    // Tue 2026-12-22 15:00 PKT → open from Mon 00:00 PKT
    expect(from('2026-12-22T10:00:00Z')).toBe('2026-12-20T19:00:00.000Z');
  });

  it('Monday: the previous week is closed, so yesterday (Sunday) is locked', () => {
    // Mon 2026-12-21 12:00 PKT → open only from Mon 00:00 PKT
    expect(from('2026-12-21T07:00:00Z')).toBe('2026-12-20T19:00:00.000Z');
    const sundayEvening = Date.parse('2026-12-20T15:00:00Z'); // Sun 20:00 PKT
    expect(sundayEvening < editableFromMs(Date.parse('2026-12-21T07:00:00Z'), K)).toBe(true);
  });

  it('Sunday: Saturday is still open (week not closed yet)', () => {
    // Sun 2026-12-27 12:00 PKT → open from Sat 00:00 PKT
    expect(from('2026-12-27T07:00:00Z')).toBe('2026-12-25T19:00:00.000Z');
  });

  it('crosses a month boundary', () => {
    // Fri 2027-01-01 12:00 PKT → open from Thu 2026-12-31 00:00 PKT
    expect(from('2027-01-01T07:00:00Z')).toBe('2026-12-30T19:00:00.000Z');
  });
});

describe('time-lock exemptions', () => {
  const me = 'u1';
  it('admins/owners are exempt', () => {
    expect(isExemptFromTimeLock({ role: 'admin', userIds: 'all' }, me, me)).toBe(true);
    expect(isExemptFromTimeLock({ role: 'owner', userIds: 'all' }, me, 'x')).toBe(true);
  });
  it('managers are exempt for their team but not themselves', () => {
    expect(isExemptFromTimeLock({ role: 'manager', userIds: [me, 'x'] }, me, 'x')).toBe(true);
    expect(isExemptFromTimeLock({ role: 'manager', userIds: [me, 'x'] }, me, me)).toBe(false);
  });
  it('employees are never exempt', () => {
    expect(isExemptFromTimeLock({ role: 'employee', userIds: [me] }, me, me)).toBe(false);
  });
});
