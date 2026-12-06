const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { User, Session } = require('../dist/auth/models.js');
const { SocietyMembership } = require('../dist/resident/models.js');
const { AdminGrant } = require('../dist/platform/models.js');
const { CredentialCode, DeviceCredential } = require('../dist/credentials/models.js');
const { generateOneTimeCode, digestOneTimeCode } = require('../dist/credentials/core.js');
const { enabled, startHarness } = require('./support.cjs');

// Fictional test values only: generated per run, never real accounts or reusable secrets.
const PASSWORD = 'Monsoon-teak-ladder-42';
const NEW_PASSWORD = 'Harbour-lantern-quiet-87';
const MPIN = '470913';
const NEW_MPIN = '582047';

describe('Resident credentials: password, username and trusted-device MPIN', { skip: !enabled, timeout: 240000 }, () => {
  let h, resident, society, ipCounter = 0;
  const ip = () => '10.9.' + Math.floor(++ipCounter / 250) + '.' + (ipCounter % 250);
  const device = (id = 'device-credential-test-1') => ({ deviceId: id, platform: 'android', appVersion: '1.0.0' });
  const post = (path, body) => h.api.post('/api/v1/auth' + path).set('X-Forwarded-For', ip()).send(body);
  const noSecrets = body => {
    const text = JSON.stringify(body);
    for (const word of ['passwordHash', 'mpinHash', 'secretDigest', 'codeDigest', PASSWORD, NEW_PASSWORD, MPIN, NEW_MPIN]) assert.ok(!text.includes(word), word + ' leaked');
  };

  before(async () => {
    h = await startHarness({ AUTH_MPIN_ENABLED: 'true', MPIN_PEPPER_SECRET: 'p'.repeat(40) });
    const root = await h.person('9822300001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    society = (await h.as(root).post('/api/v1/societies').send({ name: 'Credential Court', societyCode: 'CC-01', city: 'Ahmedabad', state: 'Gujarat' }).expect(201)).body.data;
    const admin = await h.person('9822300002', 'Court Admin');
    await AdminGrant.create({ userId: admin.user.id, societyId: society.id, role: 'SOCIETY_ADMIN' });
    const wing = (await h.as(admin).post('/api/v1/blocks').send({ societyId: society.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 3 }).expect(201)).body.data;
    const flat = (await h.as(admin).post('/api/v1/flats').send({ blockId: wing.id, flatNumber: '101', floorNumber: 1 }).expect(201)).body.data;
    resident = await h.person('9822300010', 'Asha Mehta');
    await SocietyMembership.create({ userId: resident.user.id, societyId: society.id, flatId: flat.id, residentType: 'OWNER',
      role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
  });
  after(() => h?.close());

  test('capabilities are public and reflect the flags', async () => {
    const res = await h.api.get('/api/v1/auth/login/methods').expect(200);
    assert.deepEqual(res.body.data, { mobilePassword: true, usernamePassword: true, mpin: true, smsOtp: true, passwordMinLength: 15, mpinLength: 6 });
  });

  test('first-time setup after OTP: policy enforced, then password and username saved', async () => {
    const status = await h.as(resident).get('/api/v1/auth/credentials').expect(200);
    assert.equal(status.body.data.setupRequired, true);
    const weak = await h.as(resident).post('/api/v1/auth/password/setup').send({ password: 'password12345678', confirmation: 'password12345678' }).expect(400);
    assert.equal(weak.body.error?.code ?? weak.body.code, 'WEAK_CREDENTIAL');
    await h.as(resident).post('/api/v1/auth/password/setup').send({ password: 'short', confirmation: 'short' }).expect(400);
    await h.as(resident).post('/api/v1/auth/password/setup').send({ password: PASSWORD, confirmation: PASSWORD + 'x' }).expect(400);
    const ok = await h.as(resident).post('/api/v1/auth/password/setup').send({ username: 'Asha.Mehta', password: PASSWORD, confirmation: PASSWORD }).expect(200);
    assert.equal(ok.body.data.passwordConfigured, true);
    assert.deepEqual(ok.body.data.enabledLoginMethods.sort(), ['MOBILE_PASSWORD', 'USERNAME_PASSWORD']);
    noSecrets(ok.body);
    const stored = await User.findById(resident.user.id).select('+passwordHash').lean();
    assert.match(stored.passwordHash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    await h.as(resident).post('/api/v1/auth/password/setup').send({ password: NEW_PASSWORD, confirmation: NEW_PASSWORD }).expect(409);
  });

  test('daily SMS OTP sign-in is refused once a password exists', async () => {
    await assert.rejects(h.login('9822300010'), /409/);
  });

  test('mobile + password sign-in returns the standard response and the dashboard', async () => {
    const res = await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device() }).expect(200);
    const data = res.body.data;
    assert.ok(data.accessToken && data.refreshToken);
    assert.equal(data.user.fullName, 'Asha Mehta');
    assert.equal(data.user.username, 'Asha.Mehta');
    assert.equal(data.user.role, 'RESIDENT_OWNER');
    assert.equal(data.user.status, 'ACTIVE');
    assert.deepEqual(data.society, { id: society.id, name: 'Credential Court' });
    assert.equal(data.nextAction, 'DASHBOARD');
    noSecrets(res.body);
    await h.as(data).get('/api/v1/auth/me').expect(200);
    const session = await Session.findById(data.sessionId).lean();
    assert.equal(session.authMethod, 'PASSWORD');
  });

  test('username sign-in is case-insensitive; errors are generic and enumeration-safe', async () => {
    await post('/login/username', { username: 'ASHA.MEHTA', password: PASSWORD, appType: 'RESIDENT', device: device() }).expect(200);
    const wrong = await post('/login/username', { username: 'asha.mehta', password: NEW_PASSWORD, appType: 'RESIDENT', device: device() }).expect(401);
    const unknown = await post('/login/username', { username: 'nobody.here', password: NEW_PASSWORD, appType: 'RESIDENT', device: device() }).expect(401);
    const unknownMobile = await post('/login/mobile', { mobileNumber: '+919822300099', password: PASSWORD, appType: 'RESIDENT', device: device() }).expect(401);
    for (const r of [wrong, unknown, unknownMobile]) assert.equal(r.body.error?.message ?? r.body.message, wrong.body.error?.message ?? wrong.body.message);
  });

  test('appType GUARD is never accepted by the Resident API', async () => {
    await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'GUARD', device: device() }).expect(403);
  });

  test('MPIN: weak values rejected, device secret required, lockout after max attempts, password unlocks', async () => {
    const session = (await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device() }).expect(200)).body.data;
    for (const weak of ['123456', '111111', '300010']) {
      await h.as(session).post('/api/v1/auth/mpin/setup').send({ mpin: weak, confirmation: weak }).expect(400);
    }
    const setup = await h.as(session).post('/api/v1/auth/mpin/setup').send({ mpin: MPIN, confirmation: MPIN, deviceName: 'Test phone' }).expect(200);
    const { deviceSecret, deviceId } = setup.body.data;
    assert.match(deviceSecret, /^[A-Za-z0-9_-]{43}$/);
    const stored = await DeviceCredential.findOne({ deviceId }).select('+secretDigest +mpinHash').lean();
    assert.notEqual(stored.secretDigest, deviceSecret);
    assert.match(stored.mpinHash, /^\$argon2id\$/);

    const mpinBody = (overrides = {}) => ({ mobileNumber: '+919822300010', mpin: MPIN, deviceId, deviceSecret, appType: 'RESIDENT', ...overrides });
    const ok = await post('/login/mpin', mpinBody()).expect(200);
    assert.equal(ok.body.data.nextAction, 'DASHBOARD');
    noSecrets(ok.body);
    // deviceId alone, or another device's id, is not proof of possession.
    await post('/login/mpin', mpinBody({ deviceSecret: 'A'.repeat(43) })).expect(401);
    await post('/login/mpin', mpinBody({ deviceId: 'device-credential-other' })).expect(401);
    assert.equal((await DeviceCredential.findOne({ deviceId }).lean()).failedAttempts, 0, 'untrusted attempts must not count against the MPIN');

    for (let i = 1; i < 5; i++) {
      const res = await post('/login/mpin', mpinBody({ mpin: NEW_MPIN })).expect(401);
      assert.equal(res.body.error?.code ?? res.body.code, 'INVALID_MPIN');
    }
    await post('/login/mpin', mpinBody({ mpin: NEW_MPIN })).expect(423);
    await post('/login/mpin', mpinBody()).expect(423);
    // Strong re-authentication with the password on this device clears the lock.
    await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device(deviceId) }).expect(200);
    await post('/login/mpin', mpinBody()).expect(200);

    // Change MPIN needs the current MPIN and the device secret.
    const fresh = (await post('/login/mpin', mpinBody()).expect(200)).body.data;
    await h.as(fresh).post('/api/v1/auth/mpin/change').send({ currentMpin: NEW_MPIN, mpin: NEW_MPIN, confirmation: NEW_MPIN, deviceSecret }).expect(401);
    await h.as(fresh).post('/api/v1/auth/mpin/change').send({ currentMpin: MPIN, mpin: NEW_MPIN, confirmation: NEW_MPIN, deviceSecret }).expect(200);
    await post('/login/mpin', mpinBody({ mpin: NEW_MPIN })).expect(200);

    // Revoking the device stops MPIN and ends that device's sessions.
    const list = await h.as(session).get('/api/v1/auth/devices').expect(200);
    assert.equal(list.body.data.items.length, 1);
    await h.as(session).delete('/api/v1/auth/devices/' + list.body.data.items[0].id).expect(200);
    await post('/login/mpin', mpinBody({ mpin: NEW_MPIN })).expect(401);
    await h.as(fresh).get('/api/v1/auth/me').expect(401);
  });

  test('password change revokes other sessions; password lockout answers 429 regardless of the password', async () => {
    const a = (await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device('device-a-123') }).expect(200)).body.data;
    const b = (await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device('device-b-123') }).expect(200)).body.data;
    await h.as(a).post('/api/v1/auth/password/change').send({ currentPassword: NEW_PASSWORD, password: NEW_PASSWORD, confirmation: NEW_PASSWORD }).expect(401);
    await h.as(a).post('/api/v1/auth/password/change').send({ currentPassword: PASSWORD, password: NEW_PASSWORD, confirmation: NEW_PASSWORD }).expect(200);
    await h.as(a).get('/api/v1/auth/me').expect(200);
    await h.as(b).get('/api/v1/auth/me').expect(401);

    await User.updateOne({ _id: resident.user.id }, { $set: { lockedUntil: new Date(Date.now() + 60_000) } });
    await post('/login/mobile', { mobileNumber: '+919822300010', password: NEW_PASSWORD, appType: 'RESIDENT', device: device() }).expect(429);
    await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device() }).expect(429);
    await User.updateOne({ _id: resident.user.id }, { $unset: { lockedUntil: 1 }, $set: { failedLoginAttempts: 0 } });
  });

  test('forgot password over SMS resets the password and ends every session', async () => {
    const before = (await post('/login/username', { username: 'asha.mehta', password: NEW_PASSWORD, appType: 'RESIDENT', device: device() }).expect(200)).body.data;
    const unknown = await post('/password/forgot', { identifier: '+919822300098' }).expect(200);
    assert.equal(unknown.body.data.channel, 'SMS');
    await h.cooldown('+919822300010'); // an OTP went to this number in an earlier test
    const started = (await post('/password/forgot', { identifier: '+919822300010' }).expect(200)).body.data;
    const otp = h.codes.get('+919822300010');
    const res = await post('/password/reset', { identifier: '+919822300010', challengeId: started.challengeId, otp,
      password: PASSWORD, confirmation: PASSWORD, appType: 'RESIDENT', device: device() }).expect(200);
    assert.equal(res.body.data.nextAction, 'DASHBOARD');
    await h.as(before).get('/api/v1/auth/me').expect(401);
    await post('/login/mobile', { mobileNumber: '+919822300010', password: PASSWORD, appType: 'RESIDENT', device: device() }).expect(200);
  });

  test('admin activation code: single use, digest-only storage, then sign-in', async () => {
    const user = await User.create({ mobileNumber: '+919822300030', countryCode: '+91', fullName: 'Ravi Shah', profileCompleted: true });
    const code = generateOneTimeCode();
    await CredentialCode.create({ userId: user._id, purpose: 'ACTIVATION', codeDigest: digestOneTimeCode(code), societyId: society.id,
      expiresAt: new Date(Date.now() + 86_400_000) });
    const stored = await CredentialCode.findOne({ userId: user._id }).select('+codeDigest').lean();
    assert.notEqual(stored.codeDigest, code);
    await post('/activate', { mobileNumber: '+919822300030', code: 'AAAA-BBBB-CCCC', username: 'ravi.shah', password: NEW_PASSWORD, confirmation: NEW_PASSWORD,
      appType: 'RESIDENT', device: device() }).expect(400);
    const res = await post('/activate', { mobileNumber: '+919822300030', code: code.toLowerCase(), username: 'ravi.shah', password: NEW_PASSWORD,
      confirmation: NEW_PASSWORD, appType: 'RESIDENT', device: device() }).expect(200);
    assert.equal(res.body.data.user.username, 'ravi.shah');
    noSecrets(res.body);
    await post('/activate', { mobileNumber: '+919822300030', code, password: PASSWORD, confirmation: PASSWORD, appType: 'RESIDENT', device: device() }).expect(400);
    await post('/login/username', { username: 'ravi.shah', password: NEW_PASSWORD, appType: 'RESIDENT', device: device() }).expect(200);
  });

  test('username uniqueness is enforced across accounts', async () => {
    const other = await h.person('9822300040', 'Meera Iyer');
    const res = await h.as(other).post('/api/v1/auth/password/setup').send({ username: 'RAVI.shah', password: PASSWORD, confirmation: PASSWORD }).expect(400);
    assert.equal(res.body.error?.code ?? res.body.code, 'WEAK_CREDENTIAL');
  });
});
