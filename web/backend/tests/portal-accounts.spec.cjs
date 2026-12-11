const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { User, Session } = require('../dist/backend/src/auth/models');
const { Society } = require('../dist/backend/src/resident/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { setupModels, AuditLog } = require('../dist/web/backend/src/setup/models');
const { PlatformSetting } = require('../dist/web/backend/src/settings-service');
const { PortalCredential } = require('../dist/web/backend/src/portal-auth/models');
const { hashPassword } = require('../dist/backend/src/credentials/core');
const { credentialReport } = require('../dist/web/backend/src/scripts/portal-credential-report');

/*
 * Admin Portal username/password sign-in and credential administration (Super Admin and Society Admin), end to end
 * against MongoDB and Redis. Fictional data only.
 */
describe('Admin Portal accounts', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const run = randomBytes(3).toString('hex').replace(/\d/g, digit => 'abcdefghij'[digit]); // letters only: usernames stay valid
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(),
    CORS_ORIGINS: 'http://localhost:5173', LOGIN_MAX_ATTEMPTS: '3' });
  const logger = pino({ level: 'silent' });
  const browser = req => req.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  const bearer = (req, token) => req.set('Authorization', 'Bearer ' + token);
  let api, redis, societyA, societyB, platformToken;
  const name = label => label + '.' + run;

  const login = (username, password) => browser(api.post('/api/v1/auth/login')).send({ username, password });
  const call = (token, method, path, body) => {
    const req = bearer(api[method]('/api/v1' + path), token);
    if (method !== 'get') browser(req);
    return body === undefined ? req : req.send(body);
  };
  /** Signs in with an issued password and replaces it, as the portal requires. Returns the session token and new password. */
  async function activate(username, temporaryPassword) {
    const signed = await login(username, temporaryPassword).expect(200);
    const token = signed.body.data.accessToken;
    const newPassword = 'chosen passphrase ' + random().slice(0, 10);
    await call(token, 'post', '/auth/password/change', { currentPassword: temporaryPassword, newPassword }).expect(200);
    return { token, password: newPassword, signed };
  }

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_portal_accounts_' + random().slice(0, 12), serverSelectionTimeoutMS: 4000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), PortalCredential.init(), PlatformSetting.init(),
      SocietyRoleBaseline.init(), SocietyRoleRevision.init(), ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, { mode: 'local', send: async () => {} }, logger));
    [societyA, societyB] = await Society.create([{ name: 'Accounts Society A', societyCode: 'ACC-A-' + run }, { name: 'Accounts Society B', societyCode: 'ACC-B-' + run }]);
    const operator = await User.create({ fullName: 'Platform Operator', mobileNumber: '+919811100001', countryCode: '+91', platformRoles: ['SUPER_ADMIN'] });
    await PortalCredential.create({ userId: operator.id, username: name('operator'), normalizedUsername: name('operator'),
      passwordHash: await hashPassword('operator passphrase for tests'), mustChangePassword: false });
    platformToken = (await login(name('operator'), 'operator passphrase for tests').expect(200)).body.data.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('Super Admin creates a Society Admin; the generated password is shown once and only its hash is stored', async () => {
    const body = { societyId: societyA.id, fullName: 'Asha Admin', mobileNumber: '+919811100010', username: name('asha'), email: 'asha@example.test' };
    const created = (await call(platformToken, 'post', '/super-admin/society-admins', body).expect(200)).body.data;
    assert.match(created.temporaryPassword, /^[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}$/);
    const stored = await PortalCredential.findOne({ userId: created.userId }).select('+passwordHash').lean();
    assert.match(stored.passwordHash, /^\$argon2id\$/);
    assert.equal(JSON.stringify(stored).includes(created.temporaryPassword), false);
    assert.equal(stored.mustChangePassword, true);
    const detail = (await call(platformToken, 'get', '/super-admin/society-admins/' + created.userId).expect(200)).body.data;
    assert.deepEqual(detail.societies.map(item => item.id), [societyA.id]);
    assert.equal(detail.credential.status, 'ACTIVE');
    const listing = await call(platformToken, 'get', '/super-admin/society-admins?q=asha').expect(200);
    assert.equal(listing.body.data.items.length, 1);
    assert.equal(/passwordHash|temporaryPassword|argon2/.test(listing.text + JSON.stringify(detail)), false);
    assert.ok(await AuditLog.exists({ action: 'portalCredential.created', resourceId: created.userId }));
    // Duplicate usernames are refused whatever the letter case, and a weak password creates nothing.
    const duplicate = await call(platformToken, 'post', '/super-admin/society-admins', { ...body, mobileNumber: '+919811100011', username: name('ASHA') }).expect(409);
    assert.equal(duplicate.body.error.code, 'USERNAME_TAKEN');
    const weak = await call(platformToken, 'post', '/super-admin/society-admins', { ...body, mobileNumber: '+919811100012', username: name('weak'), password: 'short' }).expect(400);
    assert.equal(weak.body.error.code, 'WEAK_PASSWORD');
    assert.equal(await User.exists({ mobileNumber: '+919811100012' }), null);
  });

  test('first sign-in allows only the password change; afterwards the admin works in their own society only', async () => {
    const created = (await call(platformToken, 'post', '/super-admin/society-admins', { societyId: societyA.id, fullName: 'Bala Admin',
      mobileNumber: '+919811100020', username: name('bala') }).expect(200)).body.data;
    const first = await login(name('bala'), created.temporaryPassword).expect(200);
    assert.equal(first.body.data.account.passwordChangeRequired, true);
    assert.equal(first.body.data.account.administrator.username, name('bala'));
    const restricted = await call(first.body.data.accessToken, 'get', '/admin/societies').expect(403);
    assert.equal(restricted.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    const other = await login(name('bala'), created.temporaryPassword).expect(200);
    const sameAgain = await call(first.body.data.accessToken, 'post', '/auth/password/change', { currentPassword: created.temporaryPassword, newPassword: created.temporaryPassword }).expect(400);
    assert.equal(sameAgain.body.error.code, 'PASSWORD_REUSED');
    await call(first.body.data.accessToken, 'post', '/auth/password/change', { currentPassword: created.temporaryPassword, newPassword: 'balas own long passphrase' }).expect(200);
    // The changing session continues with full access; the other one ends.
    const me = (await call(first.body.data.accessToken, 'get', '/admin/bootstrap').expect(200)).body.data;
    assert.equal(me.passwordChangeRequired, false);
    assert.equal(me.activeSociety.id, societyA.id);
    assert.equal(me.administrator.role, 'SOCIETY_ADMIN');
    await call(other.body.data.accessToken, 'get', '/admin/bootstrap').expect(401);
    await login(name('bala'), created.temporaryPassword).expect(401);
    const token = (await login(name('bala'), 'balas own long passphrase').expect(200)).body.data.accessToken;
    // Society A's administrator cannot reach Society B or any platform administration.
    await call(token, 'post', '/auth/switch-society', { societyId: societyB.id }).expect(403);
    await call(token, 'get', '/admin/dashboard?societyId=' + societyB.id).expect(403);
    await call(token, 'get', '/super-admin/society-admins').expect(403);
    await call(token, 'post', '/super-admin/society-admins', { societyId: societyB.id, fullName: 'X', mobileNumber: '+919811100029', username: name('xadmin') }).expect(403);
    await call(token, 'get', '/admin/portal-accounts').expect(200);
  });

  test('wrong usernames and passwords look the same, and repeated failures lock the credential', async () => {
    await call(platformToken, 'post', '/super-admin/society-admins', { societyId: societyA.id, fullName: 'Chetan Admin',
      mobileNumber: '+919811100030', username: name('chetan'), password: 'chetans issued passphrase' }).expect(200);
    const unknown = await login(name('nobody'), 'chetans issued passphrase').expect(401);
    const wrong = await login(name('chetan'), 'not the right passphrase').expect(401);
    assert.equal(unknown.body.error.code, 'INVALID_CREDENTIALS');
    assert.equal(wrong.body.error.code, unknown.body.error.code);
    assert.equal(wrong.body.message, unknown.body.message);
    await login(name('chetan'), 'not the right passphrase').expect(401);
    await login(name('chetan'), 'not the right passphrase').expect(401);
    const lockedOut = await login(name('chetan'), 'chetans issued passphrase').expect(429);
    assert.equal(lockedOut.body.error.code, 'ACCOUNT_LOCKED');
    // A password reset by the Super Admin clears the lock.
    const userId = (await User.findOne({ mobileNumber: '+919811100030' }))._id.toString();
    const reset = (await call(platformToken, 'post', '/super-admin/society-admins/' + userId + '/reset-password', {}).expect(200)).body.data;
    await login(name('chetan'), reset.temporaryPassword).expect(200);
  });

  test('reset, deactivation and reassignment end portal sessions; inactive accounts and societies cannot sign in', async () => {
    const created = (await call(platformToken, 'post', '/super-admin/society-admins', { societyId: societyA.id, fullName: 'Divya Admin',
      mobileNumber: '+919811100040', username: name('divya') }).expect(200)).body.data;
    const { token, password } = await activate(name('divya'), created.temporaryPassword);
    const base = '/super-admin/society-admins/' + created.userId;
    // Resident App sessions of the same person are a different channel and survive portal changes.
    const auth = new AuthService(config, new Challenges(config, redis, { mode: 'local', send: async () => {} }));
    const user = await User.findById(created.userId);
    const mobile = await auth.createSession(user, { deviceId: 'resident-phone', platform: 'android', appVersion: '1.0.0' }, 'mobile');

    const reset = (await call(platformToken, 'post', base + '/reset-password', {}).expect(200)).body.data;
    assert.equal(reset.revokedSessions, 1);
    await call(token, 'get', '/admin/bootstrap').expect(401);
    await login(name('divya'), password).expect(401);
    const second = await activate(name('divya'), reset.temporaryPassword);
    assert.ok(await auth.authenticate('Bearer ' + mobile.tokens.accessToken));

    assert.equal((await call(platformToken, 'patch', base + '/status', { status: 'DISABLED' }).expect(200)).body.data.revokedSessions, 1);
    await call(second.token, 'get', '/admin/bootstrap').expect(401);
    const inactive = await login(name('divya'), second.password).expect(403);
    assert.equal(inactive.body.error.code, 'ACCOUNT_INACTIVE');
    await call(platformToken, 'patch', base + '/status', { status: 'ACTIVE' }).expect(200);
    const third = (await login(name('divya'), second.password).expect(200)).body.data.accessToken;

    // Moving the admin from Society A to Society B ends the session that carried Society A's context.
    const moved = (await call(platformToken, 'post', base + '/societies', { societyId: societyB.id, replaceSocietyId: societyA.id }).expect(200)).body.data;
    assert.deepEqual(moved.societies.map(item => item.id), [societyB.id]);
    await call(third, 'get', '/admin/bootstrap').expect(401);
    const inB = (await login(name('divya'), second.password).expect(200)).body.data;
    assert.equal(inB.account.activeSociety.id, societyB.id);

    // An inactive society keeps its administrator out.
    await Society.updateOne({ _id: societyB.id }, { $set: { status: 'SUSPENDED' } });
    const suspended = await login(name('divya'), second.password).expect(403);
    assert.equal(suspended.body.error.code, 'SOCIETY_SUSPENDED');
    await Society.updateOne({ _id: societyB.id }, { $set: { status: 'ACTIVE' } });
    for (const action of ['portalCredential.passwordReset', 'portalCredential.disabled', 'portalCredential.enabled', 'portalCredential.sessionsRevoked']) {
      assert.ok(await AuditLog.exists({ action, resourceId: created.userId }), action);
    }
  });

  test('a page refresh restores the session from the HttpOnly cookie until it is expired, revoked, logged out or deactivated', async () => {
    const created = (await call(platformToken, 'post', '/super-admin/society-admins', { societyId: societyA.id, fullName: 'Ravi Refresh',
      mobileNumber: '+919811100066', username: name('ravi') }).expect(200)).body.data;
    const { password } = await activate(name('ravi'), created.temporaryPassword);
    const cookieOf = response => response.headers['set-cookie'].find(item => item.startsWith('myegate-admin=')).split(';')[0];
    const refresh = cookie => browser(api.post('/api/v1/auth/refresh')).set('Cookie', cookie);
    const signed = await login(name('ravi'), password).expect(200);
    const setCookie = signed.headers['set-cookie'].find(item => item.startsWith('myegate-admin='));
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.equal(signed.body.data.refreshToken, undefined); // never readable by page scripts

    // Reload: no access token in memory, only the cookie. The server restores identity, role and society context itself.
    const restored = await refresh(cookieOf(signed)).expect(200);
    const boot = (await call(restored.body.data.accessToken, 'get', '/admin/bootstrap').expect(200)).body.data;
    assert.equal(boot.activeSociety.id, societyA.id);
    assert.equal(boot.activeSociety.role, 'SOCIETY_ADMIN');
    await call(restored.body.data.accessToken, 'post', '/auth/switch-society', { societyId: societyB.id }).expect(403);
    // The cookie rotates on every refresh; replaying an old one is refused and ends that session.
    const next = await refresh(cookieOf(restored)).expect(200);
    await refresh(cookieOf(signed)).expect(401);
    await refresh(cookieOf(next)).expect(401);

    // An expired refresh session is refused and the cookie is cleared.
    const second = await login(name('ravi'), password).expect(200);
    await Session.updateOne({ _id: second.body.data.sessionId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await refresh(cookieOf(second)).expect(401);
    assert.ok(expired.headers['set-cookie'].some(item => /^myegate-admin=;/.test(item)));

    // Logout revokes the refresh session: reloading afterwards stays signed out.
    const third = await login(name('ravi'), password).expect(200);
    await browser(api.post('/api/v1/auth/logout')).set('Cookie', cookieOf(third)).expect(200);
    await refresh(cookieOf(third)).expect(401);

    // Deactivation by the Super Admin: the next reload is refused.
    const fourth = await login(name('ravi'), password).expect(200);
    await call(platformToken, 'patch', '/super-admin/society-admins/' + created.userId + '/status', { status: 'DISABLED' }).expect(200);
    await refresh(cookieOf(fourth)).expect(401);
  });

  test('a Society Admin manages only their own society staff, never admins, themselves or shared accounts', async () => {
    const admin = (await call(platformToken, 'post', '/super-admin/society-admins', { societyId: societyA.id, fullName: 'Esha Admin',
      mobileNumber: '+919811100050', username: name('esha') }).expect(200)).body.data;
    const { token } = await activate(name('esha'), admin.temporaryPassword);
    const staff = (await call(token, 'post', '/admin/portal-accounts', { fullName: 'Farid Guard Lead', mobileNumber: '+919811100051',
      role: 'SECURITY_SUPERVISOR', username: name('farid') }).expect(200)).body.data;
    assert.equal(staff.credentialIssued, true);
    const faridSession = await activate(name('farid'), staff.temporaryPassword);
    const farid = (await call(faridSession.token, 'get', '/admin/bootstrap').expect(200)).body.data;
    assert.equal(farid.activeSociety.role, 'SECURITY_SUPERVISOR');
    // Staff cannot manage accounts, and cannot pass a role or society at sign-in.
    await call(faridSession.token, 'get', '/admin/portal-accounts').expect(403);
    await browser(api.post('/api/v1/auth/login')).send({ username: name('farid'), password: faridSession.password, role: 'SOCIETY_ADMIN' }).expect(400);

    const rows = (await call(token, 'get', '/admin/portal-accounts').expect(200)).body.data.items;
    const own = rows.find(row => row.userId === admin.userId);
    assert.equal(own.manageable, false);
    assert.equal(rows.find(row => row.userId === staff.userId).manageable, true);
    assert.equal(/\+919811100051/.test(JSON.stringify(rows)), false); // mobile numbers are masked
    await call(token, 'post', '/admin/portal-accounts/' + admin.userId + '/reset-password', {}).expect(403);
    await call(token, 'patch', '/admin/portal-accounts/' + admin.userId + '/status', { status: 'DISABLED' }).expect(403);
    for (const role of ['SOCIETY_ADMIN', 'SUPER_ADMIN']) {
      await call(token, 'post', '/admin/portal-accounts', { fullName: 'Escalation', mobileNumber: '+919811100052', role, username: name('escalate') }).expect(400);
    }

    const reset = (await call(token, 'post', '/admin/portal-accounts/' + staff.userId + '/reset-password', {}).expect(200)).body.data;
    assert.equal(reset.revokedSessions, 1);
    await call(faridSession.token, 'get', '/admin/bootstrap').expect(401);
    await call(token, 'patch', '/admin/portal-accounts/' + staff.userId + '/status', { status: 'DISABLED' }).expect(200);
    assert.equal((await login(name('farid'), reset.temporaryPassword).expect(403)).body.error.code, 'ACCOUNT_INACTIVE');

    // A person who also works for Society B is the Super Admin's to manage.
    await AdminGrant.create({ userId: staff.userId, societyId: societyB.id, role: 'ACCOUNTANT' });
    const shared = await call(token, 'post', '/admin/portal-accounts/' + staff.userId + '/reset-password', {}).expect(403);
    assert.equal(shared.body.error.code, 'CREDENTIAL_MANAGEMENT_FORBIDDEN');
    // Society B's staff are invisible to Society A's admin.
    const bOnly = await User.create({ mobileNumber: '+919811100053', countryCode: '+91', fullName: 'B Only' });
    await AdminGrant.create({ userId: bOnly.id, societyId: societyB.id, role: 'ACCOUNTANT' });
    await call(token, 'post', '/admin/portal-accounts/' + bOnly.id + '/reset-password', {}).expect(404);
    // Removing the role ends the person's sessions and their access here.
    await call(token, 'delete', '/admin/portal-accounts/' + staff.userId).expect(200);
    assert.equal(await AdminGrant.exists({ userId: staff.userId, societyId: societyA.id, status: 'APPROVED' }), null);
  });

  test('existing OTP-only admins are reported without personal data and migrate when the Super Admin issues sign-in', async () => {
    const legacy = await User.create({ mobileNumber: '+919811100070', countryCode: '+91', fullName: 'Legacy OTP Admin', mobileVerifiedAt: new Date() });
    await AdminGrant.create({ userId: legacy.id, societyId: societyA.id, role: 'SOCIETY_ADMIN' });
    const before = await credentialReport(true);
    assert.ok(before.societyAdmins.otpOnlyNeedsCredential.ids.includes(legacy.id));
    assert.equal(before.duplicateUsernames, 0);
    assert.equal(/Legacy OTP Admin|\+919811100070|argon2|passwordHash/.test(JSON.stringify(before)), false);
    const listed = (await call(platformToken, 'get', '/super-admin/society-admins?status=NOT_ISSUED').expect(200)).body.data.items;
    assert.ok(listed.some(row => row.userId === legacy.id && row.credential === null));
    const issued = (await call(platformToken, 'post', '/super-admin/society-admins/' + legacy.id + '/credentials', { username: name('legacy') }).expect(200)).body.data;
    await activate(name('legacy'), issued.temporaryPassword);
    const after = await credentialReport(true);
    assert.ok(after.societyAdmins.withPasswordCredential.ids.includes(legacy.id));
    assert.equal(after.societyAdmins.otpOnlyNeedsCredential.ids.includes(legacy.id), false);
  });

  test('the portal password is separate from the Resident App password', async () => {
    const created = (await call(platformToken, 'post', '/super-admin/society-admins', { societyId: societyA.id, fullName: 'Gita Admin',
      mobileNumber: '+919811100060', username: name('gita') }).expect(200)).body.data;
    await User.updateOne({ _id: created.userId }, { $set: { username: name('gitaresident'), normalizedUsername: name('gitaresident'),
      passwordHash: await hashPassword('resident app passphrase'), passwordConfigured: true } });
    await login(name('gitaresident'), 'resident app passphrase').expect(401);
    await call(platformToken, 'post', '/super-admin/society-admins/' + created.userId + '/reset-password', {}).expect(200);
    const resident = await User.findById(created.userId).select('+passwordHash').lean();
    assert.equal(resident.passwordConfigured, true);
    assert.match(resident.passwordHash, /^\$argon2id\$/);
  });
});
