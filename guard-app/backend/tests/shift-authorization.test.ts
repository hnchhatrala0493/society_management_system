import { Types } from 'mongoose';
import { Gate, GuardShift, Society, User } from '../src/models/shared';
import { dayRange } from '../src/utils/time';
import { createGuard, createSociety, login, setupApp, teardown, visitorBody } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);

const HOUR = 3_600_000;
const V1 = '/api/v1/guard';
type Soc = Awaited<ReturnType<typeof createSociety>>;
const shiftAt = (soc: Soc, guardId: Types.ObjectId, startOffset: number, endOffset: number, gateId: Types.ObjectId = soc.gate._id) =>
  GuardShift.create({ societyId: soc.society._id, guardId, gateId, status: 'SCHEDULED', name: 'Day',
    startsAt: new Date(Date.now() + startOffset), endsAt: new Date(Date.now() + endOffset) });

/** Every gate operation the spec lists, with a body that would otherwise fail validation: the shift check runs first. */
const GATE_OPERATIONS: [string, string][] = [
  ['post', '/visitors'], ['post', '/visitors/000000000000000000000001/check-in'], ['post', '/visitors/000000000000000000000001/check-out'],
  ['post', '/visitors/000000000000000000000001/request-approval'], ['post', '/passes/check-in'], ['post', '/passes/verify-code'],
  ['post', '/deliveries'], ['post', '/parcels'], ['post', '/parcels/000000000000000000000001/collect'],
  ['post', '/vehicles/entry'], ['post', '/vehicles/exit'], ['post', '/daily-help/000000000000000000000001/check-in'],
  ['post', '/staff/000000000000000000000001/check-in'], ['post', '/service-providers/visits'], ['post', '/cabs'],
];

async function expectOffDuty(auth: { Authorization: string }) {
  for (const [method, path] of GATE_OPERATIONS) {
    const response = await (ctx.api() as unknown as Record<string, (p: string) => { set: (h: object) => { send: (b: object) => Promise<{ status: number; body: { error?: { code: string } } }> } }>)[method]!(V1 + path).set(auth).send({});
    expect([path, response.status, response.body.error?.code]).toEqual([path, 403, 'GUARD_SHIFT_REQUIRED']);
  }
}

describe('sign-in is separate from shift authorization', () => {
  test('before the shift starts: signs in, off duty, sees the upcoming shift and its gate', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    const next = await shiftAt(soc, guard.guard._id, 3 * HOUR, 11 * HOUR, soc.otherGate._id);
    const session = await login(ctx.api, guard.mobile);
    expect(session.nextAction).toBe('NO_ACTIVE_SHIFT');
    expect(session.assignment).toBeNull();
    const verify = session as unknown as { guard: { society: { name: string }; gate: { name: string } }; duty: { onDuty: boolean } };
    expect(verify.guard).toMatchObject({ society: { name: soc.society.name }, gate: { name: 'Back Gate' } });
    expect(verify.duty.onDuty).toBe(false);
    const duty = (await ctx.api().get(V1 + '/duty-status').set(session.auth).expect(200)).body.data;
    expect(duty).toMatchObject({ onDuty: false, currentShift: null, nextShift: { shiftId: String(next._id), gateName: 'Back Gate' },
      message: 'You are currently off duty. Gate operations will be available during your authorized shift.' });
    // Until the shift (minus the grace period) starts, server-computed. When the shift starts after midnight in the
    // society timezone, the status already changes at midnight (OFF_DUTY -> SHIFT_NOT_STARTED), so that comes first.
    const midnight = dayRange(new Date(), soc.society.timezone ?? 'Asia/Kolkata').end.getTime();
    const changes = [next.startsAt.getTime() - ctx.env.SHIFT_GRACE_MINUTES * 60_000, ...(next.startsAt.getTime() >= midnight ? [midnight] : [])];
    const expected = (Math.min(...changes) - Date.now()) / 1000;
    expect(Math.abs(duty.secondsUntilChange - expected)).toBeLessThan(30);
    await expectOffDuty(session.auth);
    // Off-duty screens keep working.
    for (const path of ['/profile', '/shifts/upcoming', '/attendance', '/notifications', '/settings', '/auth/me']) {
      expect([path, (await ctx.api().get(V1 + path).set(session.auth)).status]).toEqual([path, 200]);
    }
  });

  test('after the shift has ended: signs in off duty and shows the last gate', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    await shiftAt(soc, guard.guard._id, -12 * HOUR, -4 * HOUR);
    const session = await login(ctx.api, guard.mobile);
    const duty = (await ctx.api().get(V1 + '/duty-status').set(session.auth).expect(200)).body.data;
    expect(duty).toMatchObject({ onDuty: false, nextShift: null, secondsUntilChange: null, gate: { name: 'Main Gate' }, society: { name: soc.society.name } });
    await expectOffDuty(session.auth);
  });

  test('no shift scheduled, but a valid assignment: signs in off duty and sees the primary gate', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    const session = await login(ctx.api, guard.mobile);
    const duty = (await ctx.api().get(V1 + '/duty-status').set(session.auth).expect(200)).body.data;
    expect(duty).toMatchObject({ onDuty: false, dutyStatus: 'NO_SHIFT_SCHEDULED', gate: { name: 'Main Gate' }, primaryGate: { name: 'Main Gate' }, nextShift: null, society: { id: soc.societyId } });
  });

  test('during the shift: on duty, gate operations work', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    expect(session.nextAction).toBe('DASHBOARD');
    const duty = (await ctx.api().get(V1 + '/duty-status').set(session.auth).expect(200)).body.data;
    expect(duty).toMatchObject({ onDuty: true, message: null, currentShift: { gateName: 'Main Gate' } });
    expect(duty.secondsUntilChange).toBeGreaterThan(5 * 3600);
    const created = await ctx.api().post(V1 + '/visitors').set(session.auth).send(visitorBody(String(soc.flats[0]!._id)));
    expect(created.status).toBe(201);
  });

  test('the shift ends during the session: operations stop, the session stays, the next shift re-enables them', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    await GuardShift.updateOne({ _id: soc.shift!._id }, { $set: { startsAt: new Date(Date.now() - 10 * HOUR), endsAt: new Date(Date.now() - 2 * HOUR) } });
    expect((await ctx.api().get(V1 + '/duty-status').set(session.auth)).body.data.onDuty).toBe(false);
    const blocked = await ctx.api().post(V1 + '/visitors').set(session.auth).send(visitorBody(String(soc.flats[0]!._id)));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    expect((await ctx.api().get(V1 + '/profile').set(session.auth)).status).toBe(200);
    await shiftAt(soc, soc.guard._id, -5 * 60_000, 8 * HOUR);
    expect((await ctx.api().get(V1 + '/duty-status').set(session.auth)).body.data.onDuty).toBe(true);
    expect((await ctx.api().post(V1 + '/visitors').set(session.auth).send(visitorBody(String(soc.flats[0]!._id)))).status).toBe(201);
  });
});

describe('who may sign in', () => {
  test('suspended accounts and inactive societies are refused; an existing session of a suspended user stops working', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    await User.updateOne({ _id: soc.guardUser._id }, { $set: { status: 'suspended' } });
    expect((await ctx.api().post(V1 + '/auth/send-otp').send({ mobileNumber: soc.mobile.slice(3) })).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    expect((await ctx.api().get(V1 + '/duty-status').set(session.auth)).status).toBe(401);
    const closed = await createSociety();
    await Society.updateOne({ _id: closed.society._id }, { $set: { status: 'INACTIVE' } });
    expect((await ctx.api().post(V1 + '/auth/send-otp').send({ mobileNumber: closed.mobile.slice(3) })).status).toBe(403);
  });

  test('a guard whose society has no active gate has no valid assignment', async () => {
    const soc = await createSociety();
    await Gate.updateMany({ societyId: soc.society._id }, { $set: { status: 'INACTIVE' } });
    expect((await ctx.api().post(V1 + '/auth/send-otp').send({ mobileNumber: soc.mobile.slice(3) })).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
  });
});

describe('cross-society authorization', () => {
  test('an on-duty guard cannot act on another society, and duty status only ever describes the caller', async () => {
    const a = await createSociety();
    const b = await createSociety();
    const session = await login(ctx.api, a.mobile);
    const theirs = await login(ctx.api, b.mobile);
    const visitor = await ctx.api().post(V1 + '/visitors').set(theirs.auth).send(visitorBody(String(b.flats[0]!._id)));
    expect(visitor.status).toBe(201);
    expect((await ctx.api().post(V1 + `/visitors/${visitor.body.data.id}/check-in`).set(session.auth).send({})).status).toBe(404);
    expect((await ctx.api().post(V1 + '/visitors').set(session.auth).send(visitorBody(String(b.flats[0]!._id)))).status).toBe(404);
    const duty = (await ctx.api().get(V1 + '/duty-status?societyId=' + b.societyId).set(session.auth)).body.data;
    expect(duty.society.id).toBe(a.societyId);
  });
});
