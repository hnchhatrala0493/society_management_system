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
const { Society, Block, Flat, SocietyMembership, Notification } = require('../dist/backend/src/resident/models');
const { DomesticStaff, StaffAttendance, dailyHelpModels } = require('../dist/backend/src/daily-help/models');
const { localDay } = require('../dist/backend/src/core/zoned');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { grantablePermissions, rolePermissions } = require('../dist/web/backend/src/role-catalog');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/* Daily help in the Admin API. Test-only services, fictional data. */
describe('Daily help (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const tokens = {};
  let api, redis, green, silver, blocks, flats, resident, seq = 0;
  const call = async (role, method, path, body, status = 200) => {
    let req = api[method]('/api/v1/admin/daily-help' + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
    if (role) req = req.set('Authorization', 'Bearer ' + tokens[role]);
    const res = await (body === undefined ? req : req.send(body));
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data ?? res.body;
  };
  const helper = (extra = {}) => DomesticStaff.create({ societyId: green.id, flatId: flats[0].id, flatIds: [flats[0].id], name: 'Helper ' + ++seq, category: 'Maid', helperType: 'HOUSE_MAID', mobileNumber: '+9198444' + String(seq).padStart(5, '0'),
    status: 'ACTIVE', approvalStatus: 'PENDING', identityType: 'AADHAAR', identityLast4: '9012', ...extra });

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_dh_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Session, AdminGrant, Society, ...dailyHelpModels, ...setupModels].map(model => model.init()));
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    [green, silver] = await Society.create([{ name: 'Fictional Lake View', societyCode: 'DLAKE', timezone: 'Asia/Kolkata' }, { name: 'Fictional Hill View', societyCode: 'DHILL', timezone: 'Asia/Kolkata' }]);
    const staff = [['admin', 'SOCIETY_ADMIN', green], ['second', 'SOCIETY_ADMIN', green], ['manager', 'SOCIETY_MANAGER', green], ['committee', 'COMMITTEE_MEMBER', green], ['accountant', 'ACCOUNTANT', green], ['supervisor', 'SECURITY_SUPERVISOR', green],
      ['facility', 'MAINTENANCE_MANAGER', green], ['silverAdmin', 'SOCIETY_ADMIN', silver]];
    for (const [index, [name, role, society]] of staff.entries()) {
      const user = await User.create({ mobileNumber: '+91900000717' + index, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, { deviceId: 'dh-' + name, platform: 'web', appVersion: '1.0.0' }, 'web-admin')).tokens.accessToken;
    }
    blocks = await Block.create(['A', 'B'].map(code => ({ societyId: green.id, blockName: code + ' Wing', blockCode: code, totalFloors: 4 })));
    flats = await Flat.create(blocks.map(block => ({ societyId: green.id, blockId: block.id, flatNumber: '101', floorNumber: 1 })));
    resident = await User.create({ mobileNumber: '+919000007190', countryCode: '+91', fullName: 'Fictional Resident' });
    await SocietyMembership.create({ userId: resident.id, societyId: green.id, flatId: flats[0].id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('only the Society Admin has access by default; manager and supervisor can be given it', async () => {
    const row = await helper();
    for (const who of ['manager', 'committee', 'accountant', 'supervisor', 'facility']) {
      for (const path of ['', '/reports', '/reports/export', '/' + row.id, '/' + row.id + '/attendance']) await call(who, 'get', path, undefined, 403);
      await call(who, 'patch', '/' + row.id + '/approve', {}, 403);
      await call(who, 'patch', '/' + row.id + '/suspend', { reason: 'No right' }, 403);
    }
    await call(null, 'get', '', undefined, 401);
    const nav = (await api.get('/api/v1/admin/bootstrap').set('Authorization', 'Bearer ' + tokens.admin)).body.data.activeSociety;
    assert.ok(nav.navigation.some(item => item.path === '/daily-help'));
    const held = Object.entries(rolePermissions).filter(([, list]) => list.some(code => code.startsWith('dailyHelp:'))).map(([role]) => role);
    assert.deepEqual(held, ['SUPER_ADMIN', 'SOCIETY_ADMIN']);
    assert.deepEqual(Object.entries(grantablePermissions).filter(([, list]) => list.some(code => code.startsWith('dailyHelp:'))).map(([role]) => role).sort(), ['SECURITY_SUPERVISOR', 'SOCIETY_MANAGER']);
    assert.equal((await DomesticStaff.findById(row.id)).approvalStatus, 'PENDING');
  });

  test('another society sees and changes nothing', async () => {
    const row = await helper();
    for (const path of ['', '/attendance', '/photo']) await call('silverAdmin', 'get', '/' + row.id + path, undefined, 404);
    for (const [action, body] of [['approve', {}], ['reject', { reason: 'Nope' }], ['suspend', { reason: 'Nope' }], ['reactivate', {}]]) await call('silverAdmin', 'patch', '/' + row.id + '/' + action, body, 404);
    assert.equal((await call('silverAdmin', 'get', '')).pagination.total, 0);
    await call('admin', 'get', '?societyId=' + silver.id, undefined, 400); // the society always comes from the session
  });

  test('approve, suspend, reactivate, reject: each once, audited, and the household is told', async () => {
    const row = await helper(), told = type => Notification.countDocuments({ userId: resident.id, type, 'data.resourceId': row.id });
    const both = await Promise.all(['admin', 'second'].map(who => api.patch('/api/v1/admin/daily-help/' + row.id + '/approve').set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1').set('Authorization', 'Bearer ' + tokens[who]).send({ identityVerified: true })));
    assert.deepEqual(both.map(res => res.status).sort(), [200, 409]);
    const shown = await call('admin', 'get', '/' + row.id);
    assert.deepEqual([shown.status, shown.verificationStatus, shown.identityLast4, shown.resident], ['APPROVED', 'VERIFIED', '9012', 'Fictional Resident']);
    await call('admin', 'patch', '/' + row.id + '/suspend', {}, 400);
    await call('admin', 'patch', '/' + row.id + '/reject', { reason: 'Too late' }, 409);
    assert.equal((await call('admin', 'patch', '/' + row.id + '/suspend', { reason: 'Enquiry' })).status, 'SUSPENDED');
    await call('admin', 'patch', '/' + row.id + '/suspend', { reason: 'Again' }, 409);
    const back = await call('admin', 'patch', '/' + row.id + '/reactivate', {});
    assert.deepEqual([back.status, back.rejectionReason, back.history.map(item => item.action)], ['APPROVED', null, ['REACTIVATED', 'SUSPENDED', 'APPROVED']]);
    for (const type of ['APPROVED', 'SUSPENDED', 'REACTIVATED']) assert.equal(await told('DAILY_HELP_' + type), 1, type);
    const other = await helper();
    const refused = await call('admin', 'patch', '/' + other.id + '/reject', { reason: 'Photo missing' });
    assert.deepEqual([refused.status, refused.isActive, refused.rejectionReason], ['REJECTED', false, 'Photo missing']);
    for (const action of ['daily_help.approved', 'daily_help.suspended', 'daily_help.reactivated', 'daily_help.rejected']) assert.ok(await AuditLog.exists({ action, societyId: green.id, actorRole: 'SOCIETY_ADMIN' }), action);
  });

  test('a suspended person is not approved at another flat', async () => {
    await helper({ mobileNumber: '+919844499999', approvalStatus: 'SUSPENDED' });
    const row = await helper({ mobileNumber: '+919844499999', flatId: flats[1].id, flatIds: [flats[1].id] });
    assert.equal((await call('admin', 'get', '/' + row.id)).suspendedElsewhere, true);
    assert.equal((await call('admin', 'patch', '/' + row.id + '/approve', {}, 409)).error.code, 'DAILY_HELP_PERSON_SUSPENDED');
  });

  test('list: filters, search, pages, counts and no sensitive details', async () => {
    await DomesticStaff.deleteMany({});
    await helper({ name: 'Cook Bina', helperType: 'COOK', category: 'Cook', approvalStatus: 'APPROVED', flatId: flats[1].id, flatIds: [flats[1].id] });
    await helper({ name: 'Maid Asha' });
    await helper({ name: 'Off Maid', status: 'INACTIVE', approvalStatus: 'APPROVED' });
    await DomesticStaff.create({ societyId: green.id, name: 'Older Record', category: 'Cook', status: 'ACTIVE', flatIds: [flats[0].id] });
    const found = async query => (await call('admin', 'get', query)).items.map(item => item.fullName).sort();
    assert.deepEqual(await found('?helperType=COOK'), ['Cook Bina', 'Older Record']);
    assert.deepEqual(await found('?approvalStatus=PENDING'), ['Maid Asha']);
    assert.deepEqual(await found('?approvalStatus=APPROVED&active=true'), ['Cook Bina', 'Older Record']);
    assert.deepEqual(await found('?active=false'), ['Off Maid']);
    assert.deepEqual(await found('?blockId=' + blocks[1].id), ['Cook Bina']);
    assert.deepEqual(await found('?flatId=' + flats[1].id), ['Cook Bina']);
    assert.deepEqual(await found('?search=asha'), ['Maid Asha']);
    assert.deepEqual(await found('?search=B-101'), ['Cook Bina']);
    assert.deepEqual(await found('?search=Fictional Resident'), ['Maid Asha', 'Off Maid', 'Older Record']);
    assert.deepEqual(await found('?from=2020-01-01&to=2020-02-01'), []);
    assert.equal((await found('?from=' + localDay('Asia/Kolkata'))).length, 4);
    const page = await call('admin', 'get', '?limit=3&page=2');
    assert.deepEqual([page.items.length, page.pagination.total], [1, 4]);
    assert.deepEqual(page.summary, { total: 4, pending: 1, approved: 2, rejected: 0, suspended: 0, todayEntries: 0, inside: 0 });
    assert.ok(!JSON.stringify(page).match(/9012|\+9198444\d{5}|qrKey/));
    await call('admin', 'get', '?approvalStatus=MAYBE', undefined, 400);
  });

  test('reports: period, filters, totals, inside now, and an audited export', async () => {
    await DomesticStaff.deleteMany({});
    const maid = await helper({ approvalStatus: 'APPROVED', name: 'Report Maid' }), cook = await helper({ approvalStatus: 'APPROVED', name: 'Report Cook', helperType: 'COOK', category: 'Cook', flatId: flats[1].id, flatIds: [flats[1].id] });
    const visit = (row, inAt, outAt, extra = {}) => StaffAttendance.create({ societyId: green.id, staffId: row.id, inAt: new Date(inAt), ...(outAt ? { outAt: new Date(outAt) } : { open: true }), ...extra });
    await visit(maid, '2026-05-01T03:00:00Z', '2026-05-01T04:00:00Z', { entryMethod: 'QR', exitMethod: 'MANUAL' });
    await visit(maid, '2026-05-02T03:00:00Z', '2026-05-02T03:30:00Z');
    await visit(cook, '2026-05-02T05:00:00Z', '2026-05-02T06:00:00Z');
    await visit(cook, new Date(), null);
    await StaffAttendance.create({ societyId: silver.id, staffId: new mongoose.Types.ObjectId(), inAt: new Date('2026-05-02T05:00:00Z') });
    const may = await call('admin', 'get', '/reports?from=2026-05-01&to=2026-05-31');
    assert.deepEqual(may.summary, { entries: 3, helpers: 2, inside: 0, totalMinutes: 150 });
    assert.deepEqual(may.days, [{ date: '2026-05-02', visits: 2, helpers: 2, minutes: 90 }, { date: '2026-05-01', visits: 1, helpers: 1, minutes: 60 }]);
    assert.deepEqual([may.items[2].name, may.items[2].flat, may.items[2].durationMinutes, may.items[2].entryMethod], ['Report Maid', 'A-101', 60, 'QR']);
    const only = async query => (await call('admin', 'get', '/reports?from=2026-05-01&to=2026-05-31&' + query)).summary.entries;
    assert.deepEqual([await only('helperId=' + maid.id), await only('flatId=' + flats[1].id), await only('blockId=' + blocks[0].id), await only('helperType=COOK'), await only('search=Report Maid')], [2, 1, 2, 1, 2]);
    assert.deepEqual((await call('admin', 'get', '/reports?inside=true')).items.map(item => [item.name, item.status]), [['Report Cook', 'INSIDE']]);
    assert.equal((await call('admin', 'get', '/reports')).summary.entries, 1); // today by default
    const summary = (await call('admin', 'get', '')).summary;
    assert.deepEqual([summary.todayEntries, summary.inside], [1, 1]);
    const file = await call('admin', 'get', '/reports/export?from=2026-05-01&to=2026-05-31');
    assert.deepEqual([file.items.length, file.truncated, file.items[0].maskedMobile.includes('******')], [3, false, true]);
    assert.ok(await AuditLog.exists({ action: 'daily_help.report_exported', societyId: green.id }));
    assert.equal((await call('admin', 'get', '/' + maid.id + '/attendance?from=2026-05-01&to=2026-05-31')).summary.totalMinutes, 90);
    await call('admin', 'get', '/reports?from=2026-05-31&to=2026-05-01', undefined, 400);
    await call('admin', 'get', '/reports?from=2024-01-01&to=2026-05-01', undefined, 400);
  });

  test('switching the module off removes access', async () => {
    await Society.updateOne({ _id: green.id }, { $set: { 'moduleConfig.dailyHelp': false } });
    await call('admin', 'get', '', undefined, 403);
  });
});
