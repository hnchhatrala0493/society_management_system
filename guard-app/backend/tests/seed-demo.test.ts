import { loadEnv } from '../src/config/env';
import { DomesticStaff, Flat, Gate, GuardShift, SecurityGuard, Society, SocietyMembership, User, Visitor, VisitorPass } from '../src/models/shared';
import { assertSafe, DEMO_NUMBERS, resetDemo, seedGreenValley, seedSilverOak } from '../src/scripts/seed-demo';
import { OTP, setupApp, teardown } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);

async function counts() {
  return { societies: await Society.countDocuments(), flats: await Flat.countDocuments(), users: await User.countDocuments(), visitors: await Visitor.countDocuments(),
    shifts: await GuardShift.countDocuments(), passes: await VisitorPass.countDocuments(), staff: await DomesticStaff.countDocuments() };
}

describe('Demo seed', () => {
  test('refuses production and databases not named for demos', () => {
    expect(() => assertSafe({ ...ctx.env, NODE_ENV: 'production' } as ReturnType<typeof loadEnv>)).toThrow(/production/);
    expect(() => assertSafe({ ...ctx.env, MONGODB_DB_NAME: 'myegate' })).toThrow(/demo/);
    expect(() => assertSafe({ ...ctx.env, MONGODB_DB_NAME: 'myegate_demo' })).not.toThrow();
  });

  test('creates the documented structure and is idempotent', async () => {
    const now = Date.now();
    const { societyId, expected } = await seedGreenValley(now);
    await seedSilverOak(now);
    const first = await counts();
    expect(await Flat.countDocuments({ societyId })).toBe(60);
    expect((await Gate.find({ societyId }).lean()).map(gate => gate.name).sort()).toEqual(['Main Gate', 'Service Gate']);
    expect(await SocietyMembership.countDocuments({ societyId, status: 'APPROVED' })).toBe(40);
    expect(await SocietyMembership.countDocuments({ societyId, status: 'PENDING' })).toBe(4);
    expect(await SecurityGuard.countDocuments({ societyId, status: 'ACTIVE' })).toBe(4);
    expect(new Set((await Visitor.find({ societyId }).lean()).map(row => row.status))).toEqual(new Set(['PENDING', 'APPROVED', 'REJECTED', 'CHECKED_IN', 'CHECKED_OUT']));
    expect(expected).toHaveLength(3);
    await seedGreenValley(now + 60_000);
    await seedSilverOak(now + 60_000);
    expect(await counts()).toEqual(first);
  });

  test('a seeded guard on the current shift can sign in and work the demo data', async () => {
    const istHour = new Date(Date.now() + 330 * 60_000).getUTCHours();
    const mobile = istHour >= 6 && istHour < 18 ? DEMO_NUMBERS.guards.mainDay : DEMO_NUMBERS.guards.mainNight;
    const send = await ctx.api().post('/api/v1/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: mobile.slice(3) });
    const verify = await ctx.api().post('/api/v1/guard/auth/verify-otp').send({ challengeId: send.body.data.challengeId, otp: OTP,
      device: { deviceId: 'demo-seed-device', platform: 'android', appVersion: '1.0.0' } });
    expect(verify.status).toBe(200);
    const auth = { Authorization: 'Bearer ' + verify.body.data.accessToken };
    const summary = (await ctx.api().get('/api/v1/guard/dashboard/summary').set(auth)).body.data;
    expect(summary.pendingApprovals).toBeGreaterThanOrEqual(3);
    const units = (await ctx.api().get('/api/v1/guard/units/search?q=C-504').set(auth)).body.data.items;
    expect(units[0].label).toBe('C-504');
    const pending = (await ctx.api().get('/api/v1/guard/approvals/pending').set(auth)).body.data.items;
    expect(pending.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(pending)).toContain('Rahul Verma');
    // Silver Oak's pending visitor is never visible to a Green Valley guard.
    expect(JSON.stringify(pending)).not.toContain('Isolation Test Visitor');
    // Inactive guard is refused.
    const inactive = await ctx.api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: DEMO_NUMBERS.guards.inactive.slice(3) });
    expect(inactive.status).toBe(403);
    expect(inactive.body.error.code).toBe('GUARD_NOT_AUTHORIZED');
  });

  test('reset removes only demo societies and their synthetic users', async () => {
    const outsider = await Society.create({ name: 'Real Society', societyCode: 'REAL01', status: 'ACTIVE' });
    const result = await resetDemo();
    expect(result.societies).toBe(2);
    expect(await Society.countDocuments({ societyCode: { $in: ['DEMOGVR', 'DEMOSOH'] } })).toBe(0);
    expect(await Flat.countDocuments()).toBe(0);
    expect(await User.countDocuments({ mobileNumber: /^\+9190000/ })).toBe(0);
    expect(await Society.exists({ _id: outsider._id })).toBeTruthy();
  });
});
