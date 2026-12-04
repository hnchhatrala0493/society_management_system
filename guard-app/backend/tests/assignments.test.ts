import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { createServices } from '../src/services';
import { Gate, GuardAssignment, GuardShift, SocietySettings } from '../src/models/shared';
import { migrateGuardAssignments } from '../src/scripts/migrate-guard-assignments';
import { isGraceRoute } from '../src/services/duty-policy';
import { createGuard, createSociety, login, setupApp, teardown, visitorBody } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);
// Many sign-ins from one test client: keep the per-IP OTP limit out of the way (it is tested in auth.test.ts).
beforeEach(async () => { await mongoose.connection.collection('guardratelimits').deleteMany({}); });

const HOUR = 3_600_000;
const MIN = 60_000;
const V1 = '/api/v1/guard';
type Soc = Awaited<ReturnType<typeof createSociety>>;
const shift = (soc: Soc, guardId: Types.ObjectId, from: number, to: number, extra: Record<string, unknown> = {}) =>
  GuardShift.create({ societyId: soc.society._id, guardId, gateId: soc.gate._id, status: 'SCHEDULED', name: 'Test',
    startsAt: new Date(Date.now() + from), endsAt: new Date(Date.now() + to), ...extra });
const sendOtp = (mobile: string) => ctx.api().post(V1 + '/auth/send-otp').send({ mobileNumber: mobile.slice(3) });
const duty = async (auth: { Authorization: string }) => (await ctx.api().get(V1 + '/duty-status').set(auth).expect(200)).body.data;
const createVisitor = (soc: Soc, auth: { Authorization: string }) => ctx.api().post(V1 + '/visitors').set(auth).send(visitorBody(String(soc.flats[0]!._id)));
const incident = (auth: { Authorization: string }) => ctx.api().post(V1 + '/incidents').set(auth)
  .send({ clientRequestId: randomUUID(), category: 'Safety', description: 'Gate light not working', priority: 'LOW', location: 'Main Gate' });

describe('independent guard assignments decide who may sign in', () => {
  test('a valid assignment without any shift signs in; the society merely having a gate is not enough', async () => {
    const soc = await createSociety();
    const assigned = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    expect((await sendOtp(assigned.mobile)).status).toBe(200);
    const unassigned = await createGuard(soc.society._id, soc.gate._id, { shift: false, assignment: false });
    expect((await sendOtp(unassigned.mobile)).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
  });

  test('expired, future, suspended and ended assignments, and assignments to inactive or foreign gates, are refused', async () => {
    const soc = await createSociety();
    const other = await createSociety();
    const cases = [
      { effectiveFrom: new Date(Date.now() - 10 * 24 * HOUR), effectiveUntil: new Date(Date.now() - HOUR) },
      { effectiveFrom: new Date(Date.now() + 24 * HOUR) },
      { status: 'SUSPENDED' as const }, { status: 'ENDED' as const },
      { gateIds: [other.gate._id] },
    ];
    for (const assignment of cases) {
      const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false, assignment });
      expect([assignment, (await sendOtp(guard.mobile)).body.error?.code]).toEqual([assignment, 'GUARD_NOT_AUTHORIZED']);
    }
    const closed = await createGuard(soc.society._id, soc.gate._id, { shift: false, assignment: { gateIds: [soc.otherGate._id] } });
    await Gate.updateOne({ _id: soc.otherGate._id }, { $set: { status: 'INACTIVE' } });
    expect((await sendOtp(closed.mobile)).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
  });

  test('an assignment ending during a session: gate operations stop with GUARD_ASSIGNMENT_REQUIRED', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    expect((await createVisitor(soc, session.auth)).status).toBe(201);
    await GuardAssignment.updateOne({ _id: soc.assignment!._id }, { $set: { status: 'ENDED', effectiveUntil: new Date() } });
    const refused = await createVisitor(soc, session.auth);
    expect([refused.status, refused.body.error.code]).toEqual([403, 'GUARD_ASSIGNMENT_REQUIRED']);
    expect(await duty(session.auth)).toMatchObject({ onDuty: false, dutyStatus: 'ASSIGNMENT_REQUIRED', allowedOperations: [], authorizedGates: [] });
  });

  test('a shift at a gate the assignment does not authorize is not a duty period', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false, assignment: { gateIds: [soc.gate._id] } });
    await shift(soc, guard.guard._id, -HOUR, 4 * HOUR, { gateId: soc.otherGate._id });
    const session = await login(ctx.api, guard.mobile);
    expect(session.nextAction).toBe('NO_ACTIVE_SHIFT');
    expect((await createVisitor(soc, session.auth)).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    const status = await duty(session.auth);
    expect(status).toMatchObject({ onDuty: false, currentShift: null, authorizedGates: [{ id: String(soc.gate._id), name: 'Main Gate', primary: true }] });
  });

  test('duty status describes the caller only: profile, authorized gates, primary gate, allowed operations', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    const status = await duty(session.auth);
    expect(status).toMatchObject({
      onDuty: true, dutyStatus: 'ON_DUTY', offDutyMessage: null, timezone: 'Asia/Kolkata',
      profile: { guardId: String(soc.guard._id), fullName: soc.guardUser.fullName, agencyName: 'Shield Security' },
      primaryGate: { id: String(soc.gate._id), name: 'Main Gate' }, attendance: { required: false, checkedIn: false, state: 'NOT_STARTED' },
    });
    expect(status.profile.mobileNumber).toMatch(/^\+91\*{6}\d{4}$/);
    expect(status.authorizedGates.map((gate: { name: string }) => gate.name).sort()).toEqual(['Back Gate', 'Main Gate']);
    expect(status.allowedOperations).toEqual(expect.arrayContaining(['VISITOR_ENTRY', 'VISITOR_EXIT', 'RESIDENT_APPROVAL', 'QR_PASS', 'DELIVERY', 'DAILY_HELP', 'HANDOVER', 'ESCALATION']));
    expect(status.allowedOperations).toContain('VEHICLE'); // modules are enabled unless the society sets them to false
    expect(Date.parse(status.nextStatusChangeAt)).toBe(Date.parse(soc.shift!.endsAt.toISOString()));
  });
});

describe('attendance policy', () => {
  test('with check-in required, a started shift does not grant gate operations until the guard checks in', async () => {
    const soc = await createSociety();
    await SocietySettings.create({ societyId: soc.society._id, guardAttendanceRequired: true });
    const session = await login(ctx.api, soc.mobile);
    expect(await duty(session.auth)).toMatchObject({ onDuty: false, dutyStatus: 'ATTENDANCE_REQUIRED', attendance: { required: true, checkedIn: false },
      allowedOperations: ['ATTENDANCE', 'HANDOVER', 'ESCALATION'] });
    const refused = await createVisitor(soc, session.auth);
    expect([refused.status, refused.body.error.code]).toEqual([403, 'ATTENDANCE_REQUIRED']);
    expect((await incident(session.auth)).status).toBe(201); // escalation needs no check-in
    expect((await ctx.api().post(V1 + '/shifts/start').set(session.auth).send({})).status).toBe(201);
    expect(await duty(session.auth)).toMatchObject({ onDuty: true, dutyStatus: 'ON_DUTY', attendance: { checkedIn: true, state: 'ON_DUTY' } });
    expect((await createVisitor(soc, session.auth)).status).toBe(201);
    // Checking out ends gate operations again.
    expect((await ctx.api().post(V1 + '/shifts/end').set(session.auth).send({})).status).toBe(200);
    expect((await createVisitor(soc, session.auth)).status).toBe(403);
  });

  test('without the policy (default), a started shift grants gate operations; disabled modules are not offered', async () => {
    const soc = await createSociety({ modules: { visitors: true, parking: false } });
    const session = await login(ctx.api, soc.mobile);
    expect((await duty(session.auth)).allowedOperations).not.toContain('VEHICLE');
    expect((await createVisitor(soc, session.auth)).status).toBe(201);
  });
});

describe('grace period: handover and escalation only', () => {
  test('before the shift starts (inside the grace window): check-in and escalation allowed, visitor entry refused', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    await shift(soc, guard.guard._id, 10 * MIN, 8 * HOUR);
    const session = await login(ctx.api, guard.mobile);
    expect(await duty(session.auth)).toMatchObject({ onDuty: false, dutyStatus: 'SHIFT_NOT_STARTED', allowedOperations: ['ATTENDANCE', 'HANDOVER', 'ESCALATION'] });
    expect((await createVisitor(soc, session.auth)).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    expect((await ctx.api().post(V1 + '/passes/verify-code').set(session.auth).send({ code: '123456' })).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    expect((await incident(session.auth)).status).toBe(201);
    expect((await ctx.api().post(V1 + '/shifts/start').set(session.auth).send({})).status).toBe(201);
    // Checked in early, still no ordinary gate operations before the shift starts.
    expect((await createVisitor(soc, session.auth)).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
  });

  test('after the shift ends (inside the grace window): handover allowed, visitor entry refused', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    await GuardShift.updateOne({ _id: soc.shift!._id }, { $set: { startsAt: new Date(Date.now() - 8 * HOUR), endsAt: new Date(Date.now() - 5 * MIN) } });
    const status = await duty(session.auth);
    expect(status).toMatchObject({ onDuty: false, dutyStatus: 'SHIFT_ENDED', allowedOperations: ['ATTENDANCE', 'HANDOVER', 'ESCALATION'] });
    expect(Math.abs(Date.parse(status.nextStatusChangeAt) - (Date.now() - 5 * MIN + ctx.env.SHIFT_GRACE_MINUTES * MIN))).toBeLessThan(30_000);
    expect((await createVisitor(soc, session.auth)).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    const handover = await ctx.api().post(V1 + '/shifts/handover').set(session.auth).send({ notes: 'All quiet. Two parcels pending.', keysHandedOver: true });
    expect(handover.status).toBe(201);
  });

  test('outside the grace window nothing is allowed', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    await GuardShift.updateOne({ _id: soc.shift!._id }, { $set: { startsAt: new Date(Date.now() - 9 * HOUR), endsAt: new Date(Date.now() - 2 * HOUR) } });
    expect((await incident(session.auth)).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    expect((await ctx.api().post(V1 + '/shifts/handover').set(session.auth).send({ notes: 'Late note' })).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
  });

  test('the grace route list is explicit', () => {
    for (const path of ['/shifts/start', '/shifts/end', '/shifts/handover', '/shifts/handover/:id/acknowledge', '/incidents', '/incidents/:id/comments',
      '/emergency/contacts', '/approvals/:id/escalate']) expect([path, isGraceRoute(path)]).toEqual([path, true]);
    for (const path of ['/visitors', '/visitors/:id/check-in', '/passes/verify-code', '/deliveries', '/vehicles/entry', '/daily-help/:id/check-in', '/sync/batch', '/uploads',
      '/dashboard']) expect([path, isGraceRoute(path)]).toEqual([path, false]);
  });
});

describe('shift lifecycle', () => {
  test('an overnight shift that crosses midnight is one duty period', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    // 22:00 yesterday to 08:00 today (IST) shape: started 6 hours ago, ends in 4 hours, 10 hours long.
    await shift(soc, guard.guard._id, -6 * HOUR, 4 * HOUR, { shiftType: 'OVERNIGHT', assignmentId: guard.assignment!._id });
    const session = await login(ctx.api, guard.mobile);
    expect(await duty(session.auth)).toMatchObject({ onDuty: true, dutyStatus: 'ON_DUTY', currentShift: { shiftType: 'OVERNIGHT' } });
    expect((await createVisitor(soc, session.auth)).status).toBe(201);
  });

  test('a cancelled shift ends duty immediately; the next status change follows the server schedule', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    const next = await shift(soc, soc.guard._id, 24 * HOUR + 2 * HOUR, 24 * HOUR + 10 * HOUR);
    await GuardShift.updateOne({ _id: soc.shift!._id }, { $set: { status: 'CANCELLED', cancelReason: 'Society event' } });
    const status = await duty(session.auth);
    expect(status).toMatchObject({ onDuty: false, dutyStatus: 'OFF_DUTY', nextShift: { shiftId: String(next._id) } });
    expect((await createVisitor(soc, session.auth)).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    // The next change is the next shift's grace window or the society's midnight, whichever comes first.
    expect(Date.parse(status.nextStatusChangeAt)).toBeLessThanOrEqual(next.startsAt.getTime() - ctx.env.SHIFT_GRACE_MINUTES * MIN);
  });

  test('automatic transitions: the same session goes ON_DUTY → SHIFT_ENDED → SHIFT_NOT_STARTED → ON_DUTY as server time passes', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    expect((await duty(session.auth)).dutyStatus).toBe('ON_DUTY');
    await GuardShift.updateOne({ _id: soc.shift!._id }, { $set: { endsAt: new Date(Date.now() - MIN) } });
    expect((await duty(session.auth)).dutyStatus).toBe('SHIFT_ENDED');
    const later = await shift(soc, soc.guard._id, 5 * MIN, 6 * HOUR);
    expect((await duty(session.auth)).dutyStatus).toBe('SHIFT_ENDED'); // still in the previous shift's handover window
    await GuardShift.updateOne({ _id: soc.shift!._id }, { $set: { endsAt: new Date(Date.now() - 2 * HOUR), startsAt: new Date(Date.now() - 10 * HOUR) } });
    expect((await duty(session.auth)).dutyStatus).toBe('SHIFT_NOT_STARTED');
    await GuardShift.updateOne({ _id: later._id }, { $set: { startsAt: new Date(Date.now() - MIN) } });
    expect((await duty(session.auth)).dutyStatus).toBe('ON_DUTY');
  });

  test('no shift at all: NO_SHIFT_SCHEDULED', async () => {
    const soc = await createSociety();
    const guard = await createGuard(soc.society._id, soc.gate._id, { shift: false });
    const session = await login(ctx.api, guard.mobile);
    expect(await duty(session.auth)).toMatchObject({ dutyStatus: 'NO_SHIFT_SCHEDULED', nextStatusChangeAt: null, offDutyMessage: expect.stringContaining('No shift') });
  });
});

describe('legacy data (before assignments existed)', () => {
  test('a guard without any assignment document is authorized for the gates of its own shifts', async () => {
    const soc = await createSociety();
    const legacy = await createGuard(soc.society._id, soc.gate._id, { assignment: false });
    const session = await login(ctx.api, legacy.mobile);
    expect(session.nextAction).toBe('DASHBOARD');
    expect(await duty(session.auth)).toMatchObject({ dutyStatus: 'ON_DUTY', assignment: { legacy: true, items: [] } });
  });

  test('with LEGACY_SHIFT_ASSIGNMENTS=0 only explicit assignments count', async () => {
    const strict = await setupStrict();
    const soc = await createSociety();
    const legacy = await createGuard(soc.society._id, soc.gate._id, { assignment: false });
    expect((await strict().post(V1 + '/auth/send-otp').send({ mobileNumber: legacy.mobile.slice(3) })).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    expect((await strict().post(V1 + '/auth/send-otp').send({ mobileNumber: soc.mobile.slice(3) })).status).toBe(200);
  });

  test('the migration backfills assignments from shifts: dry run writes nothing, apply is idempotent, nothing is deleted', async () => {
    const soc = await createSociety();
    const legacy = await createGuard(soc.society._id, soc.gate._id, { assignment: false });
    await shift(soc, legacy.guard._id, 24 * HOUR, 30 * HOUR, { gateId: soc.otherGate._id });
    await shift(soc, legacy.guard._id, 48 * HOUR, 54 * HOUR, { gateId: soc.otherGate._id, status: 'CANCELLED' });
    const idle = await createGuard(soc.society._id, soc.gate._id, { assignment: false, shift: false });
    const shiftsBefore = await GuardShift.countDocuments();

    const dry = await migrateGuardAssignments({ apply: false });
    expect(dry.withoutShifts).toContain(String(idle.guard._id));
    expect(await GuardAssignment.exists({ guardId: legacy.guard._id })).toBeNull();

    await migrateGuardAssignments({ apply: true });
    const created = await GuardAssignment.find({ guardId: legacy.guard._id }).lean();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ source: 'MIGRATION', status: 'ACTIVE', assignmentType: 'PERMANENT' });
    expect(created[0]!.authorizedGateIds.map(String).sort()).toEqual([String(soc.gate._id), String(soc.otherGate._id)].sort());
    expect(String(created[0]!.primaryGateId)).toBe(String(soc.gate._id)); // ties resolve deterministically; Main Gate has the first shift id
    expect((await GuardShift.find({ guardId: legacy.guard._id }).lean()).every(row => String(row.assignmentId) === String(created[0]!._id))).toBe(true);
    expect(await GuardAssignment.exists({ guardId: idle.guard._id })).toBeNull();

    await migrateGuardAssignments({ apply: true });
    expect(await GuardAssignment.countDocuments({ guardId: legacy.guard._id })).toBe(1);
    expect(await GuardShift.countDocuments()).toBe(shiftsBefore);
  });
});

async function setupStrict() {
  const env = loadEnv({ ...process.env, LEGACY_SHIFT_ASSIGNMENTS: '0' });
  const app = createApp(env, createServices(env, { otpCode: () => '123456' }), { connect: async () => undefined, ready: async () => true }, createLogger('silent'));
  return () => request(app);
}
