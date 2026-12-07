const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');

/*
 * Notice board, family members, vehicles, parking violations and EV charging through the Resident API.
 * Administrator steps call the shared services the Admin API uses. Fictional data only; needs TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Notices, vehicles and family', { skip: !enabled, timeout: 180000 }, () => {
  let h, M, notices, vehicles, parking, ev;
  const people = {}, flats = {}, socs = {}, blocks = {};
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const admin = (societyId = socs.green) => ({ id: people.admin.user.id, role: 'SOCIETY_ADMIN', societyId, audit: async () => {} });
  const call = (who, method, path, body, status = 200) => {
    const req = h.as(people[who])[method]('/api/v1/resident' + path);
    return (body === undefined ? req : req.send(body)).expect(status).then(res => res.body.data ?? res.body);
  };
  const code = async (who, method, path, body, status) => (await h.as(people[who])[method]('/api/v1/resident' + path).send(body).expect(status)).body.error.code;
  const join = async (who, number, name, flat, residentType) => {
    people[who] ??= await h.person(number, name);
    await M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType, role: { OWNER: 'RESIDENT_OWNER', TENANT: 'RESIDENT_TENANT', FAMILY_MEMBER: 'FAMILY_MEMBER' }[residentType], status: 'APPROVED', approvedAt: new Date() });
  };

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/vehicles/models.js'), ...require('../dist/family/models.js'), ...require('../dist/platform/models.js'), ...require('../dist/auth/models.js') };
    notices = require('../dist/notices/service.js'); vehicles = require('../dist/vehicles/service.js'); parking = require('../dist/vehicles/parking.js'); ev = require('../dist/vehicles/ev.js');
    for (const [key, name] of [['green', 'Fictional Green'], ['silver', 'Fictional Silver']]) {
      const society = await M.Society.create({ name, societyCode: key.toUpperCase() + 'HH', timezone: 'Asia/Kolkata' });
      socs[key] = society.id;
      for (const block of ['A', 'B']) {
        const row = await M.Block.create({ societyId: society.id, blockName: 'Tower ' + block, blockCode: block, totalFloors: 3 });
        blocks[key + block] = row.id;
        flats[key + block] = await M.Flat.create({ societyId: society.id, blockId: row.id, flatNumber: '101', floorNumber: 1 });
      }
    }
    people.admin = await h.person('9811100001', 'Admin');
    await M.AdminGrant.create({ userId: people.admin.user.id, societyId: socs.green, role: 'SOCIETY_ADMIN' });
    await join('owner', '9811100010', 'Asha Owner', flats.greenA, 'OWNER');
    await join('coowner', '9811100011', 'Co Owner', flats.greenA, 'OWNER');
    await join('tenant', '9811100012', 'Tara Tenant', flats.greenA, 'TENANT');
    await join('family', '9811100013', 'Farah Family', flats.greenA, 'FAMILY_MEMBER');
    await join('tenantB', '9811100014', 'Theo Tenant', flats.greenB, 'TENANT');
    await join('silver', '9811100015', 'Sil Ver', flats.silverA, 'OWNER');
    people.stranger = await h.person('9811100016', 'No Flat');
  });
  after(() => h?.close());

  /* ------------------------------------------------------------- notices */

  const make = (title, extra = {}, societyId) => notices.createNotice(admin(societyId), notices.noticeSchemas.create.parse({ title, description: title + ' details', category: 'General', status: 'PUBLISHED', ...extra }));
  const seen = async (who, query = '') => (await call(who, 'get', '/notices' + query)).items.map(row => row.title);

  test('notices: audience, drafts, schedule, expiry and society isolation', async () => {
    await make('For all');
    await make('Draft', { status: 'DRAFT' });
    await make('Later', { publishAt: new Date(Date.now() + 3600e3).toISOString() });
    await make('Owners', { targetAudience: 'OWNERS_ONLY', priority: 'URGENT' });
    await make('Tenants', { targetAudience: 'TENANTS_ONLY' });
    await make('Block B', { targetAudience: 'SELECTED_BLOCKS', targetBlockIds: [blocks.greenB], isPinned: true, category: 'Meeting' });
    const gone = await make('Expired', { expiryAt: new Date(Date.now() + 3600e3).toISOString() });
    await M.Notice.updateOne({ _id: gone.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await make('Silver only', {}, socs.silver);
    await M.Notice.create({ societyId: socs.green, title: 'Older notice', publishedAt: new Date(Date.now() - 86400e3) });

    assert.deepEqual((await seen('owner')).sort(), ['For all', 'Older notice', 'Owners']);
    assert.deepEqual((await seen('family')).sort(), ['For all', 'Older notice']);
    assert.deepEqual((await seen('tenantB')), ['Block B', 'Tenants', 'For all', 'Older notice']); // pinned first
    assert.deepEqual(await seen('silver'), ['Silver only']);
    await call('stranger', 'get', '/notices', undefined, 403);
    assert.deepEqual(await seen('tenantB', '?category=Meeting'), ['Block B']);
    assert.deepEqual(await seen('owner', '?priority=URGENT'), ['Owners']);
    assert.deepEqual(await seen('owner', '?search=for%20ALL'), ['For all']);
    const paged = await call('tenantB', 'get', '/notices?limit=3&page=2');
    assert.deepEqual([paged.items.length, paged.pagination.total, paged.pagination.hasMore], [1, 4, false]);
    // The dashboard agrees with the board.
    const home = (await h.as(people.owner).get('/api/v1/dashboard/resident').expect(200)).body.data;
    assert.equal(home.counts.unreadNoticeCount, 3);
    assert.ok(!JSON.stringify(home).includes('Draft') && !JSON.stringify(home).includes('Silver'));
    await assert.rejects(make('Foreign block', { targetAudience: 'SELECTED_BLOCKS', targetBlockIds: [blocks.silverA] }), /Block unavailable/);
  });

  test('notices: read tracking has no duplicates, and lifecycle hides notices', async () => {
    const all = (await call('owner', 'get', '/notices?search=for%20all')).items[0];
    assert.equal(all.read, false);
    await Promise.all(Array.from({ length: 5 }, () => call('owner', 'post', '/notices/' + all.id + '/read', {})));
    assert.equal(await M.NoticeRead.countDocuments({ noticeId: all.id }), 1);
    assert.ok((await M.NoticeRead.findOne({ noticeId: all.id })).membershipId);
    assert.equal((await call('owner', 'get', '/notices/' + all.id)).read, true);
    assert.ok(!(await seen('owner', '?unread=true')).includes('For all'));
    const stats = await notices.noticeReadStats(socs.green, all.id);
    assert.deepEqual([stats.audienceCount, stats.readCount, stats.readers[0].flat], [5, 1, 'A-101']);
    await call('silver', 'get', '/notices/' + all.id, undefined, 404);
    await call('silver', 'post', '/notices/' + all.id + '/read', {}, 404);
    await h.as(people.owner).post('/api/v1/resident/notices').send({ title: 'x' }).expect(404);

    const withFile = await notices.addAttachment(admin(), all.id, { name: 'plan.png', content: png.toString('base64') });
    const path = '/api/v1/resident/notices/' + all.id + '/attachments/' + withFile.attachments[0].id;
    const file = await h.as(people.owner).get(path).expect(200);
    assert.equal(file.headers['content-type'], 'image/png');
    assert.ok(png.equals(file.body));
    await h.as(people.silver).get(path).expect(404);
    await assert.rejects(notices.addAttachment(admin(), all.id, { name: 'x.png', content: Buffer.from('<script>alert(1)</script>').toString('base64') }), /PNG, JPEG/);
    await notices.unpublishNotice(admin(), all.id);
    assert.ok(!(await seen('owner')).includes('For all'));
    await h.as(people.owner).get(path).expect(404);
    await notices.publishNotice(admin(), all.id, {});
    assert.ok((await seen('owner')).includes('For all'));
    await notices.archiveNotice(admin(), all.id);
    await assert.rejects(notices.publishNotice(admin(), all.id, {}), /state/);
    assert.ok(!(await seen('owner')).includes('For all'));
  });

  /* -------------------------------------------------------------- family */

  test('family: only the primary member changes the list; records never touch accounts', async () => {
    assert.equal((await call('owner', 'get', '/family-members/permissions')).canManageFamily, true);
    for (const who of ['coowner', 'tenant', 'family']) {
      assert.equal((await call(who, 'get', '/family-members/permissions')).canManageFamily, false, who);
      assert.equal(await code(who, 'post', '/family-members', { fullName: 'Nope Person', relationship: 'SON' }, 403), 'PRIMARY_MEMBER_REQUIRED');
    }
    // The only tenant of a flat without an owner is its primary member.
    assert.equal((await call('tenantB', 'get', '/family-members/permissions')).isPrimaryMember, true);

    const added = await call('owner', 'post', '/family-members', { fullName: 'Farah Family', relationship: 'DAUGHTER', mobileNumber: '9811100013', dateOfBirth: '2001-05-04', isEmergencyContact: true }, 201);
    assert.deepEqual([added.mobileNumber, added.dateOfBirth, added.isEmergencyContact], ['+919811100013', '2001-05-04', true]);
    for (const bad of [{ fullName: 'X', relationship: 'SON' }, { fullName: 'Good Name', relationship: 'COUSIN' }, { fullName: 'Good Name', relationship: 'SON', societyId: socs.silver }, { fullName: 'Good Name', relationship: 'SON', primaryMemberId: people.family.user.id }, { fullName: 'Good Name', relationship: 'SON', mobileNumber: '12' }, { fullName: 'Good Name', relationship: 'SON', dateOfBirth: '2999-01-01' }]) {
      await call('owner', 'post', '/family-members', bad, 400);
    }
    assert.equal((await call('family', 'get', '/family-members')).items.length, 1);
    assert.equal((await call('tenantB', 'get', '/family-members')).items.length, 0);
    for (const who of ['tenantB', 'silver']) {
      await call(who, 'get', '/family-members/' + added.id, undefined, 404);
      await call(who, 'patch', '/family-members/' + added.id, { fullName: 'Hacked' }, 404);
      await call(who, 'delete', '/family-members/' + added.id, undefined, 404);
    }
    assert.equal((await call('owner', 'patch', '/family-members/' + added.id, { relationship: 'SISTER', email: 'f@example.test', dateOfBirth: null })).dateOfBirth, null);
    await h.as(people.owner).post('/api/v1/resident/family-members/' + added.id + '/photo').set('Content-Type', 'image/png').send(png).expect(201);
    await h.as(people.owner).post('/api/v1/resident/family-members/' + added.id + '/photo').set('Content-Type', 'image/png').send(Buffer.from('not an image')).expect(400);
    assert.ok(png.equals((await h.as(people.family).get('/api/v1/resident/family-members/' + added.id + '/photo').expect(200)).body));
    await h.as(people.silver).get('/api/v1/resident/family-members/' + added.id + '/photo').expect(404);

    await call('coowner', 'delete', '/family-members/' + added.id, undefined, 403);
    await call('owner', 'delete', '/family-members/' + added.id);
    await call('owner', 'get', '/family-members/' + added.id, undefined, 404);
    const kept = await M.FamilyMember.findById(added.id).lean();
    assert.equal(kept.status, 'INACTIVE');
    // The person's own account and membership still work.
    assert.equal((await M.User.findById(people.family.user.id)).status, 'active');
    assert.equal((await M.SocietyMembership.findOne({ userId: people.family.user.id })).status, 'APPROVED');
    await call('family', 'get', '/family-members');
    assert.equal(await M.AuditLog.countDocuments({ action: /^family\.member\./, resourceId: added.id }), 4);
  });

  test('family and vehicles follow the selected society', async () => {
    await join('owner', null, null, flats.silverB, 'OWNER');
    await call('owner', 'get', '/vehicles', undefined, 409);
    const select = async societyId => h.as(people.owner).post('/api/v1/auth/switch-society').send({ societyId }).expect(200);
    await select(socs.silver);
    const other = await call('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ05ZZ1111' }, 201);
    assert.equal((await M.Vehicle.findById(other.id)).societyId.toString(), socs.silver);
    await select(socs.green);
    assert.equal((await call('owner', 'get', '/vehicles')).items.length, 0);
    await call('owner', 'get', '/vehicles/' + other.id, undefined, 404);
  });

  /* ------------------------------------------------------------ vehicles */

  let car;
  test('vehicles: owners add several; numbers are normalised, validated and unique while active', async () => {
    car = await call('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'gj 01-ab 1234', brand: 'Tata', model: 'Nexon', colour: 'Blue', isElectric: true }, 201);
    assert.deepEqual([car.registrationNumber, car.displayStatus, car.flat], ['GJ01AB1234', 'PENDING', 'A-101']);
    const bike = await call('owner', 'post', '/vehicles', { vehicleType: 'TWO_WHEELER', registrationNumber: '22BH1234AA' }, 201);
    assert.ok(await M.Notification.exists({ userId: people.admin.user.id, type: 'VEHICLE_APPROVAL_REQUESTED' }));
    assert.equal(await code('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ01AB1234' }, 409), 'VEHICLE_ALREADY_REGISTERED');
    assert.equal(await code('tenantB', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ 01 AB 1234' }, 409), 'VEHICLE_ALREADY_REGISTERED');
    const race = await Promise.all(Array.from({ length: 4 }, () => h.as(people.owner).post('/api/v1/resident/vehicles').send({ vehicleType: 'OTHER', registrationNumber: 'GJ01RC0001' }).then(res => res.status)));
    assert.deepEqual(race.sort(), [201, 409, 409, 409]);
    assert.equal(await code('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'HELLO' }, 400), 'INVALID_REGISTRATION');
    await call('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ01AB1235', flatId: flats.greenB.id }, 400);
    await call('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ01AB1235', approvalStatus: 'APPROVED' }, 400);
    // The same number may exist in another society.
    await call('silver', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ01AB1234' }, 201);

    // Deactivating frees the number; reactivating while somebody else holds it fails.
    await call('owner', 'post', '/vehicles/' + bike.id + '/deactivate', {});
    const theirs = await call('tenantB', 'post', '/vehicles', { vehicleType: 'TWO_WHEELER', registrationNumber: '22BH1234AA' }, 201);
    assert.equal(await code('owner', 'post', '/vehicles/' + bike.id + '/activate', {}, 409), 'VEHICLE_ALREADY_REGISTERED');
    await call('tenantB', 'delete', '/vehicles/' + theirs.id);
    assert.equal((await call('owner', 'post', '/vehicles/' + bike.id + '/activate', {})).status, 'ACTIVE');
    assert.equal((await M.Vehicle.findById(theirs.id)).removedRegistration, '22BH1234AA');
    await call('tenantB', 'get', '/vehicles/' + theirs.id, undefined, 404);
  });

  test('vehicles: who may manage, and flat isolation', async () => {
    for (const who of ['tenant', 'family']) {
      assert.equal((await call(who, 'get', '/vehicles')).canManage, false);
      for (const [method, path, body] of [['post', '/vehicles', { vehicleType: 'OTHER', registrationNumber: 'GJ01XX0001' }], ['patch', '/vehicles/' + car.id, { colour: 'Red' }], ['delete', '/vehicles/' + car.id, {}], ['post', '/vehicles/' + car.id + '/deactivate', {}], ['post', '/vehicles/' + car.id + '/qr', {}]]) {
        assert.equal(await code(who, method, path, body, 403), 'PRIMARY_MEMBER_REQUIRED');
      }
    }
    assert.equal((await call('coowner', 'patch', '/vehicles/' + car.id, { colour: 'Red' })).colour, 'Red');
    for (const who of ['tenantB', 'silver']) for (const [method, path, body] of [['get', '', undefined], ['patch', '', { colour: 'Red' }], ['delete', '', undefined], ['post', '/deactivate', {}], ['get', '/photo', undefined], ['get', '/tags', undefined]]) {
      await call(who, method, '/vehicles/' + car.id + path, body, 404);
    }
    await h.as(people.owner).post('/api/v1/resident/vehicles/' + car.id + '/photo').set('Content-Type', 'image/png').send(png).expect(201);
    await h.as(people.owner).post('/api/v1/resident/vehicles/' + car.id + '/photo').set('Content-Type', 'image/png').send(Buffer.alloc(600 * 1024, 1)).expect(413);
    const member = await call('tenantB', 'post', '/family-members', { fullName: 'Other Flat', relationship: 'SON' }, 201);
    assert.equal(await code('owner', 'patch', '/vehicles/' + car.id, { familyMemberId: member.id }, 400), 'FAMILY_MEMBER_NOT_FOUND');
    await h.api.get('/api/v1/resident/vehicles').expect(401);
  });

  let slot;
  test('approval, parking allocation and tags', async () => {
    slot = await parking.createSlot(admin(), { name: 'P-01', location: 'Basement 1', category: 'FOUR_WHEELER', evCompatible: true });
    await assert.rejects(parking.assignSlot(admin(), slot.id, { vehicleId: car.id }), /approved/);
    assert.equal(await code('owner', 'post', '/vehicles/' + car.id + '/qr', {}, 409), 'VEHICLE_NOT_APPROVED');
    await vehicles.decideVehicle(admin(), car.id, 'reject', 'Upload the RC');
    assert.deepEqual([(await call('owner', 'get', '/vehicles/' + car.id)).displayStatus, (await call('owner', 'get', '/vehicles/' + car.id)).decisionReason], ['REJECTED', 'Upload the RC']);
    assert.equal(await code('owner', 'post', '/vehicles/' + car.id + '/activate', {}, 409), 'VEHICLE_REJECTED');
    assert.equal((await call('owner', 'patch', '/vehicles/' + car.id, { notes: 'RC shown' })).displayStatus, 'PENDING');
    const decided = await Promise.allSettled([vehicles.decideVehicle(admin(), car.id, 'approve'), vehicles.decideVehicle(admin(), car.id, 'reject', 'No')]);
    assert.equal(decided.filter(row => row.status === 'fulfilled').length, 1);
    if (decided[0].status === 'rejected') { await call('owner', 'patch', '/vehicles/' + car.id, { notes: 'Again' }); await vehicles.decideVehicle(admin(), car.id, 'approve'); }
    const detail = await vehicles.adminVehicle(socs.green, car.id);
    assert.ok(['REQUESTED', 'REJECTED', 'REQUESTED'].every((step, index) => detail.approvalHistory[index].action === step));
    assert.equal(detail.approvalHistory.at(-1).action, 'APPROVED');
    assert.ok(await M.Notification.exists({ userId: people.owner.user.id, type: 'VEHICLE_APPROVED' }));
    await assert.rejects(vehicles.decideVehicle(admin(socs.silver), car.id, 'block', 'x'), /unavailable/);

    await parking.assignSlot(admin(), slot.id, { vehicleId: car.id });
    assert.equal((await call('owner', 'get', '/vehicles/' + car.id)).parkingSlot.name, 'P-01');
    const second = await call('owner', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ01AB7777' }, 201);
    await vehicles.decideVehicle(admin(), second.id, 'approve');
    await assert.rejects(parking.assignSlot(admin(), slot.id, { vehicleId: second.id }), /occupied/);
    const free = await parking.createSlot(admin(), { name: 'P-02', category: 'FOUR_WHEELER' });
    const third = await call('tenantB', 'post', '/vehicles', { vehicleType: 'FOUR_WHEELER', registrationNumber: 'GJ01AB8888' }, 201);
    await vehicles.decideVehicle(admin(), third.id, 'approve');
    // Two administrators allocate the same slot at the same moment.
    const both = await Promise.allSettled([parking.assignSlot(admin(), free.id, { vehicleId: second.id }), parking.assignSlot(admin(), free.id, { vehicleId: third.id })]);
    assert.equal(both.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(await M.ParkingAssignment.countDocuments({ slotId: free.id, status: 'ACTIVE' }), 1);
    await parking.releaseSlot(admin(), free.id, {});
    await parking.updatePolicy(admin(), { maxFourWheelersPerFlat: 1 });
    await assert.rejects(parking.assignSlot(admin(), free.id, { vehicleId: second.id }), /already has its 1/);
    const visitorSlot = await parking.createSlot(admin(), { name: 'V-01', visitor: true });
    await assert.rejects(parking.assignSlot(admin(), visitorSlot.id, { vehicleId: third.id }), /Visitor parking/);
    const other = await parking.createSlot(admin(), { name: 'B-01', flatId: flats.greenA.id });
    await assert.rejects(parking.assignSlot(admin(), other.id, { vehicleId: third.id }), /another flat/);
    await assert.rejects(parking.createSlot(admin(), { name: 'P-01' }), /already exists/);
    await assert.rejects(parking.updateSlot(admin(), slot.id, { status: 'INACTIVE' }), /Release/);
    await assert.rejects(parking.createSlot(admin(), { name: 'X-01', blockId: blocks.silverA }), /Block unavailable/);
    const report = await parking.parkingReport(socs.green);
    assert.deepEqual([report.capacity, report.occupied, report.visitorSlots], [3, 1, 1]);

    const first = await call('owner', 'post', '/vehicles/' + car.id + '/qr', {}, 201);
    const qr = await call('owner', 'post', '/vehicles/' + car.id + '/qr', {}, 201);
    assert.notEqual(first.code, qr.code);
    assert.deepEqual((await call('owner', 'get', '/vehicles/' + car.id + '/tags')).items.map(row => row.status), ['ACTIVE', 'REPLACED']);
    await call('silver', 'post', '/vehicle-tags/' + qr.id + '/lost', {}, 404);
    assert.equal((await call('owner', 'post', '/vehicle-tags/' + qr.id + '/lost', {})).status, 'LOST');
    await vehicles.issueTag(admin(), { societyId: socs.green }, car.id, { type: 'RFID', code: 'E200-1234' });
    await assert.rejects(vehicles.issueTag(admin(), { societyId: socs.green }, second.id, { type: 'RFID', code: 'E200-1234' }), /already issued/);

    // Changing the number asks for approval again and takes the slot and tags back.
    assert.equal((await call('owner', 'patch', '/vehicles/' + car.id, { registrationNumber: 'GJ01AB9999' })).displayStatus, 'PENDING');
    assert.equal((await call('owner', 'get', '/vehicles/' + car.id)).parkingSlot, null);
    assert.equal(await M.VehicleTag.countDocuments({ vehicleId: car.id, status: 'ACTIVE' }), 0);
    await vehicles.decideVehicle(admin(), car.id, 'approve');
  });

  test('history, lookup and privacy', async () => {
    const gate = await M.Gate.create({ societyId: socs.green, name: 'Main', direction: 'BOTH' });
    const at = new Date('2026-12-01T05:00:00Z');
    await M.VehicleVisit.create({ societyId: socs.green, gateId: gate.id, createdBy: people.admin.user.id, vehicleNumber: 'GJ01AB9999', flatId: flats.greenA.id, residentVehicleId: car.id, status: 'EXITED', entryAt: at, exitAt: new Date(+at + 3600e3), exitGateId: gate.id, entryMethod: 'QR', clientRequestId: 'x' });
    const log = await call('family', 'get', '/vehicles/history?vehicleId=' + car.id);
    assert.deepEqual([log.items.length, log.items[0].entryGate, log.items[0].entryMethod, log.items[0].guard], [1, 'Main', 'QR', null]);
    await parking.updatePolicy(admin(), { showGuardToResident: true });
    assert.equal((await call('owner', 'get', '/vehicles/history')).items[0].guard, 'Admin');
    assert.equal((await call('owner', 'get', '/vehicles/history?from=2026-12-02T00:00:00Z')).items.length, 0);
    for (const who of ['tenantB', 'silver']) assert.equal((await call(who, 'get', '/vehicles/history?vehicleId=' + car.id)).items.length, 0);

    assert.deepEqual(await call('tenantB', 'get', '/vehicles/search?number=gj01ab9999'), { registered: true, flat: 'A-101', vehicleType: 'FOUR_WHEELER', colour: 'Red' });
    assert.equal((await call('silver', 'get', '/vehicles/search?number=GJ01AB9999')).registered, false);
    assert.equal((await call('tenantB', 'get', '/vehicles/search?number=GJ01AB')).registered, false);
    const platform = await vehicles.platformVehicles({ search: 'AB9999', page: 1, limit: 20 });
    assert.deepEqual([platform.items[0].society, JSON.stringify(platform).includes('+91')], ['Fictional Green', false]);
  });

  test('parking violations: report, evidence, assignment, resolution and privacy', async () => {
    const made = await call('tenantB', 'post', '/parking-violations', { vehicleNumber: 'GJ01AB9999', location: 'Tower B gate', description: 'Blocking the ramp' }, 201);
    await h.as(people.tenantB).post('/api/v1/resident/parking-violations/' + made.id + '/photo').set('Content-Type', 'image/png').send(png).expect(201);
    await h.as(people.owner).post('/api/v1/resident/parking-violations/' + made.id + '/photo').set('Content-Type', 'image/png').send(png).expect(404);
    const theirs = (await call('owner', 'get', '/parking-violations')).items;
    assert.deepEqual([theirs.length, theirs[0].mine, 'reportedBy' in theirs[0]], [1, false, false]);
    assert.equal((await call('silver', 'get', '/parking-violations')).items.length, 0);
    await h.as(people.silver).get('/api/v1/resident/parking-violations/' + made.id + '/photo').expect(404);
    await assert.rejects(parking.moveViolation(admin(), made.id, 'ASSIGNED', { assigneeId: people.owner.user.id }), /administrator/);
    await parking.moveViolation(admin(), made.id, 'ASSIGNED', { assigneeId: people.admin.user.id });
    const done = await parking.moveViolation(admin(), made.id, 'RESOLVED', { resolution: 'Moved' });
    assert.deepEqual(done.history.map(row => row.action), ['REPORTED', 'ASSIGNED', 'RESOLVED']);
    await assert.rejects(parking.moveViolation(admin(), made.id, 'REJECTED', { resolution: 'x' }), /closed/);
    assert.ok(await M.Notification.exists({ userId: people.tenantB.user.id, type: 'PARKING_VIOLATION_UPDATED' }));
  });

  test('parking reports about a flat: search, society isolation and the saved flat', async () => {
    const find = async (who, q) => (await call(who, 'get', '/parking-violations/flats?q=' + encodeURIComponent(q))).items;
    // Another resident's flat, not only the searcher's own; names of owners and tenants but no contact or family member.
    const both = await find('tenantB', '101');
    assert.deepEqual(both.map(row => [row.id, row.label, row.block.name]), [[flats.greenA.id, 'A-101', 'Tower A'], [flats.greenB.id, 'B-101', 'Tower B']]);
    assert.deepEqual(both[0].residents.map(row => row.type), ['OWNER', 'OWNER', 'TENANT']);
    assert.equal(/98111|Farah/.test(JSON.stringify(both)), false);
    for (const q of ['A-101', 'a 101', 'A101', 'Tower A 101', 'Wing A 101', '101 A', 'Flat A-101']) assert.deepEqual((await find('tenantB', q)).map(row => row.id), [flats.greenA.id], q);
    for (const q of ['999', 'C-101', 'GJ01AB9999', '.*', '((']) assert.deepEqual(await find('tenantB', q), [], q);
    assert.equal(await code('tenantB', 'get', '/parking-violations/flats?q=', undefined, 400), 'VALIDATION_ERROR');
    await call('stranger', 'get', '/parking-violations/flats?q=101', undefined, 403);
    assert.equal(await code('tenantB', 'get', '/parking-violations/flats?q=101&societyId=' + socs.silver, undefined, 400), 'VALIDATION_ERROR');

    // The search follows the selected society.
    await M.SocietyMembership.create({ userId: people.coowner.user.id, societyId: socs.silver, flatId: flats.silverB._id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
    assert.equal(await code('coowner', 'get', '/parking-violations/flats?q=101', undefined, 409), 'SELECT_MEMBERSHIP');
    for (const key of ['silver', 'green']) {
      await h.as(people.coowner).post('/api/v1/auth/switch-society').send({ societyId: socs[key] }).expect(200);
      assert.deepEqual((await find('coowner', '101')).map(row => row.id), [flats[key + 'A'].id, flats[key + 'B'].id]);
    }

    const body = { location: 'Ramp', description: 'Blocking the ramp' };
    const made = await call('tenantB', 'post', '/parking-violations', { ...body, reportedFlatId: flats.greenA.id }, 201);
    assert.deepEqual([made.reportedFlatId, made.reportedFlat], [flats.greenA.id, 'A-101']);
    const saved = await M.ParkingViolation.findById(made.id).lean();
    assert.deepEqual([saved.reportedFlatId, saved.flatId, saved.societyId].map(String), [flats.greenA.id, flats.greenB.id, socs.green]);
    const theirs = (await call('owner', 'get', '/parking-violations')).items.find(row => row.id === made.id);
    assert.deepEqual([theirs.mine, 'reportedBy' in theirs], [false, false]);
    assert.ok(await M.Notification.exists({ userId: people.owner.user.id, type: 'PARKING_VIOLATION', 'data.resourceId': made.id }));
    assert.equal((await call('silver', 'get', '/parking-violations')).items.some(row => row.id === made.id), false);

    const count = await M.ParkingViolation.countDocuments();
    assert.equal(await code('tenantB', 'post', '/parking-violations', { ...body, reportedFlatId: flats.silverA.id }, 400), 'FLAT_NOT_FOUND');
    assert.equal(await code('tenantB', 'post', '/parking-violations', { ...body, reportedFlatId: 'A-101' }, 400), 'VALIDATION_ERROR');
    const off = await M.Flat.create({ societyId: socs.green, blockId: blocks.greenA, flatNumber: '301', floorNumber: 3, status: 'INACTIVE' });
    assert.deepEqual(await find('tenantB', '301'), []);
    assert.equal(await code('tenantB', 'post', '/parking-violations', { ...body, reportedFlatId: off.id }, 400), 'FLAT_NOT_FOUND');
    assert.equal(await M.ParkingViolation.countDocuments(), count);
  });

  test('EV charging: society switch, overlaps, session and charges', async () => {
    const half = 30 * 60e3, start = Math.floor(Date.now() / half) * half;
    const window = '?from=' + new Date(start).toISOString() + '&to=' + new Date(start + 86400e3).toISOString();
    assert.equal((await h.as(people.owner).get('/api/v1/resident/ev/stations' + window).expect(403)).body.error.code, 'EV_CHARGING_DISABLED');
    await parking.updatePolicy(admin(), { evChargingEnabled: true });
    const station = await ev.createStation(admin(), { name: 'Charger 1', connectors: 1, ratePerHour: 0, ratePerKwh: 12 });
    const book = (from, to, extra = {}) => ({ stationId: station.id, vehicleId: car.id, startsAt: new Date(start + from * half).toISOString(), endsAt: new Date(start + to * half).toISOString(), ...extra });
    const made = await Promise.all([book(0, 2), book(1, 3)].map(body => h.as(people.owner).post('/api/v1/resident/ev/bookings').send(body)));
    assert.deepEqual(made.map(res => res.status).sort(), [201, 409]);
    const first = made.find(res => res.status === 201).body.data;
    for (const body of [{ ...book(5, 6), startsAt: new Date(start + 5 * half + 1000).toISOString() }, book(6, 5), book(5, 30)]) assert.equal(await code('owner', 'post', '/ev/bookings', body, 409), 'INVALID_WINDOW');
    await call('tenantB', 'post', '/ev/bookings', book(5, 6), 404);
    await call('family', 'post', '/ev/bookings', book(5, 6), 403);
    await call('tenantB', 'post', '/ev/bookings/' + first.id + '/cancel', {}, 404);
    const later = await call('owner', 'post', '/ev/bookings', book(8, 9), 201);
    assert.equal(await code('owner', 'post', '/ev/bookings/' + later.id + '/start', {}, 409), 'OUTSIDE_WINDOW');
    await call('owner', 'post', '/ev/bookings/' + later.id + '/cancel', {});
    await call('owner', 'post', '/ev/bookings', book(8, 9), 201); // the cancelled time is free again
    await M.EvBooking.updateOne({ _id: first.id }, { $set: { startsAt: new Date(Date.now() - 60e3) } });
    await call('owner', 'post', '/ev/bookings/' + first.id + '/start', {});
    assert.equal((await call('owner', 'post', '/ev/bookings/' + first.id + '/stop', {})).status, 'COMPLETED');
    assert.equal((await ev.recordUsage(admin(), first.id, { energyKwh: 10 })).amount, 120);
    const report = await ev.evReport(socs.green, {});
    assert.deepEqual([report.completed, report.cancelled, report.amount], [1, 1, 120]);
  });

  test('blocking a vehicle stops everything its owner could do with it', async () => {
    await vehicles.decideVehicle(admin(), car.id, 'block', 'Unpaid dues');
    for (const [method, path, body] of [['patch', '', { colour: 'Green' }], ['delete', '', {}]]) assert.equal(await code('owner', method, '/vehicles/' + car.id + path, body, 409), 'VEHICLE_BLOCKED');
    await vehicles.decideVehicle(admin(), car.id, 'unblock');
    assert.equal((await call('owner', 'get', '/vehicles/' + car.id)).displayStatus, 'APPROVED');
    await M.Society.updateOne({ _id: socs.green }, { $set: { moduleConfig: { parking: false, notices: false } } });
    assert.equal((await h.as(people.owner).get('/api/v1/resident/vehicles').expect(403)).body.error.code, 'MODULE_DISABLED');
    assert.equal((await h.as(people.owner).get('/api/v1/resident/notices').expect(403)).body.error.code, 'MODULE_DISABLED');
  });
});
