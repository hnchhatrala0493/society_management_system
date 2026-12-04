import jwt from 'jsonwebtoken';
import { OtpChallenge } from '../src/models/guard';
import { GuardShift, SecurityGuard, Session, User } from '../src/models/shared';
import { createGuard, createSociety, device, login, OTP, residentToken, setupApp, teardown, uniqueMobile } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);

const send = (mobile: string) => ctx.api().post('/api/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: mobile.slice(3) });

describe('OTP authentication', () => {
  test('a registered active guard signs in with OTP and gets a guard session', async () => {
    const society = await createSociety();
    const sent = await send(society.mobile);
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ success: true, data: { challengeId: expect.any(String), expiresIn: 300, maskedMobileNumber: expect.stringMatching(/^\+91\*+\d{4}$/) } });
    expect(sent.body.data.devOtp).toBeUndefined();
    const stored = await OtpChallenge.findById(sent.body.data.challengeId).select('+codeHash').lean();
    expect(stored?.codeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(OTP);

    const verified = await ctx.api().post('/api/guard/auth/verify-otp').send({ challengeId: sent.body.data.challengeId, otp: OTP, device: device() });
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ accessToken: expect.any(String), refreshToken: expect.any(String), nextAction: 'DASHBOARD',
      guard: { roles: ['SECURITY_GUARD'] }, assignment: { gateId: String(society.gate._id), societyId: society.societyId } });
    const session = await Session.findById(verified.body.data.sessionId).lean();
    expect(session).toMatchObject({ channel: 'guard', activeGuardShiftId: society.shift!._id });

    const me = await ctx.api().get('/api/guard/auth/session').set('Authorization', 'Bearer ' + verified.body.data.accessToken);
    expect(me.status).toBe(200);
    expect(me.body.data.assignment.id).toBe(String(society.shift!._id));
  });

  test('rejects invalid mobile numbers and unknown fields', async () => {
    const invalid = await ctx.api().post('/api/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: '12345' });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    const extra = await ctx.api().post('/api/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: '9876543210', role: 'ADMIN' });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('unregistered numbers, residents and deactivated guards cannot sign in', async () => {
    expect((await send(uniqueMobile())).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    const society = await createSociety();
    expect((await send(society.residents[0]!.mobileNumber)).status).toBe(403);
    const inactive = await createGuard(society.society._id, society.gate._id, { status: 'INACTIVE' });
    expect((await send(inactive.mobile)).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
    const suspended = await createGuard(society.society._id, society.gate._id);
    await User.updateOne({ _id: suspended.guardUser._id }, { $set: { status: 'suspended' } });
    expect((await send(suspended.mobile)).status).toBe(403);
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

  test('a guard without a current shift is authenticated but cannot operate a gate', async () => {
    const society = await createSociety();
    const offShift = await createGuard(society.society._id, society.gate._id, { shift: false });
    const session = await login(ctx.api, offShift.mobile);
    expect(session.nextAction).toBe('NO_ACTIVE_SHIFT');
    expect((await ctx.api().get('/api/guard/profile').set(session.auth)).status).toBe(200);
    const dashboard = await ctx.api().get('/api/guard/dashboard').set(session.auth);
    expect(dashboard.status).toBe(403);
    expect(dashboard.body.error.code).toBe('GUARD_ASSIGNMENT_REQUIRED');
  });

  test('a guard cannot select another guard\'s shift or a gate without a shift', async () => {
    const a = await createSociety();
    const b = await createSociety();
    const session = await login(ctx.api, a.mobile);
    expect((await ctx.api().post('/api/guard/select-assignment').set(session.auth).send({ shiftId: String(b.shift!._id) })).body.error.code).toBe('GUARD_ASSIGNMENT_REQUIRED');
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
