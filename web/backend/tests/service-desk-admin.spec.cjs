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
const { Block, Delivery, Flat, MaintenanceRequest, Notification, Society, SocietyMembership } = require('../dist/backend/src/resident/models');
const { Complaint } = require('../dist/backend/src/helpdesk/core');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * The society office's service desk: helpdesk complaints, repair request progress and parcel hand-over.
 * Disposable MongoDB database and Redis; fictional data only.
 */
describe('Service desk (complaints, repairs, parcels)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const device = { deviceId: 'service-desk-device', platform: 'web', appVersion: '1.0.0' };
  const browser = req => req.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  let api, redis, green, silver, flat, silverFlat, resident;
  const tokens = {};
  const post = (role, path, body) => browser(api.post('/api/v1' + path)).set('Authorization', 'Bearer ' + tokens[role]).send(body);
  const get = (role, path) => api.get('/api/v1' + path).set('Authorization', 'Bearer ' + tokens[role]);

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_desk_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), Complaint.init(), SocietyRoleBaseline.init(), SocietyRoleRevision.init(),
      ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, { mode: 'local', send: async () => {} }, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, { mode: 'local', send: async () => {} }));
    [green, silver] = await Society.create([{ name: 'Fictional Desk Green', societyCode: 'DSKGREEN', timezone: 'Asia/Kolkata' },
      { name: 'Fictional Desk Silver', societyCode: 'DSKSILVER', timezone: 'Asia/Kolkata' }]);
    const block = await Block.create({ societyId: green.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 3 });
    flat = await Flat.create({ societyId: green.id, blockId: block.id, flatNumber: '101', floorNumber: 1 });
    const silverBlock = await Block.create({ societyId: silver.id, blockName: 'Tower S', blockCode: 'S', totalFloors: 3 });
    silverFlat = await Flat.create({ societyId: silver.id, blockId: silverBlock.id, flatNumber: '101', floorNumber: 1 });
    resident = await User.create({ mobileNumber: '+919000005501', countryCode: '+91', fullName: 'Fictional Resident' });
    await SocietyMembership.create({ userId: resident.id, societyId: green.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
    let index = 10;
    for (const [name, role, society] of [['admin', 'SOCIETY_ADMIN', green], ['facility', 'MAINTENANCE_MANAGER', green], ['supervisor', 'SECURITY_SUPERVISOR', green],
      ['committee', 'COMMITTEE_MEMBER', green], ['silverAdmin', 'SOCIETY_ADMIN', silver]]) {
      const user = await User.create({ mobileNumber: '+9190000055' + index++, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    }
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const complaint = (extra = {}) => Complaint.create({ societyId: green.id, flatId: flat.id, raisedBy: resident.id, number: Math.floor(Math.random() * 1e6), category: 'Noise',
    title: 'Loud music', description: 'After midnight.', updates: [{ at: new Date(), by: resident.id, side: 'RESIDENT', status: 'OPEN' }], ...extra });

  test('the office lists and opens complaints of its own society, with counts and the resident\'s name', async () => {
    const row = await complaint();
    await Complaint.create({ societyId: silver.id, flatId: silverFlat.id, raisedBy: resident.id, number: 1, category: 'Lift', title: 'Other society', description: 'x' });
    const list = (await get('admin', '/admin/complaints').expect(200)).body.data;
    assert.deepEqual(list.items.map(item => item.title), ['Loud music']);
    assert.equal(list.items[0].flat, 'A-101');
    assert.equal(list.counts.OPEN, 1);
    const detail = (await get('facility', '/admin/complaints/' + row.id).expect(200)).body.data;
    assert.equal(detail.raisedBy, 'Fictional Resident');
    await get('silverAdmin', '/admin/complaints/' + row.id).expect(404);
    await get('committee', '/admin/complaints').expect(403);
    await get('admin', '/admin/complaints?status=LOST').expect(400);
  });

  test('progressing a complaint follows the allowed moves, keeps a timeline, audits and tells the flat', async () => {
    const row = await complaint({ title: 'Lift stuck' });
    const progress = (await post('facility', '/admin/complaints/' + row.id + '/status', { status: 'IN_PROGRESS', assignedTo: 'Lift vendor', priority: 'HIGH', note: 'Vendor called.' }).expect(200)).body.data;
    assert.deepEqual([progress.status, progress.assignedTo, progress.priority], ['IN_PROGRESS', 'Lift vendor', 'HIGH']);
    await post('admin', '/admin/complaints/' + row.id + '/comments', { note: 'Arriving at 4 pm.' }).expect(200);
    const resolved = (await post('admin', '/admin/complaints/' + row.id + '/status', { status: 'RESOLVED', note: 'Cable replaced.' }).expect(200)).body.data;
    assert.deepEqual(resolved.updates.map(item => [item.side, item.status, item.note]), [['RESIDENT', 'OPEN', null], ['OFFICE', 'IN_PROGRESS', 'Vendor called.'],
      ['OFFICE', null, 'Arriving at 4 pm.'], ['OFFICE', 'RESOLVED', 'Cable replaced.']]);
    assert.ok(resolved.resolvedAt);
    assert.equal(await Notification.countDocuments({ userId: resident.id, type: 'COMPLAINT_UPDATED', 'data.resourceId': row.id }), 3);
    assert.ok(await AuditLog.exists({ action: 'complaint.status_resolved', resourceId: row.id }));
    // Closing needs a reason; a closed complaint is final.
    await post('admin', '/admin/complaints/' + row.id + '/status', { status: 'CLOSED' }).expect(400);
    await post('admin', '/admin/complaints/' + row.id + '/status', { status: 'CLOSED', note: 'Confirmed by resident on call.' }).expect(200);
    assert.equal((await post('admin', '/admin/complaints/' + row.id + '/status', { status: 'IN_PROGRESS' }).expect(409)).body.error.code, 'INVALID_STATUS');
    assert.equal((await post('admin', '/admin/complaints/' + row.id + '/comments', { note: 'x' }).expect(409)).body.error.code, 'INVALID_STATUS');
    // Other societies and roles without manage cannot change anything.
    const other = await complaint();
    await post('silverAdmin', '/admin/complaints/' + other.id + '/status', { status: 'RESOLVED' }).expect(404);
    await post('supervisor', '/admin/complaints/' + other.id + '/status', { status: 'RESOLVED' }).expect(403);
  });

  test('repair requests: assign and progress them; invalid moves and other societies are refused', async () => {
    const row = await MaintenanceRequest.create({ societyId: green.id, flatId: flat.id, title: 'Kitchen tap leaking', category: 'Plumbing', priority: 'HIGH', status: 'OPEN', source: 'RESIDENT' });
    const assigned = (await post('facility', '/admin/maintenance/requests/' + row.id + '/status', { status: 'ASSIGNED', assignedTo: 'Ramesh (plumber)', note: 'Tomorrow 10 am' }).expect(200)).body.data;
    assert.deepEqual([assigned.status, assigned.assignedTo, assigned.officeNote], ['ASSIGNED', 'Ramesh (plumber)', 'Tomorrow 10 am']);
    const resolved = (await post('facility', '/admin/maintenance/requests/' + row.id + '/status', { status: 'RESOLVED' }).expect(200)).body.data;
    assert.ok(resolved.resolvedAt);
    assert.equal((await post('facility', '/admin/maintenance/requests/' + row.id + '/status', { status: 'ASSIGNED' }).expect(409)).body.error.code, 'INVALID_STATUS');
    assert.ok(await Notification.exists({ userId: resident.id, type: 'MAINTENANCE_REQUEST_UPDATED', 'data.resourceId': row.id }));
    assert.ok(await AuditLog.exists({ action: 'maintenance.request.status_resolved', resourceId: row.id }));
    await post('silverAdmin', '/admin/maintenance/requests/' + row.id + '/status', { status: 'CLOSED' }).expect(404);
    await post('supervisor', '/admin/maintenance/requests/' + row.id + '/status', { status: 'CLOSED' }).expect(403);
    await post('facility', '/admin/maintenance/requests/' + row.id + '/status', { status: 'DONE' }).expect(400);
  });

  test('parcels: hand over once, as collected (with the name) or returned', async () => {
    const parcel = await Delivery.create({ societyId: green.id, flatId: flat.id, carrier: 'Fictional Courier', status: 'PENDING' });
    await post('supervisor', '/admin/deliveries/' + parcel.id + '/handover', { status: 'COLLECTED' }).expect(400);
    const collected = (await post('supervisor', '/admin/deliveries/' + parcel.id + '/handover', { status: 'COLLECTED', collectedByName: 'Fictional Resident' }).expect(200)).body.data;
    assert.deepEqual([collected.status, collected.collectedByName], ['COLLECTED', 'Fictional Resident']);
    assert.equal((await post('admin', '/admin/deliveries/' + parcel.id + '/handover', { status: 'RETURNED' }).expect(409)).body.error.code, 'ALREADY_HANDLED');
    assert.ok(await Notification.exists({ userId: resident.id, type: 'DELIVERY_COLLECTED', 'data.resourceId': parcel.id }));
    const other = await Delivery.create({ societyId: green.id, flatId: flat.id, carrier: 'Returned Co', status: 'PENDING' });
    assert.equal((await post('admin', '/admin/deliveries/' + other.id + '/handover', { status: 'RETURNED' }).expect(200)).body.data.status, 'RETURNED');
    await post('silverAdmin', '/admin/deliveries/' + other.id + '/handover', { status: 'RETURNED' }).expect(404);
    await post('facility', '/admin/deliveries/' + other.id + '/handover', { status: 'RETURNED' }).expect(403);
  });

  test('landing brochure form: switched off until the brochure workflow exists, readable without a session', async () => {
    const result = await api.get('/api/public/brochure-config').expect(200);
    assert.deepEqual(result.body, { data: { enabled: false } });
  });
});
