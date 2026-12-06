import { readFileSync } from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { generateOneTimeCode, digestOneTimeCode, hashPassword } from '../src/credentials/core';
import { OtpChallenge } from '../src/models/guard';
import { createServices } from '../src/services';
import { CredentialCode, DeviceCredential } from '../src/credentials/models';
import { SecurityGuard, Session, User } from '../src/models/shared';
import { createSociety, device, OTP, setupApp, teardown, uniqueMobile } from './helpers';

// Fictional values for an isolated test database only.
const PASSWORD = 'Gatehouse-river-maple-53';
const NEW_PASSWORD = 'Lantern-orchard-quiet-71';
const MPIN = '470913';
const OTHER_MPIN = '582047';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp({ AUTH_MPIN_ENABLED: 'true', MPIN_PEPPER_SECRET: 'g'.repeat(40) }); });
afterAll(teardown);
beforeEach(async () => { await mongoose.connection.collection('guardratelimits').deleteMany({}); });

const api = () => ctx.api();
const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
const national = (mobile: string) => mobile.slice(3);
async function otpLogin(mobile: string, dev = device()) {
  const sent = await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: national(mobile) });
  expect(sent.status).toBe(200);
  return api().post('/api/v1/guard/auth/verify-otp').send({ challengeId: sent.body.data.challengeId, otp: OTP, device: dev });
}
const noSecrets = (body: unknown) => {
  const text = JSON.stringify(body);
  for (const word of ['passwordHash', 'mpinHash', 'secretDigest', 'codeDigest', PASSWORD, NEW_PASSWORD, MPIN, OTHER_MPIN]) expect(text).not.toContain(word);
};

describe('Guard credential sign-in', () => {
  test('the credential core and models are byte-identical copies of the Resident API files', () => {
    for (const file of ['core.ts', 'models.ts']) {
      const guard = readFileSync(path.join(__dirname, '../src/credentials', file), 'utf8');
      const resident = readFileSync(path.join(__dirname, '../../../backend/src/credentials', file), 'utf8');
      expect(guard).toBe(resident);
    }
  });

  test('first password after OTP; then OTP sign-in is refused and password sign-in opens the dashboard', async () => {
    const society = await createSociety();
    const first = await otpLogin(society.mobile);
    expect(first.status).toBe(200);
    expect(first.body.data.credentials).toEqual({ passwordConfigured: false, username: null, enabledLoginMethods: [], setupRequired: true });
    const weak = await api().post('/api/v1/guard/auth/password/setup').set(bearer(first.body.data.accessToken))
      .send({ password: 'password1234567', confirmation: 'password1234567' });
    expect(weak.status).toBe(400);
    expect(weak.body.error).toMatchObject({ code: 'WEAK_CREDENTIAL', details: [{ path: 'password' }] });
    const username = 'guard.' + national(society.mobile).slice(-4);
    const setup = await api().post('/api/v1/guard/auth/password/setup').set(bearer(first.body.data.accessToken))
      .send({ username, password: PASSWORD, confirmation: PASSWORD });
    expect(setup.status).toBe(200);
    expect(setup.body.data.enabledLoginMethods.sort()).toEqual(['MOBILE_PASSWORD', 'USERNAME_PASSWORD']);
    noSecrets(setup.body);

    await OtpChallenge.deleteMany({ mobileNumber: society.mobile }); // resend cooldown from the first sign-in
    expect((await otpLogin(society.mobile)).body.error.code).toBe('USE_CREDENTIALS');

    const login = await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: PASSWORD, appType: 'GUARD', device: device() });
    expect(login.status).toBe(200);
    expect(login.body.data).toMatchObject({ nextAction: 'DASHBOARD', guard: { role: 'SECURITY_GUARD', username, society: { id: society.societyId } },
      assignment: { gateId: String(society.gate._id) }, credentials: { passwordConfigured: true, username } });
    noSecrets(login.body);
    expect((await Session.findById(login.body.data.sessionId).lean())).toMatchObject({ channel: 'guard', authMethod: 'PASSWORD' });
    expect((await api().get('/api/v1/guard/dashboard').set(bearer(login.body.data.accessToken))).status).toBe(200);

    const byName = await api().post('/api/v1/guard/auth/login/username').send({ username: username.toUpperCase(), password: PASSWORD, device: device() });
    expect(byName.status).toBe(200);
    const e164 = await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: society.mobile, password: PASSWORD, device: device() });
    expect(e164.status).toBe(200);
  });

  test('errors are generic; appType is never authorization; residents and inactive guards are refused after the password', async () => {
    const society = await createSociety();
    const token = (await otpLogin(society.mobile)).body.data.accessToken;
    await api().post('/api/v1/guard/auth/password/setup').set(bearer(token)).send({ password: PASSWORD, confirmation: PASSWORD }).expect(200);
    const wrong = await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: NEW_PASSWORD, device: device() });
    const unknown = await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(uniqueMobile()), password: PASSWORD, device: device() });
    const noName = await api().post('/api/v1/guard/auth/login/username').send({ username: 'nobody.here', password: PASSWORD, device: device() });
    for (const response of [wrong, unknown, noName]) expect([response.status, response.body.error.code, response.body.error.message]).toEqual([401, 'INVALID_CREDENTIALS', wrong.body.error.message]);
    expect((await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: PASSWORD, appType: 'RESIDENT', device: device() })).status).toBe(403);

    // A resident with a valid password (set through the Resident API) is not a guard.
    const resident = society.residents[0]!;
    await User.updateOne({ _id: resident._id }, { $set: { passwordConfigured: true, enabledLoginMethods: ['MOBILE_PASSWORD'],
      passwordHash: await hashPassword(PASSWORD) } });
    const notGuard = await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(resident.mobileNumber), password: PASSWORD, appType: 'GUARD', device: device() });
    expect([notGuard.status, notGuard.body.error.code]).toEqual([403, 'GUARD_NOT_AUTHORIZED']);

    await SecurityGuard.updateOne({ _id: society.guard._id }, { $set: { status: 'INACTIVE' } });
    const inactive = await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: PASSWORD, device: device() });
    expect([inactive.status, inactive.body.error.code]).toEqual([403, 'GUARD_INACTIVE']);
  });

  test('password lockout answers 429 before the password is checked', async () => {
    const society = await createSociety();
    const token = (await otpLogin(society.mobile)).body.data.accessToken;
    await api().post('/api/v1/guard/auth/password/setup').set(bearer(token)).send({ password: PASSWORD, confirmation: PASSWORD }).expect(200);
    for (let attempt = 1; attempt < ctx.env.LOGIN_MAX_ATTEMPTS; attempt++) {
      expect((await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: NEW_PASSWORD, device: device() })).status).toBe(401);
    }
    expect((await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: NEW_PASSWORD, device: device() })).status).toBe(429);
    expect((await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: PASSWORD, device: device() })).status).toBe(429);
    expect((await User.findById(society.guardUser._id).lean())?.lockedUntil).toBeInstanceOf(Date);
  });

  test('MPIN needs the device secret, locks after the limit, unlocks with the password, and stops when the device is removed', async () => {
    const society = await createSociety();
    const phone = device();
    const token = (await otpLogin(society.mobile, phone)).body.data.accessToken;
    await api().post('/api/v1/guard/auth/password/setup').set(bearer(token)).send({ password: PASSWORD, confirmation: PASSWORD }).expect(200);
    const weak = await api().post('/api/v1/guard/auth/mpin/setup').set(bearer(token)).send({ mpin: '123456', confirmation: '123456' });
    expect(weak.body.error.code).toBe('WEAK_CREDENTIAL');
    const setup = await api().post('/api/v1/guard/auth/mpin/setup').set(bearer(token)).send({ mpin: MPIN, confirmation: MPIN, deviceName: 'Gate phone' });
    expect(setup.status).toBe(200);
    const { deviceSecret } = setup.body.data;
    const stored = await DeviceCredential.findOne({ userId: society.guardUser._id, app: 'GUARD' }).select('+secretDigest +mpinHash').lean();
    expect(stored?.secretDigest).not.toBe(deviceSecret);
    expect(stored?.mpinHash).toMatch(/^\$argon2id\$/);

    const body = (extra: Record<string, unknown> = {}) => ({ mobileNumber: national(society.mobile), mpin: MPIN, deviceId: phone.deviceId, deviceSecret, device: phone, ...extra });
    const ok = await api().post('/api/v1/guard/auth/login/mpin').send(body());
    expect(ok.status).toBe(200);
    expect(ok.body.data.nextAction).toBe('DASHBOARD');
    noSecrets(ok.body);
    expect((await api().post('/api/v1/guard/auth/login/mpin').send(body({ deviceSecret: 'A'.repeat(43) }))).body.error.code).toBe('DEVICE_NOT_TRUSTED');

    for (let attempt = 1; attempt < ctx.env.MPIN_MAX_ATTEMPTS; attempt++) {
      expect((await api().post('/api/v1/guard/auth/login/mpin').send(body({ mpin: OTHER_MPIN }))).body.error.code).toBe('INVALID_MPIN');
    }
    expect((await api().post('/api/v1/guard/auth/login/mpin').send(body({ mpin: OTHER_MPIN }))).status).toBe(423);
    expect((await api().post('/api/v1/guard/auth/login/mpin').send(body())).status).toBe(423);
    await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: PASSWORD, device: phone }).expect(200);
    const again = await api().post('/api/v1/guard/auth/login/mpin').send(body());
    expect(again.status).toBe(200);

    const list = await api().get('/api/v1/guard/auth/devices').set(bearer(again.body.data.accessToken));
    expect(list.body.data.items).toEqual([expect.objectContaining({ deviceName: 'Gate phone', mpinEnabled: true, locked: false, current: true })]);
    await api().delete('/api/v1/guard/auth/devices/' + list.body.data.items[0].id).set(bearer(again.body.data.accessToken)).expect(200);
    expect((await api().post('/api/v1/guard/auth/login/mpin').send(body())).body.error.code).toBe('DEVICE_NOT_TRUSTED');
    expect((await api().get('/api/v1/guard/auth/session').set(bearer(again.body.data.accessToken))).status).toBe(401);
  });

  test('Society Admin activation code: single use, then sign-in; recovery by SMS ends every session', async () => {
    const society = await createSociety();
    const code = generateOneTimeCode();
    await CredentialCode.create({ userId: society.guardUser._id, purpose: 'ACTIVATION', app: 'GUARD', codeDigest: digestOneTimeCode(code),
      societyId: society.societyId, expiresAt: new Date(Date.now() + 86_400_000) });
    const activate = (value: string) => api().post('/api/v1/guard/auth/activate')
      .send({ mobileNumber: national(society.mobile), code: value, password: PASSWORD, confirmation: PASSWORD, device: device() });
    expect((await activate('AAAA-BBBB-CCCC')).status).toBe(400);
    const activated = await activate(code);
    expect(activated.status).toBe(200);
    expect(activated.body.data.nextAction).toBe('DASHBOARD');
    noSecrets(activated.body);
    expect((await activate(code)).status).toBe(400);

    const before = activated.body.data.accessToken;
    const started = await api().post('/api/v1/guard/auth/password/forgot').send({ identifier: national(society.mobile) });
    expect(started.body.data).toMatchObject({ channel: 'SMS', challengeId: expect.any(String) });
    const decoy = await api().post('/api/v1/guard/auth/password/forgot').send({ identifier: national(uniqueMobile()) });
    expect(Object.keys(decoy.body.data).sort()).toEqual(Object.keys(started.body.data).sort());
    const reset = await api().post('/api/v1/guard/auth/password/reset').send({ identifier: national(society.mobile), challengeId: started.body.data.challengeId,
      otp: OTP, password: NEW_PASSWORD, confirmation: NEW_PASSWORD, device: device() });
    expect(reset.status).toBe(200);
    expect((await api().get('/api/v1/guard/auth/session').set(bearer(before))).status).toBe(401);
    await api().post('/api/v1/guard/auth/login/mobile').send({ mobileNumber: national(society.mobile), password: NEW_PASSWORD, device: device() }).expect(200);
  });

  test('with SMS OTP off no SMS is sent and recovery points to the society office', async () => {
    const off = await setupAppSmsOff();
    const methods = await off.api().get('/api/v1/guard/auth/login/methods');
    expect(methods.body.data).toMatchObject({ smsOtp: false, mobilePassword: true });
    const send = await off.api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: national(uniqueMobile()) });
    expect([send.status, send.body.error.code]).toEqual([503, 'SMS_OTP_DISABLED']);
    const forgot = await off.api().post('/api/v1/guard/auth/password/forgot').send({ identifier: national(uniqueMobile()) });
    expect(forgot.body.data).toEqual({ channel: 'ADMIN_CODE', message: expect.any(String) });
  });
});

/** Same database connection, a second app configured with SMS OTP off and no OTP provider. */
async function setupAppSmsOff() {
  const source = { ...process.env, AUTH_SMS_OTP_ENABLED: 'false' } as NodeJS.ProcessEnv;
  delete source.OTP_PROVIDER;
  const env = loadEnv(source);
  const services = createServices(env);
  const app = createApp(env, services, { connect: async () => undefined, ready: async () => true }, createLogger('silent'));
  return { api: () => request(app) };
}
