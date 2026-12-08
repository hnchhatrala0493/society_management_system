/**
 * Guest check-in, flat owner approval and check-out end to end: the real Resident API (backend/) and the real Guard API on ONE
 * MongoDB database. The Expo push service is replaced by a recorder. Needs both services built, TEST_MONGODB_URI and TEST_REDIS_URL.
 */
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { mkdtempSync, rmSync } = require('node:fs');
const { randomBytes, randomUUID } = require('node:crypto');
const { describe, test, before, after } = require('node:test');

const central = path.resolve(__dirname, '../../../../backend');
const enabled = Boolean(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL);
const HOUR = 3_600_000;
const iso = offset => new Date(Date.now() + offset).toISOString();
const OTP = '123456', G = '/api/v1/guard', R = '/api/v1/resident/visitors';
const jpeg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), randomBytes(2000)]);
const tokenOf = name => `ExponentPushToken[${name.padEnd(22, 'x')}]`;

describe('Guest check-in, flat owner approval and check-out', { skip: !enabled, timeout: 240000 }, () => {
  let h, guardApi, guardMongoose, env, push, watcher, models, uploads;
  let green, silver, flat101, flat102, owner, family, neighbour, stranger, guard, backGuard, silverGuard, blockA;
  const pushes = [];
  const realFetch = globalThis.fetch;

  before(async () => {
    const { startHarness } = require(path.join(central, 'tests/support.cjs'));
    const { User } = require(path.join(central, 'dist/auth/models.js'));
    const { Notification, SocietyMembership, Visitor } = require(path.join(central, 'dist/resident/models.js'));
    const { AdminGrant, AuditLog, Role, SocietySettings } = require(path.join(central, 'dist/platform/models.js'));
    models = { Notification, SocietyMembership, Visitor, AuditLog, Role, SocietySettings };
    h = await startHarness();
    const dbName = require(require.resolve('mongoose', { paths: [central] })).connection.name;
    guardMongoose = require('mongoose');
    uploads = mkdtempSync(path.join(os.tmpdir(), 'guest-e2e-'));
    const { loadEnv } = require('../../dist/config/env.js');
    const { mongoClientOptions, ensureIndexes } = require('../../dist/config/database.js');
    env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DB_NAME: dbName, STORAGE_PROVIDER: 'local', UPLOAD_DIR: uploads,
      JWT_ACCESS_SECRET: h.config.JWT_ACCESS_SECRET, JWT_REFRESH_SECRET: h.config.JWT_REFRESH_SECRET, AUTH_HASH_SECRET: h.config.AUTH_HASH_SECRET,
      OTP_HMAC_SECRET: 'g'.repeat(32), OTP_PROVIDER: 'mock', JOBS_ENABLED: '0', REALTIME_PROVIDER: 'none', LOG_LEVEL: 'silent' });
    await guardMongoose.connect(process.env.TEST_MONGODB_URI, mongoClientOptions({ dbName, autoIndex: false }));
    await ensureIndexes();
    const services = require('../../dist/services/index.js').createServices(env, { otpCode: () => OTP });
    push = require('../../dist/services/push.service.js');
    watcher = require('../../dist/jobs/decision-watcher.job.js');
    guardApi = require('supertest')(require('../../dist/app.js').createApp(env, services, { connect: async () => undefined, ready: async () => true }, require('../../dist/config/logger.js').createLogger('silent')));

    const root = await h.person('9855500001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    const society = async (name, code) => (await h.as(root).post('/api/v1/societies').send({ name, societyCode: code, city: 'Surat', state: 'Gujarat' }).expect(201)).body.data;
    green = await society('Green Valley', 'GV-GA');
    silver = await society('Silver Lake', 'SL-GA');
    const admin = await h.person('9855500002', 'Green Admin'), otherAdmin = await h.person('9855500003', 'Silver Admin');
    await AdminGrant.create([{ userId: admin.user.id, societyId: green.id, role: 'SOCIETY_ADMIN' }, { userId: otherAdmin.user.id, societyId: silver.id, role: 'SOCIETY_ADMIN' }]);
    const block = async (who, societyId, code) => (await h.as(who).post('/api/v1/blocks').send({ societyId, blockName: 'Tower ' + code, blockCode: code, totalFloors: 5 }).expect(201)).body.data;
    const flat = async (who, row, flatNumber) => (await h.as(who).post('/api/v1/flats').send({ blockId: row.id, flatNumber, floorNumber: 1 }).expect(201)).body.data;
    blockA = await block(admin, green.id, 'A');
    const blockB = await block(admin, green.id, 'B'), silverBlock = await block(otherAdmin, silver.id, 'A');
    flat101 = await flat(admin, blockA, '101');
    flat102 = await flat(admin, blockB, '201');
    const silverFlat = await flat(otherAdmin, silverBlock, '101');
    const member = async (number, name, soc, home, residentType, role) => {
      const account = await h.person(number, name);
      await SocietyMembership.create({ userId: account.user.id, societyId: soc.id, flatId: home.id, residentType, role, status: 'APPROVED', approvedAt: new Date() });
      return account;
    };
    owner = await member('9855500010', 'Asha Mehta', green, flat101, 'OWNER', 'RESIDENT_OWNER');
    family = await member('9855500011', 'Vikram Mehta', green, flat101, 'FAMILY_MEMBER', 'FAMILY_MEMBER');
    neighbour = await member('9855500012', 'Ravi Shah', green, flat102, 'OWNER', 'RESIDENT_OWNER');
    stranger = await member('9855500013', 'Sonal Lake', silver, silverFlat, 'OWNER', 'RESIDENT_OWNER');
    // The platform removes the approval permission from family members: the request must not be theirs to answer.
    await Role.create({ code: 'FAMILY_MEMBER', permissions: [{ code: 'visitors:read', scope: 'FLAT' }, { code: 'societies:read', scope: 'SOCIETY' }] });
    for (const [account, name] of [[owner, 'owner'], [family, 'family'], [neighbour, 'neighbour'], [stranger, 'stranger']]) {
      await h.as(account).post('/api/v1/notifications/device').send({ token: tokenOf(name), platform: 'android' }).expect(200);
    }
    const gate = async (who, societyId, name) => (await h.as(who).post('/api/v1/gates').send({ societyId, name, direction: 'BOTH' }).expect(201)).body.data;
    const mainGate = await gate(admin, green.id, 'Main Gate'), backGate = await gate(admin, green.id, 'Back Gate'), silverGate = await gate(otherAdmin, silver.id, 'Silver Gate');
    const hire = async (who, societyId, number, gateRow) => {
      const row = (await h.as(who).post('/api/v1/guards').send({ societyId, mobileNumber: '+91' + number, fullName: 'Guard ' + number.slice(-2) }).expect(201)).body.data;
      await h.as(who).post('/api/v1/guards/' + row.id + '/assign-gate').send({ gateId: gateRow.id, startsAt: iso(-HOUR), endsAt: iso(7 * HOUR) }).expect(201);
      const send = await guardApi.post(G + '/auth/send-otp').send({ countryCode: '+91', mobileNumber: number }).expect(200);
      const verify = await guardApi.post(G + '/auth/verify-otp').send({ challengeId: send.body.data.challengeId, otp: OTP, device: { deviceId: 'ga-' + number, platform: 'android', appVersion: '1.0.0' } }).expect(200);
      return { Authorization: 'Bearer ' + verify.body.data.accessToken };
    };
    guard = await hire(admin, green.id, '9855500020', mainGate);
    backGuard = await hire(admin, green.id, '9855500021', backGate);
    silverGuard = await hire(otherAdmin, silver.id, '9855500022', silverGate);
    globalThis.fetch = async (url, options) => {
      if (!String(url).startsWith('https://exp.host/')) return realFetch(url, options);
      const sent = JSON.parse(options.body);
      pushes.push(...sent);
      return new Response(JSON.stringify({ data: sent.map(() => ({ status: 'ok' })) }), { status: 200 });
    };
    push.configurePush({ enabled: true });
  });

  after(async () => {
    push?.configurePush({ enabled: false });
    globalThis.fetch = realFetch;
    await guardMongoose?.disconnect();
    await h?.close();
    if (uploads) rmSync(uploads, { recursive: true, force: true });
  });

  let mobiles = 0;
  const entry = (extra = {}, auth = guard) => guardApi.post(G + '/visitors/manual-check-in').set(auth).send({ clientRequestId: randomUUID(), flatId: flat101.id, name: 'Neha Verma', mobileNumber: '98' + String(70000000 + ++mobiles),
    countryCode: '+91', purpose: 'Dinner', category: 'Guest', visitorCount: 2, ...extra });
  const register = async extra => (await entry(extra).expect(201)).body.data.visitor;
  const act = (id, action, auth = guard) => guardApi.post(`${G}/visitors/${id}/${action}`).set(auth).send({});
  const read = async (where, auth = guard) => (await guardApi.get(G + where).set(auth).expect(200)).body.data;
  const refused = async (request, status, code) => { const res = await request; assert.equal(res.status, status, JSON.stringify(res.body)); if (code) assert.equal(res.body.error.code, code); };
  const decide = (account, id, action, body = {}) => h.as(account).post(`/api/v1/visitors/${id}/${action}`).send(body);

  test('steps 1-9: request, owner notified, approval, check-in, check-out and history', async () => {
    // 1. The guard picks block and flat from the society's own data, takes a photo and sends the request.
    const block = (await read('/wings')).buildings.find(row => row.id === blockA.id);
    const flat = (await read('/flats?limit=100&blockId=' + block.id)).items[0];
    assert.deepEqual([flat.id, flat.occupied], [flat101.id, true]);
    assert.ok((await read('/flats/' + flat.id)).residents.some(row => row.displayName === 'Asha M.'));
    const photo = (await guardApi.post(G + '/uploads/visitor-photo').set(guard).attach('file', jpeg, 'visitor.jpg').expect(201)).body.data;
    const before = (await read('/dashboard')).statistics;
    pushes.length = 0;
    const visit = await register({ flatId: flat.id, vehicleNumber: 'GJ05AB1234', vehicleType: 'Car', photoKey: photo.storageKey, mobileNumber: '9876500001' });
    assert.deepEqual([visit.status, visit.approvalStatus, visit.hasPhoto], ['PENDING', 'PENDING', true]);
    assert.equal((await read('/dashboard')).statistics.pendingApprovals, before.pendingApprovals + 1);

    // 2. Only the flat member who may approve is notified, in the app and by push with answer buttons.
    await push.flushPushes();
    const notified = (await models.Notification.find({ type: 'VISITOR_REQUESTED', 'data.resourceId': visit.id }).lean()).map(row => String(row.userId));
    assert.deepEqual(notified, [owner.user.id]);
    assert.equal(pushes.length, 1);
    const [message] = pushes;
    assert.deepEqual([message.to, message.title, message.categoryId, message.channelId, message.data.resourceId], [tokenOf('owner'), 'Guest Entry Request', 'visitor-approval', 'visitor-requests', visit.id]);
    for (const text of ['A visitor is waiting at your society gate.', 'Visitor: Neha Verma', 'Purpose: Dinner', 'Flat: A-101']) assert.ok(message.body.includes(text), message.body);

    // No entry before the approval.
    await refused(act(visit.id, 'check-in'), 409, 'APPROVAL_PENDING');

    // 3. The owner opens the request.
    const request = (await h.as(owner).get(R + '/requests/' + visit.id).expect(200)).body.data;
    assert.deepEqual([request.name, request.mobileNumber, request.purpose, request.vehicleNumber, request.vehicleType, request.society, request.flat, request.gate, request.guardName, request.hasPhoto, request.canDecide, request.status],
      ['Neha Verma', '+919876500001', 'Dinner', 'GJ05AB1234', 'Car', 'Green Valley', 'A-101', 'Main Gate', 'Guard 20', true, true, 'PENDING']);
    const image = await h.as(owner).get(R + '/requests/' + visit.id + '/photo').buffer(true).expect(200);
    assert.ok(Buffer.from(image.body).equals(jpeg));
    assert.match(image.headers['cache-control'], /no-store/);

    // 4. The owner approves; that alone never checks the visitor in.
    await decide(owner, visit.id, 'approve').expect(200);
    assert.equal((await models.Visitor.findById(visit.id).lean()).status, 'APPROVED');
    assert.ok(await models.AuditLog.exists({ action: 'visitor.approved', resourceId: visit.id, actorId: owner.user.id }));

    // 5. The guard sees the new status (and is notified).
    assert.equal(await watcher.processResidentDecisions(env), 1);
    const status = await read(`/visitors/${visit.id}/approval-status`);
    assert.deepEqual([status.approvalStatus, status.canCheckIn], ['APPROVED', true]);
    assert.ok((await read('/visitors/' + visit.id)).residentName.startsWith('Asha'));
    assert.match((await read(`/visitors/${visit.id}/photo`)).photo, /^data:image\/jpeg;base64,/);
    await refused(guardApi.get(`${G}/visitors/${visit.id}/photo`).set(silverGuard), 404);

    // 6-7. The guard confirms the check-in; the visitor is inside.
    await act(visit.id, 'check-in').expect(200);
    await refused(act(visit.id, 'check-in'), 409, 'ALREADY_CHECKED_IN');
    assert.ok((await read('/visitors/inside')).items.some(row => row.id === visit.id));

    // 8. The guard checks the visitor out, here through another gate of the society.
    await act(visit.id, 'check-out', backGuard).expect(200);
    await refused(act(visit.id, 'check-out'), 409, 'ALREADY_CHECKED_OUT');

    // 9. Gone from the inside list; history keeps both timestamps; the visit cannot be reopened.
    assert.ok(!(await read('/visitors/inside')).items.some(row => row.id === visit.id));
    const past = (await read('/visitors/history')).items.find(row => row.id === visit.id);
    assert.ok(past.entryTime && past.exitTime && past.durationMinutes !== null);
    const theirs = (await h.as(owner).get(R + '/visits?status=CHECKED_OUT').expect(200)).body.data.items.find(row => row.id === visit.id);
    assert.ok(theirs.checkedInAt && theirs.checkedOutAt);
    await refused(act(visit.id, 'check-in'), 409, 'ALREADY_CHECKED_OUT');
    await refused(decide(owner, visit.id, 'approve'), 409);
    const events = (await read(`/visitors/${visit.id}/timeline`)).events.map(row => row.type);
    for (const type of ['CREATED', 'APPROVED', 'CHECKED_IN', 'CHECKED_OUT']) assert.ok(events.includes(type), type);
  });

  test('a rejected visitor cannot enter, and the guard sees the reason', async () => {
    const visit = await register();
    await refused(decide(owner, visit.id, 'reject', { reason: 'x'.repeat(201) }), 400);
    await decide(owner, visit.id, 'reject', { reason: 'Not expecting anyone' }).expect(200);
    const seen = await read('/visitors/' + visit.id);
    assert.deepEqual([seen.approvalStatus, seen.rejectionReason], ['REJECTED', 'Not expecting anyone']);
    await refused(act(visit.id, 'check-in'), 409, 'VISITOR_REJECTED');
    await refused(act(visit.id, 'check-out'), 409, 'NOT_CHECKED_IN');
    await refused(decide(owner, visit.id, 'approve'), 409);
    assert.ok(await models.AuditLog.exists({ action: 'visitor.rejected', resourceId: visit.id, changedFields: 'rejectionReason' }));
  });

  test('only a permitted member of the flat can answer', async () => {
    const visit = await register();
    for (const outsider of [neighbour, stranger]) {
      await refused(decide(outsider, visit.id, 'approve'), 404);
      await refused(decide(outsider, visit.id, 'reject'), 404);
      await refused(h.as(outsider).get(R + '/requests/' + visit.id), 404);
      await refused(h.as(outsider).get(R + '/requests/' + visit.id + '/photo'), 404);
    }
    // A family member without the permission may look, not answer.
    assert.equal((await h.as(family).get(R + '/requests/' + visit.id).expect(200)).body.data.canDecide, false);
    await refused(decide(family, visit.id, 'approve'), 403);
    await refused(h.api.post(`/api/v1/visitors/${visit.id}/approve`).send({}), 401);
    // A guard's session is not a resident session, so the gate can never approve its own request.
    await refused(h.api.post(`/api/v1/visitors/${visit.id}/approve`).set(guard).send({}), 401);
    assert.equal((await models.Visitor.findById(visit.id).lean()).status, 'PENDING');
  });

  test('another society\'s guard has no access, and flats of other societies are refused', async () => {
    const visit = await register();
    await refused(guardApi.get(G + '/visitors/' + visit.id).set(silverGuard), 404);
    for (const action of ['check-in', 'check-out', 'cancel', 'resend-approval']) await refused(act(visit.id, action, silverGuard), 404);
    await refused(entry({}, silverGuard), 404);
    await decide(owner, visit.id, 'approve').expect(200);
    await act(visit.id, 'check-in').expect(200);
    await refused(act(visit.id, 'check-out', silverGuard), 404);
    assert.equal((await read('/visitors/inside?blockId=' + blockA.id, silverGuard)).items.length, 0);
    await act(visit.id, 'check-out').expect(200);
  });

  test('duplicate requests, approvals and check-outs are rejected; a retry is not a duplicate', async () => {
    const body = { clientRequestId: randomUUID(), mobileNumber: '9876500009' };
    const visit = await register(body);
    const retry = await entry(body).expect(200);
    assert.equal(retry.body.data.visitor.id, visit.id);
    await refused(entry({ mobileNumber: '9876500009' }), 409, 'DUPLICATE_ENTRY');
    const answers = await Promise.all([decide(owner, visit.id, 'approve'), decide(owner, visit.id, 'approve')]);
    assert.deepEqual(answers.map(res => res.status).sort(), [200, 409]);
    const entries = await Promise.all([act(visit.id, 'check-in'), act(visit.id, 'check-in')]);
    assert.deepEqual(entries.map(res => res.status).sort(), [200, 409]);
    const exits = await Promise.all([act(visit.id, 'check-out'), act(visit.id, 'check-out', backGuard)]);
    assert.deepEqual(exits.map(res => res.status).sort(), [200, 409]);
  });

  test('an expired request cannot be approved or entered until it is sent again', async () => {
    const visit = await register();
    await models.Visitor.updateOne({ _id: visit.id }, { $set: { approvalExpiresAt: new Date(Date.now() - 1000), approvalRequestedAt: new Date(Date.now() - HOUR) } });
    await refused(decide(owner, visit.id, 'approve'), 409);
    await refused(act(visit.id, 'check-in'), 409, 'APPROVAL_EXPIRED');
    assert.equal((await read('/visitors/' + visit.id)).approvalStatus, 'EXPIRED');
    await act(visit.id, 'request-approval').expect(200);
    assert.equal((await h.as(owner).get(R + '/requests/' + visit.id).expect(200)).body.data.canDecide, true);
    await act(visit.id, 'cancel-approval').expect(200);
    await refused(decide(owner, visit.id, 'approve'), 409);
  });

  test('visitors inside are found by name, mobile, block, flat and type', async () => {
    const inside = async extra => { const row = await register(extra); await decide(extra.flatId === flat102.id ? neighbour : owner, row.id, 'approve').expect(200); await act(row.id, 'check-in').expect(200); return row.id; };
    const guest = await inside({ name: 'Kiran Desai', mobileNumber: '9876511111' });
    const cab = await inside({ name: 'Mohan Cab', mobileNumber: '9876522222', category: 'Cab', vehicleNumber: 'GJ01CC2222', flatId: flat102.id });
    const ids = async query => (await read('/visitors/inside?' + query)).items.map(row => row.id).sort();
    assert.deepEqual(await ids('search=kiran'), [guest]);
    assert.deepEqual(await ids('search=9876522222'), [cab]);
    assert.deepEqual(await ids('search=2222'), [cab]);
    assert.deepEqual(await ids('blockId=' + blockA.id), [guest]);
    assert.deepEqual(await ids('flatId=' + flat102.id), [cab]);
    assert.deepEqual(await ids('category=Cab'), [cab]);
    const listed = (await read('/visitors/inside')).items.find(row => row.id === guest);
    assert.ok(!JSON.stringify(listed).includes('9876511111'), 'lists mask the mobile number');
  });

  test('nothing is pushed to a phone that signed out', async () => {
    const second = await h.login('9855500010');
    await h.as(second).post('/api/v1/notifications/device').send({ token: tokenOf('second'), platform: 'ios' }).expect(200);
    await h.as(second).post('/api/v1/notifications/device').send({ token: 'not a token', platform: 'ios' }).expect(400);
    pushes.length = 0;
    await register();
    await push.flushPushes();
    assert.deepEqual(pushes.map(row => row.to).sort(), [tokenOf('owner'), tokenOf('second')].sort());
    await h.as(second).post('/api/v1/resident/auth/logout').send({}).expect(200);
    pushes.length = 0;
    await register();
    await push.flushPushes();
    assert.deepEqual(pushes.map(row => row.to), [tokenOf('owner')]);
  });

  test('a flat without anybody who may approve is refused', async () => {
    await models.SocietyMembership.updateOne({ userId: owner.user.id }, { $set: { status: 'SUSPENDED' } });
    await refused(entry(), 409, 'NO_APPROVER');
    await models.SocietyMembership.updateOne({ userId: owner.user.id }, { $set: { status: 'APPROVED' } });
  });
});
