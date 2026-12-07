const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { randomBytes, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { User, Session } = require('../dist/backend/src/auth/models');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { Society, Block, Flat, SocietyMembership, Visitor, Notice, Delivery, MaintenanceRequest, Notification } = require('../dist/backend/src/resident/models');
const { memberships } = require('../dist/backend/src/resident/service');
const { AmenityBooking } = require('../dist/web/backend/src/dashboard.models');
const { localDay, shiftDay } = require('../dist/web/backend/src/dashboard.service');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { zonedInstant } = require('../dist/web/backend/src/admin-actions');
const { addedPermissions } = require('../dist/web/backend/src/role-catalog');
const { PortalPermission, seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { Amenity, AuditLog, Gate, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Dashboard quick-action writes against a disposable MongoDB database and Redis.
 * Run with TEST_MONGODB_URI and TEST_REDIS_URL pointing at test-only services. Fictional data only.
 */
describe('Administrator quick actions', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'actions-test-device', platform: 'web', appVersion: '1.0.0' };
  const browser = req => req.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  let api; let redis; let auth;
  let green; let silver; let flat; let otherFlat; let silverFlat; let block; let silverBlock; let gate; let silverGate; let amenity;
  let resident; const tokens = {};
  const today = () => localDay('Asia/Kolkata');
  const post = (role, path, body) => browser(api.post('/api/v1' + path)).set('Authorization', 'Bearer ' + tokens[role]).send(body);
  const get = (role, path) => api.get('/api/v1' + path).set('Authorization', 'Bearer ' + tokens[role]);

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_actions_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), Block.init(), Flat.init(), SocietyMembership.init(),
      Visitor.init(), AmenityBooking.init(), SocietyRoleBaseline.init(), SocietyRoleRevision.init(), ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    auth = new AuthService(config, new Challenges(config, redis, provider));

    [green, silver] = await Society.create([
      { name: 'Fictional Green Court', societyCode: 'FGREEN', moduleConfig: { visitors: true, deliveries: true } },
      { name: 'Fictional Silver Court', societyCode: 'FSILVER' },
    ]);
    [block, silverBlock] = await Block.create([
      { societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 },
      { societyId: silver.id, blockName: 'S Wing', blockCode: 'S', totalFloors: 4 },
    ]);
    [flat, otherFlat, silverFlat] = await Flat.create([
      { societyId: green.id, blockId: block.id, flatNumber: '101', floorNumber: 1 },
      { societyId: green.id, blockId: block.id, flatNumber: '204', floorNumber: 2 },
      { societyId: silver.id, blockId: silverBlock.id, flatNumber: '101', floorNumber: 1 },
    ]);
    [gate, silverGate] = await Gate.create([
      { societyId: green.id, name: 'Main Gate', direction: 'BOTH' }, { societyId: silver.id, name: 'Silver Gate', direction: 'ENTRY' },
    ]);
    amenity = await Amenity.create({ societyId: green.id, name: 'Clubhouse' });
    resident = await User.create({ mobileNumber: '+919000002001', countryCode: '+91', fullName: 'Fictional Resident', profileCompleted: true });
    await new SocietyMembership({ userId: resident.id, societyId: green.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER',
      status: 'APPROVED', approvedAt: new Date() }).save();
    const staff = { admin: 'SOCIETY_ADMIN', manager: 'SOCIETY_MANAGER', security: 'SECURITY_SUPERVISOR', facility: 'MAINTENANCE_MANAGER',
      committee: 'COMMITTEE_MEMBER', silverAdmin: 'SOCIETY_ADMIN' };
    let index = 10;
    for (const [name, role] of Object.entries(staff)) {
      const user = await User.create({ mobileNumber: '+9190000020' + index++, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: name === 'silverAdmin' ? silver.id : green.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    }
    tokens.resident = (await auth.createSession(resident, device, 'web-admin')).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('new permissions are granted once to untouched baselines and never re-added after removal', async () => {
    const admin = (await get('admin', '/admin/bootstrap').expect(200)).body.data;
    for (const code of addedPermissions) assert.ok(admin.permissions.includes(code), code);
    const security = (await get('security', '/admin/bootstrap').expect(200)).body.data.permissions;
    assert.ok(security.includes('visitors:create') && security.includes('deliveries:create'));
    assert.ok(!security.includes('residents:create') && !security.includes('notices:create'));

    // Simulate a deployment that predates the new permissions, then upgrade it.
    await PortalPermission.deleteMany({ code: { $in: addedPermissions } });
    await SocietyRoleBaseline.updateMany({}, { $pull: { 'roles.$[].permissions': { $in: addedPermissions } } });
    await seedRoleRegistry();
    const upgraded = await SocietyRoleBaseline.findOne({ societyId: green.id }).lean();
    assert.ok(upgraded.roles.find(role => role.id === 'SOCIETY_ADMIN').permissions.includes('notices:create'));
    assert.ok(!upgraded.roles.find(role => role.id === 'ACCOUNTANT').permissions.includes('notices:create'));

    // A later removal survives the next startup seed.
    await SocietyRoleBaseline.updateOne({ societyId: green.id }, { $pull: { 'roles.$[role].permissions': 'amenities:book' } },
      { arrayFilters: [{ 'role.id': 'SOCIETY_MANAGER' }] });
    await seedRoleRegistry();
    const kept = await SocietyRoleBaseline.findOne({ societyId: green.id }).lean();
    assert.ok(!kept.roles.find(role => role.id === 'SOCIETY_MANAGER').permissions.includes('amenities:book'));
    await SocietyRoleBaseline.updateOne({ societyId: green.id }, { $addToSet: { 'roles.$[role].permissions': 'amenities:book' } },
      { arrayFilters: [{ 'role.id': 'SOCIETY_MANAGER' }] });
  });

  test('lookups stay inside the active society and hide contact details', async () => {
    const flats = (await get('admin', '/admin/lookups/flats?q=A-1').expect(200)).body.data;
    assert.deepEqual(flats.map(row => row.label), ['A-101']);
    const all = (await get('admin', '/admin/lookups/flats').expect(200)).body.data;
    assert.ok(all.every(row => row.id !== silverFlat.id));
    await get('admin', '/admin/lookups/flats?q=' + encodeURIComponent('.*')).expect(400);
    const members = (await get('admin', '/admin/flats/' + flat.id + '/members').expect(200)).body.data;
    assert.deepEqual(members, [{ userId: resident.id, fullName: 'Fictional Resident', residentType: 'OWNER' }]);
    assert.ok(!JSON.stringify(members).includes('9000002001'));
    await get('admin', '/admin/flats/' + silverFlat.id + '/members').expect(404);
    await get('committee', '/admin/flats/' + flat.id + '/members').expect(403);
    const gates = (await get('admin', '/admin/gates').expect(200)).body.data;
    assert.deepEqual(gates.map(row => row.label), ['Main Gate']);
    assert.deepEqual((await get('admin', '/admin/amenities').expect(200)).body.data.map(row => row.label), ['Clubhouse']);
  });

  test('writes require the portal origin header, a portal session and the matching permission', async () => {
    const body = { submissionId: randomUUID(), flatId: flat.id, carrier: 'Fictional Courier' };
    await api.post('/api/v1/admin/deliveries').set('Authorization', 'Bearer ' + tokens.admin).send(body).expect(403);
    await browser(api.post('/api/v1/admin/deliveries')).send(body).expect(401);
    await post('resident', '/admin/deliveries', body).expect(403);
    await post('facility', '/admin/deliveries', body).expect(403);
    await post('committee', '/admin/maintenance/requests', { submissionId: randomUUID(), flatId: flat.id, title: 'Leak', category: 'Plumbing', priority: 'LOW' }).expect(403);
    assert.equal(await Delivery.countDocuments(), 0);
  });

  test('a body societyId or a flat from another society cannot redirect a write', async () => {
    await post('admin', '/admin/deliveries', { submissionId: randomUUID(), flatId: flat.id, carrier: 'X', societyId: silver.id }).expect(400);
    await post('admin', '/admin/deliveries', { submissionId: randomUUID(), flatId: silverFlat.id, carrier: 'X' }).expect(404);
    await post('silverAdmin', '/admin/deliveries', { submissionId: randomUUID(), flatId: flat.id, carrier: 'X' }).expect(404);
    await post('admin', '/admin/visitors/invitations', { submissionId: randomUUID(), flatId: flat.id, gateId: silverGate.id, fullName: 'Guest',
      purpose: 'Visit', category: 'Guest', expectedDate: today() }).expect(404);
    await post('admin', '/admin/notices', { submissionId: randomUUID(), title: 'T', category: 'General', body: 'B', blockId: silverBlock.id }).expect(404);
    assert.equal(await Delivery.countDocuments({ societyId: silver.id }), 0);
  });

  test('adding a resident creates an OTP-only account the resident app can use', async () => {
    const body = { fullName: 'Fictional New Owner', countryCode: '+91', mobileNumber: '98765 43210', flatId: otherFlat.id, residentType: 'OWNER' };
    const created = (await post('admin', '/admin/residents', body).expect(200)).body.data;
    assert.equal(created.status, 'APPROVED');
    const user = await User.findById(created.userId).lean();
    assert.equal(user.mobileNumber, '+919876543210');
    assert.equal(user.profileCompleted, false);
    assert.equal(user.mobileVerifiedAt, undefined);
    assert.ok(!Object.keys(user).some(key => /pass|pin|otp/i.test(key)));
    const visible = await memberships(created.userId);
    assert.deepEqual(visible.map(row => row.flat.formattedNumber), ['A-204']);
    await post('admin', '/admin/residents', body).expect(409);

    // A manager without approval rights creates a pending record. Existing profiles are not overwritten.
    const pending = (await post('manager', '/admin/residents', { ...body, fullName: 'Changed Name', flatId: flat.id, residentType: 'TENANT' }).expect(200)).body.data;
    assert.equal(pending.status, 'PENDING');
    assert.equal((await User.findById(created.userId).lean()).fullName, 'Fictional New Owner');
    await post('admin', '/admin/residents', { ...body, mobileNumber: '12345' }).expect(400);
    await post('admin', '/admin/residents', { ...body, residentType: 'FAMILY_MEMBER' }).expect(400);
    await post('admin', '/admin/residents', { ...body, password: 'secret' }).expect(400);
    const entry = await AuditLog.findOne({ action: 'resident.created', resourceId: created.id }).lean();
    assert.equal(entry.actorRole, 'SOCIETY_ADMIN');
    assert.equal(String(entry.societyId), green.id);
  });

  test('a visitor pass is idempotent, notifies the flat and can be checked in by the gate guard', async () => {
    const body = { submissionId: randomUUID(), flatId: flat.id, gateId: gate.id, fullName: 'Fictional Guest', purpose: 'Family visit',
      category: 'Guest', expectedDate: today() };
    const first = (await post('security', '/admin/visitors/invitations', body).expect(200)).body.data;
    const again = (await post('security', '/admin/visitors/invitations', body).expect(200)).body.data;
    assert.deepEqual(again, first);
    assert.equal(await Visitor.countDocuments({ societyId: green.id }), 1);
    assert.equal(await Notification.countDocuments({ userId: resident.id, type: 'VISITOR' }), 1);
    const visit = await Visitor.findById(first.id).lean();
    assert.equal(visit.status, 'APPROVED');
    assert.equal(String(visit.gateId), gate.id);
    assert.equal(visit.approvalExpiresAt.toISOString(), zonedInstant(shiftDay(today(), 1), '00:00', 'Asia/Kolkata').toISOString());
    // The check-in precondition used by backend/src/guard/visitors.ts and guard-app/backend visitor.service.ts.
    const checkedIn = await Visitor.findOneAndUpdate({ _id: first.id, societyId: green.id, gateId: gate.id, status: 'APPROVED',
      decisionBy: { $type: 'objectId' }, approvalExpiresAt: { $gt: new Date() } }, { $set: { status: 'CHECKED_IN', checkedInAt: new Date() } },
    { returnDocument: 'after' }).lean();
    assert.equal(checkedIn?.status, 'CHECKED_IN');

    await post('security', '/admin/visitors/invitations', { ...body, submissionId: randomUUID(), category: 'Cab' }).expect(400);
    await post('security', '/admin/visitors/invitations', { ...body, submissionId: randomUUID(), expectedDate: shiftDay(today(), -1) }).expect(400);
    await post('security', '/admin/visitors/invitations', { ...body, submissionId: randomUUID(), expectedDate: shiftDay(today(), 31) }).expect(400);
  });

  test('deliveries, maintenance requests and notices reach the shared collections', async () => {
    const delivery = (await post('security', '/admin/deliveries', { submissionId: randomUUID(), flatId: flat.id, carrier: 'Fictional Courier' }).expect(200)).body.data;
    assert.equal(delivery.status, 'PENDING');
    assert.equal(await Notification.countDocuments({ userId: resident.id, type: 'DELIVERY' }), 1);

    const request = (await post('facility', '/admin/maintenance/requests', { submissionId: randomUUID(), flatId: flat.id, title: 'Kitchen tap leak',
      category: 'Plumbing', priority: 'HIGH' }).expect(200)).body.data;
    assert.equal((await MaintenanceRequest.findById(request.id).lean()).status, 'OPEN');
    await post('facility', '/admin/maintenance/requests', { submissionId: randomUUID(), flatId: flat.id, title: 'X', category: 'Roof', priority: 'HIGH' }).expect(400);

    // Committee members publish notices only when their role grants it.
    await post('committee', '/admin/notices', { submissionId: randomUUID(), title: 'T', category: 'General', body: 'B' }).expect(403);
    const notice = (await post('admin', '/admin/notices', { submissionId: randomUUID(), title: 'Water supply update', category: 'Maintenance',
      body: 'Water supply will pause from 10:00 to 12:00.\nPlease store water.', expiresOn: shiftDay(today(), 7) }).expect(200)).body.data;
    assert.equal(notice.status, 'PUBLISHED');
    const stored = await Notice.findById(notice.id).lean();
    assert.match(stored.body, /store water/);
    const recent = (await get('admin', '/admin/dashboard/recent-notices').expect(200)).body.data;
    assert.ok(recent.some(row => row.id === notice.id));
    await post('admin', '/admin/notices', { submissionId: randomUUID(), title: 'Old', category: 'General', body: 'B', expiresOn: today() }).expect(400);
    await post('admin', '/admin/notices', { submissionId: randomUUID(), title: 'Bad', category: 'General', body: 'nul\u0000byte' }).expect(400);
  });

  test('amenity bookings require an approved resident and reject overlaps', async () => {
    const date = shiftDay(today(), 2);
    const body = { submissionId: randomUUID(), amenityId: amenity.id, flatId: flat.id, userId: resident.id, date, startTime: '10:00', endTime: '12:00' };
    const booking = (await post('admin', '/admin/bookings', body).expect(200)).body.data;
    assert.equal(booking.status, 'APPROVED');
    assert.equal((await post('admin', '/admin/bookings', body).expect(200)).body.data.id, booking.id);
    await post('admin', '/admin/bookings', { ...body, submissionId: randomUUID(), startTime: '11:00', endTime: '13:00' }).expect(409);
    await post('admin', '/admin/bookings', { ...body, submissionId: randomUUID(), startTime: '12:00', endTime: '13:00' }).expect(200);
    await post('admin', '/admin/bookings', { ...body, submissionId: randomUUID(), flatId: otherFlat.id }).expect(404);
    await post('admin', '/admin/bookings', { ...body, submissionId: randomUUID(), startTime: '14:00', endTime: '13:00' }).expect(400);
    await post('security', '/admin/bookings', { ...body, submissionId: randomUUID(), startTime: '15:00', endTime: '16:00' }).expect(403);
    const stored = await AmenityBooking.findById(booking.id).lean();
    assert.equal(stored.startsAt.toISOString(), zonedInstant(date, '10:00', 'Asia/Kolkata').toISOString());
  });

  test('disabling a module removes its write action', async () => {
    await Society.updateOne({ _id: green.id }, { $set: { 'moduleConfig.deliveries': false } });
    try {
      await post('admin', '/admin/deliveries', { submissionId: randomUUID(), flatId: flat.id, carrier: 'Fictional Courier' }).expect(403);
      const permissions = (await get('admin', '/admin/bootstrap').expect(200)).body.data.permissions;
      assert.ok(!permissions.includes('deliveries:create') && !permissions.includes('deliveries:read'));
    } finally {
      await Society.updateOne({ _id: green.id }, { $set: { 'moduleConfig.deliveries': true } });
    }
  });
});

test('zonedInstant converts society wall-clock time across time zones', () => {
  assert.equal(zonedInstant('2026-12-20', '11:00', 'Asia/Kolkata').toISOString(), '2026-12-20T05:30:00.000Z');
  assert.equal(zonedInstant('2026-07-01', '09:00', 'America/New_York').toISOString(), '2026-07-01T13:00:00.000Z');
  assert.equal(zonedInstant('2026-03-08', '03:30', 'America/New_York').toISOString(), '2026-03-08T07:30:00.000Z');
});
