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
const { Block, Flat, Society, SocietyMembership, Visitor } = require('../dist/backend/src/resident/models');
const { SocietySettingChange } = require('../dist/backend/src/society-settings/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { SecurityGuard } = require('../dist/web/backend/src/dashboard.models');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Dashboard statistics (statistics.ts) and Maintenance mode through the Admin API. Every expected number below is worked
 * out by hand from the fictional records created here, so the counting rules are checked, not just the shape.
 */
describe('Dashboard statistics and maintenance mode (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 180000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const tokens = {}, users = {}, soc = {}, flats = {};
  let api, redis, auth, number = 10;
  const call = (who, method, path, body, status = 200) => {
    let req = api[method]('/api/v1' + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
    if (who) req = req.set('Authorization', 'Bearer ' + tokens[who]);
    return (body === undefined ? req : req.send(body)).then(res => { assert.equal(res.status, status, path + ' ' + JSON.stringify(res.body.error ?? {}) + (res.body.message ?? '')); return res.body.data ?? res.body; });
  };
  const day = 86_400_000;
  async function user(name, extra = {}) {
    users[name] = await User.create({ mobileNumber: '+91900000' + String(++number).padStart(4, '0'), countryCode: '+91', fullName: 'Fictional ' + name, ...extra });
    return users[name];
  }
  async function session(name) {
    tokens[name] = (await auth.createSession(users[name], { deviceId: 'stat-' + name, platform: 'web', appVersion: '1.0.0' }, 'web-admin')).tokens.accessToken;
  }
  const member = (who, flat, residentType, status = 'APPROVED', extra = {}) => SocietyMembership.collection.insertOne({ userId: users[who]._id, societyId: flat.societyId, flatId: flat._id,
    residentType, role: { OWNER: 'RESIDENT_OWNER', TENANT: 'RESIDENT_TENANT', FAMILY_MEMBER: 'FAMILY_MEMBER' }[residentType], status, createdAt: new Date(), updatedAt: new Date(), ...extra });
  const guard = (who, society, status) => SecurityGuard.create({ societyId: society._id, userId: users[who]._id, status });

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_statistics_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Session, AdminGrant, Society, SocietyMembership, SecurityGuard, Visitor, SocietySettingChange, ...setupModels].map(model => model.init()));
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    auth = new AuthService(config, new Challenges(config, redis, provider));

    // Societies, registered one day apart: A (oldest) … F (newest).
    const plan = [['A', 'Fictional Alpha Heights', 'ACTIVE', 'Surat'], ['B', 'Fictional Beta Park', 'ACTIVE', 'Pune'], ['C', 'Fictional Gamma Court', 'INACTIVE', 'surat'],
      ['D', 'Fictional Delta Draft', 'DRAFT', 'Pune'], ['E', 'Fictional Epsilon Old', 'ARCHIVED', 'Surat'], ['F', 'Fictional Zeta Hold', 'SUSPENDED', 'Nagpur']];
    for (const [index, [key, name, status, city]] of plan.entries()) {
      const at = new Date(Date.now() - (10 - index) * day);
      const { insertedId } = await Society.collection.insertOne({ name, societyCode: 'ST' + key, status, city, timezone: 'Asia/Kolkata', country: 'IN', createdAt: at, updatedAt: at });
      soc[key] = await Society.findById(insertedId);
      const block = await Block.create({ societyId: insertedId, blockName: 'Tower A', blockCode: 'A', totalFloors: 2 });
      for (let n = 101; n < (key === 'A' ? 109 : 103); n++) flats[key + n] = await Flat.create({ societyId: insertedId, blockId: block._id, flatNumber: String(n), floorNumber: 1 });
    }
    // Residents of A. u1 is also a tenant in B, u6 owns two flats in A.
    for (const name of ['u1', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'uB']) await user(name);
    await user('u2', { status: 'suspended' });
    await member('u1', flats.A101, 'OWNER'); await member('u1', flats.B101, 'TENANT');
    await member('u2', flats.A102, 'TENANT');                                              // current, suspended account → inactive
    await member('u3', flats.A103, 'OWNER', 'APPROVED', { moveOutDate: new Date(Date.now() - day) }); // moved out → inactive
    await member('u4', flats.A104, 'OWNER', 'PENDING');                                    // only a request → pending user
    await member('u5', flats.A105, 'FAMILY_MEMBER');
    await member('u6', flats.A106, 'OWNER'); await member('u6', flats.A107, 'OWNER');
    await member('u7', flats.A108, 'TENANT', 'SUSPENDED');                                 // suspended membership → inactive
    await member('u8', flats.A104, 'TENANT', 'REJECTED');                                  // not counted
    await member('u9', flats.E101, 'OWNER');                                               // archived society → not in role totals
    await member('uB', flats.B102, 'OWNER');
    // Guards: g1 in A and B, g2 inactive in A, g3 active record with a suspended account in A, g4 in B.
    for (const name of ['g1', 'g2', 'g4']) await user(name);
    await user('g3', { status: 'suspended' });
    await guard('g1', soc.A, 'ACTIVE'); await guard('g1', soc.B, 'ACTIVE'); await guard('g2', soc.A, 'INACTIVE'); await guard('g3', soc.A, 'ACTIVE'); await guard('g4', soc.B, 'ACTIVE');
    // Staff accounts.
    for (const name of ['admin', 'adminB', 'committee', 'platform', 'adminE']) await user(name, name === 'platform' ? { platformRoles: ['SUPER_ADMIN'] } : {});
    await AdminGrant.create({ userId: users.admin._id, societyId: soc.A._id, role: 'SOCIETY_ADMIN' });
    await AdminGrant.create({ userId: users.admin._id, societyId: soc.C._id, role: 'SOCIETY_ADMIN' });
    await AdminGrant.create({ userId: users.adminB._id, societyId: soc.B._id, role: 'SOCIETY_ADMIN' });
    await AdminGrant.create({ userId: users.committee._id, societyId: soc.A._id, role: 'COMMITTEE_MEMBER' });
    await AdminGrant.create({ userId: users.adminE._id, societyId: soc.E._id, role: 'SOCIETY_ADMIN' });
    for (const name of ['admin', 'adminB', 'committee', 'platform']) await session(name);
    // Visitors of A: two inside (one from three days ago), one left today.
    const visit = (status, createdAt) => Visitor.collection.insertOne({ societyId: soc.A._id, flatId: flats.A101._id, status, fullName: 'Fictional visitor', createdAt, updatedAt: createdAt });
    await visit('CHECKED_IN', new Date()); await visit('CHECKED_OUT', new Date()); await visit('CHECKED_IN', new Date(Date.now() - 3 * day));
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('1. the Society Admin sees exact counts for the active society only', async () => {
    const stats = await call('admin', 'get', '/admin/dashboard/statistics?societyId=' + soc.A.id);
    assert.deepEqual(stats.flats, { total: 8, occupied: 4, vacant: 4 });
    assert.deepEqual(stats.residents, { approvedMemberships: 5, members: 6, activeMembers: 3, inactiveMembers: 3, pendingMemberships: 1, owners: 2, tenants: 1, familyMembers: 1 });
    assert.deepEqual(stats.guards, { guards: 3, activeGuards: 1, inactiveGuards: 2 });
    assert.equal(stats.visitors.insideNow, 2);
    assert.equal(stats.visitors.today, 2);
    // Only counts: no name, mobile number or id of a person anywhere in the answer.
    const text = JSON.stringify(stats);
    for (const person of Object.values(users)) assert.ok(!text.includes(person.mobileNumber) && !text.includes(person.fullName) && !text.includes(person.id));
  });

  test('2. no other society: another id is refused, and B sees only B', async () => {
    await call('admin', 'get', '/admin/dashboard/statistics?societyId=' + soc.B.id, undefined, 403);
    const b = await call('adminB', 'get', '/admin/dashboard/statistics');
    assert.deepEqual(b.residents, { approvedMemberships: 2, members: 2, activeMembers: 2, inactiveMembers: 0, pendingMemberships: 0, owners: 1, tenants: 1, familyMembers: 0 });
    assert.deepEqual(b.guards, { guards: 2, activeGuards: 2, inactiveGuards: 0 });
    assert.deepEqual(b.visitors && [b.visitors.insideNow, b.visitors.today], [0, 0]);
  });

  test('3. a role without resident, security or visitor rights gets none of those sections', async () => {
    const stats = await call('committee', 'get', '/admin/dashboard/statistics');
    assert.deepEqual([stats.flats, stats.residents, stats.guards, stats.visitors], [null, null, null, null]);
  });

  test('4. platform totals: unique people, no archived societies, requests apart', async () => {
    await call('admin', 'get', '/super-admin/statistics', undefined, 403);
    const stats = await call('platform', 'get', '/super-admin/statistics');
    assert.deepEqual(stats.societies, { total: 5, active: 2, inactive: 1, suspended: 1, pending: 1, archived: 1, recent: stats.societies.recent });
    assert.deepEqual(stats.societies.recent.map(row => row.name), ['Fictional Zeta Hold', 'Fictional Delta Draft', 'Fictional Gamma Court', 'Fictional Beta Park', 'Fictional Alpha Heights']);
    const total = await User.countDocuments();
    assert.deepEqual(stats.users, { total, active: total - 2, inactive: 2, pending: 1 });
    // u1 is an owner in A and a tenant in B; u6 owns two flats; u9 owns in an archived society; g1 guards two societies.
    assert.deepEqual(stats.roles, { owners: 2 + 1, tenants: 2, familyMembers: 1, guards: 3, societyAdmins: 2, committeeMembers: 1 });
    assert.deepEqual(stats.memberships, { current: 7, inactive: 2, pending: 1 });
  });

  test('5. the society table searches, filters, sorts and pages on the server', async () => {
    const list = query => call('platform', 'get', '/super-admin/statistics/societies?' + new URLSearchParams(query));
    const all = await list({});
    assert.equal(all.pagination.total, 5);
    assert.deepEqual(all.cities.map(city => city.toLowerCase()), ['nagpur', 'pune', 'surat']);
    const alpha = all.items.find(row => row.name === 'Fictional Alpha Heights');
    assert.deepEqual({ ...alpha, id: undefined, registeredAt: undefined }, { id: undefined, name: 'Fictional Alpha Heights', city: 'Surat', state: null, status: 'ACTIVE', registeredAt: undefined,
      members: 6, activeMembers: 3, inactiveMembers: 3, pendingMemberships: 1, guards: 3, activeGuards: 1, inactiveGuards: 2 });
    assert.deepEqual((await list({ search: 'ALPHA' })).items.map(row => row.name), ['Fictional Alpha Heights']);
    assert.deepEqual((await list({ search: '.*' })).items, []);
    assert.deepEqual((await list({ status: 'INACTIVE' })).items.map(row => row.name), ['Fictional Gamma Court']);
    assert.deepEqual((await list({ status: 'ARCHIVED' })).items.map(row => row.name), ['Fictional Epsilon Old']);
    assert.deepEqual((await list({ city: 'surat' })).items.map(row => row.name), ['Fictional Gamma Court', 'Fictional Alpha Heights']);
    assert.deepEqual((await list({ city: 'Surat', sort: 'oldest' })).items.map(row => row.name), ['Fictional Alpha Heights', 'Fictional Gamma Court']);
    const first = await list({ limit: 2, sort: 'oldest' }), third = await list({ limit: 2, sort: 'oldest', page: 3 });
    assert.deepEqual([first.items.map(row => row.name), first.pagination.hasMore], [['Fictional Alpha Heights', 'Fictional Beta Park'], true]);
    assert.deepEqual([third.items.map(row => row.name), third.pagination.hasMore], [['Fictional Zeta Hold'], false]);
    await call('platform', 'get', '/super-admin/statistics/societies?status=GONE', undefined, 400);
    await call('admin', 'get', '/super-admin/statistics/societies', undefined, 403);
  });

  test('6. one society in detail, and an empty one shows zeros', async () => {
    const detail = await call('platform', 'get', '/super-admin/statistics/societies/' + soc.A.id);
    assert.equal(detail.society.name, 'Fictional Alpha Heights');
    assert.deepEqual(detail.residents.members, 6);
    assert.deepEqual(detail.administration, { societyAdmins: 1, committeeMembers: 1 });
    const draft = await call('platform', 'get', '/super-admin/statistics/societies/' + soc.D.id);
    assert.deepEqual(draft.residents, { approvedMemberships: 0, members: 0, activeMembers: 0, inactiveMembers: 0, pendingMemberships: 0, owners: 0, tenants: 0, familyMembers: 0 });
    assert.deepEqual(draft.guards, { guards: 0, activeGuards: 0, inactiveGuards: 0 });
    assert.deepEqual(draft.flats, { total: 2, occupied: 0, vacant: 2 });
    await call('platform', 'get', '/super-admin/statistics/societies/507f1f77bcf86cd799439011', undefined, 404);
    await call('admin', 'get', '/super-admin/statistics/societies/' + soc.A.id, undefined, 403);
  });

  test('7. maintenance mode from the Admin Web: each app on its own, Society Admin only, audited', async () => {
    const base = '/admin/society-settings';
    const read = async (who, key) => (await call(who, 'get', base)).categories.find(item => item.key === key);
    const save = async (who, key, change, status = 200) => { const row = await read(who, key); return call(who, 'put', base + '/' + row.path, { revision: row.revision, values: { ...row.values, ...change } }, status); };
    const saved = await save('admin', 'guardAppMaintenance', { enabled: true, message: 'Only exits today.' });
    assert.equal(saved.values.enabled, true);
    assert.equal(saved.updatedBy, 'Fictional admin');
    assert.equal((await read('admin', 'residentAppMaintenance')).values.enabled, false);
    await save('admin', 'residentAppMaintenance', { enabled: true });
    await save('admin', 'guardAppMaintenance', { enabled: false });
    assert.equal((await read('admin', 'residentAppMaintenance')).values.enabled, true);
    // B is untouched, and B's admin cannot reach A.
    assert.equal((await read('adminB', 'residentAppMaintenance')).values.enabled, false);
    // The society always comes from the session: a society id in the query changes nothing.
    assert.equal((await call('adminB', 'get', base + '?societyId=' + soc.A.id)).society.id, soc.B.id);
    await call('committee', 'get', base, undefined, 403);
    await call('platform', 'get', base, undefined, 403);
    const history = await call('admin', 'get', base + '/history?category=guardAppMaintenance');
    assert.equal(history.items.length, 2);
    assert.equal(history.items[0].source, 'ADMIN_WEB');
    assert.equal(await AuditLog.countDocuments({ societyId: soc.A._id, action: /AppMaintenance\.updated$/ }), 3);
  });
});
