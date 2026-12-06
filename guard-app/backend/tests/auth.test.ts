import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { OtpChallenge } from '../src/models/guard';
import request from 'supertest';
import { createApp } from '../src/app';
import { createLogger } from '../src/config/logger';
import { Gate, GuardShift, SecurityGuard, Session, Society, User } from '../src/models/shared';
import { createServices } from '../src/services';
import { createGuard, createSociety, device, login, OTP, residentToken, setupApp, teardown, uniqueMobile } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);
// This file sends many OTPs from one test IP; each test starts with fresh rate-limit windows (limits themselves are tested below).
beforeEach(async () => { await mongoose.connection.collection('guardratelimits').deleteMany({}); });

const send = (mobile: string) => ctx.api().post('/api/guard/auth/send-otp').send({ mobileNumber: mobile.slice(3) });
const verify = (challengeId: string, otp = OTP, extra: Record<string, unknown> = {}) =>
  ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId, otp, device: device(), ...extra });
const NOT_AUTHORIZED = 'GUARD_NOT_AUTHORIZED';

describe('OTP authentication', () => {
  test('a registered active guard signs in with OTP and gets a guard session', async () => {
    const society = await createSociety();
    const sent = await send(society.mobile);
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ success: true, data: { challengeId: expect.any(String), expiresIn: 300, maskedMobileNumber: expect.stringMatching(/^\+91\*+\d{4}$/) } });
    expect(sent.body.message).toBe('OTP sent successfully');
    expect(Object.keys(sent.body.data).sort()).toEqual(['challengeId', 'expiresIn', 'maskedMobileNumber', 'resendAfter']);
    expect(sent.body.data.resendAfter).toBe(30);
    const stored = await OtpChallenge.findById(sent.body.data.challengeId).select('+codeHash').lean();
    expect(stored?.codeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(OTP);

    const verified = await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId: sent.body.data.challengeId, otp: OTP, device: device() });
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ accessToken: expect.any(String), refreshToken: expect.any(String), nextAction: 'DASHBOARD',
      guard: { roles: ['SECURITY_GUARD'] }, assignment: { gateId: String(society.gate._id), societyId: society.societyId } });
    expect(verified.body.message).toBe('Login successful');
    expect(verified.body.data.guard).toEqual({ id: String(society.guard._id), userId: String(society.guardUser._id), fullName: society.guardUser.fullName,
      mobileNumber: expect.stringMatching(/^\+91\*+\d{4}$/), username: null, employeeCode: null, role: 'SECURITY_GUARD', roles: ['SECURITY_GUARD'], status: 'ACTIVE',
      society: { id: society.societyId, name: society.society.name }, gate: { id: String(society.gate._id), name: 'Main Gate' } });
    const session = await Session.findById(verified.body.data.sessionId).lean();
    expect(session).toMatchObject({ channel: 'guard', activeGuardShiftId: society.shift!._id });

    const me = await ctx.api().get('/api/guard/auth/session').set('Authorization', 'Bearer ' + verified.body.data.accessToken);
    expect(me.status).toBe(200);
    expect(me.body.data.assignment.id).toBe(String(society.shift!._id));
  });

  test('accepts only 10-digit Indian numbers; rejects other country codes and unknown fields', async () => {
    for (const mobileNumber of ['12345', '98765432100', '5876543210', '98765-4321', '+919876543210', '']) {
      const invalid = await ctx.api().post('/api/guard/auth/send-otp').send({ mobileNumber });
      expect(invalid.status).toBe(400);
      expect(invalid.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    }
    expect((await ctx.api().post('/api/guard/auth/send-otp').send({ countryCode: '+1', mobileNumber: '9876543210' })).status).toBe(400);
    const extra = await ctx.api().post('/api/guard/auth/send-otp').send({ mobileNumber: '9876543210', role: 'ADMIN' });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');
    // Older app builds that still send +91 keep working.
    expect((await ctx.api().post('/api/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: uniqueMobile().slice(3) })).status).toBe(403);
  });

  test('send-otp refuses unknown numbers, residents, inactive or suspended guards, closed societies and societies without a gate, with one generic error', async () => {
    const sent: string[] = [];
    const services = createServices(ctx.env, { otpCode: () => OTP, otpProvider: { name: 'recording', send: async (mobile: string) => { sent.push(mobile); } } });
    const app = createApp(ctx.env, services, { connect: async () => undefined, ready: async () => true }, createLogger('silent'));
    const society = await createSociety();
    const inactive = await createGuard(society.society._id, society.gate._id, { status: 'INACTIVE' });
    const suspended = await createGuard(society.society._id, society.gate._id);
    await User.updateOne({ _id: suspended.guardUser._id }, { $set: { status: 'suspended' } });
    const closed = await createSociety();
    await Society.updateOne({ _id: closed.society._id }, { $set: { status: 'SUSPENDED' } });
    const gateless = await createSociety();
    await Gate.updateMany({ societyId: gateless.society._id }, { $set: { status: 'INACTIVE' } });
    const refused = [uniqueMobile(), society.residents[0]!.mobileNumber, inactive.mobile, suspended.mobile, closed.mobile, gateless.mobile];
    const messages: string[] = [];
    for (const mobile of refused) {
      const response = await request(app).post('/api/v1/guard/auth/send-otp').send({ mobileNumber: mobile.slice(3) });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe(NOT_AUTHORIZED);
      expect(response.body.data).toBeUndefined();
      messages.push(response.body.message);
    }
    // Same message for every reason: the response does not say which check failed.
    expect(new Set(messages).size).toBe(1);
    expect(sent).toEqual([]);
    expect(await OtpChallenge.countDocuments({ mobileNumber: { $in: refused } })).toBe(0);
    const ok = await request(app).post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) });
    expect(ok.status).toBe(200);
    expect(sent).toEqual([society.mobile]);
  });

  test('after a correct OTP, changes since the send are caught: deactivated, suspended, society closed, gates removed', async () => {
    const cases: [string, (g: Awaited<ReturnType<typeof createSociety>>) => Promise<unknown>][] = [
      ['GUARD_INACTIVE', g => SecurityGuard.updateOne({ _id: g.guard._id }, { $set: { status: 'INACTIVE' } })],
      ['ACCOUNT_SUSPENDED', g => User.updateOne({ _id: g.guardUser._id }, { $set: { status: 'suspended' } })],
      ['SOCIETY_UNAVAILABLE', g => Society.updateOne({ _id: g.society._id }, { $set: { status: 'SUSPENDED' } })],
      ['GUARD_ASSIGNMENT_REQUIRED', g => Gate.updateMany({ societyId: g.society._id }, { $set: { status: 'INACTIVE' } })],
    ];
    for (const [code, change] of cases) {
      const society = await createSociety();
      const sent = await send(society.mobile);
      expect(sent.status).toBe(200);
      await change(society);
      const attempt = await verify(sent.body.data.challengeId);
      expect(attempt.status).toBe(403);
      expect(attempt.body.error.code).toBe(code);
      expect(await Session.countDocuments({ userId: society.guardUser._id })).toBe(0);
    }
  });

  test('verify cross-checks the mobile number and works without a device for API clients', async () => {
    const society = await createSociety();
    const { challengeId } = (await send(society.mobile)).body.data;
    const mismatch = await ctx.api().post('/api/v1/guard/auth/verify-otp').send({ challengeId, otp: OTP, mobileNumber: uniqueMobile().slice(3) });
    expect(mismatch.body.error).toMatchObject({ code: 'INVALID_OTP', details: [{ remaining: 4 }] });
    const ok = await ctx.api().post('/api/v1/guard/auth/verify-otp').send({ mobileNumber: society.mobile.slice(3), challengeId, otp: OTP });
    expect(ok.status).toBe(200);
    expect(ok.body.data.guard.gate).toEqual({ id: String(society.gate._id), name: 'Main Gate' });
    const duplicate = await ctx.api().post('/api/v1/guard/auth/verify-otp').send({ mobileNumber: society.mobile.slice(3), challengeId, otp: OTP });
    expect(duplicate.body.error.code).toBe('INVALID_OTP');
    const me = await ctx.api().get('/api/v1/guard/auth/me').set('Authorization', 'Bearer ' + ok.body.data.accessToken);
    expect(me.status).toBe(200);
  });

  test('resend is refused once the guard is no longer eligible', async () => {
    const society = await createSociety();
    const { challengeId } = (await send(society.mobile)).body.data;
    await OtpChallenge.updateOne({ _id: challengeId }, { $set: { lastSentAt: new Date(Date.now() - 120_000) } });
    await SecurityGuard.updateOne({ _id: society.guard._id }, { $set: { status: 'INACTIVE' } });
    const resent = await ctx.api().post('/api/v1/guard/auth/resend-otp').send({ challengeId });
    expect(resent.status).toBe(403);
    expect(resent.body.error.code).toBe(NOT_AUTHORIZED);
  });

  test('wrong OTP is rejected and attempts are limited', async () => {
    const society = await createSociety();
    const { challengeId } = (await send(society.mobile)).body.data;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId, otp: '000000', device: device() });
      expect(response.status).toBe(400);
      expect(response.body.error).toMatchObject({ code: 'INVALID_OTP', details: [{ remaining: 5 - attempt }] });
    }
    const locked = await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId, otp: OTP, device: device() });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
  });

  test('expired OTP and reused OTP are rejected', async () => {
    const society = await createSociety();
    const { challengeId } = (await send(society.mobile)).body.data;
    await OtpChallenge.updateOne({ _id: challengeId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId, otp: OTP, device: device() });
    expect(expired.body.error.code).toBe('OTP_EXPIRED');

    const other = await createSociety();
    const second = (await send(other.mobile)).body.data.challengeId;
    expect((await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId: second, otp: OTP, device: device() })).status).toBe(200);
    const replay = await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId: second, otp: OTP, device: device() });
    expect(replay.body.error.code).toBe('INVALID_OTP');
  });

  test('resend respects the cooldown', async () => {
    const society = await createSociety();
    const { challengeId } = (await send(society.mobile)).body.data;
    expect((await send(society.mobile)).body.error.code).toBe('OTP_COOLDOWN');
    expect((await ctx.api().post('/api/guard/auth/resend-otp').send({ challengeId })).body.error.code).toBe('OTP_COOLDOWN');
    await OtpChallenge.updateOne({ _id: challengeId }, { $set: { lastSentAt: new Date(Date.now() - 120_000) } });
    const resent = await ctx.api().post('/api/guard/auth/resend-otp').send({ challengeId });
    expect(resent.status).toBe(200);
    expect(resent.body.data.challengeId).toBe(challengeId);
  });
});

describe('tokens and sessions', () => {
  test('missing, malformed, forged and expired tokens are rejected', async () => {
    expect((await ctx.api().get('/api/guard/profile')).body.error.code).toBe('UNAUTHORIZED');
    expect((await ctx.api().get('/api/guard/profile').set('Authorization', 'Bearer not-a-token-at-all-xx')).status).toBe(401);
    const society = await createSociety();
    const session = await login(ctx.api, society.mobile);
    const claims = jwt.decode(session.accessToken) as { sub: string; sid: string; v: number };
    const forged = jwt.sign({ sub: claims.sub, sid: claims.sid, v: claims.v }, 'x'.repeat(40), { algorithm: 'HS256', issuer: 'myegate', audience: 'access' });
    expect((await ctx.api().get('/api/guard/profile').set('Authorization', 'Bearer ' + forged)).status).toBe(401);
    const expired = jwt.sign({ sub: claims.sub, sid: claims.sid, v: claims.v }, ctx.env.JWT_ACCESS_SECRET, { algorithm: 'HS256', issuer: 'myegate', audience: 'access', expiresIn: -10 });
    expect((await ctx.api().get('/api/guard/profile').set('Authorization', 'Bearer ' + expired)).body.error.code).toBe('TOKEN_EXPIRED');
    // A refresh token is not an access token.
    expect((await ctx.api().get('/api/guard/profile').set('Authorization', 'Bearer ' + session.refreshToken)).status).toBe(401);
  });

  test('refresh rotates tokens and reuse of an old refresh token revokes the session', async () => {
    const society = await createSociety();
    const session = await login(ctx.api, society.mobile);
    const rotated = await ctx.api().post('/api/guard/auth/refresh-token').send({ refreshToken: session.refreshToken });
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.refreshToken).not.toBe(session.refreshToken);
    const reuse = await ctx.api().post('/api/guard/auth/refresh-token').send({ refreshToken: session.refreshToken });
    expect(reuse.status).toBe(401);
    expect((await ctx.api().get('/api/guard/profile').set('Authorization', 'Bearer ' + rotated.body.data.accessToken)).status).toBe(401);
  });

  test('logout revokes the session', async () => {
    const society = await createSociety();
    const session = await login(ctx.api, society.mobile);
    expect((await ctx.api().post('/api/guard/auth/logout').set(session.auth)).status).toBe(200);
    expect((await ctx.api().get('/api/guard/profile').set(session.auth)).status).toBe(401);
    expect((await ctx.api().post('/api/guard/auth/refresh-token').send({ refreshToken: session.refreshToken })).status).toBe(401);
  });

  test('resident app tokens cannot call guard APIs', async () => {
    const society = await createSociety();
    const token = await residentToken(ctx.env, society.residents[0]!._id);
    expect((await ctx.api().get('/api/guard/profile').set('Authorization', 'Bearer ' + token)).status).toBe(401);
  });

  test('deactivating the guard immediately blocks API access and refresh', async () => {
    const society = await createSociety();
    const session = await login(ctx.api, society.mobile);
    await SecurityGuard.updateOne({ _id: society.guard._id }, { $set: { status: 'INACTIVE' } });
    expect((await ctx.api().get('/api/guard/profile').set(session.auth)).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    expect((await ctx.api().post('/api/guard/auth/refresh-token').send({ refreshToken: session.refreshToken })).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
  });
});

describe('profile and assignments', () => {
  test('guards can edit their name but not roles, status or assignments', async () => {
    const society = await createSociety();
    const session = await login(ctx.api, society.mobile);
    const profile = await ctx.api().get('/api/guard/profile').set(session.auth);
    expect(profile.body.data).toMatchObject({ guardId: String(society.guard._id), securityAgency: 'Shield Security', assignedGate: { name: 'Main Gate' },
      accountStatus: 'ACTIVE', languagePreference: 'en', roles: ['SECURITY_GUARD'] });
    expect((await ctx.api().patch('/api/guard/profile').set(session.auth).send({ fullName: 'Ramesh Patel' })).body.data.fullName).toBe('Ramesh Patel');
    for (const body of [{ roles: ['SOCIETY_ADMIN'] }, { societyId: society.societyId }, { status: 'ACTIVE' }]) {
      const response = await ctx.api().patch('/api/guard/profile').set(session.auth).send(body);
      expect(response.status).toBe(400);
    }
    const settings = await ctx.api().patch('/api/guard/settings').set(session.auth).send({ language: 'gu', notifications: { shiftReminders: false } });
    expect(settings.body.data).toMatchObject({ language: 'gu', notifications: { shiftReminders: false, visitorUpdates: true } });
  });

  test('a guard whose shift ends after sign-in keeps the session but cannot operate a gate', async () => {
    const society = await createSociety();
    const session = await login(ctx.api, society.mobile);
    await GuardShift.updateOne({ _id: society.shift!._id }, { $set: { startsAt: new Date(Date.now() - 9 * 3_600_000), endsAt: new Date(Date.now() - 3 * 3_600_000) } });
    expect((await ctx.api().get('/api/guard/profile').set(session.auth)).status).toBe(200);
    const dashboard = await ctx.api().get('/api/guard/dashboard').set(session.auth);
    expect(dashboard.status).toBe(403);
    expect(dashboard.body.error.code).toBe('GUARD_SHIFT_REQUIRED');
  });

  test('a guard cannot select another guard\'s shift or a gate without a shift', async () => {
    const a = await createSociety();
    const b = await createSociety();
    const session = await login(ctx.api, a.mobile);
    expect((await ctx.api().post('/api/guard/select-assignment').set(session.auth).send({ shiftId: String(b.shift!._id) })).body.error.code).toBe('GUARD_SHIFT_REQUIRED');
    expect((await ctx.api().post('/api/guard/select-assignment').set(session.auth).send({ societyId: a.societyId, gateId: String(a.otherGate._id) })).status).toBe(403);
    expect((await ctx.api().get(`/api/guard/societies/${b.societyId}/gates`).set(session.auth)).status).toBe(404);
    const societies = await ctx.api().get('/api/guard/societies').set(session.auth);
    expect(societies.body.data.items.map((row: { id: string }) => row.id)).toEqual([a.societyId]);
  });

  test('a guard with two current shifts must choose one', async () => {
    const society = await createSociety();
    await GuardShift.create({ societyId: society.society._id, guardId: society.guard._id, gateId: society.otherGate._id, status: 'SCHEDULED',
      startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3_600_000) });
    const session = await login(ctx.api, society.mobile);
    expect(session.nextAction).toBe('SELECT_ASSIGNMENT');
    expect((await ctx.api().get('/api/guard/dashboard').set(session.auth)).body.error.code).toBe('SELECT_ASSIGNMENT');
    const selected = await ctx.api().post('/api/guard/select-assignment').set(session.auth).send({ societyId: society.societyId, gateId: String(society.otherGate._id) });
    expect(selected.body.data.gateName).toBe('Back Gate');
    expect((await ctx.api().get('/api/guard/current-assignment').set(session.auth)).body.data.gateId).toBe(String(society.otherGate._id));
  });
});
