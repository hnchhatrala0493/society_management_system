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
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { Society } = require('../dist/backend/src/resident/models');
const { SocietySettingChange } = require('../dist/backend/src/society-settings/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { AuditLog, setupModels, SocietySettings } = require('../dist/web/backend/src/setup/models');
const { setup } = require('../dist/web/backend/src/setup/schemas');

/* Society Settings in the Admin API. Test-only services, fictional data. */
describe('Society settings (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const tokens = {}, users = {};
  let api, redis, a, b;
  const call = (who, method, path, body, status = 200) => {
    let req = api[method]('/api/v1' + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
    if (who) req = req.set('Authorization', 'Bearer ' + (tokens[who] ?? who));
    return (body === undefined ? req : req.send(body)).then(res => { assert.equal(res.status, status, path + ' ' + JSON.stringify(res.body.error ?? {}) + (res.body.message ?? '')); return res.body.data ?? res.body; });
  };
  const base = '/admin/society-settings';
  const category = async (who, key) => (await call(who, 'get', base)).categories.find(item => item.key === key);
  async function save(who, key, change, status = 200) {
    const row = await category(who, key);
    return call(who, 'put', base + '/' + row.path, { revision: row.revision, values: { ...row.values, ...change } }, status);
  }

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_settings_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Session, AdminGrant, Society, SocietySettingChange, ...setupModels].map(model => model.init()));
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    [a, b] = await Society.create([{ name: 'Fictional Alpha', societyCode: 'WSA', timezone: 'Asia/Kolkata', setup: { basic: { name: 'Fictional Alpha' } } }, { name: 'Fictional Beta', societyCode: 'WSB', timezone: 'Asia/Kolkata' }]);
    const staff = [['admin', 'SOCIETY_ADMIN', [a]], ['adminB', 'SOCIETY_ADMIN', [b]], ['both', 'SOCIETY_ADMIN', [a, b]], ['secretary', 'COMMITTEE_MEMBER', [a]], ['treasurer', 'ACCOUNTANT', [a]], ['manager', 'SOCIETY_MANAGER', [a]],
      ['supervisor', 'SECURITY_SUPERVISOR', [a]], ['maintenance', 'MAINTENANCE_MANAGER', [a]], ['resident', null, []], ['platform', null, []]];
    for (const [index, [name, role, societies]] of staff.entries()) {
      const user = users[name] = await User.create({ mobileNumber: '+9190000080' + (10 + index), countryCode: '+91', fullName: 'Fictional ' + name, ...(name === 'platform' && { platformRoles: ['SUPER_ADMIN'] }) });
      for (const society of societies) await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, { deviceId: 'set-' + name, platform: 'web', appVersion: '1.0.0' }, 'web-admin')).tokens.accessToken;
    }
    // A resident's app session is not valid in the portal.
    tokens.appSession = (await auth.createSession(users.admin, { deviceId: 'set-app', platform: 'android', appVersion: '1.0.0' })).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('1. the Society Admin of A reads and saves every category of A', async () => {
    const all = await call('admin', 'get', base);
    assert.equal(all.society.id, a.id);
    assert.equal(all.categories.length, 12);
    // Maintenance mode of the apps has its own spec (statistics.spec.cjs).
    for (const row of all.categories.filter(item => !['maintenance', 'residentAppMaintenance', 'guardAppMaintenance'].includes(item.key))) {
      const flip = row.fields.find(field => field.type === 'boolean' && !['enabled', 'qrPassesEnabled'].includes(field.key));
      const saved = await save('admin', row.key, flip ? { [flip.key]: !row.values[flip.key] } : row.key === 'general' ? { description: 'Quiet homes' } : { defaultExpiryDays: 5 });
      if (flip) assert.equal(saved.values[flip.key], !row.values[flip.key], row.key);
    }
    await save('admin', 'maintenance', { enabled: true, amountMinor: 250000 });
    assert.equal((await call('admin', 'get', '/admin/billing/settings')).amountMinor, 250000); // the Billing page shows the same value
    assert.equal((await call('admin', 'get', base + '/history?limit=50')).pagination.total, 10);
    assert.equal(await AuditLog.countDocuments({ societyId: a.id, action: /^society\.settings\./, actorId: users.admin.id }) >= 10, true);
    assert.equal(await SocietySettings.countDocuments({ societyId: a.id }), 1);
    const row = await Society.findById(a.id).lean();
    assert.equal(row.setup.basic.description, 'Quiet homes');
    assert.ok(setup.safeParse(row.setup).success); // Society Setup can still open it
  });

  test('2-3. the Society Admin of A cannot read or change B', async () => {
    assert.equal((await call('admin', 'get', base + '?societyId=' + b.id)).society.id, a.id);
    const row = await category('admin', 'amenities');
    await call('admin', 'put', base + '/amenities', { revision: row.revision, societyId: b.id, values: row.values }, 400);
    await call('admin', 'put', base + '/amenities', { revision: row.revision, values: { ...row.values, societyId: b.id } }, 400);
    await call('admin', 'post', '/auth/switch-society', { societyId: b.id }, 403);
    assert.equal(await SocietySettings.countDocuments({ societyId: b.id }), 0);
    assert.deepEqual((await call('adminB', 'get', base + '/history')).items, []);
  });

  test('4-9, 12. other roles get 403, no session 401, and a foreign origin is refused', async () => {
    const row = await category('admin', 'visitors'), paths = (await call('admin', 'get', base)).categories.map(item => item.path);
    for (const who of ['secretary', 'treasurer', 'manager', 'supervisor', 'maintenance', 'resident', 'platform']) {
      for (const path of ['', '/history']) await call(who, 'get', base + path, undefined, 403);
      for (const path of paths) await call(who, 'put', base + '/' + path, { revision: row.revision, values: row.values }, 403);
      await call(who, 'put', base + '/visitors', {}, 403);
    }
    for (const who of [null, 'nonsense', 'appSession']) {
      await call(who, 'get', base, undefined, 401);
      await call(who, 'put', base + '/visitors', { revision: row.revision, values: row.values }, 401);
    }
    await api.put('/api/v1' + base + '/visitors').set('Authorization', 'Bearer ' + tokens.admin).set('Origin', 'https://example.org').set('X-MyEgate-Portal', '1').send({ revision: row.revision, values: row.values }).expect(403);
    await AdminGrant.updateOne({ userId: users.admin.id }, { $set: { status: 'REVOKED' } });
    await call('admin', 'get', base, undefined, 403);
    await AdminGrant.updateOne({ userId: users.admin.id }, { $set: { status: 'APPROVED' } });
  });

  test('10-11. switching societies loads the right settings and refuses a form of the other one', async () => {
    const use = society => call('both', 'post', '/auth/switch-society', { societyId: society.id });
    await call('both', 'get', base, undefined, 409);
    await use(a);
    const inA = await category('both', 'parking');
    await save('both', 'parking', { areas: ['Basement 1'] });
    await use(b);
    const all = await call('both', 'get', base);
    assert.equal(all.society.id, b.id);
    assert.deepEqual(all.categories.find(item => item.key === 'parking').values.areas, []);
    await call('both', 'put', base + '/parking', { revision: inA.revision, values: inA.values }, 409);
    await use(a);
    assert.deepEqual((await category('both', 'parking')).values.areas, ['Basement 1']);
    // Society Admin of A, only a committee member of B.
    await AdminGrant.updateOne({ userId: users.both.id, societyId: b.id }, { $set: { role: 'COMMITTEE_MEMBER' } });
    await use(b);
    await call('both', 'get', base, undefined, 403);
  });

  test('the feature switches stay in step and their changes are in the history', async () => {
    await call('admin', 'patch', '/admin/society/settings', { qrVisitorPassEnabled: false });
    assert.equal((await category('admin', 'visitors')).values.qrPassesEnabled, false);
    const [entry] = (await call('admin', 'get', base + '/history?category=switches')).items;
    assert.deepEqual(entry.changes.map(item => [item.field, item.from, item.to]), [['qrVisitorPassEnabled', true, false]]);
    await save('admin', 'visitors', { qrPassesEnabled: true });
    assert.equal((await call('admin', 'get', '/admin/society/settings')).qrVisitorPassEnabled, true);
  });

  test('only approved committee roles can be invited, and publishing follows the notice board settings', async () => {
    await save('admin', 'security', { committeeRoles: ['SECRETARY'] });
    const invite = (position, status) => call('admin', 'post', '/admin/societies/' + a.id + '/committee', { phone: '+919876543299', position }, status);
    await invite('TREASURER', 409);
    await invite('SECRETARY', 200);
    const notice = (who, status) => call(who, 'post', '/admin/notices', { title: 'Water', description: 'No water today', category: 'General', status: 'PUBLISHED' }, status);
    await save('admin', 'noticeBoard', { enabled: true, publishingRoles: [] });
    await notice('manager', 403);
    await notice('admin', 200);
  });
});
