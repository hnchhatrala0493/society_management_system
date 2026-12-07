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
const { Society, Block, Flat, Notice, Notification, SocietyMembership } = require('../dist/backend/src/resident/models');
const { Vehicle, vehicleModels } = require('../dist/backend/src/vehicles/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, saveRolePolicy } = require('../dist/web/backend/src/society-role-policy');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/* Notice board, vehicle approval and parking in the Admin API. Test-only services, fictional data. */
describe('Notices, vehicles and parking (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const tokens = {}; const users = {};
  let api; let redis; let green; let silver; let blockA; let silverBlock; let flat; let resident;
  const call = (role, method, path, body, status = 200) => {
    let req = api[method]('/api/v1' + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
    if (role) req = req.set('Authorization', 'Bearer ' + tokens[role]);
    return (body === undefined ? req : req.send(body)).expect(status).then(res => res.body.data ?? res.body);
  };
  const notice = extra => ({ title: 'Water shutdown', description: 'Tank cleaning on Sunday', category: 'Water / Electricity', ...extra });

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_community_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Session, AdminGrant, Society, ...vehicleModels, ...setupModels].map(model => model.init()));
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    [green, silver] = await Society.create([{ name: 'Fictional Lake View', societyCode: 'CLAKE', timezone: 'Asia/Kolkata' }, { name: 'Fictional Hill View', societyCode: 'CHILL', timezone: 'Asia/Kolkata' }]);
    const staff = [['admin', 'SOCIETY_ADMIN', green], ['secretary', 'COMMITTEE_MEMBER', green], ['silverAdmin', 'SOCIETY_ADMIN', silver], ['supervisor', 'SECURITY_SUPERVISOR', green], ['accountant', 'ACCOUNTANT', green]];
    for (const [index, [name, role, society]] of staff.entries()) {
      users[name] = await User.create({ mobileNumber: '+91900000606' + index, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: users[name].id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(users[name], { deviceId: 'community-' + name, platform: 'web', appVersion: '1.0.0' }, 'web-admin')).tokens.accessToken;
    }
    const operator = await User.create({ mobileNumber: '+919000006070', countryCode: '+91', fullName: 'Fictional Operator', platformRoles: ['SUPER_ADMIN'] });
    tokens.operator = (await auth.createSession(operator, { deviceId: 'community-operator', platform: 'web', appVersion: '1.0.0' }, 'web-admin')).tokens.accessToken;
    blockA = await Block.create({ societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 });
    silverBlock = await Block.create({ societyId: silver.id, blockName: 'S Wing', blockCode: 'S', totalFloors: 4 });
    flat = await Flat.create({ societyId: green.id, blockId: blockA.id, flatNumber: '101', floorNumber: 1 });
    resident = await User.create({ mobileNumber: '+919000006080', countryCode: '+91', fullName: 'Fictional Resident' });
    await SocietyMembership.create({ userId: resident.id, societyId: green.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('a society admin drafts, edits, schedules, publishes, pins, unpublishes and archives', async () => {
    const draft = await call('admin', 'post', '/admin/notices', notice());
    assert.equal(draft.state, 'DRAFT');
    assert.equal(await Notification.countDocuments({ userId: resident.id }), 0);
    const edited = await call('admin', 'patch', '/admin/notices/' + draft.id, { title: 'Water off', isPinned: true, priority: 'IMPORTANT', targetAudience: 'SELECTED_BLOCKS', targetBlockIds: [blockA.id] });
    assert.deepEqual([edited.title, edited.isPinned, edited.targetBlockIds], ['Water off', true, [blockA.id]]);
    assert.equal((await call('admin', 'post', '/admin/notices/' + draft.id + '/publish', { publishAt: new Date(Date.now() + 3600e3).toISOString() })).state, 'SCHEDULED');
    assert.equal((await call('admin', 'get', '/admin/notices?status=SCHEDULED')).items.length, 1);
    await call('admin', 'post', '/admin/notices/' + draft.id + '/unpublish', {});
    assert.equal((await call('admin', 'post', '/admin/notices/' + draft.id + '/publish', {})).state, 'PUBLISHED');
    assert.equal(await Notification.countDocuments({ userId: resident.id, type: 'NOTICE_PUBLISHED' }), 1);
    await call('admin', 'post', '/admin/notices/' + draft.id + '/publish', {}, 409);
    const pdf = Buffer.from('%PDF-1.4 fictional').toString('base64');
    const file = (await call('admin', 'post', '/admin/notices/' + draft.id + '/attachments', { name: 'plan.pdf', content: pdf })).attachments[0];
    assert.deepEqual(await call('admin', 'get', '/admin/notices/' + draft.id + '/attachments/' + file.id), { name: 'plan.pdf', mime: 'application/pdf', content: pdf });
    // Larger than the ordinary request limit, so the attachment body limit applies.
    await call('admin', 'post', '/admin/notices/' + draft.id + '/attachments', { name: 'big.pdf', content: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(200000)]).toString('base64') });
    await call('admin', 'post', '/admin/notices/' + draft.id + '/attachments', { name: 'x.pdf', content: Buffer.from('MZ not a pdf').toString('base64') }, 400);
    await call('admin', 'delete', '/admin/notices/' + draft.id + '/attachments/' + file.id);
    const stats = await call('admin', 'get', '/admin/notices/' + draft.id + '/read-stats');
    assert.deepEqual([stats.audienceCount, stats.readCount, stats.unreadCount], [1, 0, 1]);
    await call('admin', 'post', '/admin/notices/' + draft.id + '/archive', {});
    await call('admin', 'patch', '/admin/notices/' + draft.id, { title: 'No' }, 409);
    assert.equal((await call('admin', 'get', '/admin/notices')).items.length, 0);
    assert.equal((await call('admin', 'get', '/admin/notices?status=ARCHIVED')).items.length, 1);
    await call('admin', 'post', '/admin/notices', notice({ targetAudience: 'SELECTED_BLOCKS', targetBlockIds: [silverBlock.id] }), 404);
    await call('admin', 'post', '/admin/notices', notice({ societyId: silver.id }), 400);
    await call('admin', 'post', '/admin/notices', notice({ expiryAt: new Date(Date.now() - 1000).toISOString() }), 400);
    assert.ok(await AuditLog.countDocuments({ resourceType: 'Notice', resourceId: draft.id }) >= 8);
  });

  test('committee members manage notices only when a role grants it', async () => {
    const made = await call('admin', 'post', '/admin/notices', notice({ title: 'Committee test' }));
    const denied = () => Promise.all([call('secretary', 'post', '/admin/notices', notice(), 403), call('secretary', 'patch', '/admin/notices/' + made.id, { title: 'x' }, 403),
      call('secretary', 'post', '/admin/notices/' + made.id + '/publish', {}, 403), call('secretary', 'post', '/admin/notices/' + made.id + '/archive', {}, 403),
      call('secretary', 'post', '/admin/notices/' + made.id + '/attachments', { name: 'a.pdf', content: 'JVBERi0=' }, 403)]);
    await denied();
    await call('secretary', 'get', '/admin/notices');
    const grant = codes => SocietyRoleBaseline.updateOne({ societyId: green.id }, { $addToSet: { 'roles.$[role].permissions': { $each: codes } } }, { arrayFilters: [{ 'role.id': 'COMMITTEE_MEMBER' }] });
    await grant(['notices:create']);
    await call('secretary', 'post', '/admin/notices', notice({ status: 'PUBLISHED' }), 403);
    const own = await call('secretary', 'post', '/admin/notices', notice({ title: 'By the secretary' }));
    assert.equal(own.createdByRole, 'COMMITTEE_MEMBER');
    await call('secretary', 'post', '/admin/notices/' + own.id + '/publish', {}, 403);
    // Editing never publishes: without notices:publish the time of a scheduled notice cannot be brought forward.
    await grant(['notices:update']);
    const later = await call('admin', 'post', '/admin/notices', notice({ title: 'Later', status: 'PUBLISHED', publishAt: new Date(Date.now() + 3600e3).toISOString() }));
    await call('secretary', 'patch', '/admin/notices/' + later.id, { publishAt: null }, 403);
    await call('secretary', 'patch', '/admin/notices/' + later.id, { title: 'Later on' });
    const told = await Notification.countDocuments({ userId: resident.id, type: 'NOTICE_PUBLISHED' });
    assert.equal((await call('admin', 'patch', '/admin/notices/' + later.id, { publishAt: null })).state, 'PUBLISHED');
    assert.equal(await Notification.countDocuments({ userId: resident.id, type: 'NOTICE_PUBLISHED' }), told + 1);
    await grant(['notices:publish']);
    assert.equal((await call('secretary', 'post', '/admin/notices/' + own.id + '/publish', {})).state, 'PUBLISHED');
    // A custom role (Secretary) can hold the permissions while ordinary committee members do not.
    await SocietyRoleBaseline.updateOne({ societyId: green.id }, { $pull: { 'roles.$[role].permissions': { $in: ['notices:create', 'notices:update', 'notices:publish'] } } }, { arrayFilters: [{ 'role.id': 'COMMITTEE_MEMBER' }] });
    await call('secretary', 'post', '/admin/notices', notice(), 403);
    const { roles } = await SocietyRoleBaseline.findOne({ societyId: green.id }).lean();
    const custom = { id: 'custom-secretary', base: 'COMMITTEE_MEMBER', name: 'Secretary', description: 'Fictional', isCustom: true, active: true, permissions: ['dashboard:read', 'notices:read', 'notices:create', 'notices:publish', 'parking:manage'] };
    await saveRolePolicy(green.id, 0, { version: 0, roles: [...roles, custom], assignments: { [users.secretary.id]: custom.id } }, { actorId: users.admin.id, reason: 'Test', requestId: 'r1', details: {} });
    await call('secretary', 'post', '/admin/notices', notice({ title: 'Custom role', status: 'PUBLISHED' }));
    await call('secretary', 'get', '/admin/parking/policy', undefined, 403); // never above the role's ceiling
    await call('accountant', 'get', '/admin/notices', undefined, 403);
    await call(null, 'get', '/admin/notices', undefined, 401);
    for (const [method, tail, body] of [['get', '', undefined], ['patch', '', { title: 'x' }], ['post', '/archive', {}], ['get', '/read-stats', undefined]]) await call('silverAdmin', method, '/admin/notices/' + own.id + tail, body, 404);
    assert.equal((await Notice.findById(own.id)).title, 'By the secretary');
  });

  test('vehicle approval, parking and reports, isolated by society and permission', async () => {
    const car = await Vehicle.create({ societyId: green.id, flatId: flat.id, registrationNumber: 'GJ01AB1234', status: 'ACTIVE', approvalStatus: 'PENDING', vehicleType: 'FOUR_WHEELER' });
    assert.equal((await call('admin', 'get', '/admin/vehicles?approvalStatus=PENDING')).pendingCount, 1);
    await call('supervisor', 'get', '/admin/vehicles');
    await call('supervisor', 'post', '/admin/vehicles/' + car.id + '/approve', {}, 403);
    await call('silverAdmin', 'post', '/admin/vehicles/' + car.id + '/approve', {}, 404);
    await call('admin', 'post', '/admin/vehicles/' + car.id + '/reject', {}, 400);
    assert.equal((await call('admin', 'post', '/admin/vehicles/' + car.id + '/approve', {})).displayStatus, 'APPROVED');
    assert.ok(await Notification.exists({ userId: resident.id, type: 'VEHICLE_APPROVED' }));
    const slot = await call('admin', 'post', '/admin/parking/slots', { name: 'P-01', location: 'Basement', category: 'FOUR_WHEELER' });
    await call('supervisor', 'post', '/admin/parking/slots', { name: 'P-02' }, 403);
    await call('silverAdmin', 'post', '/admin/parking/slots/' + slot.id + '/assign', { vehicleId: car.id }, 404);
    assert.equal((await call('admin', 'post', '/admin/parking/slots/' + slot.id + '/assign', { vehicleId: car.id })).available, 0);
    assert.equal((await call('admin', 'get', '/admin/parking/slots?availability=OCCUPIED')).items[0].vehicles[0].registrationNumber, 'GJ01AB1234');
    // Flat, owner, slot and basement; search and filters; nothing of it in another society, nor contact details.
    const numbers = async (query, who = 'admin') => (await call(who, 'get', '/admin/vehicles' + query)).items.map(row => row.registrationNumber);
    const bike = await Vehicle.create({ societyId: green.id, flatId: flat.id, registrationNumber: 'GJ01XY0002', status: 'ACTIVE', approvalStatus: 'PENDING', vehicleType: 'TWO_WHEELER' });
    const listed = await call('admin', 'get', '/admin/vehicles?search=GJ01AB');
    assert.deepEqual([listed.items[0].flat, listed.items[0].owner, listed.items[0].parkingSlot.name, listed.items[0].parkingSlot.location, listed.locations], ['A-101', { name: 'Fictional Resident', type: 'OWNER' }, 'P-01', 'Basement', ['Basement']]);
    assert.equal(JSON.stringify(listed).includes('+91'), false);
    for (const search of ['A-101', '101', 'fictional res', 'GJ01']) assert.equal((await numbers('?search=' + encodeURIComponent(search))).length, 2, search);
    assert.deepEqual(await numbers('?search=nobody'), []);
    assert.deepEqual(await numbers('?search=' + encodeURIComponent('.*(')), []);
    for (const query of ['?vehicleType=TWO_WHEELER', '?parking=UNASSIGNED', '?approvalStatus=PENDING']) assert.deepEqual(await numbers(query), ['GJ01XY0002'], query);
    for (const query of ['?vehicleType=FOUR_WHEELER', '?parking=ASSIGNED', '?location=Basement']) assert.deepEqual(await numbers(query), ['GJ01AB1234'], query);
    assert.deepEqual([(await numbers('?limit=1&page=1')).length, (await numbers('?limit=1&page=2')).length, (await numbers('?limit=1&page=3')).length], [1, 1, 0]);
    assert.deepEqual((await call('admin', 'get', '/admin/vehicles/' + car.id)).owner, { name: 'Fictional Resident', type: 'OWNER' });
    for (const query of ['', '?search=A-101', '?search=fictional', '?location=Basement']) assert.deepEqual(await numbers(query, 'silverAdmin'), [], query);
    await call('silverAdmin', 'get', '/admin/vehicles/' + car.id, undefined, 404);
    await call('accountant', 'get', '/admin/vehicles', undefined, 403);
    const slotNames = async (query, who = 'admin') => (await call(who, 'get', '/admin/parking/slots' + query)).items.map(row => row.name);
    for (const query of ['?search=A-101', '?search=resident', '?search=GJ01AB', '?location=Basement']) { assert.deepEqual(await slotNames(query), ['P-01'], query); assert.deepEqual(await slotNames(query, 'silverAdmin'), [], query); }
    assert.deepEqual((await call('admin', 'get', '/admin/parking/slots')).items[0].vehicles[0].owner, { name: 'Fictional Resident', type: 'OWNER' });
    await Vehicle.deleteOne({ _id: bike._id });
    const report = await call('admin', 'get', '/admin/parking/report');
    assert.deepEqual([report.capacity, report.occupied, report.vehicles.approved], [1, 1, 1]);
    await call('admin', 'post', '/admin/vehicles/' + car.id + '/tags', { type: 'RFID' }, 400);
    const tag = await call('admin', 'post', '/admin/vehicles/' + car.id + '/tags', { type: 'RFID', code: 'e200-99' });
    assert.equal((await call('admin', 'patch', '/admin/vehicle-tags/' + tag.id, { status: 'INACTIVE', reason: 'Damaged' })).status, 'INACTIVE');
    await call('admin', 'post', '/admin/parking/slots/' + slot.id + '/release', { reason: 'Sold' });
    const violation = await call('admin', 'post', '/admin/parking/violations', { vehicleNumber: 'GJ01AB1234', location: 'Gate', description: 'No parking zone' });
    await call('admin', 'post', '/admin/parking/violations/' + violation.id + '/assign', { assigneeId: users.silverAdmin.id }, 400);
    await call('admin', 'post', '/admin/parking/violations/' + violation.id + '/assign', { assigneeId: users.admin.id });
    assert.equal((await call('admin', 'post', '/admin/parking/violations/' + violation.id + '/resolve', { resolution: 'Moved' })).status, 'RESOLVED');
    assert.equal((await call('admin', 'get', '/admin/parking/policy')).evChargingEnabled, false);
    assert.equal((await call('admin', 'patch', '/admin/parking/policy', { evChargingEnabled: true })).evChargingEnabled, true);
    assert.equal((await call('silverAdmin', 'get', '/admin/parking/policy')).evChargingEnabled, false);
    const station = await call('admin', 'post', '/admin/parking/ev/stations', { name: 'C1', connectors: 2, ratePerKwh: 10 });
    await call('silverAdmin', 'patch', '/admin/parking/ev/stations/' + station.id, { name: 'x' }, 404);
    await call('admin', 'get', '/admin/parking/ev/report');
    await call('admin', 'post', '/admin/vehicles/' + car.id + '/block', { reason: 'Unpaid dues' });
    assert.deepEqual((await call('admin', 'get', '/admin/vehicles/' + car.id)).approvalHistory.map(row => row.action), ['APPROVED', 'BLOCKED']);
  });

  test('only a platform operator searches across societies', async () => {
    assert.equal((await call('operator', 'get', '/super-admin/vehicles?search=AB1234')).items[0].society, 'Fictional Lake View');
    await call('admin', 'get', '/super-admin/vehicles?search=AB1234', undefined, 403);
    assert.equal(await AuditLog.countDocuments({ action: 'platform.vehicles.searched' }), 1);
  });
});
