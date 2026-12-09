const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { describe, test, before, after } = require('node:test');
const { User } = require('../dist/auth/models.js');
const { SocietyMembership, Notification, Visitor } = require('../dist/resident/models.js');
const { AdminGrant, VisitorPass, VisitorInvitation } = require('../dist/platform/models.js');
const { enabled, startHarness } = require('./support.cjs');

const iso = offsetMs => new Date(Date.now() + offsetMs).toISOString();
const HOUR = 3_600_000;

describe('Phase 3: visitors, QR passes, gates, guards and dashboards', { skip: !enabled, timeout: 180000 }, () => {
  let h, admin, otherAdmin, resident, neighbour, guard, idleGuard, otherGuard, green, silver, flat101, flat102, mainGate, guardRow;

  const member = (account, societyId, flatId) => SocietyMembership.create({ userId: account.user.id, societyId, flatId, residentType: 'OWNER',
    role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });

  before(async () => {
    h = await startHarness();
    const root = await h.person('9822200001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    green = (await h.as(root).post('/api/v1/societies').send({ name: 'Green Valley', societyCode: 'GV-03', city: 'Ahmedabad', state: 'Gujarat' }).expect(201)).body.data;
    silver = (await h.as(root).post('/api/v1/societies').send({ name: 'Silver Lake', societyCode: 'SL-03', city: 'Surat', state: 'Gujarat' }).expect(201)).body.data;
    admin = await h.person('9822200002', 'Green Admin');
    otherAdmin = await h.person('9822200003', 'Silver Admin');
    await AdminGrant.create([{ userId: admin.user.id, societyId: green.id, role: 'SOCIETY_ADMIN' }, { userId: otherAdmin.user.id, societyId: silver.id, role: 'SOCIETY_ADMIN' }]);
    const wing = (await h.as(admin).post('/api/v1/blocks').send({ societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 3 }).expect(201)).body.data;
    flat101 = (await h.as(admin).post('/api/v1/flats').send({ blockId: wing.id, flatNumber: '101', floorNumber: 1 }).expect(201)).body.data;
    flat102 = (await h.as(admin).post('/api/v1/flats').send({ blockId: wing.id, flatNumber: '102', floorNumber: 1 }).expect(201)).body.data;
    resident = await h.person('9822200010', 'Asha Mehta');
    neighbour = await h.person('9822200011', 'Ravi Shah');
    await member(resident, green.id, flat101.id);
    await member(neighbour, green.id, flat102.id);

    // Gates and guards are provisioned by the society admin; guards then sign in with their own OTP.
    mainGate = (await h.as(admin).post('/api/v1/gates').send({ societyId: green.id, name: 'Main Gate', direction: 'BOTH' }).expect(201)).body.data;
    guardRow = (await h.as(admin).post('/api/v1/guards').send({ societyId: green.id, mobileNumber: '+919822200020', fullName: 'Kiran Guard' }).expect(201)).body.data;
    await h.as(admin).post('/api/v1/guards/' + guardRow.id + '/assign-gate').send({ gateId: mainGate.id, startsAt: iso(-HOUR), endsAt: iso(7 * HOUR) }).expect(201);
    await h.as(admin).post('/api/v1/guards').send({ societyId: green.id, mobileNumber: '+919822200021', fullName: 'Idle Guard' }).expect(201);
    const silverGate = (await h.as(otherAdmin).post('/api/v1/gates').send({ societyId: silver.id, name: 'Silver Gate' }).expect(201)).body.data;
    const silverGuard = (await h.as(otherAdmin).post('/api/v1/guards').send({ societyId: silver.id, mobileNumber: '+919822200022' }).expect(201)).body.data;
    await h.as(otherAdmin).post('/api/v1/guards/' + silverGuard.id + '/assign-gate').send({ gateId: silverGate.id, startsAt: iso(-HOUR), endsAt: iso(HOUR) }).expect(201);
    guard = await h.login('9822200020');
    idleGuard = await h.login('9822200021');
    otherGuard = await h.login('9822200022');
  });
  after(() => h?.close());

  test('app config and version are public and carry no secrets', async () => {
    const config = (await h.api.get('/api/v1/app/config').expect(200)).body.data;
    assert.equal(config.appName, 'MyEgate');
    assert.equal(config.auth.method, 'MOBILE_OTP');
    assert.ok(!JSON.stringify(config).match(/secret|password|hmac/i));
    const version = (await h.api.get('/api/v1/app/version?current=0.9.0').expect(200)).body.data;
    assert.equal(version.updateRequired, true);
    assert.equal((await h.api.get('/api/v1/app/version?current=1.0.0').expect(200)).body.data.updateRequired, false);
    await h.api.get('/api/v1/app/version?current=latest').expect(400);
    await h.api.get('/api/v1/app/bootstrap').expect(401);
  });

  test('gate and guard administration is scoped and rejects overlaps', async () => {
    await h.as(otherAdmin).post('/api/v1/gates').send({ societyId: green.id, name: 'Back Gate' }).expect(403);
    await h.as(admin).post('/api/v1/gates').send({ societyId: green.id, name: 'Main Gate' }).expect(409);
    await h.as(resident).post('/api/v1/gates').send({ societyId: green.id, name: 'Side Gate' }).expect(403);
    await h.as(admin).post('/api/v1/guards').send({ societyId: green.id, mobileNumber: '+919822200020' }).expect(409);
    await h.as(admin).post('/api/v1/guards/' + guardRow.id + '/assign-gate').send({ gateId: mainGate.id, startsAt: iso(2 * HOUR), endsAt: iso(3 * HOUR) }).expect(409);
    await h.as(admin).post('/api/v1/guards/' + guardRow.id + '/assign-gate').send({ gateId: mainGate.id, startsAt: iso(8 * HOUR), endsAt: iso(40 * HOUR) }).expect(409);
    await h.as(otherAdmin).post('/api/v1/guards/' + guardRow.id + '/assign-gate').send({ gateId: mainGate.id, startsAt: iso(8 * HOUR), endsAt: iso(9 * HOUR) }).expect(403);
    const guards = (await h.as(admin).get('/api/v1/guards?societyId=' + green.id).expect(200)).body.data.items;
    const kiran = guards.find(row => row.id === guardRow.id);
    assert.equal(kiran.verified, true);
    assert.equal(kiran.shift.onDuty, true);
    assert.equal((await h.as(guard).get('/api/v1/gates?societyId=' + green.id).expect(200)).body.data.items.length, 1);
    await h.as(otherAdmin).get('/api/v1/gates?societyId=' + green.id).expect(403);
  });

  test('bootstrap reports roles, modules and guard assignment', async () => {
    const boot = (await h.as(resident).get('/api/v1/app/bootstrap').expect(200)).body.data;
    assert.equal(boot.nextAction, 'DASHBOARD');
    assert.equal(boot.activeSociety.id, green.id);
    assert.ok(boot.roles.includes('RESIDENT_OWNER'));
    assert.ok(boot.permissions.some(row => row.code === 'visitors:approve'));
    assert.ok(boot.enabledModules.includes('visitors'));
    const guardBoot = (await h.as(guard).get('/api/v1/app/bootstrap').expect(200)).body.data;
    assert.equal(guardBoot.guardAssignments.length, 1);
    assert.equal(guardBoot.activeGuardAssignment.gateId, mainGate.id);
  });

  test('walk-in visitor: request, approve, check in, duplicate check in, check out', async () => {
    const submissionId = randomUUID();
    const entry = { submissionId, flatId: flat101.id, name: 'Courier Raj', mobileNumber: '9876500001', purpose: 'Parcel', category: 'Delivery' };
    const created = (await h.as(guard).post('/api/v1/visitors/entry-request').send(entry).expect(201)).body.data;
    assert.equal(created.status, 'PENDING');
    assert.equal(created.mobileNumber, '+919876500001');
    // Retrying the same submission returns the same visit; a new submission for the same person is a duplicate entry.
    const retry = (await h.as(guard).post('/api/v1/visitors/entry-request').send(entry).expect(201)).body.data;
    assert.equal(retry.id, created.id);
    assert.equal(retry.duplicate, true);
    const again = await h.as(guard).post('/api/v1/visitors/entry-request').send({ ...entry, submissionId: randomUUID() }).expect(409);
    assert.equal(again.body.error.code, 'DUPLICATE_ENTRY');

    // Unassigned guards, residents and other societies cannot touch the gate.
    assert.equal((await h.as(idleGuard).post('/api/v1/visitors/entry-request').send({ ...entry, submissionId: randomUUID() }).expect(403)).body.error.code, 'GUARD_ASSIGNMENT_REQUIRED');
    await h.as(resident).post('/api/v1/visitors/entry-request').send({ ...entry, submissionId: randomUUID() }).expect(403);
    await h.as(otherGuard).post('/api/v1/visitors/entry-request').send({ ...entry, submissionId: randomUUID() }).expect(404);

    assert.ok(await Notification.exists({ userId: resident.user.id, type: 'VISITOR_REQUESTED' }));
    const pending = (await h.as(resident).get('/api/v1/visitors/pending').expect(200)).body.data.items;
    assert.deepEqual(pending.map(row => row.id), [created.id]);
    assert.equal((await h.as(neighbour).get('/api/v1/visitors/pending').expect(200)).body.data.items.length, 0);

    await h.as(guard).post('/api/v1/visitors/' + created.id + '/check-in').expect(409);
    await h.as(neighbour).post('/api/v1/visitors/' + created.id + '/approve').expect(404);
    await h.as(admin).post('/api/v1/visitors/' + created.id + '/approve').expect(403);
    await h.as(guard).post('/api/v1/visitors/' + created.id + '/approve').expect(403);
    assert.equal((await h.as(resident).post('/api/v1/visitors/' + created.id + '/approve').expect(200)).body.data.status, 'APPROVED');
    await h.as(resident).post('/api/v1/visitors/' + created.id + '/reject').send({ reason: 'Changed mind' }).expect(409);

    await h.as(otherGuard).post('/api/v1/visitors/' + created.id + '/check-in').expect(404);
    const inside = (await h.as(guard).post('/api/v1/visitors/' + created.id + '/check-in').expect(200)).body.data;
    assert.equal(inside.status, 'CHECKED_IN');
    assert.equal((await h.as(guard).post('/api/v1/visitors/' + created.id + '/check-in').expect(409)).body.error.code, 'ALREADY_CHECKED_IN');
    assert.equal((await h.as(guard).post('/api/v1/visitors/' + created.id + '/check-out').expect(200)).body.data.status, 'CHECKED_OUT');
    assert.equal((await h.as(guard).post('/api/v1/visitors/' + created.id + '/check-out').expect(409)).body.error.code, 'ALREADY_CHECKED_OUT');

    const detail = (await h.as(resident).get('/api/v1/visitors/' + created.id).expect(200)).body.data;
    assert.equal(detail.flat, 'A-101');
    await h.as(neighbour).get('/api/v1/visitors/' + created.id).expect(404);
    await h.as(otherAdmin).get('/api/v1/visitors/' + created.id).expect(404);
    const history = (await h.as(resident).get('/api/v1/visitors/history?status=CHECKED_OUT').expect(200)).body.data.items;
    assert.deepEqual(history.map(row => row.id), [created.id]);
    const staffHistory = (await h.as(admin).get('/api/v1/visitors/history?societyId=' + green.id).expect(200)).body.data.items;
    assert.ok(staffHistory.some(row => row.id === created.id));
    await h.as(otherAdmin).get('/api/v1/visitors/history?societyId=' + green.id).expect(403);
  });

  test('rejected and expired approvals cannot be checked in', async () => {
    const rejected = (await h.as(guard).post('/api/v1/visitors/entry-request')
      .send({ submissionId: randomUUID(), flatId: flat101.id, name: 'Unknown Seller', purpose: 'Sales' }).expect(201)).body.data;
    await h.as(resident).post('/api/v1/visitors/' + rejected.id + '/reject').send({ reason: 'Not expected' }).expect(200);
    assert.equal((await h.as(guard).post('/api/v1/visitors/' + rejected.id + '/check-in').expect(409)).body.error.code, 'NOT_APPROVED');

    const late = (await h.as(guard).post('/api/v1/visitors/entry-request')
      .send({ submissionId: randomUUID(), flatId: flat102.id, name: 'Late Guest', purpose: 'Visit' }).expect(201)).body.data;
    await Visitor.updateOne({ _id: late.id }, { $set: { approvalExpiresAt: new Date(Date.now() - 1000) } });
    await h.as(neighbour).post('/api/v1/visitors/' + late.id + '/approve').expect(409);
    assert.equal((await h.as(neighbour).get('/api/v1/visitors/' + late.id).expect(200)).body.data.status, 'EXPIRED');
    const expired = (await h.as(neighbour).get('/api/v1/visitors/history?status=EXPIRED').expect(200)).body.data.items;
    assert.deepEqual(expired.map(row => row.id), [late.id]);
  });

  test('invitation and QR pass: issue, verify, redeem once, replay refused', async () => {
    await h.as(guard).post('/api/v1/visitors/invitations').send({ guestName: 'X', validUntil: iso(HOUR) }).expect(403);
    await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: 'Too Long', validUntil: iso(30 * HOUR) }).expect(409);
    await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: 'Meera', validUntil: iso(HOUR), flatId: flat102.id }).expect(400);
    const invitation = (await h.as(resident).post('/api/v1/visitors/invitations')
      .send({ guestName: 'Meera Iyer', guestMobile: '9876500002', guestCount: 2, purpose: 'Dinner', validUntil: iso(4 * HOUR) }).expect(201)).body.data;
    assert.equal(invitation.status, 'INVITED');
    assert.equal(invitation.flat, 'A-101');
    await h.as(neighbour).get('/api/v1/visitors/invitations/' + invitation.id).expect(404);
    const edited = (await h.as(resident).patch('/api/v1/visitors/invitations/' + invitation.id).send({ guestCount: 3 }).expect(200)).body.data;
    assert.equal(edited.guestCount, 3);
    assert.deepEqual((await h.as(resident).get('/api/v1/visitors/invitations').expect(200)).body.data.items.map(row => row.id), [invitation.id]);

    const first = (await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(201)).body.data;
    const pass = (await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(201)).body.data;
    assert.notEqual(pass.token, first.token);
    // The QR holds only an opaque random token: no name, number or flat.
    assert.equal(pass.qrData, pass.token);
    assert.match(pass.token, /^[A-Za-z0-9_-]{43}$/);
    const stored = await VisitorPass.findById(pass.passId).select('+tokenDigest').lean();
    assert.notEqual(stored.tokenDigest, pass.token);
    assert.equal((await h.as(resident).get('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(200)).body.data.token, pass.token);

    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: first.token }).expect(409)).body.error.code, 'PASS_REVOKED');
    await h.as(resident).post('/api/v1/visitors/pass/verify').send({ token: pass.token }).expect(403);
    assert.equal((await h.as(otherGuard).post('/api/v1/visitors/pass/verify').send({ token: pass.token }).expect(404)).body.error.code, 'PASS_INVALID');
    const verified = (await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: pass.token }).expect(200)).body.data;
    assert.equal(verified.guestName, 'Meera Iyer');
    assert.equal(verified.invitedBy, 'Asha M.');
    assert.equal(verified.usesRemaining, 1);

    const clientRequestId = randomUUID();
    const redeemed = (await h.as(guard).post('/api/v1/visitors/pass/redeem').send({ token: pass.token, clientRequestId }).expect(200)).body.data;
    assert.equal(redeemed.visitor.status, 'CHECKED_IN');
    assert.equal(redeemed.visitor.visitorCount, 3);
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/redeem').send({ token: pass.token, clientRequestId }).expect(200)).body.data.duplicate, true);
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/redeem').send({ token: pass.token, clientRequestId: randomUUID() }).expect(409)).body.error.code, 'PASS_ALREADY_USED');
    assert.equal((await h.as(resident).get('/api/v1/visitors/invitations/' + invitation.id).expect(200)).body.data.status, 'USED');
    await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(409);
  });

  test('guest photo: resident adds it, guard of the society sees it with the pass, cancel deletes it', async () => {
    const { VisitorInvitationPhoto } = require('../dist/platform/models.js');
    // Smallest valid PNG (1x1) and JPEG headers are enough for content sniffing; the body is never decoded.
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
    const invitation = (await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: 'Nisha Rao', validUntil: iso(2 * HOUR) }).expect(201)).body.data;
    const upload = (account, body, type = 'image/png') => h.api.post('/api/v1/visitors/invitations/' + invitation.id + '/photo')
      .set('Authorization', 'Bearer ' + account.accessToken).set('Content-Type', type).send(body);

    assert.equal((await upload(resident, Buffer.from('not an image at all'))).status, 415);
    assert.equal((await upload(resident, png, 'text/plain')).status, 415);
    await upload(neighbour, png).expect(404);
    const added = (await upload(resident, png).expect(201)).body.data;
    assert.equal(added.hasPhoto, true);
    const stored = await VisitorInvitationPhoto.findOne({ invitationId: invitation.id }).lean();
    assert.ok(stored.deleteAfter > new Date(Date.now() + 2 * HOUR), 'kept until a week after the invitation ends');

    const own = await h.as(resident).get('/api/v1/visitors/invitations/' + invitation.id + '/photo').expect(200);
    assert.equal(own.headers['content-type'], 'image/png');
    assert.equal(own.headers['cache-control'], 'private, no-store');
    await h.as(neighbour).get('/api/v1/visitors/invitations/' + invitation.id + '/photo').expect(404);

    const pass = (await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(201)).body.data;
    const verified = (await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: pass.token }).expect(200)).body.data;
    assert.equal(verified.photoUrl, '/api/v1/visitors/pass/' + pass.passId + '/photo');
    assert.equal((await h.as(guard).get(verified.photoUrl).expect(200)).headers['content-type'], 'image/png');
    await h.as(otherGuard).get(verified.photoUrl).expect(404);
    await h.as(resident).get(verified.photoUrl).expect(403);

    // Without a photo the summary says so; removing and cancelling delete it.
    // Another flat cannot remove it; the owner's removal deletes only the photo, never the invitation, its pass or its status.
    await h.as(neighbour).delete('/api/v1/visitors/invitations/' + invitation.id + '/photo').expect(404);
    assert.equal(await VisitorInvitationPhoto.countDocuments({ invitationId: invitation.id }), 1);
    const before = (await h.as(resident).get('/api/v1/resident/visitors/invitations/' + invitation.id).expect(200)).body.data;
    assert.equal(before.photoUrl, '/api/v1/visitors/invitations/' + invitation.id + '/photo');
    const removed = (await h.as(resident).delete('/api/v1/visitors/invitations/' + invitation.id + '/photo').expect(200)).body.data;
    assert.deepEqual(removed, { invitationId: invitation.id, hasPhoto: false });
    await h.as(resident).get('/api/v1/visitors/invitations/' + invitation.id + '/photo').expect(404);
    const after = (await h.as(resident).get('/api/v1/resident/visitors/invitations/' + invitation.id).expect(200)).body.data;
    assert.equal(after.photoUrl, null);
    assert.equal(after.status, before.status);
    assert.equal(after.canCancel, before.canCancel);
    assert.equal(after.visits.length, before.visits.length);
    await h.as(resident).delete('/api/v1/visitors/invitations/' + invitation.id + '/photo').expect(200);
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: pass.token }).expect(200)).body.data.photoUrl, null);
    await upload(resident, png).expect(201);
    await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/cancel').expect(200);
    assert.equal(await VisitorInvitationPhoto.countDocuments({ invitationId: invitation.id }), 0);
    assert.equal((await upload(resident, png)).status, 409);
  });

  test('concurrent redemption admits the visitor exactly once', async () => {
    const invitation = (await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: 'Race Guest', validUntil: iso(HOUR) }).expect(201)).body.data;
    const pass = (await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(201)).body.data;
    const attempts = await Promise.all(Array.from({ length: 5 }, () => h.as(guard).post('/api/v1/visitors/pass/redeem').send({ token: pass.token, clientRequestId: randomUUID() })));
    assert.equal(attempts.filter(res => res.status === 200).length, 1);
    assert.ok(attempts.every(res => res.status === 200 || res.status === 409));
    assert.equal(await Visitor.countDocuments({ invitationId: invitation.id }), 1);
  });

  test('expired, revoked and cancelled passes are refused', async () => {
    const make = async name => {
      const invitation = (await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: name, validUntil: iso(HOUR) }).expect(201)).body.data;
      return { invitation, pass: (await h.as(resident).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(201)).body.data };
    };
    const expired = await make('Expired Guest');
    await VisitorPass.updateOne({ _id: expired.pass.passId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/redeem').send({ token: expired.pass.token, clientRequestId: randomUUID() }).expect(409)).body.error.code, 'PASS_EXPIRED');

    const revoked = await make('Revoked Guest');
    await h.as(resident).post('/api/v1/visitors/invitations/' + revoked.invitation.id + '/revoke-pass').expect(200);
    await h.as(resident).post('/api/v1/visitors/invitations/' + revoked.invitation.id + '/revoke-pass').expect(404);
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: revoked.pass.token }).expect(409)).body.error.code, 'PASS_REVOKED');
    assert.equal((await h.as(resident).get('/api/v1/visitors/invitations/' + revoked.invitation.id).expect(200)).body.data.status, 'INVITED');

    const cancelled = await make('Cancelled Guest');
    assert.equal((await h.as(resident).post('/api/v1/visitors/invitations/' + cancelled.invitation.id + '/cancel').expect(200)).body.data.status, 'CANCELLED');
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/redeem').send({ token: cancelled.pass.token, clientRequestId: randomUUID() }).expect(409)).body.error.code, 'PASS_REVOKED');

    const notYet = await h.as(resident).post('/api/v1/visitors/invitations').send({ guestName: 'Tomorrow', validFrom: iso(20 * HOUR), validUntil: iso(22 * HOUR) }).expect(201);
    const later = (await h.as(resident).post('/api/v1/visitors/invitations/' + notYet.body.data.id + '/pass').expect(201)).body.data;
    assert.equal((await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: later.token }).expect(409)).body.error.code, 'PASS_NOT_YET_VALID');
    await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: 'A'.repeat(43) }).expect(404);
  });

  test('a pass stops working when the inviting resident leaves the flat', async () => {
    const invitation = (await h.as(neighbour).post('/api/v1/visitors/invitations').send({ guestName: 'Orphan Guest', validUntil: iso(HOUR) }).expect(201)).body.data;
    const pass = (await h.as(neighbour).post('/api/v1/visitors/invitations/' + invitation.id + '/pass').expect(201)).body.data;
    await SocietyMembership.updateOne({ userId: neighbour.user.id }, { $set: { status: 'INACTIVE' } });
    try {
      assert.equal((await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: pass.token }).expect(403)).body.error.code, 'PASS_RESIDENT_UNAUTHORIZED');
    } finally {
      await SocietyMembership.updateOne({ userId: neighbour.user.id }, { $set: { status: 'APPROVED' } });
    }
  });

  test('security dashboard, expected visitors, pending approvals and entry logs', async () => {
    await h.as(guard).post('/api/v1/visitors/entry-request').send({ submissionId: randomUUID(), flatId: flat102.id, name: 'Plumber Sunil', purpose: 'Repair', visitorType: 'SERVICE_PROVIDER' }).expect(201);
    const board = (await h.as(guard).get('/api/v1/security/dashboard').expect(200)).body.data;
    assert.equal(board.societyId, green.id);
    assert.equal(board.assignment.gateId, mainGate.id);
    assert.ok(board.counts.pendingApprovals >= 1);
    assert.ok(board.counts.enteredToday >= 3);
    assert.ok(board.counts.expectedToday >= 1);
    assert.equal((await h.as(admin).get('/api/v1/security/dashboard?societyId=' + green.id).expect(200)).body.data.counts.pendingApprovals, board.counts.pendingApprovals);
    await h.as(otherAdmin).get('/api/v1/security/dashboard?societyId=' + green.id).expect(403);
    await h.as(resident).get('/api/v1/security/dashboard?societyId=' + green.id).expect(403);
    await h.as(idleGuard).get('/api/v1/security/dashboard').expect(403);

    const expected = (await h.as(guard).get('/api/v1/security/expected-visitors').expect(200)).body.data.items;
    assert.ok(expected.length >= 1);
    for (const row of expected) assert.ok(row.guestMobile === null || row.guestMobile.includes('*'));
    const pending = (await h.as(guard).get('/api/v1/security/pending-approvals').expect(200)).body.data.items;
    assert.ok(pending.some(row => row.name === 'Plumber Sunil' && row.visitorType === 'SERVICE_PROVIDER'));

    const logs = (await h.as(guard).get('/api/v1/security/entry-logs?limit=2').expect(200)).body.data;
    assert.equal(logs.items.length, 2);
    assert.ok(logs.nextCursor);
    const insideNow = (await h.as(admin).get('/api/v1/security/entry-logs?societyId=' + green.id + '&inside=true').expect(200)).body.data.items;
    assert.ok(insideNow.every(row => row.status === 'CHECKED_IN'));
  });

  test('resident dashboard, recent activity and pending actions', async () => {
    const waiting = (await h.as(guard).post('/api/v1/visitors/entry-request').send({ submissionId: randomUUID(), flatId: flat101.id, name: 'Cousin Neel', purpose: 'Family visit' }).expect(201)).body.data;
    const dashboard = (await h.as(resident).get('/api/v1/dashboard/resident').expect(200)).body.data;
    assert.equal(dashboard.nextAction, 'DASHBOARD');
    assert.equal(dashboard.flat.formattedNumber, 'A-101');
    assert.ok(dashboard.counts.pendingVisitorCount >= 1);
    assert.ok(dashboard.pendingVisitors.some(row => row.id === waiting.id));
    assert.ok(Array.isArray(dashboard.expectedVisitors));
    assert.ok(Array.isArray(dashboard.latestNotices));
    assert.ok(dashboard.recentActivity.length >= 1);
    assert.ok(dashboard.pendingVisitors.every(row => row.flatId === flat101.id));

    const activity = (await h.as(resident).get('/api/v1/dashboard/recent-activity?limit=2').expect(200)).body.data;
    assert.equal(activity.items.length, 2);
    const older = (await h.as(resident).get('/api/v1/dashboard/recent-activity?limit=2&before=' + encodeURIComponent(activity.nextCursor)).expect(200)).body.data;
    assert.ok(older.items.every(row => row.at < activity.nextCursor));
    const actions = (await h.as(resident).get('/api/v1/dashboard/pending-actions').expect(200)).body.data;
    assert.ok(actions.items.some(row => row.type === 'VISITOR_APPROVAL' && row.id === waiting.id));

    const fresh = await h.person('9822200030', 'Not Yet Member');
    assert.equal((await h.as(fresh).get('/api/v1/dashboard/resident').expect(200)).body.data.nextAction, 'SELECT_SOCIETY');
    assert.deepEqual((await h.as(fresh).get('/api/v1/dashboard/pending-actions').expect(200)).body.data.items, []);
  });

  test('deactivating a guard removes gate access at once', async () => {
    await h.as(admin).patch('/api/v1/guards/' + guardRow.id).send({ status: 'INACTIVE' }).expect(200);
    await h.as(guard).get('/api/v1/security/dashboard').expect(403);
    await h.as(guard).post('/api/v1/visitors/pass/verify').send({ token: 'B'.repeat(43) }).expect(403);
    assert.equal(await VisitorInvitation.countDocuments({ societyId: silver.id }), 0);
  });
});
