const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { Session, User } = require('../dist/auth/models.js');
const { City, Country, State } = require('../dist/locations/models.js');
const { AdminGrant, AuditLog, SocietySettings } = require('../dist/platform/models.js');
const { Block, Flat, Notification, Society, SocietyMembership } = require('../dist/resident/models.js');
const { approveRequest, listRequests, rejectRequest, requestInformation } = require('../dist/resident-onboarding/review.js');
const { enabled, startHarness } = require('./support.cjs');

// Fictional data only.
describe('Add Society and Switch Society for an existing resident', { skip: !enabled, timeout: 300000 }, () => {
  const V1 = '/api/v1', REQUEST = V1 + '/resident/memberships/request', AUTH = V1 + '/resident/auth';
  let h, checker, resident, neighbour, admins, city, home, lake, closed, draft;
  const code = res => res.body.error?.code;
  const ask = (who, place, flat = 0, extra = {}) => h.as(who).post(REQUEST).send({ societyId: place.id, blockId: place.blocks[0].id, flatId: place.flats[flat].id, ...extra });
  const mine = async who => (await h.as(who).get(AUTH + '/my-societies').expect(200)).body.data.items;
  const office = place => ({ id: admins[place.name].user.id, societyId: place.id, audit: async () => {} });
  const change = (who, place, membershipId) => h.as(who).post(AUTH + '/switch-society').send({ societyId: place.id, membershipId });
  const dashboard = async who => (await h.as(who).get(V1 + '/dashboard/resident').expect(200)).body.data;

  async function place(name, status = 'ACTIVE') {
    const society = await Society.create({ name, societyCode: 'AS-' + name.slice(0, 4).toUpperCase(), status, country: 'IN', state: 'Gujarat', city: 'Surat', address: '1 Test Road' });
    const blocks = [];
    for (const [blockName, blockCode] of [['A Wing', 'A'], ['B Wing', 'B']]) blocks.push(await Block.create({ societyId: society.id, blockName, blockCode, totalFloors: 2 }));
    await Block.create({ societyId: society.id, blockName: 'Old Wing', blockCode: 'O', totalFloors: 1, status: 'INACTIVE' });
    const flat = (block, flatNumber, state = 'ACTIVE') => Flat.create({ societyId: society.id, blockId: block.id, flatNumber, floorNumber: 1, status: state });
    const flats = [];
    for (const number of ['101', '102', '103', '104']) flats.push(await flat(blocks[0], number));
    await flat(blocks[0], '199', 'INACTIVE');
    return { id: society.id, name, blocks, flats, other: await flat(blocks[1], '201') };
  }
  const member = (who, society, flat) => SocietyMembership.create({ userId: who.user.id, societyId: society.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });

  before(async () => {
    h = await startHarness();
    const country = await Country.create({ name: 'India', normalizedName: 'india', iso2: 'IN', iso3: 'IND', isActive: true });
    const state = await State.create({ countryId: country.id, name: 'Gujarat', normalizedName: 'gujarat', isActive: true });
    city = await City.create({ countryId: country.id, stateId: state.id, name: 'Surat', normalizedName: 'surat', isActive: true });
    [home, lake, closed, draft] = [await place('Home Park'), await place('Lake View'), await place('Closed Court'), await place('Draft Towers', 'INACTIVE')];
    await SocietySettings.updateOne({ societyId: closed.id }, { $set: { residentRegistrationEnabled: false } }, { upsert: true });
    resident = await h.person('9844400001', 'Asha Resident');
    neighbour = await h.person('9844400002', 'Nilesh Neighbour');
    admins = { [home.name]: await h.person('9844400003', 'Home Admin'), [lake.name]: await h.person('9844400004', 'Lake Admin') };
    for (const society of [home, lake]) await AdminGrant.create({ userId: admins[society.name].user.id, societyId: society.id, role: 'SOCIETY_ADMIN' });
    await member(resident, home, home.flats[0]);
    await member(neighbour, home, home.flats[1]);
    checker = await h.person('9844400005', 'Chetan Checker');
    await member(checker, home, home.flats[3]);
  });
  after(() => h?.close());

  test('societies of a city, then only the registered blocks and flats of the chosen one', async () => {
    const as = h.as(resident), list = async search => (await as.get(V1 + '/societies?cityId=' + city.id + search).expect(200)).body.data.items;
    assert.deepEqual((await list('')).map(row => row.name), ['Home Park', 'Lake View']);
    const [found] = await list('&search=lake');
    assert.deepEqual([found.id, found.address, found.city, found.state, found.country], [lake.id, '1 Test Road', 'Surat', 'Gujarat', 'India']);
    // Without a city the endpoint still lists the caller's own societies.
    assert.deepEqual((await as.get(V1 + '/societies').expect(200)).body.data.items.map(row => row.name), ['Home Park']);
    await as.get(V1 + '/societies?search=lake').expect(400);

    const blocks = (await as.get(V1 + '/societies/' + lake.id + '/blocks').expect(200)).body.data.items;
    assert.deepEqual(blocks.map(row => row.name), ['A Wing', 'B Wing']);
    const flats = (await as.get(V1 + '/societies/' + lake.id + '/blocks/' + blocks[0].id + '/flats').expect(200)).body.data.items;
    assert.deepEqual(flats.map(row => row.formattedNumber), ['A-101', 'A-102', 'A-103', 'A-104']);
    assert.deepEqual(Object.keys(flats[0]).sort(), ['floorNumber', 'formattedNumber', 'id', 'number']);
    await as.get(V1 + '/societies/' + lake.id + '/blocks/' + home.blocks[0].id + '/flats').expect(404);
    for (const hidden of [closed, draft]) await as.get(V1 + '/societies/' + hidden.id + '/blocks').expect(404);
    for (const path of ['/societies?cityId=' + city.id, '/societies/' + lake.id + '/blocks', '/societies/' + lake.id + '/blocks/' + blocks[0].id + '/flats']) await h.api.get(V1 + path).expect(401);
  });

  test('the references are checked against each other and the identity comes from the token', async () => {
    const send = body => h.as(checker).post(REQUEST).send(body);
    const good = { societyId: lake.id, blockId: lake.blocks[0].id, flatId: lake.flats[0].id };
    assert.equal(code(await send({ ...good, blockId: home.blocks[0].id })), 'BLOCK_NOT_FOUND');
    assert.equal(code(await send({ ...good, flatId: lake.other.id })), 'FLAT_NOT_FOUND');
    assert.equal(code(await send({ ...good, flatId: home.flats[2].id })), 'FLAT_NOT_FOUND');
    for (const hidden of [closed, draft]) assert.equal((await ask(checker, hidden)).status, 404);
    for (const extra of [{ userId: neighbour.user.id }, { mobileNumber: '+919844400002' }, { status: 'APPROVED' }, { flatNumber: 'A-101' }]) assert.equal((await send({ ...good, ...extra })).status, 400);
    assert.equal((await h.api.post(REQUEST).send(good)).status, 401);
    assert.equal(await SocietyMembership.countDocuments({ userId: checker.user.id }), 1);
  });

  let membershipId;
  test('a request is PENDING for the same account, tells that office only, and grants nothing', async () => {
    const users = await User.countDocuments();
    const res = await ask(resident, lake, 0, { residentType: 'OWNER' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.message, 'Your request has been submitted successfully. Society Admin will review your request.');
    membershipId = res.body.data.id;
    assert.deepEqual([res.body.data.status, res.body.data.verifiedMobile, res.body.data.flat.formattedNumber], ['PENDING', '+919844400001', 'A-101']);
    assert.equal(await User.countDocuments(), users);
    assert.equal(String((await SocietyMembership.findById(membershipId).lean()).userId), resident.user.id);
    assert.equal(await Notification.countDocuments({ userId: admins[lake.name].user.id, type: 'RESIDENT_REQUEST_SUBMITTED' }), 1);
    assert.equal(await Notification.countDocuments({ userId: admins[home.name].user.id }), 0);
    assert.ok(await AuditLog.exists({ action: 'resident.onboarding_submitted', resourceId: membershipId }));

    const pending = (await mine(resident)).find(row => row.membershipId === membershipId);
    assert.deepEqual([pending.canSwitch, pending.membershipStatus, pending.societyName, pending.city, pending.blockName, pending.flatNumber], [false, 'PENDING', 'Lake View', 'Surat', 'A Wing', '101']);
    assert.equal(code(await change(resident, lake, membershipId)), 'MEMBERSHIP_NOT_APPROVED');
    // The current society is untouched.
    const now = await dashboard(resident);
    assert.deepEqual([now.nextAction, now.society.name], ['DASHBOARD', 'Home Park']);
  });

  test('duplicates are refused, also at the same moment', async () => {
    assert.equal(code(await ask(resident, lake)), 'ALREADY_REQUESTED');
    assert.equal(code(await ask(resident, home)), 'ALREADY_MEMBER');
    const results = await Promise.all([1, 2, 3].map(() => ask(resident, lake, 1)));
    assert.equal(results.filter(res => res.status === 201).length, 1, JSON.stringify(results.map(res => res.body)));
    assert.equal(await SocietyMembership.countDocuments({ userId: resident.user.id, flatId: lake.flats[1].id }), 1);
    await ask(resident, lake, 2).expect(201);
    assert.equal(code(await ask(resident, lake, 3)), 'TOO_MANY_REQUESTS');
    // Leaving the type out asks for the lesser one.
    assert.equal((await SocietyMembership.findOne({ userId: resident.user.id, flatId: lake.flats[2].id }).lean()).residentType, 'TENANT');
  });

  test('the office sees who asks for which flat; another office sees nothing; nobody approves themselves', async () => {
    const { items } = await listRequests(lake.id, { q: '9844400001' });
    const row = items.find(item => item.id === membershipId);
    assert.deepEqual([row.applicant.fullName, row.applicant.mobileNumber, row.block.name, row.flat.formattedNumber, row.status], ['Asha Resident', '+919844400001', 'A Wing', 'A-101', 'PENDING']);
    assert.ok(row.submittedAt);
    assert.equal((await listRequests(home.id, {})).items.length, 0);
    await assert.rejects(approveRequest(office(home), membershipId, { residentType: 'OWNER' }), { status: 404 });
    await assert.rejects(approveRequest({ ...office(lake), id: resident.user.id }, membershipId, { residentType: 'OWNER' }), { code: 'SELF_REVIEW' });
  });

  test('the office asks a question and the resident answers', async () => {
    await requestInformation(office(lake), membershipId, { message: 'Agreement number?' });
    assert.equal((await mine(resident)).find(row => row.membershipId === membershipId).unavailableReason, 'NEEDS_INFORMATION');
    assert.equal(code(await change(resident, lake, membershipId)), 'MEMBERSHIP_NOT_APPROVED');
    const path = V1 + '/resident-onboarding/requests/' + membershipId;
    assert.equal((await h.as(resident).get(path).expect(200)).body.data.requestedInformation, 'Agreement number?');
    await h.as(neighbour).get(path).expect(404);
    assert.equal((await h.as(resident).post(path + '/provide-information').send({ response: 'RA-1' }).expect(200)).body.data.status, 'PENDING');
  });

  test('approval makes it available; the current society stays until the resident switches', async () => {
    // Also for a session started after the request was sent.
    const later = await h.login('9844400001');
    await approveRequest(office(lake), membershipId, { residentType: 'OWNER' });
    for (const session of [resident, later]) {
      const now = await dashboard(session);
      assert.deepEqual([now.nextAction, now.society.name], ['DASHBOARD', 'Home Park']);
    }
    const row = (await mine(resident)).find(item => item.membershipId === membershipId);
    assert.deepEqual([row.canSwitch, row.membershipStatus, row.isActiveMembership], [true, 'APPROVED', false]);

    const switched = (await change(resident, lake, membershipId).expect(200)).body.data;
    assert.deepEqual([switched.activeMembership.society.name, switched.activeMembership.unit.number], ['Lake View', 'A-101']);
    assert.equal((await dashboard(resident)).society.name, 'Lake View');
    const back = (await mine(resident)).find(item => item.societyId === home.id);
    await change(resident, home, back.membershipId).expect(200);
    assert.equal((await dashboard(resident)).society.name, 'Home Park');
    // Nobody switches to a membership that is not theirs, or to a society it does not belong to.
    assert.equal((await change(neighbour, lake, membershipId)).status, 403);
    assert.equal((await change(resident, home, membershipId)).status, 403);
  });

  test('every session of the account that was in its only society stays there', async () => {
    const first = await h.login('9844400002'), second = await h.login('9844400002');
    const { id } = (await ask(first, lake, 3).expect(201)).body.data;
    await approveRequest(office(lake), id, { residentType: 'TENANT' });
    for (const session of [first, second]) assert.equal((await dashboard(session)).society?.name, 'Home Park');
    assert.equal(await Session.countDocuments({ userId: neighbour.user.id, activeMembershipId: id }), 0);
  });

  test('a declined request says why and can be sent again', async () => {
    const flat = await SocietyMembership.findOne({ userId: resident.user.id, flatId: lake.flats[1].id }).lean();
    await rejectRequest(office(lake), String(flat._id), { reason: 'Not on our records' });
    assert.ok(!(await mine(resident)).some(row => row.membershipId === String(flat._id)));
    const declined = (await h.as(resident).get(V1 + '/residents/join-requests/me').expect(200)).body.data.items.find(row => row.status === 'REJECTED');
    assert.deepEqual([declined.society.name, declined.flat.formattedNumber, declined.decisionReason], ['Lake View', 'A-102', 'Not on our records']);
    assert.equal((await ask(resident, lake, 1).expect(201)).body.data.id, String(flat._id));
  });

  test('someone without a home still has one request at a time', async () => {
    const newcomer = await h.login('9844400009');
    await ask(newcomer, lake, 2).expect(201);
    assert.equal(code(await ask(newcomer, home, 2)), 'REQUEST_ALREADY_OPEN');
  });
});
