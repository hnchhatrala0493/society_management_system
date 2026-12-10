const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');

/*
 * Resident App deliveries, Contact Security and Helpdesk complaints. Fictional data only; needs TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Resident deliveries, security contacts and helpdesk', { skip: !enabled, timeout: 180000 }, () => {
  let h, M, Complaint;
  const people = {}, flats = {}, socs = {}, gates = {};
  const as = who => h.as(people[who]);
  const join = async (who, number, flat) => {
    people[who] = await h.person(number, 'Fictional ' + who);
    await M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType: 'OWNER', role: 'RESIDENT_OWNER',
      status: 'APPROVED', approvedAt: new Date() });
  };

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/platform/models.js') };
    Complaint = require('../dist/helpdesk/complaints.js').Complaint;
    for (const key of ['green', 'silver']) {
      socs[key] = await M.Society.create({ name: 'Fictional ' + key, societyCode: key.toUpperCase() + 'RS', timezone: 'Asia/Kolkata',
        contact: key === 'green' ? { securityMobile: '+919800000001', emergencyMobile: '+919800000002', officeMobile: '+919800000003', officeEmail: 'office@example.com',
          officeOpeningTime: '09:00', officeClosingTime: '18:00' } : {} });
      const block = await M.Block.create({ societyId: socs[key].id, blockName: 'Tower A', blockCode: 'A', totalFloors: 3 });
      for (const number of ['101', '102']) flats[key + number] = await M.Flat.create({ societyId: socs[key].id, blockId: block.id, flatNumber: number, floorNumber: 1 });
      gates[key] = await M.Gate.create({ societyId: socs[key].id, name: 'Main Gate', direction: 'BOTH', status: 'ACTIVE' });
    }
    await join('asha', '9811400010', flats.green101);
    await join('vikram', '9811400011', flats.green101);
    await join('neighbour', '9811400012', flats.green102);
    await join('silver', '9811400013', flats.silver101);
    people.stranger = await h.person('9811400014', 'Fictional stranger');
    people.guard = await h.person('9811400015', 'Fictional guard');
    people.offGuard = await h.person('9811400016', 'Fictional off-duty guard');
  });
  after(() => h?.close());

  test('deliveries: a resident sees the parcels of the active flat only, with gate and collection details', async () => {
    const now = Date.now();
    const parcel = await M.Delivery.collection.insertOne({ societyId: socs.green._id, flatId: flats.green101._id, status: 'PENDING', carrier: 'Fictional Courier',
      deliveryCategory: 'Courier', packageCount: 2, trackingRef: 'TRK-1', gateId: gates.green._id, createdAt: new Date(now - 60_000), updatedAt: new Date(now - 60_000) });
    await M.Delivery.collection.insertOne({ societyId: socs.green._id, flatId: flats.green101._id, status: 'COLLECTED', carrier: 'Fictional Grocer',
      collectedAt: new Date(now), collectedByName: 'Asha', createdAt: new Date(now - 120_000), updatedAt: new Date(now) });
    await M.Delivery.collection.insertOne({ societyId: socs.green._id, flatId: flats.green102._id, status: 'PENDING', carrier: 'Neighbour parcel', createdAt: new Date(), updatedAt: new Date() });
    const all = (await as('asha').get('/api/v1/resident/deliveries').expect(200)).body.data;
    assert.deepEqual(all.items.map(row => row.carrier), ['Fictional Grocer', 'Fictional Courier']);
    assert.equal(all.counts.pending, 1);
    const pending = (await as('asha').get('/api/v1/resident/deliveries?status=PENDING').expect(200)).body.data.items;
    assert.deepEqual(pending.map(row => [row.carrier, row.packageCount, row.gate, row.trackingRef]), [['Fictional Courier', 2, 'Main Gate', 'TRK-1']]);
    assert.equal((await as('asha').get('/api/v1/resident/deliveries?status=COLLECTED').expect(200)).body.data.items[0].collectedBy, 'Asha');
    assert.equal((await as('asha').get('/api/v1/resident/deliveries/' + parcel.insertedId).expect(200)).body.data.status, 'PENDING');
    await as('neighbour').get('/api/v1/resident/deliveries/' + parcel.insertedId).expect(404);
    await as('silver').get('/api/v1/resident/deliveries/' + parcel.insertedId).expect(404);
    assert.equal((await as('stranger').get('/api/v1/resident/deliveries').expect(403)).body.error.code, 'MEMBERSHIP_REQUIRED');
    await as('asha').get('/api/v1/resident/deliveries?status=LOST').expect(400);
    await M.Society.updateOne({ _id: socs.green._id }, { $set: { 'moduleConfig.deliveries': false } });
    assert.equal((await as('asha').get('/api/v1/resident/deliveries').expect(403)).body.error.code, 'MODULE_DISABLED');
    await M.Society.updateOne({ _id: socs.green._id }, { $unset: { 'moduleConfig.deliveries': 1 } });
  });

  test('contact security: contacts and gates of the resident\'s own society; alerts reach the guards on duty only', async () => {
    const contacts = (await as('asha').get('/api/v1/resident/security-contacts').expect(200)).body.data;
    assert.deepEqual(contacts.contacts.map(row => [row.key, row.phone]), [['securityMobile', '+919800000001'], ['emergencyMobile', '+919800000002'], ['officeMobile', '+919800000003']]);
    assert.deepEqual(contacts.officeHours, { opens: '09:00', closes: '18:00' });
    assert.deepEqual(contacts.gates.map(row => [row.name, row.guardsOnDuty]), [['Main Gate', 0]]);
    assert.deepEqual((await as('silver').get('/api/v1/resident/security-contacts').expect(200)).body.data.contacts, []);
    // Nobody on duty: the resident is told to call instead.
    assert.equal((await as('asha').post('/api/v1/resident/security-alerts').send({ kind: 'SUSPICIOUS' }).expect(409)).body.error.code, 'NO_GUARD_ON_DUTY');

    const now = Date.now();
    for (const [who, startsAt, endsAt] of [['guard', now - 3_600_000, now + 3_600_000], ['offGuard', now + 3_600_000, now + 7_200_000]]) {
      const guard = await M.SecurityGuard.create({ societyId: socs.green.id, userId: people[who].user.id, status: 'ACTIVE' });
      await M.GuardShift.create({ societyId: socs.green.id, guardId: guard.id, gateId: gates.green.id, startsAt: new Date(startsAt), endsAt: new Date(endsAt), status: 'SCHEDULED' });
    }
    assert.equal((await as('asha').get('/api/v1/resident/security-contacts').expect(200)).body.data.gates[0].guardsOnDuty, 1);
    const sent = (await as('asha').post('/api/v1/resident/security-alerts').send({ kind: 'SUSPICIOUS', message: 'Someone trying car doors in the basement' }).expect(201)).body.data;
    assert.equal(sent.guardsAlerted, 1);
    const note = await M.Notification.findOne({ userId: people.guard.user.id, type: 'SECURITY_ALERT' }).lean();
    assert.match(note.message, /A-101|101/);
    assert.match(note.message, /basement/);
    assert.equal(note.data.app, 'guard');
    assert.ok(!await M.Notification.exists({ userId: people.offGuard.user.id, type: 'SECURITY_ALERT' }), 'off-duty guards are not alerted');
    assert.ok(await M.AuditLog.exists({ action: 'security.alert_raised', actorId: people.asha.user.id }));
    for (const body of [{ kind: 'FIRE' }, { kind: 'SUSPICIOUS', message: '' }, { kind: 'SUSPICIOUS', societyId: socs.silver.id }]) await as('asha').post('/api/v1/resident/security-alerts').send(body).expect(400);
    // 5 per hour per resident.
    for (let index = 0; index < 4; index++) await as('asha').post('/api/v1/resident/security-alerts').send({ kind: 'ASSISTANCE' }).expect(201);
    await as('asha').post('/api/v1/resident/security-alerts').send({ kind: 'ASSISTANCE' }).expect(429);
  });

  test('helpdesk: raise, list, comment, and the timeline is shared by the residents of the flat', async () => {
    const created = (await as('asha').post('/api/v1/resident/complaints').send({ category: 'Noise', title: 'Loud music after midnight', description: 'Every weekend from flat 304.' }).expect(201)).body.data;
    assert.deepEqual([created.status, created.priority, created.reference, created.flat, created.updates.length], ['OPEN', 'MEDIUM', 'C-00001', created.flat, 1]);
    const second = (await as('vikram').post('/api/v1/resident/complaints').send({ category: 'Lift', title: 'Lift B stuck', description: 'Stops between floors.', priority: 'HIGH' }).expect(201)).body.data;
    assert.equal(second.reference, 'C-00002');
    // Both residents of the flat see both; the neighbour and the other society see none.
    assert.deepEqual((await as('vikram').get('/api/v1/resident/complaints').expect(200)).body.data.items.map(row => [row.title, row.raisedByMe]), [['Lift B stuck', true], ['Loud music after midnight', false]]);
    assert.deepEqual((await as('neighbour').get('/api/v1/resident/complaints').expect(200)).body.data.items, []);
    await as('silver').get('/api/v1/resident/complaints/' + created.id).expect(404);
    const commented = (await as('vikram').post('/api/v1/resident/complaints/' + created.id + '/comments').send({ note: 'Still happening tonight.' }).expect(200)).body.data;
    assert.deepEqual(commented.updates.map(row => [row.side, row.note]), [['RESIDENT', null], ['RESIDENT', 'Still happening tonight.']]);
    assert.ok(await M.AuditLog.exists({ action: 'complaint.raised', resourceId: created.id }));
    for (const body of [{ category: 'Ghosts', title: 'x', description: 'y' }, { category: 'Noise', title: 'two\nlines', description: 'y' }, { category: 'Noise', title: 'x' },
      { category: 'Noise', title: 'x', description: 'y', flatId: flats.silver101.id }, { category: 'Noise', title: 'x', description: 'y', status: 'RESOLVED' }]) {
      await as('asha').post('/api/v1/resident/complaints').send(body).expect(400);
    }
  });

  test('helpdesk: reopen and close only from RESOLVED; closed complaints take no comments', async () => {
    const row = (await as('asha').post('/api/v1/resident/complaints').send({ category: 'Water supply', title: 'Low pressure', description: 'Top floors only.' }).expect(201)).body.data;
    assert.equal((await as('asha').post('/api/v1/resident/complaints/' + row.id + '/close').expect(409)).body.error.code, 'INVALID_STATUS');
    assert.equal((await as('asha').post('/api/v1/resident/complaints/' + row.id + '/reopen').send({ note: 'x' }).expect(409)).body.error.code, 'CANNOT_REOPEN');
    // The office resolves it (Admin Portal); simulated here through the shared helper.
    const { changeComplaint } = require('../dist/helpdesk/complaints.js');
    await changeComplaint({ _id: row.id, societyId: socs.green.id }, ['OPEN'], { actorId: people.guard.user.id, side: 'OFFICE', status: 'RESOLVED', note: 'Pump repaired.' });
    const view = (await as('asha').get('/api/v1/resident/complaints/' + row.id).expect(200)).body.data;
    assert.deepEqual([view.status, view.canReopen, view.canClose, view.updates.at(-1).by], ['RESOLVED', true, true, 'Society office']);
    const reopened = (await as('asha').post('/api/v1/resident/complaints/' + row.id + '/reopen').send({ note: 'Low again this morning.' }).expect(200)).body.data;
    assert.equal(reopened.status, 'OPEN');
    await changeComplaint({ _id: row.id, societyId: socs.green.id }, ['OPEN'], { actorId: people.guard.user.id, side: 'OFFICE', status: 'RESOLVED' });
    const closed = (await as('asha').post('/api/v1/resident/complaints/' + row.id + '/close').expect(200)).body.data;
    assert.deepEqual([closed.status, closed.canComment, closed.canReopen], ['CLOSED', false, false]);
    assert.equal((await as('asha').post('/api/v1/resident/complaints/' + row.id + '/comments').send({ note: 'thanks' }).expect(409)).body.error.code, 'INVALID_STATUS');
    // A resolution older than 7 days cannot be reopened.
    const old = (await as('asha').post('/api/v1/resident/complaints').send({ category: 'Parking', title: 'Blocked slot', description: 'Visitor car in my slot.' }).expect(201)).body.data;
    await Complaint.updateOne({ _id: old.id }, { $set: { status: 'RESOLVED', resolvedAt: new Date(Date.now() - 8 * 86_400_000) } });
    assert.equal((await as('asha').post('/api/v1/resident/complaints/' + old.id + '/reopen').send({ note: 'again' }).expect(409)).body.error.code, 'CANNOT_REOPEN');
    assert.deepEqual((await as('asha').get('/api/v1/resident/complaints?status=CLOSED').expect(200)).body.data.items.map(item => item.id), [row.id]);
  });

  test('account deletion: a request is recorded and audited, can be withdrawn, and deletes nothing', async () => {
    assert.equal((await as('vikram').get('/api/v1/profile/deletion-request').expect(200)).body.data.request, null);
    assert.equal((await as('vikram').post('/api/v1/profile/deletion-request').send({ reason: 'Moving out' }).expect(400)).body.error.code, 'VALIDATION_ERROR');
    const made = (await as('vikram').post('/api/v1/profile/deletion-request').send({ confirm: 'DELETE', reason: 'Moving out' }).expect(201)).body.data.request;
    assert.deepEqual([made.status, made.reason, made.canCancel], ['PENDING', 'Moving out', true]);
    assert.equal((await as('vikram').post('/api/v1/profile/deletion-request').send({ confirm: 'DELETE' }).expect(409)).body.error.code, 'DELETION_ALREADY_REQUESTED');
    // Nothing is erased: the account and the membership stay as they were.
    assert.equal((await as('vikram').get('/api/v1/profile').expect(200)).body.data.fullName, 'Fictional vikram');
    assert.equal(await M.SocietyMembership.countDocuments({ userId: people.vikram.user.id, status: 'APPROVED' }), 1);
    assert.equal(await M.AuditLog.countDocuments({ actorId: people.vikram.user.id, action: 'account.deletion_requested', societyId: socs.green.id }), 1);
    // Another person never sees it.
    assert.equal((await as('asha').get('/api/v1/profile/deletion-request').expect(200)).body.data.request, null);
    assert.equal((await as('asha').post('/api/v1/profile/deletion-request/cancel').expect(404)).body.error.code, 'NOT_FOUND');
    const cancelled = (await as('vikram').post('/api/v1/profile/deletion-request/cancel').expect(200)).body.data.request;
    assert.deepEqual([cancelled.id, cancelled.status, cancelled.canCancel], [made.id, 'CANCELLED', false]);
    assert.equal(await M.AuditLog.countDocuments({ actorId: people.vikram.user.id, action: 'account.deletion_cancelled' }), 1);
  });
});
