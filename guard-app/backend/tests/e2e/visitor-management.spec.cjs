/**
 * Visitor management end to end: the real Resident API (backend/) and the real Guard API run against ONE MongoDB database.
 * Residents invite and pre check-out through /resident/visitors/*; guards scan, admit and check out through /guard/visitors/*.
 * Needs both services built, TEST_MONGODB_URI (replica set) and TEST_REDIS_URL. Skips when either is missing.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { describe, test, before, after } = require('node:test');

const central = path.resolve(__dirname, '../../../../backend');
const enabled = Boolean(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL);
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const iso = offset => new Date(Date.now() + offset).toISOString();
const OTP = '123456';
const R = '/api/v1/resident/visitors', G = '/api/v1/guard';

describe('Visitor management across the Resident and Guard APIs', { skip: !enabled, timeout: 240000 }, () => {
  let h, guardApi, guardMongoose, admin, resident, spouse, neighbour, stranger, green, silver, flat101, flat102, silverFlat, mainGate, backGate;
  let guard, secondGuard, backGuard, idleGuard, silverGuard, guardServices, jobs, models;

  before(async () => {
    const { startHarness } = require(path.join(central, 'tests/support.cjs'));
    const { User } = require(path.join(central, 'dist/auth/models.js'));
    const { Notification, SocietyMembership, Visitor } = require(path.join(central, 'dist/resident/models.js'));
    const { AdminGrant, AuditLog, GuardShift, SecurityGuard, SocietySettings, VisitorInvitation, VisitorPass } = require(path.join(central, 'dist/platform/models.js'));
    models = { Notification, SocietyMembership, Visitor, AuditLog, SocietySettings, VisitorInvitation, VisitorPass };
    h = await startHarness();
    const dbName = require(require.resolve('mongoose', { paths: [central] })).connection.name;
    guardMongoose = require('mongoose');
    const { loadEnv } = require('../../dist/config/env.js');
    const { mongoClientOptions, ensureIndexes } = require('../../dist/config/database.js');
    const env = loadEnv({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DB_NAME: dbName,
      JWT_ACCESS_SECRET: h.config.JWT_ACCESS_SECRET, JWT_REFRESH_SECRET: h.config.JWT_REFRESH_SECRET, AUTH_HASH_SECRET: h.config.AUTH_HASH_SECRET,
      OTP_HMAC_SECRET: 'g'.repeat(32), OTP_PROVIDER: 'mock', JOBS_ENABLED: '0', REALTIME_PROVIDER: 'none', LOG_LEVEL: 'silent' });
    await guardMongoose.connect(process.env.TEST_MONGODB_URI, mongoClientOptions({ dbName, autoIndex: false }));
    await ensureIndexes();
    guardServices = require('../../dist/services/index.js').createServices(env, { otpCode: () => OTP });
    jobs = require('../../dist/jobs/invitation.job.js');
    guardApi = require('supertest')(require('../../dist/app.js').createApp(env, guardServices,
      { connect: async () => undefined, ready: async () => true }, require('../../dist/config/logger.js').createLogger('silent')));

    const root = await h.person('9844400001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    const society = async (name, code) => (await h.as(root).post('/api/v1/societies').send({ name, societyCode: code, city: 'Surat', state: 'Gujarat' }).expect(201)).body.data;
    green = await society('Green Valley', 'GV-VM');
    silver = await society('Silver Lake', 'SL-VM');
    admin = await h.person('9844400002', 'Green Admin');
    const otherAdmin = await h.person('9844400003', 'Silver Admin');
    await AdminGrant.create([{ userId: admin.user.id, societyId: green.id, role: 'SOCIETY_ADMIN' }, { userId: otherAdmin.user.id, societyId: silver.id, role: 'SOCIETY_ADMIN' }]);
    const structure = async (who, societyId, numbers) => {
      const block = (await h.as(who).post('/api/v1/blocks').send({ societyId, blockName: 'Tower A', blockCode: 'A', totalFloors: 5 }).expect(201)).body.data;
      return Promise.all(numbers.map(async flatNumber => (await h.as(who).post('/api/v1/flats').send({ blockId: block.id, flatNumber, floorNumber: 1 }).expect(201)).body.data));
    };
    [flat101, flat102] = await structure(admin, green.id, ['101', '102']);
    [silverFlat] = await structure(otherAdmin, silver.id, ['101']);
    const people = [['9844400010', 'Asha Mehta', green, flat101], ['9844400011', 'Vikram Mehta', green, flat101], ['9844400012', 'Ravi Shah', green, flat102], ['9844400013', 'Sonal Lake', silver, silverFlat]];
    [resident, spouse, neighbour, stranger] = await Promise.all([]).then(async () => {
      const accounts = [];
      for (const [number, name, soc, flat] of people) {
        const account = await h.person(number, name);
        await SocietyMembership.create({ userId: account.user.id, societyId: soc.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
        accounts.push(account);
      }
      return accounts;
    });
    const gate = async (who, societyId, name) => (await h.as(who).post('/api/v1/gates').send({ societyId, name, direction: 'BOTH' }).expect(201)).body.data;
    mainGate = await gate(admin, green.id, 'Main Gate');
    backGate = await gate(admin, green.id, 'Back Gate');
    const silverGate = await gate(otherAdmin, silver.id, 'Silver Gate');
    const hire = async (who, societyId, number, gateRow) => {
      const row = (await h.as(who).post('/api/v1/guards').send({ societyId, mobileNumber: '+91' + number, fullName: 'Guard ' + number.slice(-2) }).expect(201)).body.data;
      if (gateRow) await h.as(who).post('/api/v1/guards/' + row.id + '/assign-gate').send({ gateId: gateRow.id, startsAt: iso(-HOUR), endsAt: iso(7 * HOUR) }).expect(201);
      const send = await guardApi.post(G + '/auth/send-otp').send({ countryCode: '+91', mobileNumber: number }).expect(200);
      const verify = await guardApi.post(G + '/auth/verify-otp').send({ challengeId: send.body.data.challengeId, otp: OTP, device: { deviceId: 'vm-' + number, platform: 'android', appVersion: '1.0.0' } }).expect(200);
      return { Authorization: 'Bearer ' + verify.body.data.accessToken };
    };
    guard = await hire(admin, green.id, '9844400020', mainGate);
    secondGuard = await hire(admin, green.id, '9844400021', mainGate);
    backGuard = await hire(admin, green.id, '9844400022', backGate);
    idleGuard = await hire(admin, green.id, '9844400023', backGate);
    const idle = await SecurityGuard.findOne({ userId: (await User.findOne({ mobileNumber: '+919844400023' }).lean())._id }).lean();
    await GuardShift.updateMany({ guardId: idle._id }, { $set: { status: 'CANCELLED' } });
    silverGuard = await hire(otherAdmin, silver.id, '9844400024', silverGate);
  });

  after(async () => {
    await guardMongoose?.disconnect();
    await h?.close();
  });

  const details = (extra = {}) => ({ visitorName: 'Neha Verma', mobileNumber: '+919876543210', visitorType: 'FRIEND', purpose: 'Dinner', expectedArrivalAt: iso(MINUTE), ...extra });
  const invite = async (extra, who = resident) => (await h.as(who).post(R + '/invitations').send(details(extra)).expect(201)).body.data;
  const scan = (qrToken, auth = guard, extra = {}) => guardApi.post(G + '/visitors/qr/validate').set(auth).send({ qrToken, ...extra });
  const confirm = (invitationId, auth = guard, gateId = mainGate.id) => guardApi.post(G + '/visitors/check-in').set(auth).send({ invitationId, gateId });
  const out = (id, auth = guard, body = {}) => guardApi.post(`${G}/visitors/${id}/check-out`).set(auth).send(body);
  const refused = async (req, status, code) => { const res = await req; assert.equal(res.status, status, JSON.stringify(res.body)); assert.equal(res.body.error.code, code); };
  const admitted = async extra => {
    const invitation = await invite(extra);
    await scan(invitation.qr.qrData).expect(200);
    return { invitation, visit: (await confirm(invitation.id).expect(201)).body.data };
  };
  const noted = (account, type, resourceId) => models.Notification.exists({ userId: account.user.id, type, 'data.resourceId': resourceId });

  test('1. a resident creates an invitation for their own flat', async () => {
    const row = await invite({ visitorCount: 2, vehicleNumber: 'gj05ab1234', company: 'Acme', additionalInstructions: 'Ring twice', expectedDepartureAt: iso(3 * HOUR) });
    assert.deepEqual([row.status, row.visitorType, row.visitorCount, row.vehicleNumber, row.entryPolicy, row.canCancel], ['ACTIVE', 'FRIEND', 2, 'GJ05AB1234', 'SINGLE_ENTRY', true]);
    const stored = await models.VisitorInvitation.findById(row.id).lean();
    assert.deepEqual([String(stored.societyId), String(stored.flatId), String(stored.invitedBy)], [green.id, flat101.id, resident.user.id]);
    assert.ok(await models.AuditLog.exists({ action: 'visitor.invited', resourceId: row.id }));
    assert.equal((await invite({ expectedArrivalAt: iso(48 * HOUR) })).status, 'APPROVED');
    for (const bad of [{ mobileNumber: undefined }, { mobileNumber: '9876543210' }, { purpose: undefined }, { visitorType: 'SPY' }, { visitorName: '' }]) {
      await h.as(resident).post(R + '/invitations').send(details(bad)).expect(400);
    }
    await h.as(resident).post(R + '/invitations').send(details({ expectedArrivalAt: iso(-HOUR) })).expect(409);
    await h.as(resident).post(R + '/invitations').send(details({ expectedDepartureAt: iso(0) })).expect(409);
    // Invalid visit date: more than 30 days ahead.
    await refused(h.as(resident).post(R + '/invitations').send(details({ expectedArrivalAt: iso(31 * 24 * HOUR) })), 409, 'INVALID_WINDOW');
  });

  test('2. a resident cannot invite into another society or flat', async () => {
    for (const bad of [{ societyId: silver.id }, { flatId: silverFlat.id }, { blockId: randomUUID() }, { maxUses: 5 }]) await h.as(resident).post(R + '/invitations').send(details(bad)).expect(400);
    const outsider = await h.person('9844400030', 'No Flat');
    await refused(h.as(outsider).post(R + '/invitations').send(details()), 403, 'MEMBERSHIP_REQUIRED');
    await h.api.post(R + '/invitations').send(details()).expect(401);
  });

  test('3. the QR is an opaque random token and only its hash is stored', async () => {
    const a = await invite(), b = await invite();
    assert.match(a.qr.qrData, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a.qr.qrData, b.qr.qrData);
    for (const secret of ['Neha', '9876543210', green.id, flat101.id, a.id]) assert.ok(!a.qr.qrData.includes(secret));
    const raw = await models.VisitorPass.findOne({ invitationId: a.id }).select('+tokenDigest +tokenCipher').lean();
    assert.equal(raw.tokenDigest, createHash('sha256').update(a.qr.qrData).digest('hex'));
    assert.ok(!JSON.stringify(raw).includes(a.qr.qrData), 'the token itself is never stored');
    const again = await h.as(spouse).get(`${R}/invitations/${a.id}/qr`).expect(200);
    assert.equal(again.body.data.qrData, a.qr.qrData);
    assert.match(again.headers['cache-control'], /no-store/);
    await h.as(neighbour).get(`${R}/invitations/${a.id}/qr`).expect(404);
  });

  test('4. a guard validates the QR and sees masked details; validating does not admit', async () => {
    const row = await invite({ vehicleNumber: 'GJ05AB9999', additionalInstructions: 'Ring twice' });
    const seen = (await scan(row.qr.qrData).expect(200)).body.data;
    assert.deepEqual([seen.valid, seen.action, seen.invitationId, seen.guestName, seen.category, seen.purpose, seen.invitedBy, seen.society.name, seen.flat.label, seen.vehicleNumber, seen.instructions],
      [true, 'CHECK_IN', row.id, 'Neha Verma', 'Friend', 'Dinner', 'Asha M.', 'Green Valley', 'A-101', 'GJ05AB9999', 'Ring twice']);
    assert.equal(seen.maskedMobile, '+91******3210');
    assert.ok(!JSON.stringify(seen).includes('9876543210'));
    assert.equal(await models.Visitor.countDocuments({ invitationId: row.id }), 0);
    assert.equal((await guardApi.post(G + '/visitors/qr/validate').set(guard).send({ entryCode: row.qr.entryCode }).expect(200)).body.data.invitationId, row.id);
    await refused(scan('x'.repeat(43)), 404, 'PASS_INVALID');
    await guardApi.post(G + '/visitors/qr/validate').set(guard).send({}).expect(400);
    const expected = (await guardApi.get(G + '/visitors/expected?limit=50').set(guard).expect(200)).body.data.items;
    assert.ok(expected.some(item => item.invitationId === row.id));
  });

  test('5. an expired QR is rejected, and so is one before its time', async () => {
    const row = await invite();
    await models.VisitorInvitation.updateOne({ _id: row.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await refused(scan(row.qr.qrData), 409, 'PASS_EXPIRED');
    await refused(h.as(resident).get(`${R}/invitations/${row.id}/qr`), 409, 'INVITATION_CLOSED');
    assert.equal((await h.as(resident).get(`${R}/invitations/${row.id}`).expect(200)).body.data.status, 'EXPIRED');
    await refused(scan((await invite({ expectedArrivalAt: iso(5 * HOUR) })).qr.qrData), 409, 'PASS_NOT_YET_VALID');
    // A QR that lapses between validation and confirmation is refused too.
    const late = await invite();
    await scan(late.qr.qrData).expect(200);
    await models.VisitorPass.updateOne({ invitationId: late.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await refused(confirm(late.id), 409, 'PASS_EXPIRED');
  });

  test('6. a cancelled invitation is rejected, also after it was validated', async () => {
    const row = await invite();
    await scan(row.qr.qrData).expect(200);
    await h.as(neighbour).post(`${R}/invitations/${row.id}/cancel`).expect(404);
    const cancelled = (await h.as(resident).post(`${R}/invitations/${row.id}/cancel`).expect(200)).body.data;
    assert.deepEqual([cancelled.status, cancelled.canCancel], ['CANCELLED', false]);
    await refused(scan(row.qr.qrData), 409, 'PASS_REVOKED');
    await refused(confirm(row.id), 409, 'PASS_REVOKED');
    await refused(h.as(resident).post(`${R}/invitations/${row.id}/cancel`), 409, 'INVALID_STATUS');
    assert.ok(await models.AuditLog.exists({ action: 'visitor.invitation_cancelled', resourceId: row.id }));
  });

  test('7. unauthorized callers cannot validate or admit', async () => {
    const row = await invite();
    await guardApi.post(G + '/visitors/qr/validate').send({ qrToken: row.qr.qrData }).expect(401);
    await scan(row.qr.qrData, { Authorization: 'Bearer ' + resident.accessToken }).expect(401);
    await scan(row.qr.qrData, idleGuard).expect(403);
    await confirm(row.id, idleGuard).expect(403);
    // Knowing the invitation id is not enough: the same guard must have scanned the QR first.
    await refused(confirm(row.id), 409, 'QR_VALIDATION_REQUIRED');
    await scan(row.qr.qrData, secondGuard).expect(200);
    await refused(confirm(row.id, guard), 409, 'QR_VALIDATION_REQUIRED');
  });

  test('8. a guard works only for the assigned society and gate', async () => {
    const row = await invite();
    await scan(row.qr.qrData).expect(200);
    await refused(confirm(row.id, guard, backGate.id), 403, 'GATE_NOT_ASSIGNED');
    await refused(confirm(row.id, backGuard, backGate.id), 409, 'QR_VALIDATION_REQUIRED');
    const visit = (await confirm(row.id).expect(201)).body.data;
    await refused(out(visit.id, guard, { gateId: backGate.id }), 403, 'GATE_NOT_ASSIGNED');
    assert.equal((await models.Visitor.findById(visit.id).lean()).status, 'CHECKED_IN');
    assert.equal((await out(visit.id, backGuard, { gateId: backGate.id }).expect(200)).body.data.checkOutGateId, backGate.id, 'a visitor may leave by another gate of the society');
  });

  test('9. duplicate check-in is prevented', async () => {
    const { invitation, visit } = await admitted();
    const stored = await models.Visitor.findById(visit.id).lean();
    assert.deepEqual([stored.status, String(stored.societyId), String(stored.checkInGateId), stored.mobileNumber, stored.source], ['CHECKED_IN', green.id, mainGate.id, '+919876543210', 'PASS']);
    assert.ok(Math.abs(stored.checkedInAt - Date.now()) < 10_000 && stored.guardId && stored.checkedInBy, 'server time, guard and account recorded');
    await refused(confirm(invitation.id), 409, 'ALREADY_CHECKED_IN');
    await refused(scan(invitation.qr.qrData), 409, 'ALREADY_CHECKED_IN');
    await refused(h.as(resident).post(`${R}/invitations/${invitation.id}/cancel`), 409, 'VISITOR_INSIDE');
    assert.equal((await h.as(resident).get(`${R}/invitations/${invitation.id}`).expect(200)).body.data.status, 'CHECKED_IN');
    await out(visit.id).expect(200);
    await refused(scan(invitation.qr.qrData), 409, 'PASS_ALREADY_USED');
    assert.equal((await h.as(resident).get(`${R}/invitations/${invitation.id}`).expect(200)).body.data.status, 'COMPLETED');
    await guardApi.post(G + '/visitors/check-in').set(guard).send({ invitationId: invitation.id, gateId: mainGate.id, checkedInAt: iso(-HOUR) }).expect(400);
  });

  test('10. walk-ins need resident approval unless the society switched it off', async () => {
    const walkIn = (extra = {}) => ({ clientRequestId: randomUUID(), flatId: flat101.id, name: 'Walk In', mobileNumber: '9876500001', purpose: 'Survey', category: 'GUEST', ...extra });
    const manual = (body, auth = guard) => guardApi.post(G + '/visitors/manual-check-in').set(auth).send(body);
    await manual(walkIn(), idleGuard).expect(403);
    await manual(walkIn({ flatId: silverFlat.id })).expect(404);
    await manual(walkIn({ mobileNumber: undefined })).expect(400);
    await manual(walkIn({ status: 'CHECKED_IN' })).expect(400);
    await refused(manual(walkIn({ gateId: backGate.id })), 403, 'GATE_NOT_ASSIGNED');
    const body = walkIn();
    const asked = (await manual(body).expect(201)).body.data;
    assert.deepEqual([asked.approvalRequired, asked.checkedIn, asked.visitor.status, asked.visitor.entryType], [true, false, 'PENDING', 'WALK_IN']);
    assert.equal((await manual(body).expect(200)).body.data.visitor.id, asked.visitor.id, 'a retry is idempotent');
    await refused(manual(walkIn()), 409, 'DUPLICATE_ENTRY');
    await refused(guardApi.post(`${G}/visitors/${asked.visitor.id}/check-in`).set(guard), 409, 'APPROVAL_PENDING');
    assert.ok(await noted(resident, 'VISITOR_REQUESTED', asked.visitor.id));
    await h.as(resident).post(`/api/v1/visitors/${asked.visitor.id}/approve`).expect(200);
    await guardApi.post(`${G}/visitors/${asked.visitor.id}/check-in`).set(guard).expect(200);
    await models.SocietySettings.updateOne({ societyId: green.id }, { $set: { visitorApprovalRequired: false } }, { upsert: true });
    const direct = (await manual(walkIn({ name: 'Open Policy', mobileNumber: '9876500002', verificationNote: 'Showed ID' })).expect(201)).body.data;
    assert.deepEqual([direct.approvalRequired, direct.checkedIn, direct.visitor.status], [false, true, 'CHECKED_IN']);
    await models.SocietySettings.updateOne({ societyId: green.id }, { $set: { visitorApprovalRequired: true } });
    assert.ok(await noted(resident, 'VISITOR_CHECKED_IN', direct.visitor.id));
    assert.ok(await models.AuditLog.exists({ action: 'guard.visitor.manual_entry', resourceId: direct.visitor.id }));
    assert.equal((await h.as(resident).get(`${R}/visits/${direct.visitor.id}`).expect(200)).body.data.entryType, 'WALK_IN');
  });

  test('11-12. pre check-out informs the gate but never completes the visit', async () => {
    const { visit } = await admitted({ visitorName: 'Leaving Soon' });
    const pre = (body, who = resident) => h.as(who).post(`${R}/visits/${visit.id}/pre-checkout`).send(body);
    await pre({ expectedDepartureAt: iso(HOUR) }, neighbour).expect(404);
    await refused(pre({ expectedDepartureAt: iso(-HOUR) }), 409, 'INVALID_DEPARTURE');
    await pre({ expectedDepartureAt: iso(HOUR), checkedOutAt: iso(0) }).expect(400);
    const asked = (await pre({ expectedDepartureAt: iso(HOUR), note: 'Carrying a bag' }).expect(200)).body.data;
    assert.deepEqual([asked.status, asked.preCheckout.status, asked.preCheckout.note, asked.checkedOutAt], ['CHECKED_IN', 'REQUESTED', 'Carrying a bag', null]);
    const atGate = (await guardApi.get(`${G}/visitors/${visit.id}`).set(guard).expect(200)).body.data;
    assert.deepEqual([atGate.status, atGate.preCheckout.status], ['CHECKED_IN', 'REQUESTED']);
    assert.ok((await guardApi.get(G + '/notifications').set(guard).expect(200)).body.data.items.some(item => item.type === 'VISITOR_PRE_CHECKOUT' && item.resourceId === visit.id));
    const cancelled = (await h.as(spouse).post(`${R}/visits/${visit.id}/cancel-pre-checkout`).expect(200)).body.data;
    assert.equal(cancelled.preCheckout.status, 'CANCELLED');
    await refused(h.as(resident).post(`${R}/visits/${visit.id}/cancel-pre-checkout`), 409, 'PRE_CHECKOUT_NOT_REQUESTED');
    await refused(guardApi.post(`${G}/visitors/${visit.id}/pre-checkout/confirm`).set(guard), 409, 'PRE_CHECKOUT_NOT_REQUESTED');
    await pre({ expectedDepartureAt: iso(HOUR) }).expect(200);
    await guardApi.post(`${G}/visitors/${visit.id}/pre-checkout/confirm`).set(silverGuard).expect(404);
    const confirmed = (await guardApi.post(`${G}/visitors/${visit.id}/pre-checkout/confirm`).set(guard).expect(200)).body.data;
    assert.deepEqual([confirmed.status, confirmed.preCheckout.status, confirmed.exitTime], ['CHECKED_IN', 'CONFIRMED_BY_GUARD', null]);
    await refused(pre({ expectedDepartureAt: iso(2 * HOUR) }), 409, 'PRE_CHECKOUT_CONFIRMED');
    assert.equal((await models.Visitor.findById(visit.id).lean()).checkedOutAt, undefined);
    await out(visit.id).expect(200);
    await refused(pre({ expectedDepartureAt: iso(HOUR) }), 409, 'VISITOR_NOT_INSIDE');
  });

  test('13-15. the guard confirms the exit once, and the duration is correct', async () => {
    const { invitation, visit } = await admitted();
    await models.Visitor.updateOne({ _id: visit.id }, { $set: { checkedInAt: new Date(Date.now() - 95 * MINUTE) } });
    const found = (await scan(invitation.qr.qrData, backGuard, { intent: 'CHECK_OUT' }).expect(200)).body.data;
    assert.deepEqual([found.action, found.visitor.id], ['CHECK_OUT', visit.id]);
    const left = (await out(visit.id, guard, { gateId: mainGate.id, verificationNote: 'Bag checked' }).expect(200)).body.data;
    assert.deepEqual([left.status, left.durationMinutes], ['CHECKED_OUT', 95]);
    const stored = await models.Visitor.findById(visit.id).lean();
    assert.ok(stored.checkedOutBy && String(stored.checkOutGateId) === mainGate.id && stored.checkOutNote === 'Bag checked');
    await refused(out(visit.id), 409, 'ALREADY_CHECKED_OUT');
    await refused(scan(invitation.qr.qrData, guard, { intent: 'CHECK_OUT' }), 409, 'NOT_CHECKED_IN');
    const seen = (await h.as(resident).get(`${R}/visits/${visit.id}`).expect(200)).body.data;
    assert.deepEqual([seen.status, seen.durationMinutes, seen.checkInGate, seen.checkOutGate], ['CHECKED_OUT', 95, 'Main Gate', 'Main Gate']);
    await guardApi.post(`${G}/visitors/${visit.id}/check-out`).set(guard).send({ checkedOutAt: iso(0) }).expect(400);
    const raced = await admitted();
    const results = await Promise.all([1, 2, 3, 4].map(() => out(raced.visit.id)));
    assert.equal(results.filter(res => res.status === 200).length, 1);
  });

  test('16. a resident sees only their own flat\'s visits; lists page and filter', async () => {
    const { visit } = await admitted({ visitorType: 'MAINTENANCE', visitorName: 'Lift Engineer' });
    const all = [];
    for (let cursor; ;) {
      const page = (await h.as(resident).get(`${R}/visits?limit=3${cursor ? '&cursor=' + cursor : ''}`).expect(200)).body.data;
      all.push(...page.items);
      if (!(cursor = page.nextCursor)) break;
    }
    assert.equal(new Set(all.map(row => row.id)).size, await models.Visitor.countDocuments({ flatId: flat101.id }));
    assert.deepEqual(all.map(row => row.createdAt), all.map(row => row.createdAt).sort().reverse(), 'newest first');
    assert.deepEqual((await h.as(resident).get(R + '/visits?status=INSIDE&visitorType=MAINTENANCE').expect(200)).body.data.items.map(row => row.id), [visit.id]);
    assert.ok((await h.as(resident).get(R + '/visits?status=HISTORY&limit=50').expect(200)).body.data.items.every(row => row.status !== 'CHECKED_IN'));
    assert.equal((await h.as(resident).get(R + '/visits?to=' + encodeURIComponent(iso(-24 * HOUR))).expect(200)).body.data.items.length, 0);
    assert.equal((await h.as(neighbour).get(R + '/visits').expect(200)).body.data.items.length, 0);
    await h.as(neighbour).get(`${R}/visits/${visit.id}`).expect(404);
    const upcoming = (await h.as(resident).get(R + '/invitations?status=UPCOMING&limit=50').expect(200)).body.data.items;
    assert.ok(upcoming.length && upcoming.every(row => ['ACTIVE', 'APPROVED'].includes(row.status)));
    for (const status of ['APPROVED', 'ACTIVE', 'CHECKED_IN', 'COMPLETED', 'EXPIRED', 'CANCELLED']) {
      const items = (await h.as(resident).get(`${R}/invitations?status=${status}&limit=50`).expect(200)).body.data.items;
      assert.ok(items.length && items.every(row => row.status === status), status + ' filter agrees with the shown status');
    }
    const summary = (await h.as(resident).get(R + '/summary').expect(200)).body.data;
    assert.equal(summary.inside, await models.Visitor.countDocuments({ flatId: flat101.id, status: 'CHECKED_IN' }));
    assert.equal(summary.upcomingInvitations, upcoming.length);
    assert.ok(summary.cancelledLast30Days >= 1 && summary.completedToday >= 1 && summary.todaysVisitors >= summary.completedToday);
  });

  test('17. cross-society access is rejected everywhere', async () => {
    const { invitation, visit } = await admitted();
    await refused(scan(invitation.qr.qrData, silverGuard), 404, 'PASS_INVALID');
    await refused(scan(invitation.qr.qrData, silverGuard, { intent: 'CHECK_OUT' }), 404, 'PASS_INVALID');
    await confirm(invitation.id, silverGuard).expect(403);
    await out(visit.id, silverGuard).expect(404);
    await guardApi.get(`${G}/visitors/${visit.id}`).set(silverGuard).expect(404);
    for (const list of ['inside', 'history', 'expected']) assert.equal((await guardApi.get(`${G}/visitors/${list}`).set(silverGuard).expect(200)).body.data.items.length, 0);
    for (const url of [`/invitations/${invitation.id}`, `/invitations/${invitation.id}/qr`, `/visits/${visit.id}`]) await h.as(stranger).get(R + url).expect(404);
    await h.as(stranger).post(`${R}/visits/${visit.id}/pre-checkout`).send({ expectedDepartureAt: iso(HOUR) }).expect(404);
    // The inviting resident leaves the society: the unused QR stops working.
    const orphan = await invite({}, neighbour);
    await models.SocietyMembership.updateOne({ userId: neighbour.user.id }, { $set: { status: 'INACTIVE' } });
    await refused(scan(orphan.qr.qrData), 403, 'PASS_RESIDENT_UNAUTHORIZED');
    await models.SocietyMembership.updateOne({ userId: neighbour.user.id }, { $set: { status: 'APPROVED' } });
  });

  test('18. residents are notified at every step', async () => {
    const { invitation, visit } = await admitted();
    for (const account of [resident, spouse]) {
      assert.ok(await noted(account, 'VISITOR_INVITED', invitation.id), 'invited');
      assert.equal(await models.Notification.countDocuments({ userId: account.user.id, type: 'VISITOR_ARRIVED', 'data.resourceId': invitation.id }), 1, 'arrival once');
      assert.ok(await noted(account, 'VISITOR_CHECKED_IN', visit.id), 'checked in');
    }
    await out(visit.id).expect(200);
    assert.ok(await noted(resident, 'VISITOR_CHECKED_OUT', visit.id), 'checked out');
    assert.ok(!await noted(neighbour, 'VISITOR_CHECKED_IN', visit.id), 'other flats hear nothing');
    const cancelled = await invite();
    await h.as(resident).post(`${R}/invitations/${cancelled.id}/cancel`).expect(200);
    assert.ok(await noted(resident, 'VISITOR_INVITATION_CANCELLED', cancelled.id), 'cancelled');
    const ending = await invite();
    await models.VisitorInvitation.collection.updateOne({ _id: new guardMongoose.Types.ObjectId(ending.id) }, { $set: { expiresAt: new Date(Date.now() + 20 * MINUTE), createdAt: new Date(Date.now() - 5 * HOUR) } });
    assert.ok(await jobs.notifyExpiringInvitations(30) >= 1);
    assert.equal(await jobs.notifyExpiringInvitations(30), 0, 'only once');
    assert.ok(await noted(resident, 'VISITOR_INVITATION_EXPIRING', ending.id), 'about to expire');
  });

  test('19. concurrent scans and confirmations admit one visitor', async () => {
    const row = await invite();
    const scans = await Promise.all([guard, secondGuard, guard, secondGuard].map(auth => scan(row.qr.qrData, auth)));
    assert.ok(scans.every(res => res.status === 200));
    const results = await Promise.all([guard, secondGuard, guard, secondGuard, guard].map(auth => confirm(row.id, auth)));
    assert.equal(results.filter(res => res.status === 201).length, 1, results.map(res => res.status + ' ' + res.body.error?.code).join());
    assert.ok(results.filter(res => res.status !== 201).every(res => res.status === 409));
    assert.equal(await models.Visitor.countDocuments({ invitationId: row.id }), 1);
    const pass = await models.VisitorPass.findOne({ invitationId: row.id }).lean();
    assert.deepEqual([pass.useCount, Boolean(pass.consumedAt)], [1, true]);
  });

  test('20. existing sign-in and visitor endpoints still work', async () => {
    await h.as(resident).get('/api/v1/auth/me').expect(200);
    await guardApi.get(G + '/profile').set(guard).expect(200);
    const old = (await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: 'Old Client', validUntil: iso(2 * HOUR) }).expect(201)).body.data;
    const pass = (await h.as(resident).post(`/api/v1/visitors/invitations/${old.id}/pass`).expect(201)).body.data;
    await guardApi.post(G + '/passes/verify').set(guard).send({ token: pass.token }).expect(200);
    const visit = (await guardApi.post(G + '/passes/check-in').set(guard).send({ token: pass.token, clientRequestId: randomUUID() }).expect(201)).body.data;
    await guardApi.post(`${G}/visitors/${visit.id}/check-out`).set(guard).expect(200);
    assert.equal((await h.as(resident).get(`${R}/invitations/${old.id}`).expect(200)).body.data.status, 'COMPLETED', 'old invitations appear in the new screens');
  });

  test('21. the guard refuses entry; the household is told, the QR still works and the resident can still cancel', async () => {
    const row = await invite();
    const reject = (auth = guard) => guardApi.post(G + '/visitors/qr/reject').set(auth).send({ invitationId: row.id, gateId: mainGate.id, reason: 'Photo ID does not match' });
    await refused(reject(), 409, 'QR_VALIDATION_REQUIRED');
    await scan(row.qr.qrData).expect(200);
    await refused(reject(secondGuard), 409, 'QR_VALIDATION_REQUIRED');
    assert.equal((await reject().expect(200)).body.data.refused, true);
    for (const account of [resident, spouse]) assert.ok(await noted(account, 'VISITOR_ENTRY_REFUSED', row.id), 'household told');
    assert.ok(!await noted(neighbour, 'VISITOR_ENTRY_REFUSED', row.id), 'other flats hear nothing');
    assert.ok(await models.AuditLog.exists({ action: 'guard.pass.entry_refused', resourceId: row.id }));
    await refused(confirm(row.id), 409, 'QR_VALIDATION_REQUIRED');
    assert.equal((await h.as(resident).get(`${R}/invitations/${row.id}`).expect(200)).body.data.status, 'ACTIVE');
    await h.as(resident).post(`${R}/invitations/${row.id}/cancel`).expect(200);
    await refused(scan(row.qr.qrData), 409, 'PASS_REVOKED');
  });

  test('22. a used invitation is listed under COMPLETED once the guest has left', async () => {
    const { invitation, visit } = await admitted();
    const listed = async status => (await h.as(resident).get(`${R}/invitations?status=${status}`).expect(200)).body.data.items.map(item => item.id);
    assert.ok((await listed('CHECKED_IN')).includes(invitation.id));
    await out(visit.id).expect(200);
    assert.ok((await listed('COMPLETED')).includes(invitation.id));
    assert.ok(!(await listed('UPCOMING')).includes(invitation.id));
  });

  test('QR validation is rate limited per guard', async () => {
    const row = await invite();
    const codes = [];
    for (let i = 0; i < 31; i++) codes.push((await scan('z'.repeat(43), backGuard)).status);
    assert.ok(codes.includes(429) && codes.at(-1) === 429, codes.join());
    await scan(row.qr.qrData, secondGuard).expect(200);
  });

  test('retention removes personal details from old finished visits only when configured', async () => {
    const { visit } = await admitted();
    await out(visit.id).expect(200);
    await models.Visitor.collection.updateOne({ _id: new guardMongoose.Types.ObjectId(visit.id) }, { $set: { updatedAt: new Date(Date.now() - 100 * 24 * HOUR) } });
    assert.equal(await jobs.anonymizeOldVisits(0), 0);
    assert.equal(await jobs.anonymizeOldVisits(90), 1);
    const stored = await models.Visitor.findById(visit.id).lean();
    assert.equal(stored.mobileNumber, undefined);
    assert.ok(stored.checkedInAt && stored.checkedOutAt);
  });
});
