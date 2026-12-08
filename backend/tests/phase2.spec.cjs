const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { User } = require('../dist/auth/models.js');
const { SocietyMembership, Notification, Society } = require('../dist/resident/models.js');
const { AdminGrant, AuditLog, SecurityGuard } = require('../dist/platform/models.js');
const { enabled, startHarness } = require('./support.cjs');

describe('Phase 2: onboarding, society structure, approvals and roles', { skip: !enabled, timeout: 120000 }, () => {
  let h, superAdmin, admin, manager, otherAdmin, green, silver, wingA, flat101, flat102;

  before(async () => {
    h = await startHarness();
    superAdmin = await h.person('9811100001', 'Platform Operator');
    await User.updateOne({ _id: superAdmin.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    const create = (name, societyCode, city) => h.as(superAdmin).post('/api/v1/societies').send({ name, societyCode, city, state: 'Gujarat' });
    green = (await create('Green Valley Residency', 'GVR-01', 'Ahmedabad').expect(201)).body.data;
    silver = (await create('Silver Lake Residency', 'SLR-01', 'Surat').expect(201)).body.data;
    await create('Duplicate', 'GVR-01', 'Ahmedabad').expect(409);
    admin = await h.person('9811100002', 'Green Admin');
    manager = await h.person('9811100003', 'Green Manager');
    otherAdmin = await h.person('9811100004', 'Silver Admin');
    await AdminGrant.create([{ userId: admin.user.id, societyId: green.id, role: 'SOCIETY_ADMIN' },
      { userId: otherAdmin.user.id, societyId: silver.id, role: 'SOCIETY_ADMIN' }]);
    await h.as(admin).post('/api/v1/users/' + manager.user.id + '/roles').send({ role: 'SOCIETY_MANAGER', societyId: green.id }).expect(201);
    wingA = (await h.as(admin).post('/api/v1/blocks').send({ societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4, createFloors: true }).expect(201)).body.data;
    flat101 = (await h.as(admin).post('/api/v1/flats').send({ blockId: wingA.id, flatNumber: '101', floorNumber: 1 }).expect(201)).body.data;
    flat102 = (await h.as(manager).post('/api/v1/flats').send({ blockId: wingA.id, flatNumber: '102', floorNumber: 1 }).expect(201)).body.data;
    const silverWing = (await h.as(otherAdmin).post('/api/v1/blocks').send({ societyId: silver.id, blockName: 'S Wing', blockCode: 'S', totalFloors: 2 }).expect(201)).body.data;
    await (h.as(otherAdmin).post('/api/v1/flats').send({ blockId: silverWing.id, flatNumber: '1', floorNumber: 1 }).expect(201));
  });
  after(() => h?.close());

  test('structure management validates scope, duplicates and floors', async () => {
    assert.equal(flat101.formattedNumber, 'A-101');
    await h.as(admin).post('/api/v1/flats').send({ blockId: wingA.id, flatNumber: '101', floorNumber: 1 }).expect(409);
    await h.as(admin).post('/api/v1/flats').send({ blockId: wingA.id, flatNumber: '901', floorNumber: 9 }).expect(409);
    await h.as(admin).post('/api/v1/blocks').send({ societyId: green.id, blockName: 'Again', blockCode: 'a', totalFloors: 1 }).expect(409);
    const floors = (await h.as(admin).get('/api/v1/floors?blockId=' + wingA.id).expect(200)).body.data.items;
    assert.deepEqual(floors.map(row => row.floorNumber), [0, 1, 2, 3, 4]);
    // Mass assignment: unknown and protected fields are rejected outright.
    await h.as(admin).patch('/api/v1/flats/' + flat101.id).send({ societyId: silver.id }).expect(400);
    await h.as(admin).post('/api/v1/blocks').send({ societyId: green.id, blockName: 'X', blockCode: 'X', totalFloors: 1, status: 'ACTIVE' }).expect(400);
    // NoSQL operators never reach a query.
    await h.as(admin).get('/api/v1/blocks?societyId[$ne]=x').expect(400);
    const block = (await h.as(manager).get('/api/v1/blocks/' + wingA.id).expect(200)).body.data;
    assert.equal(block.flats, 2);
    await h.as(admin).delete('/api/v1/blocks/' + wingA.id).expect(409);
  });

  test('cross-tenant access is refused for staff of another society', async () => {
    await h.as(otherAdmin).get('/api/v1/blocks?societyId=' + green.id).expect(403);
    await h.as(otherAdmin).get('/api/v1/societies/' + green.id).expect(403);
    await h.as(otherAdmin).patch('/api/v1/societies/' + green.id).send({ name: 'Hijacked' }).expect(403);
    await h.as(otherAdmin).post('/api/v1/flats').send({ blockId: wingA.id, flatNumber: '999', floorNumber: 1 }).expect(403);
    await h.as(otherAdmin).get('/api/v1/flats/' + flat101.id).expect(404);
    await h.as(otherAdmin).get('/api/v1/flats/' + flat101.id + '/members').expect(404);
    await h.as(otherAdmin).get('/api/v1/residents?societyId=' + green.id).expect(403);
    await h.as(admin).get('/api/v1/flats?societyId=' + silver.id).expect(403);
    const mine = (await h.as(admin).get('/api/v1/societies').expect(200)).body.data.items.map(row => row.id);
    assert.deepEqual(mine, [green.id]);
    assert.equal((await h.as(superAdmin).get('/api/v1/societies').expect(200)).body.data.items.length, 2);
    await h.as(admin).patch('/api/v1/societies/' + green.id).send({ status: 'SUSPENDED' }).expect(403);
  });

  test('a new resident completes onboarding, is approved and reaches the dashboard', async () => {
    const resident = await h.login('9811100010');
    assert.equal(resident.isNewUser, true);
    assert.equal(resident.nextAction, 'COMPLETE_PROFILE');
    await h.as(resident).post('/api/v1/residents/join-request').send({ societyId: green.id, flatId: flat101.id, residentType: 'OWNER' }).expect(409);
    await h.as(resident).patch('/api/v1/profile/complete').send({ fullName: '  ' }).expect(400);
    await h.as(resident).patch('/api/v1/profile/complete').send({ fullName: 'Asha Mehta', email: 'asha@example.com' }).expect(200);
    assert.equal((await h.as(resident).get('/api/v1/auth/me').expect(200)).body.data.nextAction, 'SELECT_SOCIETY');

    const found = (await h.as(resident).get('/api/v1/societies/search?q=green').expect(200)).body.data.items;
    assert.deepEqual(found.map(row => row.name), ['Green Valley Residency']);
    assert.deepEqual(Object.keys(found[0]).sort(), ['city', 'id', 'logo', 'name', 'state']);
    await h.as(resident).get('/api/v1/societies/search?q=g').expect(400);
    const blocks = (await h.as(resident).get('/api/v1/onboarding/societies/' + green.id + '/blocks').expect(200)).body.data.items;
    assert.deepEqual(blocks.map(row => row.code), ['A']);
    const flats = (await h.as(resident).get('/api/v1/onboarding/blocks/' + wingA.id + '/flats').expect(200)).body.data.items;
    assert.deepEqual(flats.map(row => Object.keys(row).sort()), [['floorNumber', 'formattedNumber', 'id', 'number'], ['floorNumber', 'formattedNumber', 'id', 'number']]);
    // An unapproved user sees no private society data.
    await h.as(resident).get('/api/v1/blocks?societyId=' + green.id).expect(403);
    await h.as(resident).get('/api/v1/flats/' + flat101.id + '/members').expect(404);
    await h.as(resident).post('/api/v1/residents/join-request').send({ societyId: silver.id, flatId: flat101.id, residentType: 'OWNER' }).expect(404);

    const request = (await h.as(resident).post('/api/v1/residents/join-request').send({ societyId: green.id, flatId: flat101.id, residentType: 'OWNER' }).expect(201)).body.data;
    assert.equal(request.status, 'PENDING');
    assert.equal(request.flat.formattedNumber, 'A-101');
    await h.as(resident).post('/api/v1/residents/join-request').send({ societyId: green.id, flatId: flat101.id, residentType: 'TENANT' }).expect(409);
    assert.equal((await h.as(resident).get('/api/v1/auth/me').expect(200)).body.data.nextAction, 'PENDING_APPROVAL');
    assert.equal((await h.as(resident).get('/api/v1/residents/join-requests/me').expect(200)).body.data.items.length, 1);
    await h.as(resident).get('/api/v1/dashboard/resident').expect(200).expect(res => assert.equal(res.body.data.nextAction, 'PENDING_APPROVAL'));

    // Only a society admin of the same society may decide, and never on their own request.
    await h.as(resident).post('/api/v1/residents/join-requests/' + request.id + '/approve').expect(403);
    await h.as(manager).post('/api/v1/residents/join-requests/' + request.id + '/approve').expect(403);
    await h.as(otherAdmin).post('/api/v1/residents/join-requests/' + request.id + '/approve').expect(403);
    const queue = (await h.as(manager).get('/api/v1/residents/join-requests?societyId=' + green.id).expect(200)).body.data.items;
    assert.equal(queue[0].resident.mobileNumber, '+919811100010');
    const approved = (await h.as(admin).post('/api/v1/residents/join-requests/' + request.id + '/approve').expect(200)).body.data;
    assert.equal(approved.status, 'APPROVED');
    assert.deepEqual(approved.history.map(row => row.status), ['PENDING', 'APPROVED']);
    await h.as(admin).post('/api/v1/residents/join-requests/' + request.id + '/approve').expect(409);
    assert.equal(await Notification.countDocuments({ userId: resident.user.id, type: 'MEMBERSHIP_APPROVED' }), 1);
    assert.equal(await AuditLog.countDocuments({ resourceId: request.id }), 2);

    const me = (await h.as(resident).get('/api/v1/auth/me').expect(200)).body.data;
    assert.equal(me.nextAction, 'DASHBOARD');
    assert.deepEqual(me.user.roles, ['RESIDENT_OWNER']);
    const dashboard = (await h.as(resident).get('/api/v1/dashboard/resident').expect(200)).body.data;
    assert.equal(dashboard.flat.formattedNumber, 'A-101');

    // Flat members: residents see masked numbers, staff see full numbers.
    const family = await h.person('9811100011', 'Ravi Mehta');
    const second = (await h.as(family).post('/api/v1/residents/join-request').send({ societyId: green.id, flatId: flat101.id, residentType: 'TENANT' }).expect(201)).body.data;
    await h.as(admin).post('/api/v1/residents/join-requests/' + second.id + '/reject').send({}).expect(400);
    const rejected = (await h.as(admin).post('/api/v1/residents/join-requests/' + second.id + '/reject').send({ reason: 'Not on lease' }).expect(200)).body.data;
    assert.equal(rejected.decisionReason, 'Not on lease');
    const reopened = (await h.as(family).post('/api/v1/residents/join-request').send({ societyId: green.id, flatId: flat101.id, residentType: 'TENANT' }).expect(201)).body.data;
    assert.equal(reopened.id, second.id);
    await h.as(family).post('/api/v1/residents/join-requests/' + reopened.id + '/cancel').send({}).expect(200);
    await h.as(family).post('/api/v1/residents/join-requests/' + reopened.id + '/cancel').send({}).expect(409);
    await h.as(resident).post('/api/v1/residents/join-requests/' + reopened.id + '/cancel').send({}).expect(404);

    const residentView = (await h.as(resident).get('/api/v1/flats/' + flat101.id + '/members').expect(200)).body.data.items;
    assert.equal(residentView[0].resident.mobileNumber, '+91******0010');
    const staffView = (await h.as(admin).get('/api/v1/flats/' + flat101.id + '/members').expect(200)).body.data.items;
    assert.equal(staffView[0].resident.mobileNumber, '+919811100010');
    await h.as(resident).get('/api/v1/flats/' + flat102.id + '/members').expect(404);

    // Suspension removes dashboard access immediately; reactivation restores it.
    await h.as(admin).patch('/api/v1/residents/' + request.id + '/status').send({ status: 'SUSPENDED', reason: 'Dues' }).expect(200);
    assert.equal((await h.as(resident).get('/api/v1/auth/me').expect(200)).body.data.nextAction, 'SELECT_SOCIETY');
    await h.as(resident).get('/api/v1/notifications/unread-count').expect(403);
    await h.as(admin).patch('/api/v1/residents/' + request.id + '/status').send({ status: 'SUSPENDED' }).expect(409);
    await h.as(admin).patch('/api/v1/residents/' + request.id + '/status').send({ status: 'APPROVED' }).expect(200);
    await h.as(admin).patch('/api/v1/flats/' + flat101.id).send({ status: 'INACTIVE' }).expect(409);
    await h.as(admin).post('/api/v1/residents/' + request.id + '/move-out').send({}).expect(200);
    assert.equal((await SocietyMembership.findById(request.id).lean()).status, 'INACTIVE');
    assert.equal((await h.as(resident).get('/api/v1/auth/me').expect(200)).body.data.nextAction, 'SELECT_SOCIETY');
  });

  test('closed registration and inactive societies are not discoverable', async () => {
    const seeker = await h.person('9811100020', 'Seeker');
    await h.as(admin).patch('/api/v1/societies/' + green.id + '/settings').send({ residentRegistrationEnabled: false }).expect(200);
    assert.equal((await h.as(seeker).get('/api/v1/societies/search?q=green').expect(200)).body.data.items.length, 0);
    await h.as(seeker).get('/api/v1/onboarding/societies/' + green.id + '/blocks').expect(404);
    await h.as(manager).patch('/api/v1/societies/' + green.id + '/settings').send({ residentRegistrationEnabled: true }).expect(403);
    await h.as(admin).patch('/api/v1/societies/' + green.id + '/settings').send({ residentRegistrationEnabled: true }).expect(200);
    await Society.updateOne({ _id: silver.id }, { $set: { status: 'SUSPENDED' } });
    assert.equal((await h.as(seeker).get('/api/v1/societies/search?q=silver').expect(200)).body.data.items.length, 0);
    await h.as(otherAdmin).get('/api/v1/societies/' + silver.id).expect(403);
    await h.as(superAdmin).get('/api/v1/societies/' + silver.id).expect(200);
    await Society.updateOne({ _id: silver.id }, { $set: { status: 'ACTIVE' } });
    const summary = (await h.as(admin).get('/api/v1/societies/' + green.id + '/summary').expect(200)).body.data;
    assert.equal(summary.flats, 2);
    assert.equal(summary.blocks, 1);
  });

  test('role assignment prevents escalation', async () => {
    const target = await h.person('9811100030', 'Candidate');
    const assign = (actor, user, role, societyId = green.id) => h.as(actor).post('/api/v1/users/' + user + '/roles').send({ role, societyId });
    await assign(manager, target.user.id, 'SOCIETY_ADMIN').expect(403);
    await assign(manager, target.user.id, 'SOCIETY_MANAGER').expect(403);
    await assign(manager, manager.user.id, 'COMMITTEE_MEMBER').expect(403);
    await assign(admin, admin.user.id, 'SOCIETY_MANAGER').expect(403);
    await assign(admin, target.user.id, 'RESIDENT_OWNER').expect(403);
    await assign(admin, target.user.id, 'SUPER_ADMIN').expect(403);
    await assign(otherAdmin, target.user.id, 'SECURITY_GUARD', silver.id).expect(201);
    await assign(otherAdmin, target.user.id, 'COMMITTEE_MEMBER', green.id).expect(403);
    await assign(admin, target.user.id, 'COMMITTEE_MEMBER').expect(201);
    await assign(admin, target.user.id, 'SOCIETY_MANAGER').expect(409);
    await assign(admin, target.user.id, 'SECURITY_GUARD').expect(201);
    assert.equal(await SecurityGuard.countDocuments({ userId: target.user.id, status: 'ACTIVE' }), 2);
    await h.as(manager).delete('/api/v1/users/' + target.user.id + '/roles/COMMITTEE_MEMBER?societyId=' + green.id).expect(200);
    await h.as(manager).delete('/api/v1/users/' + target.user.id + '/roles/COMMITTEE_MEMBER?societyId=' + green.id).expect(404);
    await h.as(manager).delete('/api/v1/users/' + admin.user.id + '/roles/SOCIETY_ADMIN?societyId=' + green.id).expect(403);

    // Role definitions: platform only, never above the role's maximum scope, SUPER_ADMIN immutable.
    const body = { permissions: [{ code: 'notices:read', scope: 'SOCIETY' }] };
    await h.as(admin).patch('/api/v1/roles/COMMITTEE_MEMBER/permissions').send(body).expect(403);
    await h.as(superAdmin).patch('/api/v1/roles/SUPER_ADMIN/permissions').send(body).expect(403);
    await h.as(superAdmin).patch('/api/v1/roles/SOCIETY_ADMIN/permissions').send({ permissions: [{ code: 'societies:create', scope: 'PLATFORM' }] }).expect(409);
    await h.as(superAdmin).patch('/api/v1/roles/COMMITTEE_MEMBER/permissions').send({ permissions: [{ code: 'bogus:perm', scope: 'SOCIETY' }] }).expect(400);
    // Removing residents:read from SOCIETY_MANAGER takes effect on the next request.
    const managerGrants = (await h.as(manager).get('/api/v1/roles/SOCIETY_MANAGER/permissions').expect(200)).body.data.permissions;
    await h.as(superAdmin).patch('/api/v1/roles/SOCIETY_MANAGER/permissions')
      .send({ permissions: managerGrants.filter(grant => grant.code !== 'residents:read') }).expect(200);
    await h.as(manager).get('/api/v1/residents?societyId=' + green.id).expect(403);
    await h.as(superAdmin).patch('/api/v1/roles/SOCIETY_MANAGER/permissions').send({ permissions: managerGrants }).expect(200);
    await h.as(manager).get('/api/v1/residents?societyId=' + green.id).expect(200);
    assert.equal((await h.as(target).get('/api/v1/roles').expect(200)).body.data.items.length, 10);
  });

  test('avatars accept only real images and stay private', async () => {
    const owner = await h.person('9811100040', 'Photo Owner');
    const stranger = await h.person('9811100041', 'Stranger');
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    await h.as(owner).post('/api/v1/profile/avatar').set('Content-Type', 'image/png').send(Buffer.from('<svg onload=alert(1)>')).expect(415);
    await h.as(owner).post('/api/v1/profile/avatar').set('Content-Type', 'image/svg+xml').send(Buffer.from('<svg/>')).expect(415);
    await h.as(owner).post('/api/v1/profile/avatar').set('Content-Type', 'image/png').send(Buffer.alloc(600 * 1024, 1)).expect(413);
    const profile = (await h.as(owner).post('/api/v1/profile/avatar').set('Content-Type', 'image/png').send(png).expect(200)).body.data;
    assert.match(profile.avatar, /^\/api\/v1\/avatars\/[a-f0-9]{24}\?v=[a-f0-9]{12}$/);
    const image = await h.as(owner).get('/api/v1/avatars/' + owner.user.id).expect(200);
    assert.equal(image.headers['content-type'], 'image/png');
    await h.as(stranger).get('/api/v1/avatars/' + owner.user.id).expect(404);
    await h.as(owner).delete('/api/v1/profile/avatar').expect(200);
    await h.as(owner).get('/api/v1/avatars/' + owner.user.id).expect(404);
  });
});
