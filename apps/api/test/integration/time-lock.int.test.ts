import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { editableFromMs } from '../../src/lib/time-lock';
import { buildTestApp, resetDb, seedOrg, seedUser, seedTimeEntry, authHeaders } from './helpers';

/**
 * Closed-week lock (`time.lock_past_days`, default ON): employees may add or
 * change their own time for today and yesterday, but never a closed week (on
 * Monday only Monday is open). Older time is rejected server-side with 403
 * `time_locked`; admins (and managers on their team) can still correct it.
 *
 * The lock timezone is pinned to UTC. Fixtures are placed relative to the real
 * window boundary, so the suite works on any weekday. ("Open" fixtures sit just
 * after the boundary, so a run in the first ~10 min after it would be flaky.)
 */
describe('past-day lock on manual time', () => {
  let app: FastifyInstance;
  let org: string, admin: string, emp: string;
  const MIN = 60_000;
  const now = () => Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();

  beforeAll(async () => {
    app = await buildTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  const inject = (actor: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: { ...authHeaders(org, actor), ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { payload } : {}),
    });
  const setOrg = (key: string, value: unknown) => inject(admin, 'PUT', '/v1/settings', { key, value });

  beforeEach(async () => {
    await resetDb();
    org = await seedOrg('Org', 'org');
    admin = await seedUser(org, { name: 'Boss', role: 'admin' });
    emp = await seedUser(org, { name: 'Emp', role: 'employee' });
    expect((await setOrg('time.allow_offline', true)).statusCode).toBe(200);
    expect((await setOrg('time.lock_timezone', 'UTC')).statusCode).toBe(200);
  });

  const boundary = () => editableFromMs(now(), 'UTC');
  /** Just before the window: two days ago, or last week's Sunday on a Monday. */
  const yesterday = () => ({ s: boundary() - 3 * 60 * MIN, e: boundary() - 2 * 60 * MIN });
  /** Inside the window. */
  const today = () => ({ s: boundary() + MIN, e: boundary() + 5 * MIN });

  it('allows adding time inside the window (yesterday/today)', async () => {
    const t = today();
    const res = await inject(emp, 'POST', '/v1/time-entries', { started_at: iso(t.s), ended_at: iso(t.e) });
    expect(res.statusCode).toBe(201);
  });

  it('rejects adding time before the window (403 time_locked)', async () => {
    const y = yesterday();
    const res = await inject(emp, 'POST', '/v1/time-entries', { started_at: iso(y.s), ended_at: iso(y.e) });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('time_locked');
  });

  it('on any day, the previous week is closed', async () => {
    // Monday 00:00 UTC of this week → anything before it is the closed week.
    const d = new Date(now());
    const mon = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * 24 * 60 * MIN;
    const res = await inject(emp, 'POST', '/v1/time-entries', {
      started_at: iso(mon - 4 * 60 * MIN),
      ended_at: iso(mon - 3 * 60 * MIN),
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects month-end backfill of an earlier week', async () => {
    const s = now() - 20 * 24 * 60 * MIN;
    const res = await inject(emp, 'POST', '/v1/time-entries', { started_at: iso(s), ended_at: iso(s + 8 * 60 * MIN) });
    expect(res.statusCode).toBe(403);
  });

  it('rejects editing, splitting or deleting a past entry', async () => {
    const y = yesterday();
    const id = await seedTimeEntry(org, emp, { startedAt: new Date(y.s), endedAt: new Date(y.e) });
    const patch = await inject(emp, 'PATCH', `/v1/time-entries/${id}`, { description: 'late fix' });
    expect(patch.statusCode).toBe(403);
    const moved = await inject(emp, 'PATCH', `/v1/time-entries/${id}`, { ended_at: iso(now() - MIN) });
    expect(moved.statusCode).toBe(403);
    const split = await inject(emp, 'POST', `/v1/time-entries/${id}/split`, { at: iso(y.s + 30 * MIN) });
    expect(split.statusCode).toBe(403);
    const del = await inject(emp, 'DELETE', `/v1/time-entries/${id}`);
    expect(del.statusCode).toBe(403);
  });

  it('rejects moving an open entry back before the window', async () => {
    const t = today();
    const id = await seedTimeEntry(org, emp, { startedAt: new Date(t.s), endedAt: new Date(t.e) });
    const res = await inject(emp, 'PATCH', `/v1/time-entries/${id}`, { started_at: iso(yesterday().s) });
    expect(res.statusCode).toBe(403);
    const ok = await inject(emp, 'PATCH', `/v1/time-entries/${id}`, { description: 'inside the window is fine' });
    expect(ok.statusCode).toBe(200);
  });

  it('admins can still correct past time', async () => {
    const y = yesterday();
    const id = await seedTimeEntry(org, emp, { startedAt: new Date(y.s), endedAt: new Date(y.e) });
    const res = await inject(admin, 'PATCH', `/v1/time-entries/${id}`, { description: 'admin fix' });
    expect(res.statusCode).toBe(200);
  });

  it('turning time.lock_past_days off lifts the lock', async () => {
    expect((await setOrg('time.lock_past_days', false)).statusCode).toBe(200);
    const y = yesterday();
    const res = await inject(emp, 'POST', '/v1/time-entries', { started_at: iso(y.s), ended_at: iso(y.e) });
    expect(res.statusCode).toBe(201);
  });
});
