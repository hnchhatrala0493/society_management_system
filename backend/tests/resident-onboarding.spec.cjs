const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { User } = require('../dist/auth/models.js');
const { Society, SocietyMembership, Notification } = require('../dist/resident/models.js');
const { AdminGrant, AuditLog, SocietySettings } = require('../dist/platform/models.js');
const { enabled, startHarness } = require('./support.cjs');

// Fictional data only.
const BASE = '/api/v1/resident-onboarding';

describe('Resident onboarding: location, society, request, status and profile completion', { skip: !enabled, timeout: 300000 }, () => {
  let h, root, admin, otherAdmin, palm, lake, closed, palmA, palmB, lakeA, palmA101, palmA102, palmB201, lakeA1;
  const code = res => res.body.error?.code;

  before(async () => {
    h = await startHarness();
    root = await h.person('9833300001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    const create = (name, societyCode, city, state) => h.as(root).post('/api/v1/societies').send({ name, societyCode, city, state }).expect(201);
    palm = (await create('Palm Residency', 'RO-PALM', 'Ahmedabad', 'Gujarat')).body.data;
    lake = (await create('Lake View', 'RO-LAKE', 'Surat', 'Gujarat')).body.data;
    closed = (await create('Closed Court', 'RO-CLSD', 'Ahmedabad', 'Gujarat')).body.data;
    await create('Harbour Heights', 'RO-HRBR', 'Mumbai', 'Maharashtra');
    await SocietySettings.updateOne({ societyId: closed.id }, { $set: { residentRegistrationEnabled: false } }, { upsert: true });
    await Society.updateOne({ _id: palm.id }, { $set: { address: '12 Ring Road', contact: { officeMobile: '+910000000000', officeEmail: 'office@palm.example' } } });
    admin = await h.person('9833300002', 'Palm Admin');
    otherAdmin = await h.person('9833300003', 'Lake Admin');
    await AdminGrant.create([{ userId: admin.user.id, societyId: palm.id, role: 'SOCIETY_ADMIN' }, { userId: otherAdmin.user.id, societyId: lake.id, role: 'SOCIETY_ADMIN' }]);
    const block = (as, societyId, blockName, blockCode) => h.as(as).post('/api/v1/blocks').send({ societyId, blockName, blockCode, totalFloors: 3 }).expect(201).then(r => r.body.data);
    const flat = (as, blockId, flatNumber) => h.as(as).post('/api/v1/flats').send({ blockId, flatNumber, floorNumber: Number(flatNumber[0]) || 1 }).expect(201).then(r => r.body.data);
    palmA = await block(admin, palm.id, 'A Wing', 'A');
    palmB = await block(admin, palm.id, 'B Wing', 'B');
    lakeA = await block(otherAdmin, lake.id, 'Lake A', 'LA');
    palmA101 = await flat(admin, palmA.id, '101');
    palmA102 = await flat(admin, palmA.id, '102');
    palmB201 = await flat(admin, palmB.id, '201');
    lakeA1 = await flat(otherAdmin, lakeA.id, '1');
  });
  after(() => h?.close());

  test('a new number becomes a restricted account only after OTP verification', async () => {
    assert.equal(await User.exists({ mobileNumber: '+919833300010' }), null);
    const session = await h.login('9833300010');
    assert.equal(session.isNewUser, true);
    assert.deepEqual(session.user.roles, []);
    assert.equal(session.nextAction, 'COMPLETE_PROFILE');
    // No society access before approval.
    const dashboard = await h.as(session).get('/api/v1/dashboard/resident').expect(200);
    assert.notEqual(dashboard.body.data.nextAction, 'DASHBOARD');
    await h.as(session).get(BASE + '/countries').expect(200);
    await h.api.get(BASE + '/countries').expect(401);
  });

  test('location cascade lists only places with societies that accept registration', async () => {
    const session = await h.login('9833300011');
    const countries = (await h.as(session).get(BASE + '/countries').expect(200)).body.data.items;
    assert.deepEqual(countries.map(row => row.id), ['IN']);
    assert.equal(countries[0].name, 'India');
    const states = (await h.as(session).get(BASE + '/states?countryId=IN').expect(200)).body.data.items;
    assert.deepEqual(states.map(row => [row.id, row.name]), [['IN:gujarat', 'Gujarat'], ['IN:maharashtra', 'Maharashtra']]);
    const cities = (await h.as(session).get(BASE + '/cities?stateId=IN:gujarat').expect(200)).body.data.items;
    assert.deepEqual(cities.map(row => [row.id, row.societyCount]), [['IN:gujarat:ahmedabad', 1], ['IN:gujarat:surat', 1]]);
    const societies = (await h.as(session).get(BASE + '/societies?countryId=IN&stateId=IN:gujarat&cityId=IN:gujarat:ahmedabad').expect(200)).body.data;
    // Closed Court has registration switched off; Lake View is in another city.
    assert.deepEqual(societies.items.map(row => row.name), ['Palm Residency']);
    assert.equal(societies.items[0].address, '12 Ring Road');
    assert.deepEqual(societies.items[0].contact, { phone: '+910000000000', email: 'office@palm.example' });
    assert.ok(societies.notListedMessage);
    const searched = (await h.as(session).get(BASE + '/societies?cityId=IN:gujarat:ahmedabad&search=lake').expect(200)).body.data.items;
    assert.deepEqual(searched, []);
    const mismatch = await h.as(session).get(BASE + '/societies?stateId=IN:maharashtra&cityId=IN:gujarat:ahmedabad');
    assert.equal(mismatch.status, 400); assert.equal(code(mismatch), 'LOCATION_MISMATCH');
    await h.as(session).get(BASE + '/states?countryId=india').expect(400);
  });

  test('existing block and flat lookups are reused and stay scoped to the society', async () => {
    const session = await h.login('9833300012');
    const blocks = (await h.as(session).get('/api/v1/onboarding/societies/' + palm.id + '/blocks').expect(200)).body.data.items;
    assert.deepEqual(blocks.map(row => row.code), ['A', 'B']);
    const flats = (await h.as(session).get('/api/v1/onboarding/blocks/' + palmA.id + '/flats').expect(200)).body.data.items;
    assert.deepEqual(flats.map(row => row.number), ['101', '102']);
    await h.as(session).get('/api/v1/onboarding/societies/' + closed.id + '/blocks').expect(404);
  });

  test('submission validates the society, block and flat chain on the server', async () => {
    const session = await h.login('9833300013');
    const submit = body => h.as(session).post(BASE + '/requests').send({ residentType: 'OWNER', ...body });
    // Flat from another block, block from another society, society closed to registration.
    assert.equal(code(await submit({ societyId: palm.id, blockId: palmA.id, flatId: palmB201.id })), 'FLAT_NOT_FOUND');
    assert.equal(code(await submit({ societyId: palm.id, blockId: lakeA.id, flatId: lakeA1.id })), 'BLOCK_NOT_FOUND');
    assert.equal(code(await submit({ societyId: lake.id, blockId: palmA.id, flatId: palmA101.id })), 'BLOCK_NOT_FOUND');
    assert.equal((await submit({ societyId: closed.id, blockId: palmA.id, flatId: palmA101.id })).status, 404);
    assert.equal(code(await submit({ societyId: palm.id, blockId: palmA.id, flatId: palmA101.id, residentType: 'FAMILY_MEMBER' })), 'VALIDATION_ERROR');
    assert.equal(code(await submit({ societyId: palm.id, blockId: palmA.id, flatId: palmA101.id, flatNumber: '101' })), 'VALIDATION_ERROR');
    assert.equal(await SocietyMembership.countDocuments({ userId: session.user.id }), 0);
  });

  test('a request is created PENDING with a reference, notifies the society admin, and grants nothing', async () => {
    const session = await h.login('9833300014');
    const res = await h.as(session).post(BASE + '/requests').send({ societyId: palm.id, blockId: palmA.id, flatId: palmA101.id, residentType: 'TENANT' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const request = res.body.data;
    assert.match(request.reference, /^MEG-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.equal(request.status, 'PENDING');
    assert.equal(request.verifiedMobile, '+919833300014');
    assert.deepEqual([request.society.name, request.block.code, request.flat.formattedNumber], ['Palm Residency', 'A', 'A-101']);
    assert.equal(request.society.city, 'Ahmedabad');
    const stored = await SocietyMembership.findById(request.id).select('+onboardingOpenKey').lean();
    assert.equal(stored.source, 'SELF_ONBOARDING');
    assert.equal(stored.role, 'RESIDENT_TENANT');
    assert.equal(stored.onboardingOpenKey, session.user.id);
    assert.equal(await Notification.countDocuments({ userId: admin.user.id, type: 'RESIDENT_REQUEST_SUBMITTED' }), 1);
    assert.equal(await Notification.countDocuments({ userId: otherAdmin.user.id }), 0);
    assert.ok(await AuditLog.exists({ action: 'resident.onboarding_submitted', resourceId: request.id }));

    // Status: by id and by reference, plus my-request and the pending next action.
    assert.equal((await h.as(session).get(BASE + '/requests/' + request.reference.toLowerCase()).expect(200)).body.data.id, request.id);
    assert.equal((await h.as(session).get(BASE + '/my-request').expect(200)).body.data.request.reference, request.reference);
    assert.equal((await h.as(session).get('/api/v1/dashboard/resident').expect(200)).body.data.nextAction, 'COMPLETE_PROFILE');
    const progress = (await h.as(session).get(BASE + '/profile-completion').expect(200)).body.data;
    assert.equal(progress.onboardingStatus, 'PENDING');
    assert.deepEqual(progress.verified, { mobileNumber: '+919833300014', mobileVerified: true });
    // Pending residents stay out of resident-only APIs.
    assert.deepEqual((await h.as(session).get('/api/v1/residents/me/memberships').expect(200)).body.data, []);
    await h.as(session).post('/api/v1/auth/switch-society').send({ societyId: palm.id }).expect(403);
  });

  test('duplicate and parallel submissions are refused', async () => {
    const session = await h.login('9833300015');
    const body = { societyId: palm.id, blockId: palmA.id, flatId: palmA102.id, residentType: 'OWNER' };
    const results = await Promise.all([1, 2, 3].map(() => h.as(session).post(BASE + '/requests').send(body)));
    assert.equal(results.filter(res => res.status === 201).length, 1, JSON.stringify(results.map(res => res.body)));
    for (const res of results.filter(res => res.status !== 201)) assert.ok(['REQUEST_ALREADY_OPEN', 'ALREADY_REQUESTED'].includes(code(res)), code(res));
    const other = await h.as(session).post(BASE + '/requests').send({ ...body, blockId: palmB.id, flatId: palmB201.id });
    assert.equal(code(other), 'REQUEST_ALREADY_OPEN');
    assert.equal(await SocietyMembership.countDocuments({ userId: session.user.id }), 1);
  });

  test('another resident cannot read or act on my request', async () => {
    const mine = await h.login('9833300016');
    const request = (await h.as(mine).post(BASE + '/requests').send({ societyId: lake.id, blockId: lakeA.id, flatId: lakeA1.id, residentType: 'OWNER' }).expect(201)).body.data;
    const intruder = await h.login('9833300017');
    for (const key of [request.id, request.reference]) {
      assert.equal((await h.as(intruder).get(BASE + '/requests/' + key)).status, 404);
      assert.equal((await h.as(intruder).post(BASE + '/requests/' + key + '/cancel').send({})).status, 404);
      assert.equal((await h.as(intruder).post(BASE + '/requests/' + key + '/provide-information').send({ response: 'x' })).status, 404);
    }
    const withdrawn = (await h.as(mine).post(BASE + '/requests/' + request.id + '/cancel').send({ reason: 'Wrong flat' }).expect(200)).body.data;
    assert.equal(withdrawn.status, 'CANCELLED');
    assert.equal((await SocietyMembership.findById(request.id).select('+onboardingOpenKey').lean()).onboardingOpenKey, undefined);
    // After withdrawing, the resident can submit again; the same flat record is reopened with a new reference.
    const again = (await h.as(mine).post(BASE + '/requests').send({ societyId: lake.id, blockId: lakeA.id, flatId: lakeA1.id, residentType: 'TENANT' }).expect(201)).body.data;
    assert.equal(again.id, request.id);
    assert.notEqual(again.reference, request.reference);
    assert.equal(again.residentType, 'TENANT');
  });

  test('needs-information round trip returns the request to PENDING', async () => {
    const session = await h.login('9833300018');
    const request = (await h.as(session).post(BASE + '/requests').send({ societyId: palm.id, blockId: palmB.id, flatId: palmB201.id, residentType: 'OWNER' }).expect(201)).body.data;
    const early = await h.as(session).post(BASE + '/requests/' + request.id + '/provide-information').send({ response: 'Early' });
    assert.equal(code(early), 'INVALID_STATUS');
    // The Admin Web API sets NEEDS_INFORMATION (covered in web/backend tests); simulated here.
    await SocietyMembership.updateOne({ _id: request.id }, { $set: { status: 'NEEDS_INFORMATION', requestedInformation: 'Upload your rent agreement number' } });
    const waiting = (await h.as(session).get(BASE + '/my-request').expect(200)).body.data.request;
    assert.equal(waiting.status, 'NEEDS_INFORMATION');
    assert.equal(waiting.requestedInformation, 'Upload your rent agreement number');
    assert.equal((await h.as(session).get(BASE + '/profile-completion').expect(200)).body.data.onboardingStatus, 'NEEDS_INFORMATION');
    assert.equal((await h.as(session).get('/api/v1/residents/me').expect(200)).body.data.membership, null);
    const replied = (await h.as(session).post(BASE + '/requests/' + request.id + '/provide-information').send({ response: 'Agreement RA-2026-001' }).expect(200)).body.data;
    assert.equal(replied.status, 'PENDING');
    assert.equal(replied.informationResponse, 'Agreement RA-2026-001');
    assert.equal(await Notification.countDocuments({ userId: admin.user.id, type: 'RESIDENT_REQUEST_UPDATED' }), 1);
  });

  test('after approval: profile completion asks only for missing details, then the dashboard opens', async () => {
    const session = await h.login('9833300019');
    const request = (await h.as(session).post(BASE + '/requests').send({ societyId: palm.id, blockId: palmA.id, flatId: palmA102.id, residentType: 'OWNER' }).expect(201)).body.data;
    // Existing approval endpoint (unchanged) — the Admin Web flow is tested in web/backend.
    await h.as(admin).post('/api/v1/residents/join-requests/' + request.id + '/approve').send({}).expect(200);
    const approved = (await h.as(session).get(BASE + '/profile-completion').expect(200)).body.data;
    assert.equal(approved.onboardingStatus, 'APPROVED');
    assert.deepEqual(approved.missingFields, ['fullName']);
    assert.equal(approved.request.status, 'APPROVED');
    assert.equal((await h.as(session).get('/api/v1/dashboard/resident').expect(200)).body.data.nextAction, 'COMPLETE_PROFILE');
    const bad = await h.as(session).post(BASE + '/complete-profile').send({ fullName: '<script>' });
    assert.equal(code(bad), 'VALIDATION_ERROR');
    const done = (await h.as(session).post(BASE + '/complete-profile').send({ fullName: 'Nisha Desai', email: 'nisha@example.com' }).expect(200)).body.data;
    assert.equal(done.onboardingStatus, 'COMPLETED');
    assert.deepEqual(done.missingFields, []);
    assert.ok((await SocietyMembership.findById(request.id).lean()).onboardingCompletedAt);
    assert.equal((await h.as(session).get('/api/v1/dashboard/resident').expect(200)).body.data.nextAction, 'DASHBOARD');
    // Already a resident of this flat: a new request for it is refused.
    const dup = await h.as(session).post(BASE + '/requests').send({ societyId: palm.id, blockId: palmA.id, flatId: palmA102.id, residentType: 'OWNER' });
    assert.equal(code(dup), 'ALREADY_MEMBER');
  });

  test('existing join-request API keeps its contract and its open requests block a second onboarding request', async () => {
    const session = await h.person('9833300020', 'Legacy Flow');
    const legacy = await h.as(session).post('/api/v1/residents/join-request').send({ societyId: palm.id, flatId: palmA101.id, residentType: 'OWNER' }).expect(201);
    assert.deepEqual(Object.keys(legacy.body.data).sort(), ['approvedAt', 'block', 'decisionReason', 'flat', 'id', 'moveOutDate', 'requestedAt', 'residentType', 'role', 'society', 'status']);
    assert.equal((await h.as(session).get('/api/v1/residents/join-requests/me').expect(200)).body.data.items.length, 1);
    const blocked = await h.as(session).post(BASE + '/requests').send({ societyId: lake.id, blockId: lakeA.id, flatId: lakeA1.id, residentType: 'OWNER' });
    assert.equal(code(blocked), 'REQUEST_ALREADY_OPEN');
    // Cancelled through the existing endpoint: the new flow is available again.
    await h.as(session).post('/api/v1/residents/join-requests/' + legacy.body.data.id + '/cancel').send({}).expect(200);
    await h.as(session).post(BASE + '/requests').send({ societyId: lake.id, blockId: lakeA.id, flatId: lakeA1.id, residentType: 'OWNER' }).expect(201);
  });
});
