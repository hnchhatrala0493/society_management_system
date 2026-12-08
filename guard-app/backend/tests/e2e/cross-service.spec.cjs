/**
 * Cross-service end-to-end test: the real central MyEgate API (backend/, used by
 * the Resident App, Society Admin portal and Super Admin) and the real Guard API
 * (guard-app/backend) run in one process against ONE shared MongoDB database.
 *
 * Nothing is mocked between them: the society, flats, gate, guard and shift are
 * created through the central API by a super admin and a society admin; the guard
 * signs in to the Guard API; the resident approves through the central API; the
 * guard sees the decision and checks the visitor in and out; the admin sees the
 * same single visitor record and its timeline.
 *
 * Needs both services built (npm run build in backend/ and guard-app/backend/) and
 *   TEST_MONGODB_URI   a replica-set URI (transactions are used by the central API)
 *   TEST_REDIS_URL     e.g. redis://127.0.0.1:6380/15
 * Run: node --test tests/e2e/cross-service.spec.cjs   (skips when either is missing)
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { describe, test, before, after } = require('node:test');

const central = path.resolve(__dirname, '../../../../backend');
const enabled = Boolean(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL);
const HOUR = 3_600_000;
const iso = offset => new Date(Date.now() + offset).toISOString();
const INTERNAL = 'e2e-internal-service-token-0123456789abcdef';
const GUARD_OTP = '123456';

describe('Guard API + central API on one database', { skip: !enabled, timeout: 180000 }, () => {
  let h, guardApi, guardMongoose, root, admin, otherAdmin, resident, neighbour, green, silver, flat101, flat102, mainGate, guardAuth, otherGuardAuth;
  let processResidentDecisions, guardEnv;

  before(async () => {
    const { startHarness } = require(path.join(central, 'tests/support.cjs'));
    const { User } = require(path.join(central, 'dist/auth/models.js'));
    const { SocietyMembership } = require(path.join(central, 'dist/resident/models.js'));
    const { AdminGrant } = require(path.join(central, 'dist/platform/models.js'));
    h = await startHarness();
    const centralMongoose = require(require.resolve('mongoose', { paths: [central] }));
    const dbName = centralMongoose.connection.name;

    // Guard API: its own mongoose instance on the same database, sharing the token secrets with the central API.
    guardMongoose = require('mongoose');
    const { loadEnv } = require('../../dist/config/env.js');
    const { mongoClientOptions, ensureIndexes } = require('../../dist/config/database.js');
    const { createServices } = require('../../dist/services/index.js');
    const { createApp } = require('../../dist/app.js');
    const { createLogger } = require('../../dist/config/logger.js');
    ({ processResidentDecisions } = require('../../dist/jobs/decision-watcher.job.js'));
    guardEnv = loadEnv({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DB_NAME: dbName,
      JWT_ACCESS_SECRET: h.config.JWT_ACCESS_SECRET, JWT_REFRESH_SECRET: h.config.JWT_REFRESH_SECRET, AUTH_HASH_SECRET: h.config.AUTH_HASH_SECRET,
      OTP_HMAC_SECRET: 'g'.repeat(32), OTP_PROVIDER: 'mock', JOBS_ENABLED: '0', REALTIME_PROVIDER: 'none', INTERNAL_SERVICE_TOKEN: INTERNAL, LOG_LEVEL: 'silent' });
    await guardMongoose.connect(process.env.TEST_MONGODB_URI, mongoClientOptions({ dbName, autoIndex: false }));
    await ensureIndexes();
    const services = createServices(guardEnv, { otpCode: () => GUARD_OTP });
    const app = createApp(guardEnv, services, { connect: async () => undefined, ready: async () => guardMongoose.connection.readyState === 1 }, createLogger('silent'));
    guardApi = require('supertest')(app);

    // Super admin onboards two societies; each society admin builds structure, a gate and a guard (central API).
    root = await h.person('9833300001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    green = (await h.as(root).post('/api/v1/societies').send({ name: 'Green Valley Residency', societyCode: 'GVR-E2E', city: 'Ahmedabad', state: 'Gujarat' }).expect(201)).body.data;
    silver = (await h.as(root).post('/api/v1/societies').send({ name: 'Silver Oak Heights', societyCode: 'SOH-E2E', city: 'Pune', state: 'Maharashtra' }).expect(201)).body.data;
    admin = await h.person('9833300002', 'Green Admin');
    otherAdmin = await h.person('9833300003', 'Silver Admin');
    await AdminGrant.create([{ userId: admin.user.id, societyId: green.id, role: 'SOCIETY_ADMIN' }, { userId: otherAdmin.user.id, societyId: silver.id, role: 'SOCIETY_ADMIN' }]);
    const tower = (await h.as(admin).post('/api/v1/blocks').send({ societyId: green.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 5 }).expect(201)).body.data;
    flat101 = (await h.as(admin).post('/api/v1/flats').send({ blockId: tower.id, flatNumber: '101', floorNumber: 1 }).expect(201)).body.data;
    flat102 = (await h.as(admin).post('/api/v1/flats').send({ blockId: tower.id, flatNumber: '102', floorNumber: 1 }).expect(201)).body.data;
    resident = await h.person('9833300010', 'Asha Mehta');
    neighbour = await h.person('9833300011', 'Ravi Shah');
    for (const [account, flat] of [[resident, flat101], [neighbour, flat102]]) {
      await SocietyMembership.create({ userId: account.user.id, societyId: green.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
    }
    mainGate = (await h.as(admin).post('/api/v1/gates').send({ societyId: green.id, name: 'Main Gate', direction: 'BOTH' }).expect(201)).body.data;
    const guardRow = (await h.as(admin).post('/api/v1/guards').send({ societyId: green.id, mobileNumber: '+919833300020', fullName: 'Kiran Guard' }).expect(201)).body.data;
    await h.as(admin).post('/api/v1/guards/' + guardRow.id + '/assign-gate').send({ gateId: mainGate.id, startsAt: iso(-HOUR), endsAt: iso(7 * HOUR) }).expect(201);
    const silverGate = (await h.as(otherAdmin).post('/api/v1/gates').send({ societyId: silver.id, name: 'Silver Gate' }).expect(201)).body.data;
    const silverGuard = (await h.as(otherAdmin).post('/api/v1/guards').send({ societyId: silver.id, mobileNumber: '+919833300022', fullName: 'Silver Guard' }).expect(201)).body.data;
    await h.as(otherAdmin).post('/api/v1/guards/' + silverGuard.id + '/assign-gate').send({ gateId: silverGate.id, startsAt: iso(-HOUR), endsAt: iso(HOUR) }).expect(201);

    guardAuth = await guardLogin('9833300020');
    otherGuardAuth = await guardLogin('9833300022');
  });

  after(async () => {
    await guardMongoose?.disconnect();
    await h?.close();
  });

  async function guardLogin(number) {
    const send = await guardApi.post('/api/v1/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: number }).expect(200);
    const verify = await guardApi.post('/api/v1/guard/auth/verify-otp').send({ challengeId: send.body.data.challengeId, otp: GUARD_OTP,
      device: { deviceId: 'e2e-' + number, platform: 'android', appVersion: '1.0.0' } }).expect(200);
    return { Authorization: 'Bearer ' + verify.body.data.accessToken };
  }

  test('a guard provisioned in the admin portal signs in to the Guard API with the admin-assigned gate', async () => {
    const assignment = (await guardApi.get('/api/v1/guard/profile/assignment').set(guardAuth).expect(200)).body.data;
    assert.equal(assignment.societyId, green.id);
    assert.equal(assignment.gateId, mainGate.id);
    assert.equal((await guardApi.get('/api/v1/guard/gates/current').set(guardAuth).expect(200)).body.data.name, 'Main Gate');
    // Guard tokens are refused by the central resident API's resident endpoints and vice versa.
    await guardApi.get('/api/v1/guard/profile').set('Authorization', 'Bearer ' + resident.accessToken).expect(401);
  });

  test('full visitor workflow across both services uses one visitor record', async () => {
    await guardApi.post('/api/v1/guard/shifts/start').set(guardAuth).send({}).expect(201);
    const unit = (await guardApi.get('/api/v1/guard/units/search?q=A-101').set(guardAuth).expect(200)).body.data.items[0];
    assert.equal(unit.id, flat101.id);
    const created = (await guardApi.post('/api/v1/guard/visitors').set(guardAuth)
      .send({ clientRequestId: randomUUID(), flatId: unit.id, name: 'Rahul Verma', mobileNumber: '9876543210', purpose: 'Family visit', category: 'GUEST' })
      .expect(201)).body.data;
    assert.equal(created.lifecycleStatus, 'PENDING');

    // The resident sees the request in the central API (same record) and in the shared notification inbox.
    const pending = (await h.as(resident).get('/api/v1/visitors/pending').expect(200)).body.data.items;
    assert.ok(pending.some(row => row.id === created.id), 'resident sees the guard-created request');
    assert.equal((await h.as(neighbour).get('/api/v1/visitors/pending').expect(200)).body.data.items.length, 0);
    // The Resident API exposes the shared inbox as an unread count; the row itself is the same shared document.
    assert.ok((await h.as(resident).get('/api/v1/notifications/unread-count').expect(200)).body.data.count >= 1);
    const { Notification } = require(path.join(central, 'dist/resident/models.js'));
    assert.ok(await Notification.exists({ userId: resident.user.id, type: 'VISITOR_REQUESTED' }));

    // Check-in before approval fails; the guard cannot approve; only a flat member can.
    assert.equal((await guardApi.post(`/api/v1/guard/visitors/${created.id}/check-in`).set(guardAuth).expect(409)).body.error.code, 'APPROVAL_PENDING');
    await guardApi.post(`/api/v1/guard/visitors/${created.id}/approve`).set(guardAuth).expect(404);
    await h.as(neighbour).post(`/api/v1/visitors/${created.id}/approve`).expect(404);
    await h.as(admin).post(`/api/v1/visitors/${created.id}/approve`).expect(403);
    assert.equal((await h.as(resident).post(`/api/v1/visitors/${created.id}/approve`).expect(200)).body.data.status, 'APPROVED');

    // The guard is told about the decision (decision watcher) and sees it on the request.
    assert.ok(await processResidentDecisions(guardEnv) >= 1);
    const guardInbox = (await guardApi.get('/api/v1/guard/notifications').set(guardAuth).expect(200)).body.data.items;
    assert.ok(guardInbox.some(row => row.type === 'VISITOR_APPROVED' && row.resourceId === created.id));
    assert.equal((await guardApi.get(`/api/v1/guard/approvals/${created.id}`).set(guardAuth).expect(200)).body.data.canCheckIn, true);

    // Another society's guard cannot touch it; check-in is single-shot; then check-out.
    await guardApi.post(`/api/v1/guard/visitors/${created.id}/check-in`).set(otherGuardAuth).expect(404);
    assert.equal((await guardApi.post(`/api/v1/guard/visitors/${created.id}/check-in`).set(guardAuth).expect(200)).body.data.lifecycleStatus, 'CHECKED_IN');
    assert.equal((await guardApi.post(`/api/v1/guard/visitors/${created.id}/check-in`).set(guardAuth).expect(409)).body.error.code, 'ALREADY_CHECKED_IN');
    assert.equal((await guardApi.post(`/api/v1/guard/visitors/${created.id}/check-out`).set(guardAuth).expect(200)).body.data.lifecycleStatus, 'CHECKED_OUT');

    // Resident and admin read the same record from the central API.
    assert.equal((await h.as(resident).get(`/api/v1/visitors/${created.id}`).expect(200)).body.data.status, 'CHECKED_OUT');
    const history = (await h.as(admin).get(`/api/v1/visitors/history?societyId=${green.id}`).expect(200)).body.data.items;
    assert.equal(history.filter(row => row.id === created.id).length, 1);
    await h.as(otherAdmin).get(`/api/v1/visitors/${created.id}`).expect(404);

    // Timeline for the admin portal: guard and resident actions from both services' audit logs.
    const timeline = (await guardApi.get(`/api/v1/guard/internal/societies/${green.id}/visitors/${created.id}/timeline`)
      .set('Authorization', 'Bearer ' + INTERNAL).expect(200)).body.data.events.map(event => event.type);
    for (const type of ['CREATED', 'APPROVED', 'CHECKED_IN', 'CHECKED_OUT']) assert.ok(timeline.includes(type), 'timeline has ' + type);
  });

  test('a rejection in the Resident API blocks entry at the gate', async () => {
    const created = (await guardApi.post('/api/v1/guard/visitors').set(guardAuth)
      .send({ clientRequestId: randomUUID(), flatId: flat101.id, name: 'Unknown Salesman', purpose: 'Sales', category: 'OTHER' }).expect(201)).body.data;
    await h.as(resident).post(`/api/v1/visitors/${created.id}/reject`).send({ reason: 'Not expected' }).expect(200);
    assert.equal((await guardApi.post(`/api/v1/guard/visitors/${created.id}/check-in`).set(guardAuth).expect(409)).body.error.code, 'VISITOR_REJECTED');
    assert.equal((await guardApi.get(`/api/v1/guard/visitors/${created.id}`).set(guardAuth).expect(200)).body.data.lifecycleStatus, 'REJECTED');
  });

  test('a guard cancellation is final for the resident too', async () => {
    const created = (await guardApi.post('/api/v1/guard/visitors').set(guardAuth)
      .send({ clientRequestId: randomUUID(), flatId: flat101.id, name: 'Left Early', purpose: 'Visit', category: 'GUEST' }).expect(201)).body.data;
    await guardApi.post(`/api/v1/guard/visitors/${created.id}/cancel`).set(guardAuth).send({ reason: 'Visitor left' }).expect(200);
    await h.as(resident).post(`/api/v1/visitors/${created.id}/approve`).expect(409);
  });

  test('daily help: registered by a resident, approved by the office, admitted by QR and seen by everyone concerned', async () => {
    const { decideHelper, helperReport } = require(path.join(central, 'dist/daily-help/service.js'));
    const { Notification } = require(path.join(central, 'dist/resident/models.js'));
    const office = { id: admin.user.id, societyId: green.id, audit: async () => {} };
    const base = '/api/v1/resident/daily-help', gate = '/api/v1/guard/daily-help';
    const made = (await h.as(resident).post(base).send({ fullName: 'Mina Helper', mobileNumber: '9833300099', helperType: 'COOK', workingDays: ['MON'] }).expect(201)).body.data;
    const search = async auth => (await guardApi.get(gate + '/search?q=Mina').set(auth).expect(200)).body.data.items.length;
    assert.equal(await search(guardAuth), 0, 'not listed before approval');
    assert.equal((await guardApi.post(gate + '/' + made.id + '/check-in').set(guardAuth).send({}).expect(403)).body.error.code, 'STAFF_NOT_APPROVED');
    await decideHelper(office, made.id, 'approve');
    assert.deepEqual([await search(guardAuth), await search(otherGuardAuth)], [1, 0]);

    const { token } = (await h.as(resident).post(base + '/' + made.id + '/qr').send({}).expect(201)).body.data;
    const scanned = (await guardApi.post(gate + '/scan').set(guardAuth).send({ token }).expect(200)).body.data;
    assert.deepEqual([scanned.id, scanned.canEnter, scanned.workingDays], [made.id, true, ['MON']]);
    await guardApi.post(gate + '/scan').set(otherGuardAuth).send({ token }).expect(403);
    await guardApi.post(gate + '/' + made.id + '/check-in').set(guardAuth).send({ clientRequestId: randomUUID(), qrToken: token }).expect(201);
    assert.equal((await h.as(resident).get(base + '/' + made.id).expect(200)).body.data.inside, true);

    // A new code replaces the old one, and a suspension stops entry but not leaving.
    await h.as(resident).post(base + '/' + made.id + '/qr').send({}).expect(201);
    await guardApi.post(gate + '/scan').set(guardAuth).send({ token }).expect(403);
    await decideHelper(office, made.id, 'suspend', { reason: 'Enquiry' });
    await guardApi.post(gate + '/' + made.id + '/check-out').set(guardAuth).send({ clientRequestId: randomUUID() }).expect(200);
    assert.equal((await guardApi.post(gate + '/' + made.id + '/check-in').set(guardAuth).send({}).expect(403)).body.error.code, 'STAFF_SUSPENDED');

    const visits = (await h.as(resident).get(base + '/' + made.id + '/attendance').expect(200)).body.data;
    assert.deepEqual([visits.summary.visits, visits.items[0].entryGate, visits.items[0].entryMethod, visits.items[0].exitMethod], [1, 'Main Gate', 'QR', 'MANUAL']);
    assert.deepEqual((await helperReport(green.id, { page: 1, limit: 20 })).items.map(row => [row.name, row.flat, row.checkedInBy]), [['Mina Helper', 'A-101', 'Kiran Guard']]);
    for (const type of ['APPROVED', 'ENTRY', 'EXIT', 'SUSPENDED']) assert.equal(await Notification.countDocuments({ userId: resident.user.id, type: 'DAILY_HELP_' + type, 'data.resourceId': made.id }), 1, type);
    assert.equal(await Notification.countDocuments({ userId: neighbour.user.id, type: /^DAILY_HELP_/ }), 0);
  });
});
