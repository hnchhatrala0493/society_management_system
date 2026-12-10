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
const { Society, Block, Flat, SocietyMembership, Visitor, Notice, Delivery, MaintenanceRequest, Notification } = require('../dist/backend/src/resident/models');
const { AmenityBooking, Vehicle, CommunityEvent, SecurityGuard } = require('../dist/web/backend/src/dashboard.models');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { devAccounts } = require('../dist/web/backend/src/dev-accounts');
const { DemoRequest } = require('../dist/web/backend/src/demo-requests');
const { PlatformSetting, SettingsService } = require('../dist/web/backend/src/settings-service');
const { SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { PortalModule, PortalPermission, seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, seedSocietyRoleBaselines } = require('../dist/web/backend/src/society-role-policy');
const { Floor, SocietyCommittee, setupModels } = require('../dist/web/backend/src/setup/models');
const { residentDashboard } = require('../dist/backend/src/resident/service');

describe('Portal integration with shared identity and MongoDB', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 60000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const codes = new Map();
  const provider = { mode: 'local', send: async (mobile, otp) => { codes.set(mobile, otp); } };
  const logger = pino({ level: 'silent' });
  const browser = req => req.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  const bearer = (req, token) => req.set('Authorization', 'Bearer ' + token);
  let api;
  let redis;
  let first;
  let second;

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_portal_test_' + random().slice(0, 16), serverSelectionTimeoutMS: 4000 });
    await Promise.all([User.init(), AdminGrant.init(), Session.init(), Society.init(), DemoRequest.init(), PlatformSetting.init(),
      SocietyRoleRevision.init(), SocietyRoleBaseline.init(), ...setupModels.map(model => model.init())]);
    assert.deepEqual(await seedRoleRegistry(true), { modules: 15, permissions: 37, templates: 10 });
    assert.equal(await PortalModule.countDocuments(), 0);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, logger));
    first = await Society.create({ name: 'Green Valley', societyCode: 'GREEN' });
    second = await Society.create({ name: 'Silver Lake', societyCode: 'SILVER' });
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  async function otp(number, expected, client = api) {
    const sent = await browser(client.post('/api/v1/auth/otp/send')).send({ countryCode: '+91', mobileNumber: number }).expect(200);
    assert.equal(sent.body.data.otp, undefined);
    const payload = { challengeId: sent.body.data.challengeId, otp: codes.get('+91' + number),
      device: { deviceId: 'portal-test-' + number, platform: 'web', appVersion: '1.0.0' } };
    return browser(client.post('/api/v1/auth/otp/verify')).send(payload).expect(expected);
  }
  async function grant(number, role = 'SOCIETY_ADMIN') {
    const admin = await User.create({ fullName: 'MyEgate Test Administrator', mobileNumber: '+91' + number, countryCode: '+91',
      profileCompleted: true, mobileVerifiedAt: new Date() });
    await AdminGrant.create({ userId: admin.id, societyId: first.id, role });
    return admin;
  }
  const cookie = result => result.headers['set-cookie'][0].split(';')[0];

  test('society role policies are scoped, versioned and enforced on existing sessions', async () => {
    const [societyA, societyB] = await Society.create([
      { name: 'RBAC Example A', societyCode: 'RBAC-A' }, { name: 'RBAC Example B', societyCode: 'RBAC-B' },
    ]);
    const [operator, memberA, memberB, lead] = await User.create([
      { mobileNumber: '+919000000081', countryCode: '+91', platformRoles: ['SUPER_ADMIN'] },
      { mobileNumber: '+919000000082', countryCode: '+91' },
      { mobileNumber: '+919000000083', countryCode: '+91' },
      { mobileNumber: '+919000000084', countryCode: '+91' },
    ]);
    await AdminGrant.create([
      { userId: memberA.id, societyId: societyA.id, role: 'SECURITY_SUPERVISOR' },
      { userId: memberB.id, societyId: societyB.id, role: 'SECURITY_SUPERVISOR' },
      { userId: lead.id, societyId: societyA.id, role: 'SOCIETY_ADMIN' },
    ]);
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    const device = { deviceId: 'society-role-policy-test', platform: 'web', appVersion: '1.0.0' };
    const token = async user => (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    const [root, a, b, leadToken] = await Promise.all([operator, memberA, memberB, lead].map(token));
    const routeA = '/api/v1/societies/' + societyA.id;
    const routeB = '/api/v1/societies/' + societyB.id;
    const call = (method, path, credentials = root) => browser(bearer(api[method](path), credentials));
    await api.get('/api/v1/permissions/catalog').expect(401);
    const ownSocieties = (await call('get', '/api/v1/societies', a).expect(200)).body.data.items;
    assert.deepEqual(ownSocieties.map(item => item.id), [societyA.id]);
    await call('get', routeB + '/modules', a).expect(403);
    const navigation = (await call('get', routeA + '/modules', a).expect(200)).body.data.items;
    assert.ok(navigation.some(item => item.route === '/visitors' && item.icon === 'Users'));
    assert.ok(!navigation.some(item => item.route === '/residents'));
    const module = await PortalModule.findOne({ code: 'visitors' });
    const permission = await PortalPermission.findOne({ code: 'visitors:read' });
    await PortalPermission.updateOne({ _id: permission._id }, { $set: { description: 'Database-backed visitor permission' } });
    assert.deepEqual(await seedRoleRegistry(), { modules: 0, permissions: 0, templates: 0 });
    assert.ok(await seedSocietyRoleBaselines(true) > 0);
    await seedSocietyRoleBaselines();
    assert.equal(await seedSocietyRoleBaselines(true), 0);
    const matrix = (await call('get', routeA + '/roles/SECURITY_SUPERVISOR/permission-matrix').expect(200)).body.data;
    assert.ok(matrix.items.some(item => item.moduleId === module.id && item.description === 'Database-backed visitor permission'));
    assert.ok(matrix.role.permissions.includes('visitors:read'));
    await call('get', routeA + '/roles', a).expect(403);
    await call('put', routeA + '/roles/SECURITY_SUPERVISOR/permissions', a).send({
      version: 0, reason: 'Reject unauthorized permission changes', scope: 'SOCIETY',
      changes: [{ code: 'visitors:read', isAllowed: false }],
    }).expect(403);
    await call('get', '/api/v1/admin/visitors', a).expect(200);
    await call('get', '/api/v1/admin/visitors', b).expect(200);
    await call('post', routeA + '/roles', root).send({ version: 0, reason: 'Create operator role', name: 'Escalation test', base: 'SUPER_ADMIN' }).expect(400);
    await call('post', routeA + '/roles', a).send({ version: 0, reason: 'Unauthorized create', name: 'Unauthorized', base: 'SECURITY_SUPERVISOR' }).expect(403);
    const creation = (await call('post', routeA + '/roles').send({
      version: 0, reason: 'Create limited security role', name: 'Front Gate Review', base: 'SECURITY_SUPERVISOR',
    }).expect(200)).body.data;
    const id = creation.role.id;
    await call('get', routeB + '/roles/' + id).expect(404);
    await call('post', routeA + '/users/' + memberB.id + '/roles').send({ version: 1, reason: 'Reject cross-society assignment', roleId: id }).expect(403);
    await call('post', routeA + '/users/' + lead.id + '/roles').send({ version: 1, reason: 'Protect administrator assignment', roleId: id }).expect(403);
    await call('put', routeA + '/roles/' + id + '/permissions').send({
      version: 1, reason: 'Reject unsupported scope', permissions: ['dashboard:read'], scope: 'FLAT',
    }).expect(400);
    await call('put', routeA + '/roles/' + id + '/permissions').send({
      version: 1, reason: 'Reject out of template access', permissions: ['dashboard:read', 'residents:approve'], scope: 'SOCIETY',
    }).expect(400);
    const changes = await Promise.all(['deliveries:read', 'visitors:read'].map(permission =>
      call('put', routeA + '/roles/' + id + '/permissions').send({
        version: 1, reason: 'Concurrent permission change', changes: [{ code: permission, isAllowed: true }], scope: 'SOCIETY',
      })));
    assert.deepEqual(changes.map(item => item.status).sort(), [200, 409]);
    const persisted = (await call('get', routeA + '/roles/' + id + '/permission-matrix').expect(200)).body.data;
    assert.equal(persisted.role.permissions.length, 2);
    assert.ok(persisted.role.permissions.includes('dashboard:read'));
    await call('put', routeA + '/roles/' + id + '/permissions').send({
      version: 2, reason: 'Revoke visitor records', permissions: ['dashboard:read'], scope: 'SOCIETY',
    }).expect(200);
    await call('post', routeA + '/users/' + memberA.id + '/roles').send({ version: 3, reason: 'Apply restricted custom role', roleId: id }).expect(200);
    assert.deepEqual((await call('get', '/api/v1/auth/me/permissions', a).expect(200)).body.data.permissions, ['dashboard:read']);
    await call('get', '/api/v1/admin/visitors', a).expect(403);
    await call('get', '/api/v1/admin/visitors', b).expect(200);
    await call('delete', routeA + '/roles/' + id).send({ version: 4, reason: 'Reject deleting in-use role' }).expect(409);
    await call('delete', routeA + '/roles/SOCIETY_ADMIN').send({ version: 4, reason: 'Protect system roles' }).expect(409);
    await call('put', routeA + '/roles/SOCIETY_ADMIN/permissions').send({
      version: 4, reason: 'Restrict resident export and approval', permissions: ['dashboard:read', 'residents:read'], scope: 'SOCIETY',
    }).expect(200);
    await call('get', '/api/v1/admin/residents/export', leadToken).expect(403);
    await call('get', '/api/v1/admin/residents/export/', leadToken).expect(403);
    await call('patch', '/api/v1/admin/residents/' + memberA.id + '/approval', leadToken).send({ status: 'APPROVED' }).expect(403);
    await call('delete', routeA + '/users/' + memberA.id + '/roles/' + id).send({ version: 5, reason: 'Restore existing approved grant' }).expect(200);
    await call('get', '/api/v1/admin/visitors', a).expect(200);
    await call('patch', routeA + '/roles/' + id).send({ version: 6, reason: 'Rename unused custom role',
      name: 'Gate History Reviewer', description: 'Example limited role', active: false }).expect(200);
    const history = (await call('get', routeA + '/permission-audit-logs').expect(200)).body.data;
    assert.equal(history.total, 7);
    assert.ok(history.items.some(item => item.details.action === 'permissions.updated' && item.details.changes.length && item.requestId));
    assert.equal((await call('get', routeB + '/permission-audit-logs').expect(200)).body.data.total, 0);
    assert.equal(await seedSocietyRoleBaselines(), 0);
    const preserved = (await call('get', routeA + '/roles/' + id).expect(200)).body.data;
    assert.equal(preserved.role.name, 'Gate History Reviewer');
    await PortalPermission.updateOne({ _id: permission._id }, { $set: { isActive: false } });
    try {
      await call('get', '/api/v1/admin/visitors', b).expect(403);
      await call('put', routeA + '/roles/' + id + '/permissions').send({
        version: 7, reason: 'Reject inactive permission', scope: 'SOCIETY',
        changes: [{ code: 'visitors:read', isAllowed: true }],
      }).expect(400);
    } finally {
      await PortalPermission.updateOne({ _id: permission._id }, { $set: { isActive: true } });
    }
  });

  test('platform configuration enforces role, revision, public allowlists, and demo availability', async () => {
    const root = '/api/v1/platform-settings';
    const publicPath = '/api/v1/public';
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    const device = { deviceId: 'settings-test-device', platform: 'web', appVersion: '1.0.0' };
    const operator = await User.create({ mobileNumber: '+919000000092', fullName: 'Test Operator', countryCode: '+91', platformRoles: ['SUPER_ADMIN'] });
    const admin = (await auth.createSession(operator, device, 'web-admin')).tokens.accessToken;
    const member = (await auth.createSession(await grant('9000000093'), device, 'web-admin')).tokens.accessToken;
    const patch = (category, token = admin) => browser(bearer(api.patch(root + '/category/' + category), token));
    const get = path => bearer(api.get(root + path), admin);
    await api.get(root).expect(401);
    await bearer(api.get(root), member).expect(403);
    await patch('general', member).send({ version: 0, reason: 'Test blocked write', values: { name: 'Blocked' } }).expect(403);
    await bearer(api.patch(root + '/category/general'), admin).send({ version: 0, reason: 'No browser origin', values: { name: 'Blocked' } }).expect(403);
    const catalog = (await get('/categories').expect(200)).body.data.items;
    for (const entry of catalog) assert.equal((await get('/category/' + entry.category).expect(200)).body.data.version, 0);
    await patch('general').send({ version: 0, reason: 'Reject unauthorized attributes', values: { API_KEY: 'never-store' } }).expect(400);
    await patch('branding').send({ version: 0, reason: 'Reject private branding URL', values: { icon: 'https://localhost/icon.png' } }).expect(400);
    const uploadPath = root + '/branding/upload';
    await browser(bearer(api.post(uploadPath), member)).send({ mime: 'image/png', data: 'invalid' }).expect(403);
    await browser(bearer(api.post(uploadPath), admin)).send({ mime: 'image/png', data: Buffer.from('<html>bad</html>').toString('base64') }).expect(400);
    const uploaded = (await browser(bearer(api.post(uploadPath), admin)).send({
      mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAg0AAAAASUVORK5CYII=',
    }).expect(200)).body.data;
    await patch('branding').send({ version: 0, reason: 'Publish uploaded logo', values: { icon: uploaded.url } }).expect(200);
    await api.get(uploaded.url).expect('Content-Type', /image\/png/).expect(200);
    assert.deepEqual((await api.get(publicPath + '/branding').expect(200)).body.data.icon, uploaded.url);
    const outcome = await Promise.all(['Pilot A', 'Pilot B'].map(name => patch('general').send({
      version: 0, reason: 'Concurrent branding update', values: { name },
    })));
    assert.deepEqual(outcome.map(item => item.status).sort(), [200, 409]);
    const name = outcome.find(item => item.status === 200).body.data.values.name;
    const history = (await get('/history/general.name').expect(200)).body.data.items;
    assert.equal(history.length, 1);
    assert.equal(history[0].changes.name.after, name);
    assert.equal(history[0].updatedByName, 'Test Operator');
    assert.ok(history[0].requestId);
    assert.equal((await new SettingsService().get('general')).values.name, name);
    const publicConfig = (await api.get(publicPath + '/landing-config').expect(200)).body.data;
    assert.equal(publicConfig.platformName, name);
    assert.equal(publicConfig.branding.invoiceLogo, undefined);
    assert.equal(publicConfig.updatedBy, undefined);
    assert.equal((await api.get(publicPath + '/mobile-config').expect(200)).body.data.supportEmail, '');
    await browser(bearer(api.post(root + '/rollback'), admin)).send({
      category: 'general', version: 1, targetVersion: 0, reason: 'Restore original identity',
    }).expect(200);
    assert.equal((await api.get(publicPath + '/platform-config').expect(200)).body.data.name, 'MyEgate');
    await patch('features').send({ version: 0, reason: 'Temporarily pause demo and visitor requests', values: { demoBooking: false, visitors: false } }).expect(200);
    await bearer(api.get('/api/v1/admin/visitors'), member).expect(403);
    const lead = { submissionId: '58b42978-b07b-4a37-9146-6ed977d03dc5', fullName: 'Test Lead', email: 'settings@example.test', phone: '+919000000095',
      organizationName: 'Test Society', organizationType: 'Residential Societies', city: 'Surat', state: 'Gujarat', interestedModules: [], consent: true };
    const paused = await api.post('/api/demo-requests').send(lead).expect(503);
    assert.equal(paused.body.error.code, 'DEMO_BOOKING_UNAVAILABLE');
    assert.equal((await api.get(publicPath + '/landing-config').expect(200)).body.data.demoEnabled, false);
    await browser(bearer(api.post(root + '/reset-category'), admin)).send({
      category: 'features', version: 1, reason: 'Resume demo availability',
    }).expect(200);
    await bearer(api.get('/api/v1/admin/visitors'), member).expect(200);
    assert.equal((await api.get(publicPath + '/landing-config').expect(200)).body.data.demoEnabled, true);
    const registration = { basic: { name: 'Settings Registration Test', type: 'APARTMENT' }, address: {} };
    const createSociety = () => browser(bearer(api.post('/api/v1/super-admin/societies'), admin)).send(registration);
    await patch('registration').send({ version: 0, reason: 'Pause new society intake', values: { enabled: false } }).expect(200);
    assert.equal((await createSociety().expect(503)).body.error.code, 'SOCIETY_REGISTRATION_PAUSED');
    await patch('registration').send({ version: 1, reason: 'Require onboarding review', values: { enabled: true, requireActivation: true } }).expect(200);
    const pending = (await createSociety().expect(200)).body.data;
    assert.equal((await Society.findById(pending.id)).status, 'INACTIVE');
    await browser(bearer(api.post(root + '/reset-category'), admin)).send({
      category: 'registration', version: 2, reason: 'Restore onboarding defaults',
    }).expect(200);
  });

  test('demo requests are idempotent and lead operations require platform access', async () => {
    const payload = { submissionId: '70df4b50-b180-4a37-8e2b-073eeb288060', fullName: 'Fictional Demo Contact', email: 'example@example.test',
      phone: '+919000000098', organizationName: 'Fictional Pilot Society', organizationType: 'Residential Societies',
      city: 'Surat', state: 'Gujarat', totalFlats: 40, interestedModules: ['Society Notices'], consent: true };
    const path = '/api/demo-requests';
    await api.post(path).send({ ...payload, consent: false }).expect(400);
    const created = await api.post(path).send(payload).expect(201);
    const repeated = await api.post(path).send(payload).expect(200);
    assert.equal(repeated.body.data.referenceNumber, created.body.data.referenceNumber);
    assert.deepEqual(Object.keys(created.body.data), ['referenceNumber']);
    await api.get(path).expect(401);
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    const device = { deviceId: 'lead-test-device', platform: 'web', appVersion: '1.0.0' };
    const scoped = (await auth.createSession(await grant('9000000096'), device, 'web-admin')).tokens.accessToken;
    await bearer(api.get(path + '/stats'), scoped).expect(403);
    const operator = await User.create({ mobileNumber: '+919000000097', countryCode: '+91', platformRoles: ['SUPER_ADMIN'] });
    const access = (await auth.createSession(operator, device, 'web-admin')).tokens.accessToken;
    const list = (await bearer(api.get(path + '?q=Fictional'), access).expect(200)).body.data;
    assert.equal(list.total, 1);
    const id = list.items[0]._id;
    await bearer(api.patch(path + '/' + id + '/status'), scoped).send({ status: 'CONVERTED' }).expect(403);
    await bearer(api.patch(path + '/' + id + '/status'), access).send({ status: 'DEMO_SCHEDULED', followUpDate: '2026-12-10T08:30:00.000Z' }).expect(200);
    await bearer(api.patch(path + '/' + id + '/assign'), access).send({ assignedTo: operator.id }).expect(200);
    await bearer(api.post(path + '/' + id + '/notes'), access).send({ text: 'Pilot walkthrough scheduled' }).expect(200);
    const detail = (await bearer(api.get(path + '/' + id), access).expect(200)).body.data;
    assert.equal(detail.status, 'DEMO_SCHEDULED');
    assert.equal(detail.assignedTo, operator.id);
    assert.equal(detail.notes[0].authorId, operator.id);
    assert.equal((await bearer(api.get(path + '/stats'), access).expect(200)).body.data.statuses.DEMO_SCHEDULED, 1);
    await DemoRequest.updateOne({ _id: id }, { $push: { notes: { $each: Array.from({ length: 99 }, () =>
      ({ text: 'Fictional follow-up', authorId: operator.id, createdAt: new Date() })) } } });
    await bearer(api.post(path + '/' + id + '/notes'), access).send({ text: 'Over capacity' }).expect(409);
    const retained = await DemoRequest.findById(id).select('+notes').lean();
    assert.equal(retained.notes.length, 100);
    assert.equal(retained.notes[0].text, 'Pilot walkthrough scheduled');
  });

  test('developer login uses only seeded administrators, rotates sessions and maintains tenant boundaries', async () => {
    const [platform, admin, resident] = devAccounts;
    const dev = request(createApp({ ...config, NODE_ENV: 'development', HOST: '127.0.0.1',
      MONGODB_URI: 'mongodb://127.0.0.1/myegate_staging', REDIS_URL: 'redis://127.0.0.1',
      devLogin: { otp: '123456', mobiles: new Set([platform.mobileNumber, admin.mobileNumber]) },
    }, redis, provider, logger));
    const login = (mobileNumber, code = '123456') => browser(dev.post('/api/v1/auth/dev/login')).send({ mobileNumber, otp: code });
    await login(platform.mobileNumber).expect(401);
    for (const fixture of [platform, admin, resident]) {
      await User.create({ _id: fixture.id, mobileNumber: fixture.mobileNumber, countryCode: '+91',
        fullName: fixture.fullName, platformRoles: fixture === platform ? ['SUPER_ADMIN'] : [] });
    }
    await login(admin.mobileNumber).expect(403);
    await AdminGrant.create({ userId: admin.id, societyId: first.id, role: 'SOCIETY_ADMIN' });
    await login(admin.mobileNumber, '999999').expect(401);
    await login(resident.mobileNumber).expect(401);
    const owner = await login(platform.mobileNumber).expect(200);
    assert.equal(owner.body.data.account.administrator.role, 'SUPER_ADMIN');
    await bearer(dev.get('/api/v1/super-admin/societies'), owner.body.data.accessToken).expect(200);
    const signed = await login(admin.mobileNumber).expect(200);
    assert.equal(signed.body.data.account.administrator.role, 'SOCIETY_ADMIN');
    assert.equal(signed.body.data.account.activeSociety.id, first.id);
    assert.equal(signed.body.data.refreshToken, undefined);
    assert.match(signed.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
    await bearer(dev.get('/api/v1/auth/me'), signed.body.data.accessToken).expect(200);
    await browser(bearer(dev.post('/api/v1/auth/switch-society'), signed.body.data.accessToken)).send({ societyId: second.id }).expect(403);
    const restored = await browser(dev.post('/api/v1/auth/refresh')).set('Cookie', cookie(signed)).expect(200);
    assert.notEqual(cookie(restored), cookie(signed));
    await browser(dev.post('/api/v1/auth/logout')).set('Cookie', cookie(restored)).expect(200);
    await bearer(dev.get('/api/v1/auth/me'), restored.body.data.accessToken).expect(401);
    const stored = await User.findById(admin.id);
    assert.ok(stored.lastLoginAt);
    assert.equal(stored.mobileVerifiedAt, undefined);
    await User.updateOne({ _id: admin.id }, { $set: { status: 'suspended' } });
    await login(admin.mobileNumber).expect(403);
  });

  test('OTP grants a portal session only to a seeded administrator and restores it by rotating its HttpOnly cookie', async () => {
    const number = '9876543241';
    const admin = await grant(number);
    const signed = await otp(number, 200);
    assert.equal(signed.body.data.refreshToken, undefined);
    assert.match(signed.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
    const access = signed.body.data.accessToken;
    assert.equal(signed.body.data.account.activeSociety.id, first.id);
    assert.deepEqual((await bearer(api.get('/api/v1/auth/me/roles'), access).expect(200)).body.data, ['SOCIETY_ADMIN']);
    const info = await bearer(api.get('/api/v1/admin/bootstrap'), access).expect(200);
    assert.equal(info.body.data.administrator.id, admin.id);
    assert.deepEqual(info.body.data.societies.map(item => item.id), [first.id]);
    await browser(bearer(api.post('/api/v1/auth/switch-society'), access)).send({ societyId: second.id }).expect(403);
    const restored = await browser(api.post('/api/v1/auth/refresh')).set('Cookie', cookie(signed)).expect(200);
    assert.notEqual(cookie(signed), cookie(restored));
    assert.notEqual(access, restored.body.data.accessToken);
    await browser(api.post('/api/v1/auth/refresh')).set('Cookie', cookie(signed)).expect(401);
    await bearer(api.get('/api/v1/admin/bootstrap'), restored.body.data.accessToken).expect(401);
  });

  test('resident OTP creates no administrator session and mobile credentials cannot enter the portal', async () => {
    const number = '9876543242';
    const resident = await User.create({ mobileNumber: '+91' + number, countryCode: '+91' });
    const denied = await otp(number, 403);
    assert.equal(denied.headers['set-cookie'], undefined);
    assert.equal(await Session.countDocuments({ userId: resident.id }), 0);
    const challenges = new Challenges(config, redis, provider);
    const other = '9876543243';
    await grant(other);
    const challenge = await challenges.send('+91' + other);
    const auth = new AuthService(config, challenges);
    const session = await auth.login({ challengeId: challenge.challengeId, otp: codes.get('+91' + other),
      device: { deviceId: 'resident-test', platform: 'android', appVersion: '1.0.0' } });
    await bearer(api.get('/api/v1/admin/bootstrap'), session.accessToken).expect(401);
    await browser(api.post('/api/v1/auth/refresh')).set('Cookie', 'myegate-admin=' + session.refreshToken).expect(401);
    await auth.authenticate('Bearer ' + session.accessToken);
  });

  test('production cookie is Secure and grants are rechecked on protected operations', async () => {
    const number = '9876543244';
    const admin = await grant(number, 'MAINTENANCE_MANAGER');
    const production = request(createApp({ ...config, NODE_ENV: 'production' }, redis, provider, logger));
    const signed = await otp(number, 200, production);
    assert.match(signed.headers['set-cookie'][0], /^__Host-myegate-admin=.*; HttpOnly; Secure; SameSite=Strict/);
    const token = signed.body.data.accessToken;
    const session = await bearer(production.get('/api/v1/auth/sessions'), token).expect(200);
    assert.equal(session.body.data.items[0].current, true);
    await AdminGrant.updateOne({ userId: admin.id }, { $set: { status: 'REVOKED' } });
    await bearer(production.get('/api/v1/admin/bootstrap'), token).expect(403);
    await browser(production.post('/api/v1/auth/logout')).set('Cookie', cookie(signed)).expect(200);
    await bearer(production.get('/api/v1/admin/bootstrap'), token).expect(401);
    // SEC-08: a production server does not publish its route map; development still does.
    await production.get('/api/openapi.json').expect(404);
    await production.get('/api/docs/').expect(404);
    assert.ok((await api.get('/api/openapi.json').expect(200)).body.openapi);
  });

  test('dashboard aggregate reads actual society records and filters private notifications by account', async () => {
    const number = '9876543245';
    const admin = await grant(number);
    const signed = await otp(number, 200);
    const token = signed.body.data.accessToken;
    const dashboardPath = '/api/v1/admin/dashboard?societyId=';
    const block = await Block.create({ societyId: first.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 8 });
    const unit = await Flat.create({ societyId: first.id, blockId: block.id, flatNumber: '302', floorNumber: 3 });
    const otherUnit = await Flat.create({ societyId: first.id, blockId: block.id, flatNumber: '101', floorNumber: 1 });
    await SocietyMembership.create([
      { userId: admin.id, societyId: first.id, flatId: unit.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED' },
      { userId: admin.id, societyId: first.id, flatId: otherUnit.id, residentType: 'FAMILY_MEMBER', role: 'FAMILY_MEMBER', status: 'APPROVED' },
    ]);
    const scope = { societyId: first.id, flatId: unit.id };
    await Visitor.create([{ ...scope, status: 'CHECKED_IN', fullName: 'Verified Fixture Visitor', purpose: 'Family visit' },
      { ...scope, societyId: second.id, status: 'PENDING', fullName: 'Foreign Visitor' }]);
    await Notice.create([{ societyId: first.id, title: 'Water supply update', category: 'Maintenance', publishedAt: new Date(Date.now() - 1000) },
      { societyId: second.id, title: 'Foreign notice', publishedAt: new Date() }]);
    await Delivery.create({ ...scope, status: 'PENDING' });
    await MaintenanceRequest.create({ ...scope, status: 'OPEN', title: 'Lobby lighting' });
    await AmenityBooking.create({ societyId: first.id, userId: admin.id, amenityId: unit.id,
      startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000), status: 'APPROVED' });
    await Vehicle.create({ ...scope, registrationNumber: 'TEST REGISTRATION', status: 'ACTIVE' });
    await CommunityEvent.create({ societyId: first.id, title: 'Resident meeting', startsAt: new Date(Date.now() + 3600000), status: 'PUBLISHED' });
    const own = await Notification.create({ societyId: first.id, userId: admin.id, title: 'New item', message: 'Test', type: 'NOTICE' });
    const foreign = await Notification.create({ societyId: second.id, userId: admin.id, title: 'Foreign item', message: 'Test', type: 'NOTICE' });
    const result = (await bearer(api.get(dashboardPath + first.id), token).expect(200)).body.data;
    assert.deepEqual(result.metrics, { totalResidents: 1, visitorsToday: 1, visitorsYesterday: 0, pendingDeliveries: 1,
      activeMaintenanceRequests: 1, amenityBookings: 1, registeredVehicles: 1 });
    assert.deepEqual(result.occupancy, { total: 2, occupied: 2, vacant: 0 });
    assert.equal(result.recentVisitors[0].flatNumber, 'A-302');
    assert.equal(result.recentVisitors[0].title, 'Verified Fixture Visitor');
    assert.deepEqual(result.notices.map(item => item.title), ['Water supply update']);
    assert.deepEqual(result.events.map(item => item.title), ['Resident meeting']);
    assert.equal(result.unreadNotifications, 1);
    await bearer(api.get(dashboardPath + second.id), token).expect(403);
    const inbox = await bearer(api.get('/api/v1/admin/notifications?societyId=' + first.id), token).expect(200);
    assert.deepEqual(inbox.body.data.map(item => item.id), [own.id]);
    await browser(bearer(api.patch('/api/v1/admin/notifications/' + foreign.id + '/read?societyId=' + first.id), token)).expect(200);
    assert.equal((await Notification.findById(foreign.id)).isRead, false);
    await browser(bearer(api.patch('/api/v1/admin/notifications/' + own.id + '/read?societyId=' + first.id), token)).expect(200);
    assert.equal((await Notification.findById(own.id)).isRead, true);
    await AdminGrant.create({ userId: admin.id, societyId: second.id, role: 'SOCIETY_ADMIN' });
    await browser(bearer(api.post('/api/v1/auth/switch-society'), token)).send({ societyId: second.id }).expect(200);
    const switched = (await bearer(api.get(dashboardPath + second.id), token).expect(200)).body.data;
    assert.deepEqual(switched.notices.map(item => item.title), ['Foreign notice']);
    assert.equal(switched.metrics.totalResidents, 0);
  });

  test('role permissions redact dashboard sections and block direct access to their corresponding APIs', async () => {
    const number = '9876543246';
    await grant(number, 'MAINTENANCE_MANAGER');
    const token = (await otp(number, 200)).body.data.accessToken;
    const query = '?societyId=' + first.id;
    const overview = (await bearer(api.get('/api/v1/admin/dashboard' + query), token).expect(200)).body.data;
    assert.equal(overview.metrics.totalResidents, null);
    assert.equal(overview.metrics.visitorsToday, null);
    assert.equal(overview.recentVisitors, null);
    assert.equal(overview.maintenance[0].title, 'Lobby lighting');
    await bearer(api.get('/api/v1/admin/dashboard/visitor-activity' + query), token).expect(403);
    await bearer(api.get('/api/v1/admin/dashboard/maintenance-summary' + query), token).expect(200);
  });

  test('visitor dates use the society timezone and validate custom ranges', async () => {
    const number = '9876543247';
    await grant(number);
    const token = (await otp(number, 200)).body.data.accessToken;
    const unit = await Flat.findOne({ societyId: first.id, flatNumber: '302' });
    await Visitor.collection.insertMany([
      { societyId: first._id, flatId: unit._id, status: 'REJECTED', createdAt: new Date('2026-07-18T18:29:59Z') },
      { societyId: first._id, flatId: unit._id, status: 'APPROVED', createdAt: new Date('2026-07-18T18:30:00Z') },
      { societyId: second._id, flatId: unit._id, status: 'APPROVED', createdAt: new Date('2026-07-18T18:30:00Z') },
    ]);
    const base = '/api/v1/admin/dashboard/visitor-activity?societyId=' + first.id;
    const chart = (await bearer(api.get(base + '&from=2026-07-18&to=2026-07-19'), token).expect(200)).body.data;
    assert.deepEqual(chart.items, [
      { date: '2026-07-18', total: 1, approved: 0, checkedIn: 0, rejected: 1 },
      { date: '2026-07-19', total: 1, approved: 1, checkedIn: 0, rejected: 0 },
    ]);
    await bearer(api.get(base + '&from=2026-07-19'), token).expect(400);
    await bearer(api.get(base + '&from=2026-01-01&to=2026-07-19'), token).expect(400);
  });
  test('production overview requires its session society, counts actual local check-ins, and handles empty records', async () => {
    const number = '9876543248';
    const admin = await grant(number);
    await AdminGrant.create({ userId: admin.id, societyId: second.id, role: 'SOCIETY_ADMIN' });
    const token = (await otp(number, 200)).body.data.accessToken;
    const get = path => bearer(api.get('/api/v1' + path), token);
    const choose = id => browser(bearer(api.post('/api/v1/auth/switch-society'), token)).send({ societyId: id });
    await get('/admin/dashboard/overview').expect(409);
    await choose(first.id).expect(200);
    assert.equal((await get('/admin/bootstrap').expect(200)).body.data.activeSociety.id, first.id);
    await get('/admin/dashboard/overview?societyId=' + second.id).expect(400);
    const flat = await Flat.findOne({ societyId: first.id });
    const now = new Date();
    await Visitor.collection.insertMany([
      { societyId: first._id, flatId: flat._id, fullName: 'Actual check-in', status: 'CHECKED_OUT', createdAt: new Date(+now - 2 * 86400000), checkedInAt: now },
      { societyId: first._id, flatId: flat._id, fullName: 'Missing timestamp', status: 'CHECKED_IN', createdAt: now },
      { societyId: second._id, flatId: flat._id, fullName: 'Other society', status: 'CHECKED_IN', createdAt: now },
    ]);
    const data = (await get('/admin/dashboard/overview?period=today').expect(200)).body.data;
    assert.equal(data.society.id, first.id);
    assert.equal(data.statistics.visitorsToday, 1);
    assert.equal(data.statistics.totalOwners, 1);
    assert.equal(data.statistics.totalFlats, 2);
    assert.equal(data.recentVisitors[0].title, 'Actual check-in');
    const activity = (await get('/admin/activities').expect(200)).body.data;
    const arrivals = activity.filter(row => row.type === 'visitor:checked-in');
    assert.equal(arrivals.length, 1);
    assert.equal(arrivals[0].timestamp, now.toISOString());
    const chart = (await get('/admin/dashboard/visitor-activity?period=today').expect(200)).body.data;
    assert.equal(chart.series[0].checkedIn, 1);
    const lookup = (await get('/admin/search?q=actual').expect(200)).body.data;
    assert.deepEqual(lookup.map(item => item.label), ['Actual check-in']);
    assert.deepEqual((await get('/admin/search?q=Other%20society').expect(200)).body.data, []);
    await get('/admin/search?q=%5B.%2A%5D').expect(200);
    const delivery = (await get('/admin/dashboard/delivery-trends?period=today').expect(200)).body.data;
    assert.equal(delivery.total, 1);
    assert.equal(delivery.percentChange, null);
    const growth = (await get('/admin/dashboard/resident-growth?period=last30').expect(200)).body.data;
    assert.equal(growth.items.length, 30);
    const notice = await Notification.create({ societyId: first.id, userId: admin.id, title: 'Delete me', message: 'Fixture', type: 'NOTICE' });
    await browser(bearer(api.delete('/api/v1/admin/notifications/' + notice.id), token)).expect(200);
    assert.equal(await Notification.exists({ _id: notice.id }), null);
    await choose(second.id).expect(200);
    const empty = (await get('/admin/dashboard/overview?period=today').expect(200)).body.data;
    assert.equal(empty.statistics.visitorsToday, 0);
    assert.equal(empty.statistics.occupiedFlats, 0);
    assert.deepEqual(empty.recentVisitors, []);
    await AdminGrant.updateOne({ userId: admin.id, societyId: second.id }, { $set: { status: 'REVOKED' } });
    await get('/admin/dashboard/overview').expect(409);
  });

  test('platform registration, editing, invitation, revocation, and archival use shared identities', async () => {
    const number = '9876543222';
    await User.create({ mobileNumber: '+91' + number, countryCode: '+91', platformRoles: ['SUPER_ADMIN'] });
    const invitations = [];
    const registrationApi = request(createApp(config, redis, provider, logger, async (mobile, society) => { invitations.push({ mobile, society }); }));
    const platformToken = (await otp(number, 200, registrationApi)).body.data.accessToken;
    const call = (method, path, body, token = platformToken) => {
      const req = bearer(registrationApi[method]('/api/v1' + path), token);
      if (method !== 'get') browser(req);
      return body === undefined ? req : req.send(body);
    };
    const base = '/super-admin/societies';
    const registration = {
      basic: { name: 'Cedar Court', type: 'VILLA_COMMUNITY' },
      address: { city: 'Surat', state: 'Gujarat', postalCode: '395007' },
      contact: { officeOpeningTime: '09:00' },
      administrator: { mobileNumber: '+919876543223', fullName: 'Cedar Administrator' },
    };
    await call('post', base, { ...registration, address: { postalCode: '395' } }).expect(400);
    await call('post', base, { ...registration, basic: { ...registration.basic, name: 'Rejected creation' },
      administrator: { ...registration.administrator, status: 'APPROVED' } }).expect(400);
    assert.equal(await Society.exists({ name: 'Rejected creation' }), null);
    const { id, code, invitation } = (await call('post', base, registration).expect(200)).body.data;
    assert.equal(invitation, 'SENT');
    const record = await Society.findById(id);
    assert.match(record.slug, /^cedar-court-/);
    assert.equal(record.addressDetails.postalCode, '395007');
    await assert.rejects(Society.create({ name: 'Duplicate', societyCode: code }), error => error.code === 11000);
    const pending = await User.findOne({ mobileNumber: '+919876543223' });
    assert.equal(pending.mobileVerifiedAt, undefined);
    const path = base + '/' + id;
    await call('post', path + '/admins', { mobileNumber: pending.mobileNumber }).expect(200);
    assert.equal(await AdminGrant.countDocuments({ societyId: id, userId: pending.id }), 1);
    assert.deepEqual(invitations, [{ mobile: pending.mobileNumber, society: 'Cedar Court' }]);
    const adminToken = (await otp('9876543223', 200)).body.data.accessToken;
    assert.equal((await call('get', '/admin/bootstrap', undefined, adminToken).expect(200)).body.data.activeSociety.id, id);
    await call('get', '/admin/society/settings', undefined, adminToken).expect(200);
    await call('patch', '/admin/society/settings', { maintenanceEnabled: false }, adminToken).expect(200);
    await call('patch', '/admin/society/settings', { societyId: first.id }, adminToken).expect(400);
    await call('get', '/admin/visitors?societyId=' + first.id, undefined, adminToken).expect(400);
    await call('get', '/admin/search?q=Cedar&societyId=' + first.id, undefined, adminToken).expect(400);
    await call('get', '/admin/residents/export?societyId=' + first.id, undefined, adminToken).expect(400);
    await call('get', '/admin/residents/export', undefined, adminToken).expect(200);
    const foreignBlock = await Block.create({ societyId: second.id, blockCode: 'CT', blockName: 'Court Wing', totalFloors: 1 });
    const foreignFlat = await Flat.create({ societyId: second.id, blockId: foreignBlock.id, flatNumber: '801', floorNumber: 8 });
    const foreignMember = await SocietyMembership.create({ userId: pending.id, societyId: second.id, flatId: foreignFlat.id,
      residentType: 'TENANT', role: 'RESIDENT_TENANT', status: 'PENDING' });
    const ownBlock = await Block.create({ societyId: id, blockCode: 'OWN', blockName: 'Cedar Wing', totalFloors: 1 });
    const ownFlat = await Flat.create({ societyId: id, blockId: ownBlock.id, flatNumber: 'A101', floorNumber: 1 });
    const ownMember = await SocietyMembership.create({ userId: pending.id, societyId: id, flatId: ownFlat.id,
      residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED' });
    const foreignRecords = '/admin/societies/' + second.id + '/records/blocks';
    await call('patch', foreignRecords + '/' + foreignBlock.id, { blockName: 'Forbidden update' }, adminToken).expect(403);
    await call('delete', foreignRecords + '/' + foreignBlock.id, undefined, adminToken).expect(403);
    const ownRecords = '/admin/societies/' + id + '/records/blocks';
    await call('patch', ownRecords + '/' + foreignBlock.id, { blockName: 'Forbidden update' }, adminToken).expect(404);
    await call('delete', ownRecords + '/' + foreignBlock.id, undefined, adminToken).expect(404);
    const unchanged = await Block.findById(foreignBlock.id).lean();
    assert.equal(unchanged.blockName, 'Court Wing');
    assert.equal(unchanged.status, 'ACTIVE');
    await call('patch', '/admin/residents/' + foreignMember.id + '/approval', { status: 'APPROVED' }, adminToken).expect(404);
    await call('patch', '/admin/residents/' + foreignMember.id + '/approval', { status: 'APPROVED', societyId: second.id }, adminToken).expect(400);
    assert.equal((await SocietyMembership.findById(foreignMember.id)).status, 'PENDING');
    await SocietyMembership.updateOne({ _id: foreignMember.id, societyId: second.id }, { $set: { status: 'APPROVED' } });
    for (const route of ['/admin/residents', '/admin/residents/export']) {
      const owners = (await call('get', route + '?residentType=OWNER', undefined, adminToken).expect(200)).body.data;
      assert.deepEqual(owners.items.map(row => row._id), [ownMember.id]);
      const tenants = (await call('get', route + '?residentType=TENANT', undefined, adminToken).expect(200)).body.data;
      assert.equal(tenants.pagination.total, 0);
      await call('get', route + '?residentType=SOCIETY_ADMIN', undefined, adminToken).expect(400);
    }
    const otherVisitor = await Visitor.create({ societyId: second.id, flatId: foreignFlat.id, fullName: 'Cedar Foreign Visitor', status: 'PENDING' });
    const ownVisitors = (await call('get', '/admin/visitors', undefined, adminToken).expect(200)).body.data.items;
    assert.ok(ownVisitors.every(visitor => visitor._id !== otherVisitor.id));
    const ownSearch = (await call('get', '/admin/search?q=Cedar%20Foreign', undefined, adminToken).expect(200)).body.data;
    assert.deepEqual(ownSearch, []);
    const ownGuard = await SecurityGuard.create({ societyId: id, userId: pending.id, status: 'ACTIVE' });
    const otherGuard = await SecurityGuard.create({ societyId: second.id, userId: pending.id, status: 'ACTIVE' });
    const guards = (await call('get', '/admin/guards', undefined, adminToken).expect(200)).body.data.items;
    assert.deepEqual(guards.map(guard => [guard._id, guard.fullName]), [[ownGuard.id, pending.fullName]]);
    assert.ok(guards.every(guard => guard._id !== otherGuard.id));
    await call('post', path + '/admins', { mobileNumber: pending.mobileNumber }, adminToken).expect(403);
    await call('get', '/admin/societies/' + first.id + '/members', undefined, adminToken).expect(403);
    await call('patch', path, { version: 0, data: { basic: { ...registration.basic, name: 'Cedar Grove' } } }).expect(200);
    const listing = (await call('get', base + '?q=Grove&city=Surat&state=Gujarat&limit=1').expect(200)).body.data;
    assert.equal(listing.pagination.total, 1);
    assert.equal(listing.items[0].id, id);
    await call('patch', path, { version: 1, data: { modules: { maintenance: false } } }).expect(200);
    const locked = (await call('get', '/admin/society/settings', undefined, adminToken).expect(200)).body.data;
    assert.deepEqual(locked.lockedFeatures, ['maintenanceEnabled']);
    assert.equal(locked.maintenanceEnabled, false);
    const blocked = await call('patch', '/admin/society/settings', { maintenanceEnabled: true }, adminToken).expect(409);
    assert.equal(blocked.body.error.code, 'PLATFORM_FEATURE_DISABLED');
    await call('get', '/admin/maintenance/requests', undefined, adminToken).expect(403);
    await call('patch', '/admin/society/settings', { defaultLanguage: 'en-IN' }, adminToken).expect(200);
    await call('patch', '/admin/societies/' + id, { version: 2, data: { basic: { name: 'Cedar Grove' } } }, adminToken).expect(200);
    await call('patch', '/admin/society/settings', { maintenanceEnabled: true }, adminToken).expect(409);
    await call('patch', path + '/status', { status: 'SUSPENDED' }).expect(200);
    const suspended = await call('get', '/admin/flats', undefined, adminToken).expect(403);
    assert.equal(suspended.body.error.code, 'SOCIETY_SUSPENDED');
    await call('patch', path + '/status', { status: 'ACTIVE' }).expect(200);
    await call('get', '/admin/flats', undefined, adminToken).expect(200);
    await call('delete', path).expect(200);
    await call('get', '/admin/flats', undefined, adminToken).expect(403);
    await call('delete', path + '/admins/' + pending.id).expect(200);
    await call('delete', path + '/admins/' + pending.id).expect(404);
    await call('get', '/admin/society', undefined, adminToken).expect(401);
    const archived = await Society.findById(id);
    assert.equal(archived.status, 'ARCHIVED');
    assert.ok(archived.deletedAt);
    assert.ok((await call('get', path + '/audit-logs').expect(200)).body.data.items.length >= 6);
    assert.equal((await call('get', base + '?q=Cedar Grove').expect(200)).body.data.pagination.total, 0);
  });

  test('society setup isolates drafts, files and modules, and activates shared infrastructure', async () => {
    const operator = await User.create({ fullName: 'Test platform operator', mobileNumber: '+919876543288', countryCode: '+91', profileCompleted: true });
    const platform = request(createApp({ ...config, platformAdminIds: operator.id }, redis, provider, logger));
    const owner = await grant('9876543289');
    const ownerSignIn = await otp('9876543289', 200);
    const signed = await otp('9876543288', 200, platform);
    const access = signed.body.data.accessToken;
    const call = (method, path, body, client = platform, token = access) => {
      const req = bearer(client[method]('/api/v1' + path), token);
      if (method !== 'get') browser(req);
      return body === undefined ? req : req.send(body);
    };
    const list = (await call('get', '/admin/bootstrap').expect(200)).body.data;
    assert.equal(list.platformAdmin, true);
    assert.equal(list.activeSociety, null);
    const basic = { basic: { name: 'Setup fixture' } };
    await call('post', '/admin/societies', basic, api, ownerSignIn.body.data.accessToken).expect(403);
    const created = (await call('post', '/admin/societies', basic).expect(200)).body.data;
    const id = created.id;
    const path = '/admin/societies/' + id;
    assert.match(created.code, /^MYE-/);
    await assert.rejects(Society.create({ name: 'Duplicate', societyCode: created.code }), error => error.code === 11000);
    await call('get', path, undefined, api, ownerSignIn.body.data.accessToken).expect(403);
    await call('post', path + '/activate').expect(400);
    const block = { code: 'A', name: 'A Wing', floors: 2, flatsPerFloor: 2, numbering: 'COMPACT' };
    await call('post', path + '/preview', { infrastructure: { blocks: [block, block] } }).expect(409);
    const planned = { basic: { name: 'Setup fixture', type: 'APARTMENT' },
      address: { line1: 'Test street', city: 'Ahmedabad', timezone: 'Asia/Kolkata' },
      infrastructure: { blocks: [block], entryGates: 1, parkingSlots: 2 },
      management: { committee: [{ phone: '+919876543290', position: 'CHAIRMAN' }] }, security: { amenities: ['Library'] },
      modules: { visitors: false } };
    const saved = (await call('patch', path, { version: created.version, data: planned }).expect(200)).body.data;
    await call('patch', path, { version: created.version, data: basic }).expect(409);
    assert.equal((await call('get', path).expect(200)).body.data.version, saved.version);
    assert.equal((await call('post', path + '/preview', planned).expect(200)).body.data[0].totalFlats, 4);
    await call('post', path + '/documents', { kind: 'PAN', name: 'fake.pdf', mime: 'application/pdf', content: 'YWJj' }).expect(400);
    const file = (await call('post', path + '/documents', { kind: 'REGISTRATION', name: 'registration.pdf', mime: 'application/pdf',
      content: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') }).expect(200)).body.data;
    await call('get', path + '/documents/' + file.id, undefined, api, ownerSignIn.body.data.accessToken).expect(403);
    assert.equal((await call('get', path + '/documents/' + file.id).expect(200)).body.data.mime, 'application/pdf');
    await call('post', path + '/activate').expect(200);
    await call('post', path + '/activate').expect(409);
    const metrics = (await call('get', path + '/summary').expect(200)).body.data;
    assert.deepEqual(metrics, { blocks: 1, flats: 4, occupied: 0, vacant: 4, residents: 0, owners: 0, tenants: 0, administrators: 0 });
    assert.equal(await Floor.countDocuments({ societyId: id }), 2);
    const beforeOtp = await SocietyCommittee.findOne({ societyId: id });
    assert.equal(beforeOtp.acceptedAt, undefined);
    const committee = await otp('9876543290', 200, platform);
    const committeeBootstrap = (await call('get', '/admin/bootstrap', undefined, platform, committee.body.data.accessToken).expect(200)).body.data;
    assert.equal(committeeBootstrap.activeSociety.role, 'COMMITTEE_MEMBER');
    assert.equal(committeeBootstrap.canSetup, false);
    assert.ok((await SocietyCommittee.findOne({ societyId: id })).acceptedAt);
    await call('post', '/auth/switch-society', { societyId: id }).expect(403);
    await call('get', '/admin/dashboard/visitor-activity').expect(403);
    await call('get', '/admin/dashboard/visitor-activity', undefined, platform, committee.body.data.accessToken).expect(403);
    const unit = await Flat.findOne({ societyId: id, flatNumber: '101' });
    await SocietyMembership.create({ userId: owner.id, societyId: id, flatId: unit.id,
      role: 'RESIDENT_OWNER', residentType: 'OWNER', status: 'APPROVED' });
    await Visitor.create({ societyId: id, flatId: unit.id, status: 'PENDING' });
    const challenges = new Challenges(config, redis, provider);
    const phone = '+919876543291';
    const challenge = await challenges.send(phone);
    const auth = new AuthService(config, challenges);
    const mobile = await auth.login({ challengeId: challenge.challengeId, otp: codes.get(phone),
      device: { deviceId: 'mobile-setup-test', platform: 'android', appVersion: '1.0.0' } });
    await User.updateOne({ _id: mobile.user.id }, { $set: { fullName: 'Mobile fixture', profileCompleted: true } });
    await SocietyMembership.create({ userId: mobile.user.id, societyId: id, flatId: unit.id,
      role: 'RESIDENT_TENANT', residentType: 'TENANT', status: 'APPROVED' });
    const view = await residentDashboard(await auth.authenticate('Bearer ' + mobile.accessToken));
    assert.equal(view.society.name, 'Setup fixture');
    assert.equal(view.counts.pendingVisitorCount, 0);
    await call('delete', path + '/records/flats/' + unit.id).expect(409);
    await call('delete', path + '/records/blocks/' + unit.blockId).expect(409);
    await call('get', path + '/members').expect(403);
    await call('post', '/super-admin/societies/' + id + '/admins', { mobileNumber: owner.mobileNumber, status: 'APPROVED' }).expect(200);
    const ownerToken = ownerSignIn.body.data.accessToken;
    await call('post', '/auth/switch-society', { societyId: id }, api, ownerToken).expect(200);
    const members = (await call('get', path + '/members', undefined, api, ownerToken).expect(200)).body.data.items;
    assert.equal(members.length, 2);
    await call('patch', path + '/status', { status: 'ARCHIVED' }).expect(200);
    const activities = (await call('get', path + '/audit-logs').expect(200)).body.data.items;
    assert.ok(activities.some(item => item.action === 'society.activated'));
  });
});
