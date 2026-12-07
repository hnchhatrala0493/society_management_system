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
const { Society, Block } = require('../dist/backend/src/resident/models');
const { ServiceCategory, SocietyServiceProvider, prepareSocietyServices, defaultCategories } = require('../dist/backend/src/society-services/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/* Run with TEST_MONGODB_URI and TEST_REDIS_URL pointing at test-only services. Fictional data only. */
describe('Society service directory (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'services-test-device', platform: 'web', appVersion: '1.0.0' };
  const base = '/api/v1/admin/society-services';
  const tokens = {};
  let api; let redis; let green; let silver; let blockA; let blockB; let closedBlock; let silverBlock; let categories; let adminId;
  const call = (method, role, path, body) => {
    const req = api[method](base + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
    if (role) req.set('Authorization', 'Bearer ' + tokens[role]);
    return body === undefined ? req : req.send(body);
  };
  const body = (changes = {}) => ({ categoryId: categories.plumbing, providerName: 'Fictional Ramesh', serviceName: 'Tap and pipe repair',
    primaryContact: '+91 98765 43210', ...changes });
  const create = async (changes, role = 'admin') => (await call('post', role, '', body(changes)).expect(200)).body.data;
  const failure = async (method, role, path, input, status) => (await call(method, role, path, input).expect(status)).body.error;

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_services_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), Block.init(), SocietyRoleBaseline.init(), SocietyRoleRevision.init(),
      ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    assert.equal(await prepareSocietyServices(), 12);
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    [green, silver] = await Society.create([{ name: 'Fictional Lake View', societyCode: 'SLAKE' }, { name: 'Fictional Hill View', societyCode: 'SHILL' }]);
    [blockA, blockB, closedBlock, silverBlock] = await Block.create([
      { societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 }, { societyId: green.id, blockName: 'B Wing', blockCode: 'B', totalFloors: 4 },
      { societyId: green.id, blockName: 'C Wing', blockCode: 'C', totalFloors: 4, status: 'INACTIVE' },
      { societyId: silver.id, blockName: 'H Wing', blockCode: 'H', totalFloors: 4 }]);
    categories = Object.fromEntries((await ServiceCategory.find().lean()).map(row => [row.slug, String(row._id)]));
    const staff = [['admin', 'SOCIETY_ADMIN', green], ['manager', 'SOCIETY_MANAGER', green], ['committee', 'COMMITTEE_MEMBER', green], ['silverAdmin', 'SOCIETY_ADMIN', silver]];
    for (const [index, [name, role, society]] of staff.entries()) {
      const user = await User.create({ mobileNumber: '+91900000405' + index, countryCode: '+91', fullName: 'Fictional ' + name });
      if (name === 'admin') adminId = user.id;
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    }
    const outsider = await User.create({ mobileNumber: '+919000004060', countryCode: '+91', fullName: 'Fictional Outsider' });
    tokens.outsider = (await auth.createSession(outsider, device, 'web-admin')).tokens.accessToken;
    tokens.mobile = (await auth.createSession(outsider, { ...device, platform: 'android' })).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('the seed adds the 12 default categories once and never reactivates one', async () => {
    await ServiceCategory.updateOne({ slug: 'painting' }, { $set: { isActive: false, name: 'Paint work' } });
    assert.equal(await prepareSocietyServices(), 0);
    const list = async () => (await api.get('/api/v1/service-categories').set('Authorization', 'Bearer ' + tokens.admin).expect(200)).body.data.items;
    assert.deepEqual((await list()).map(row => row.slug), defaultCategories.map(([, slug]) => slug).filter(slug => slug !== 'painting'));
    await ServiceCategory.updateOne({ slug: 'painting' }, { $set: { isActive: true, name: 'Painting' } });
    assert.deepEqual((await list()).map(row => row.name), defaultCategories.map(([name]) => name));
    await api.get('/api/v1/service-categories').expect(401);
  });

  test('the collections carry the required indexes', async () => {
    assert.equal(SocietyServiceProvider.collection.name, 'society_service_providers');
    const keys = (await SocietyServiceProvider.collection.indexes()).map(index => JSON.stringify(index.key));
    for (const key of [{ societyId: 1, isActive: 1 }, { societyId: 1, categoryId: 1 }, { societyId: 1, providerName: 1 }]) assert.ok(keys.includes(JSON.stringify(key)));
  });

  test('a Society Admin adds a plumber and an AC installer; the society comes from the session', async () => {
    const plumber = await create({ alternateContact: '+91 22 2345 6789', description: 'Line one\nLine two', availableTiming: 'Mon–Sat, 9 AM – 6 PM' });
    assert.equal(plumber.primaryContact, '+919876543210');
    assert.equal(plumber.alternateContact, '+912223456789');
    assert.equal(plumber.category.slug, 'plumbing');
    assert.deepEqual([plumber.coverage, plumber.blocks, plumber.isActive], ['ALL_BLOCKS', [], true]);
    const ac = await create({ categoryId: categories['ac-installation'], providerName: 'Fictional Cool Air', serviceName: 'Split AC installation',
      coverage: 'SELECTED_BLOCKS', blockIds: [blockA.id, blockA.id, blockB.id] });
    assert.deepEqual(ac.blocks.map(block => block.code), ['A', 'B']);
    const stored = await SocietyServiceProvider.findById(plumber.id).lean();
    assert.deepEqual([String(stored.societyId), String(stored.createdBy), typeof stored.primaryContact], [green.id, adminId, 'string']);
    assert.equal((await failure('post', 'admin', '', body({ societyId: silver.id }), 400)).code, 'VALIDATION_ERROR');
    assert.deepEqual((await call('get', 'admin', '/' + plumber.id).expect(200)).body.data, plumber);
  });

  test('the alternate contact is optional and can be cleared', async () => {
    assert.equal((await create({})).alternateContact, null);
    assert.equal((await create({ alternateContact: '' })).alternateContact, null);
    const row = await create({ alternateContact: '+14155552671' });
    const cleared = (await call('put', 'admin', '/' + row.id, body()).expect(200)).body.data;
    assert.equal(cleared.alternateContact, null);
    assert.ok(!('alternateContact' in await SocietyServiceProvider.findById(row.id).lean()));
  });

  test('invalid contact numbers are refused and name the field', async () => {
    for (const primaryContact of ['9876543210', '+91 12345', '+999 9876543210', 'call me', '+91987654321012', '+91 98765 4321x']) {
      const error = await failure('post', 'admin', '', body({ primaryContact }), 400);
      assert.deepEqual([primaryContact, error.code, error.details[0].path], [primaryContact, 'INVALID_CONTACT', 'primaryContact']);
    }
    assert.equal((await failure('post', 'admin', '', body({ alternateContact: '12' }), 400)).details[0].path, 'alternateContact');
    assert.equal((await failure('post', 'admin', '', body({ alternateContact: '+919876543210' }), 400)).code, 'INVALID_CONTACT');
    assert.equal((await failure('post', 'admin', '', body({ primaryContact: 9876543210 }), 400)).code, 'VALIDATION_ERROR');
  });

  test('category and block references are validated against active records of the same society', async () => {
    const selected = blockIds => body({ coverage: 'SELECTED_BLOCKS', blockIds });
    assert.equal((await failure('post', 'admin', '', selected([]), 400)).code, 'BLOCKS_REQUIRED');
    assert.equal((await failure('post', 'admin', '', selected([silverBlock.id]), 400)).code, 'INVALID_BLOCK');
    assert.equal((await failure('post', 'admin', '', selected([blockA.id, closedBlock.id]), 400)).code, 'INVALID_BLOCK');
    assert.equal((await failure('post', 'admin', '', selected(['not-an-id']), 400)).code, 'VALIDATION_ERROR');
    assert.equal((await failure('post', 'admin', '', body({ categoryId: 'f'.repeat(24) }), 400)).code, 'INVALID_CATEGORY');
    assert.equal((await failure('post', 'admin', '', body({ categoryId: { $ne: null } }), 400)).code, 'VALIDATION_ERROR');
    assert.equal((await failure('get', 'admin', '/not-an-id', undefined, 400)).code, 'VALIDATION_ERROR');
    await ServiceCategory.updateOne({ slug: 'painting' }, { $set: { isActive: false } });
    assert.equal((await failure('post', 'admin', '', body({ categoryId: categories.painting }), 400)).code, 'INVALID_CATEGORY');
    const row = await create({});
    await SocietyServiceProvider.updateOne({ _id: row.id }, { $set: { categoryId: categories.painting } });
    await call('put', 'admin', '/' + row.id, body({ categoryId: categories.painting, providerName: 'Keeps old category' })).expect(200);
    await ServiceCategory.updateOne({ slug: 'painting' }, { $set: { isActive: true } });
  });

  test('edit, deactivate, activate and archive work and are audited', async () => {
    const row = await create({ coverage: 'SELECTED_BLOCKS', blockIds: [blockA.id], description: 'Old' });
    const edited = (await call('put', 'admin', '/' + row.id, body({ providerName: 'Fictional Suresh', coverage: 'ALL_BLOCKS', blockIds: [blockA.id] })).expect(200)).body.data;
    assert.deepEqual([edited.providerName, edited.coverage, edited.blocks, edited.description], ['Fictional Suresh', 'ALL_BLOCKS', [], null]);
    await call('put', 'admin', '/' + row.id, body({ providerName: 'Fictional Suresh' })).expect(200); // no change, no audit entry
    for (const isActive of [false, false, true]) {
      assert.equal((await call('patch', 'admin', '/' + row.id + '/status', { isActive }).expect(200)).body.data.isActive, isActive);
    }
    assert.equal((await failure('patch', 'admin', '/' + row.id + '/status', { isActive: 'no' }, 400)).code, 'VALIDATION_ERROR');
    await call('delete', 'admin', '/' + row.id).expect(200);
    for (const [method, path, input] of [['get', ''], ['put', '', body()], ['patch', '/status', { isActive: true }], ['delete', '']]) {
      assert.equal((await failure(method, 'admin', '/' + row.id + path, input, 404)).code, 'SERVICE_PROVIDER_NOT_FOUND');
    }
    const archived = await SocietyServiceProvider.findById(row.id).lean();
    assert.ok(archived.deletedAt instanceof Date && archived.isActive === false);
    const log = await AuditLog.find({ resourceId: row.id }).sort({ _id: 1 }).lean();
    assert.deepEqual(log.map(entry => entry.action.split('.')[1]), ['created', 'updated', 'deactivated', 'activated', 'archived']);
    assert.ok(log.every(entry => String(entry.actorId) === adminId && String(entry.societyId) === green.id && entry.actorRole === 'SOCIETY_ADMIN'));
    assert.deepEqual([...log[1].changedFields].sort(), ['blockIds', 'coverage', 'description', 'providerName']);
  });

  test('lists page, search and filter within the society', async () => {
    await SocietyServiceProvider.deleteMany({});
    const list = async (query = '', role = 'admin') => (await call('get', role, query).expect(200)).body.data;
    const names = data => data.items.map(item => item.providerName);
    await create({ providerName: 'beta', primaryContact: '+919876500001' });
    const off = await create({ providerName: 'Alpha', categoryId: categories.electrician, serviceName: 'Wiring', isActive: false });
    await create({ providerName: 'Gamma', serviceName: 'Drain (kitchen)' });
    await create({ providerName: 'Hill only' }, 'silverAdmin');
    assert.deepEqual(names(await list()), ['Alpha', 'beta', 'Gamma']);
    assert.deepEqual((await list()).counts, { active: 2, inactive: 1 });
    assert.deepEqual(names(await list('?status=active')), ['beta', 'Gamma']);
    assert.deepEqual((await list('?status=inactive')).items.map(item => item.id), [off.id]);
    assert.deepEqual(names(await list('?categoryId=' + categories.plumbing)), ['beta', 'Gamma']);
    assert.deepEqual(names(await list('?search=electric')), ['Alpha']);
    assert.deepEqual(names(await list('?search=' + encodeURIComponent('(kitchen)'))), ['Gamma']);
    assert.deepEqual(names(await list('?search=' + encodeURIComponent('98765 00001'))), ['beta']);
    assert.deepEqual(names(await list('?search=.*')), []);
    const second = await list('?page=2&limit=2');
    assert.deepEqual([names(second), second.pagination], [['Gamma'], { page: 2, limit: 2, total: 3, hasMore: false }]);
    assert.deepEqual(names(await list('', 'silverAdmin')), ['Hill only']);
    for (const bad of ['?status=x', '?limit=1000', '?categoryId=1', '?societyId=' + silver.id, '?search[$ne]=1']) await call('get', 'admin', bad).expect(400);
  });

  test("another society's administrator sees nothing and changes nothing", async () => {
    const row = await create({});
    for (const [method, path, input] of [['get', ''], ['put', '', body()], ['patch', '/status', { isActive: false }], ['delete', '']]) {
      assert.equal((await failure(method, 'silverAdmin', '/' + row.id + path, input, 404)).code, 'SERVICE_PROVIDER_NOT_FOUND');
    }
    assert.deepEqual((await call('get', 'admin', '/' + row.id).expect(200)).body.data, row);
  });

  test('unauthorized requests are refused on every route', async () => {
    const row = await create({});
    const routes = [['get', ''], ['post', '', body()], ['get', '/' + row.id], ['put', '/' + row.id, body()], ['patch', '/' + row.id + '/status', { isActive: false }], ['delete', '/' + row.id]];
    for (const [method, path, input] of routes) {
      await call(method, null, path, input).expect(401);
      await call(method, 'mobile', path, input).expect(401); // a Resident App token is not a portal session
      await call(method, 'outsider', path, input).expect(403);
      await call(method, 'committee', path, input).expect(403);
      await call(method, 'manager', path, input).expect(method === 'get' ? 200 : 403);
    }
    await api.post(base).set('Authorization', 'Bearer ' + tokens.admin).send(body()).expect(403); // no trusted origin
    assert.equal((await SocietyServiceProvider.findById(row.id).lean()).isActive, true);
  });

  test('the portal menu lists Service Directory for the Society Admin only where permitted', async () => {
    const boot = async role => (await api.get('/api/v1/admin/bootstrap').set('Authorization', 'Bearer ' + tokens[role]).expect(200)).body.data;
    const admin = await boot('admin');
    assert.ok(admin.navigation.some(item => item.path === '/service-directory' && item.group === 'Society Management'));
    assert.ok(['services:read', 'services:manage'].every(code => admin.permissions.includes(code)));
    assert.ok(!(await boot('manager')).permissions.includes('services:manage'));
    assert.ok(!(await boot('committee')).navigation.some(item => item.path === '/service-directory'));
  });
});
