const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { randomUUID } = require('node:crypto');
const { enabled, startHarness } = require('./support.cjs');
const zoned = require('../dist/core/zoned.js');
const billing = require('../dist/billing/service.js');
const events = require('../dist/events/service.js');
const amenities = require('../dist/amenities/service.js');

/*
 * Maintenance billing, events and amenities. Residents go through the Resident API; administrator steps call the shared
 * services the Admin API uses. Fictional data only; the integration part needs TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Billing periods and amounts', () => {
  const plan = (frequency, billingStart) => ({ frequency, billingStart });
  test('monthly, quarterly and yearly periods', () => {
    assert.deepEqual(billing.periodOf(plan('MONTHLY', '2026-01-01'), '2026-03-31'), { start: '2026-03-01', end: '2026-03-31' });
    assert.deepEqual(billing.periodOf(plan('MONTHLY', '2026-01-15'), '2026-03-14'), { start: '2026-02-15', end: '2026-03-14' });
    assert.deepEqual(billing.periodOf(plan('QUARTERLY', '2026-01-01'), '2026-06-30'), { start: '2026-04-01', end: '2026-06-30' });
    assert.deepEqual(billing.periodOf(plan('QUARTERLY', '2025-11-01'), '2026-02-01'), { start: '2026-02-01', end: '2026-04-30' });
    assert.deepEqual(billing.periodOf(plan('YEARLY', '2025-04-01'), '2026-03-31'), { start: '2025-04-01', end: '2026-03-31' });
    assert.deepEqual(billing.periodOf(plan('YEARLY', '2025-04-01'), '2026-04-01'), { start: '2026-04-01', end: '2027-03-31' });
    assert.equal(billing.periodOf(plan('MONTHLY', '2026-05-01'), '2026-04-30'), null);
    assert.equal(billing.periodsUntil(plan('QUARTERLY', '2026-01-01'), '2026-12-07').length, 4);
    assert.equal(billing.periodLabel('2026-10-01', 'QUARTERLY'), 'Oct – Dec 2026');
    assert.equal(billing.periodLabel('2026-10-01', 'MONTHLY'), 'Oct 2026');
    assert.equal(billing.periodLabel('2026-04-01', 'YEARLY'), 'Apr 2026 – Mar 2027');
  });
  test('the late fee is added once and only when the amount was not received in time', () => {
    const row = { amountMinor: 1000, lateFeeMinor: 100, lateAfter: '2026-01-10', dueDate: '2026-01-05', status: 'ISSUED', payments: [] };
    const pay = (amountMinor, receivedOn, extra) => ({ amountMinor, receivedOn, ...extra });
    assert.deepEqual(billing.amountsOf(row, '2026-01-10'), { lateFeeMinor: 0, totalMinor: 1000, paidMinor: 0, pendingMinor: 1000, status: 'OVERDUE' });
    assert.equal(billing.amountsOf(row, '2026-01-11').pendingMinor, 1100);
    assert.equal(billing.amountsOf({ ...row, payments: [pay(1000, '2026-01-10')] }, '2026-02-01').status, 'PAID');
    assert.equal(billing.amountsOf({ ...row, payments: [pay(1000, '2026-01-12')] }, '2026-02-01').pendingMinor, 100);
    assert.equal(billing.amountsOf({ ...row, payments: [pay(400, '2026-01-02')] }, '2026-01-03').status, 'PARTIALLY_PAID');
    assert.equal(billing.amountsOf({ ...row, payments: [pay(1000, '2026-01-02', { reversedAt: new Date() })] }, '2026-01-03').status, 'PENDING');
  });
  test('slots, their keys, tokens and society time', () => {
    assert.deepEqual(amenities.slotTimes({ opensAt: '06:00', closesAt: '08:45', slotMinutes: 60 }), [{ startTime: '06:00', endTime: '07:00' }, { startTime: '07:00', endTime: '08:00' }]);
    assert.equal(amenities.slotKeysFor(new Date(0), new Date(3600e3), 0).length, 4);
    assert.match(events.newToken(), /^EVT(-[A-Z0-9]{4}){3}$/);
    assert.equal(zoned.zonedInstant('2026-12-07', '09:00', 'Asia/Kolkata').toISOString(), '2026-12-07T03:30:00.000Z');
  });
});

describe('Maintenance, events and amenities', { skip: !enabled, timeout: 180000 }, () => {
  let h, M;
  const people = {}, flats = {}, socs = {}, audits = [];
  const admin = (key = 'green') => ({ id: people.admin.user.id, societyId: socs[key], audit: async (...entry) => { audits.push(entry); } });
  const call = (who, method, path, body, status = 200) => {
    const req = h.as(people[who])[method]('/api/v1/resident' + path);
    return (body === undefined ? req : req.send(body)).expect(status).then(res => res.body.data ?? res.body);
  };
  const code = async (who, method, path, body, status = 409) => (await h.as(people[who])[method]('/api/v1/resident' + path).send(body).expect(status)).body.error.code;
  const rejects = (promise, expected) => assert.rejects(promise, error => error.code === expected || assert.fail(error.code + ' ' + error.message));
  const join = async (who, number, name, flat, residentType) => {
    people[who] = await h.person(number, name);
    await M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType, role: residentType === 'OWNER' ? 'RESIDENT_OWNER' : 'RESIDENT_TENANT', status: 'APPROVED', approvedAt: new Date() });
  };
  const today = () => zoned.localDay('Asia/Kolkata');
  const monthStart = () => today().slice(0, 8) + '01';

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/platform/models.js'), ...require('../dist/billing/models.js'), ...require('../dist/events/models.js'), ...require('../dist/amenities/models.js') };
    for (const [key, name] of [['green', 'Fictional Green'], ['silver', 'Fictional Silver'], ['yearly', 'Fictional Yearly']]) {
      const society = await M.Society.create({ name, societyCode: key.toUpperCase() + 'CC', timezone: 'Asia/Kolkata' });
      socs[key] = society.id;
      const block = await M.Block.create({ societyId: society.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 3 });
      for (const number of ['101', '102', '103']) flats[key + number] = await M.Flat.create({ societyId: society.id, blockId: block.id, flatNumber: number, floorNumber: 1 });
    }
    people.admin = await h.person('9811200001', 'Admin');
    await M.AdminGrant.create({ userId: people.admin.user.id, societyId: socs.green, role: 'SOCIETY_ADMIN' });
    await join('a', '9811200010', 'Asha One', flats.green101, 'OWNER');
    await join('a2', '9811200011', 'Amit One', flats.green101, 'TENANT');
    await join('b', '9811200012', 'Bela Two', flats.green102, 'OWNER');
    await join('c', '9811200013', 'Chet Three', flats.green103, 'OWNER');
    await join('silver', '9811200014', 'Sil Ver', flats.silver101, 'OWNER');
    await join('yearly', '9811200015', 'Yea Rly', flats.yearly101, 'OWNER');
    people.stranger = await h.person('9811200016', 'No Flat');
  });
  after(() => h?.close());

  /* ------------------------------------------------------------- maintenance */

  const settings = extra => billing.billingSchemas.settings.parse({ enabled: true, frequency: 'MONTHLY', amountMinor: 200000, charges: [{ name: 'Water', amountMinor: 30000 }], billingStart: monthStart(), dueDays: 31, instructions: 'Pay at the office', lateFeeEnabled: true, lateFeeMinor: 10000, graceDays: 0, appliesTo: 'ALL', version: 0, ...extra });

  test('maintenance: nothing is billed until it is configured; settings are validated', async () => {
    const none = await call('a', 'get', '/maintenance');
    assert.deepEqual([none.enabled, none.applies, none.current, none.plan], [false, false, null, null]);
    for (const wrong of [{ frequency: 'WEEKLY' }, { amountMinor: 0, charges: [] }, { lateFeeMinor: 0 }, { billingStart: '2026-01-31' }, { appliesTo: 'SELECTED' }, { amountMinor: 1.5 }]) assert.throws(() => settings(wrong));
    await rejects(billing.saveSettings(admin(), settings({ overrides: [{ flatId: flats.silver101.id, amountMinor: 1 }] })), 'INVALID_FLAT');
    await rejects(billing.saveSettings(admin(), settings({ billingStart: '2020-01-01' })), 'INVALID_BILLING_START');
  });

  test('maintenance: monthly invoice with charges and a flat amount of its own, one per flat and period, seen only by that flat', async () => {
    const saved = await billing.saveSettings(admin(), settings({ overrides: [{ flatId: flats.green102.id, amountMinor: 150000 }] }));
    assert.deepEqual([saved.version, saved.frequency, saved.saved], [1, 'MONTHLY', true]);
    await rejects(billing.saveSettings(admin(), settings()), 'SETTINGS_CHANGED');
    await Promise.all(Array.from({ length: 5 }, () => call('a', 'get', '/maintenance')));
    const mine = await call('a2', 'get', '/maintenance');
    assert.deepEqual([mine.plan.frequency, mine.plan.amountMinor, mine.current.amountMinor, mine.current.status, mine.current.periodStart, mine.totals.pendingMinor], ['MONTHLY', 230000, 230000, 'PENDING', monthStart(), 230000]);
    assert.deepEqual(mine.current.lines, [{ name: 'Maintenance', amountMinor: 200000 }, { name: 'Water', amountMinor: 30000 }]);
    assert.equal(await M.MaintenanceInvoice.countDocuments({ flatId: flats.green101._id }), 1);
    assert.equal((await call('b', 'get', '/maintenance')).current.amountMinor, 180000);
    await call('b', 'get', '/maintenance/invoices/' + mine.current.id, undefined, 404);
    await call('silver', 'get', '/maintenance/invoices/' + mine.current.id, undefined, 404);
    await call('stranger', 'get', '/maintenance', undefined, 403);
    assert.equal((await call('a', 'get', '/maintenance/invoices?view=CURRENT')).items.length, 1);
    await call('a', 'get', '/maintenance/invoices?flatId=' + flats.green102.id, undefined, 400);
    const list = await billing.adminInvoices(socs.green, { page: 1, limit: 20 });
    assert.deepEqual([list.items.length, list.summary.billedMinor], [3, 230000 * 2 + 180000]);
    assert.deepEqual((await billing.adminInvoices(socs.green, { page: 1, limit: 20, search: 'A-102' })).items.map(row => row.flat), ['A-102']);
    assert.equal(await M.Notification.countDocuments({ userId: people.a.user.id, type: 'MAINTENANCE_BILL' }), 1);
  });

  test('maintenance: only a recorded payment pays an invoice; receipts, double submission, reversal', async () => {
    const { current } = await call('a', 'get', '/maintenance');
    for (const path of ['/pay', '/payments', '']) await call('a', 'post', '/maintenance/invoices/' + current.id + path, { status: 'PAID' }, 404);
    const pay = extra => billing.billingSchemas.payment.parse({ submissionId: randomUUID(), amountMinor: 100000, method: 'UPI', reference: 'UTR1', receivedOn: today(), ...extra });
    assert.throws(() => pay({ reference: undefined }));
    await rejects(billing.recordPayment(admin('silver'), current.id, pay()), 'NOT_FOUND');
    await rejects(billing.recordPayment(admin(), current.id, pay({ amountMinor: 230001 })), 'AMOUNT_TOO_HIGH');
    await rejects(billing.recordPayment(admin(), current.id, pay({ receivedOn: zoned.shiftDay(today(), 1) })), 'INVALID_DATE');
    const first = pay();
    assert.deepEqual((({ status, pendingMinor }) => [status, pendingMinor])(await billing.recordPayment(admin(), current.id, first)), ['PARTIALLY_PAID', 130000]);
    assert.equal((await billing.recordPayment(admin(), current.id, first)).payments.length, 1);
    const both = await Promise.allSettled([1, 2].map(() => billing.recordPayment(admin(), current.id, pay({ amountMinor: 130000 }))));
    assert.deepEqual(both.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    const paid = (await call('a', 'get', '/maintenance/invoices?view=PAID')).items[0];
    assert.deepEqual([paid.status, paid.pendingMinor, paid.payments.length], ['PAID', 0, 2]);
    assert.equal((await call('a', 'get', '/maintenance/invoices?view=PENDING')).items.length, 0);
    const pdf = await h.as(people.a).get('/api/v1/resident/maintenance/invoices/' + current.id + '/receipts/' + paid.payments[0].id).buffer(true).parse((res, done) => { const parts = []; res.on('data', part => parts.push(part)); res.on('end', () => done(null, Buffer.concat(parts))); }).expect(200).expect('content-type', /pdf/);
    assert.ok(pdf.body.toString('latin1').startsWith('%PDF-'));
    await call('b', 'get', '/maintenance/invoices/' + current.id + '/receipts/' + paid.payments[0].id, undefined, 404);
    await rejects(billing.cancelInvoice(admin(), current.id, 'Wrong'), 'INVOICE_HAS_PAYMENTS');
    const undone = await billing.reversePayment(admin(), current.id, paid.payments[1].id, 'Cheque bounced');
    assert.deepEqual([undone.status, undone.pendingMinor, undone.payments[1].reversed], ['PARTIALLY_PAID', 130000, true]);
    await rejects(billing.reversePayment(admin(), current.id, paid.payments[1].id, 'Again'), 'NOT_FOUND');
    await call('a', 'get', '/maintenance/invoices/' + current.id + '/receipts/' + paid.payments[1].id, undefined, 404);
  });

  test('maintenance: changing amount and frequency keeps every existing invoice; a new cycle cannot bill the same days twice', async () => {
    const before = await M.MaintenanceInvoice.find({ societyId: socs.green }).sort({ _id: 1 }).lean();
    await billing.saveSettings(admin(), settings({ version: 1, amountMinor: 999900, charges: [] }));
    await call('a', 'get', '/maintenance');
    await rejects(billing.saveSettings(admin(), settings({ version: 2, frequency: 'QUARTERLY' })), 'PERIOD_ALREADY_BILLED');
    const next = zoned.addMonths(monthStart(), 1);
    const saved = await billing.saveSettings(admin(), settings({ version: 2, frequency: 'QUARTERLY', billingStart: next, amountMinor: 600000 }));
    assert.equal(saved.frequency, 'QUARTERLY');
    const view = await call('a', 'get', '/maintenance');
    assert.deepEqual([view.plan.frequency, view.current.frequency, view.current.amountMinor], ['QUARTERLY', 'MONTHLY', 230000]);
    assert.deepEqual(await M.MaintenanceInvoice.find({ societyId: socs.green }).sort({ _id: 1 }).lean(), before);
    await billing.saveSettings(admin(), settings({ version: 3, enabled: false, frequency: 'QUARTERLY', billingStart: next }));
    assert.equal((await call('a', 'get', '/maintenance')).enabled, false);
    assert.equal((await call('a', 'get', '/maintenance/invoices')).items.length, 1);
    assert.ok(audits.some(entry => entry[0] === 'billing.settings.saved' && entry[3].includes('frequency')));
  });

  test('maintenance: quarterly and yearly cycles, selected flats, earlier periods on request, cancelled invoice', async () => {
    const quarter = zoned.addMonths(monthStart(), -4);
    await billing.saveSettings(admin('silver'), settings({ frequency: 'QUARTERLY', billingStart: quarter, appliesTo: 'SELECTED', flatIds: [flats.silver101.id] }));
    const q = (await call('silver', 'get', '/maintenance')).current;
    assert.deepEqual([q.frequency, q.periodStart, q.periodEnd], ['QUARTERLY', zoned.addMonths(quarter, 3), zoned.shiftDay(zoned.addMonths(quarter, 6), -1)]);
    assert.equal((await billing.issuePeriod(admin('silver'), quarter)).issued, 1);
    assert.equal((await billing.issuePeriod(admin('silver'), quarter)).issued, 0);
    await rejects(billing.issuePeriod(admin('silver'), zoned.addMonths(quarter, 1)), 'INVALID_PERIOD');
    assert.equal(await M.MaintenanceInvoice.countDocuments({ societyId: socs.silver, flatId: { $ne: flats.silver101._id } }), 0);
    const old = (await call('silver', 'get', '/maintenance/invoices?view=PENDING')).items.at(-1);
    assert.deepEqual([old.status, old.lateFeeMinor, old.totalMinor], ['OVERDUE', 10000, 240000]);
    assert.equal((await billing.cancelInvoice(admin('silver'), old.id, 'Flat was vacant')).status, 'CANCELLED');
    assert.equal((await call('silver', 'get', '/maintenance/invoices?view=PENDING')).items.length, 1);
    await billing.saveSettings(admin('yearly'), settings({ frequency: 'YEARLY' }));
    const y = (await call('yearly', 'get', '/maintenance')).current;
    assert.deepEqual([y.frequency, y.periodEnd], ['YEARLY', zoned.shiftDay(zoned.addMonths(monthStart(), 12), -1)]);
    await M.Society.updateOne({ _id: socs.yearly }, { $set: { moduleConfig: { billing: false } } });
    await call('yearly', 'get', '/maintenance', undefined, 403);
  });

  /* ------------------------------------------------------------- events */

  const at = hours => new Date(Date.now() + hours * 3600e3).toISOString();
  const draft = async (extra = {}, society) => events.createEvent(admin(society), events.eventSchemas.create.parse({ title: 'Fictional Lunch', eventType: 'LUNCH', startsAt: at(48), endsAt: at(52), rsvpClosesAt: at(24), venue: 'Club house', capacity: 6, maxPerFlat: 4, feeMinor: 5000, ...extra }));
  const published = async (extra, society) => { const row = await draft(extra, society); await events.publishEvent(admin(society), row.id); return row.id; };
  const going = (adults, children = 0, extra = {}) => ({ adults, children, ...extra });

  test('events: drafts are hidden; times are checked; publishing notifies; another society sees nothing', async () => {
    await rejects(draft({ endsAt: at(47) }), 'INVALID_TIME');
    await rejects(draft({ rsvpOpensAt: at(30) }), 'INVALID_TIME');
    await rejects(draft({ maxPerFlat: 7 }), 'INVALID_CAPACITY');
    const row = await draft();
    assert.equal(row.status, 'DRAFT');
    assert.equal((await call('a', 'get', '/events')).items.length, 0);
    await call('a', 'get', '/events/' + row.id, undefined, 404);
    await rejects(events.publishEvent(admin('silver'), row.id), 'NOT_FOUND');
    await events.publishEvent(admin(), row.id);
    assert.deepEqual((await call('a', 'get', '/events')).items.map(item => [item.id, item.canRsvp, item.available]), [[row.id, true, 6]]);
    assert.ok(await M.Notification.exists({ userId: people.b.user.id, type: 'EVENT_PUBLISHED' }));
    await call('silver', 'get', '/events/' + row.id, undefined, 404);
    await call('silver', 'post', '/events/' + row.id + '/rsvp', going(1), 404);
    await events.cancelEvent(admin(), row.id, 'Test over');
  });

  test('events: RSVP limits, total, token, duplicate prevention, update and cancel', async () => {
    const id = await published(), path = '/events/' + id + '/rsvp';
    assert.equal(await code('a', 'post', path, going(3, 2), 400), 'TOO_MANY_PERSONS');
    assert.equal(await code('a', 'post', path, going(1, 0, { guests: 1 }), 400), 'GUESTS_NOT_ALLOWED');
    await call('a', 'post', path, going(0), 400);
    const made = await call('a', 'post', path, going(2, 1), 201);
    assert.deepEqual([made.rsvp.total, made.rsvp.amountMinor, made.rsvp.paymentStatus, made.rsvp.tokenStatus, made.available], [3, 15000, 'DUE', 'ACTIVE', 3]);
    assert.match(made.rsvp.token, /^EVT-/);
    assert.equal(await code('a2', 'post', path, going(1)), 'RSVP_EXISTS'); // the same flat
    assert.equal(await code('b', 'post', path, going(4)), 'EVENT_FULL');
    const smaller = await call('a2', 'patch', path, going(2, 0));
    assert.deepEqual([smaller.rsvp.total, smaller.rsvp.token, smaller.available], [2, made.rsvp.token, 4]);
    await call('b', 'post', path, going(4), 201);
    assert.equal(await code('a', 'patch', path, going(3)), 'EVENT_FULL');
    const gone = await call('b', 'post', path + '/cancel', {});
    assert.deepEqual([gone.rsvp.status, gone.rsvp.tokenStatus, gone.available], ['CANCELLED', 'INVALID', 4]);
    const again = await call('b', 'post', path, going(1), 201);
    assert.notEqual(again.rsvp.token, gone.rsvp.token);
    const view = await events.adminEvent(socs.green, id);
    assert.deepEqual(view.stats, { registeredFlats: 2, attendees: 3, adults: 3, children: 0, guests: 0, available: 3, checkedIn: 0, pendingCheckIn: 3, cancelledRsvps: 1 });
    assert.equal((await events.adminRsvps(socs.green, id, { page: 1, limit: 20, search: 'Bela' })).items.length, 2);
    await rejects(events.adminRsvps(socs.silver, id, { page: 1, limit: 20 }), 'NOT_FOUND');
    await rejects(events.updateEvent(admin(), id, { capacity: 2, maxPerFlat: 2 }), 'CAPACITY_TOO_LOW');
    await rejects(events.updateEvent(admin(), id, { feeMinor: 1 }), 'EVENT_HAS_RSVPS');
    const row = (await events.adminRsvps(socs.green, id, { page: 1, limit: 20, status: 'CONFIRMED', search: 'A-101' })).items[0];
    assert.equal((await events.recordRsvpPayment(admin(), id, row.id, 'CASH-1')).paymentStatus, 'PAID');
    assert.equal(await code('a', 'patch', path, going(1)), 'RSVP_PAID');
    await M.CommunityEvent.updateOne({ _id: id }, { $set: { rsvpClosesAt: new Date(Date.now() - 1000) } });
    for (const [method, tail, body] of [['post', '', going(1)], ['patch', '', going(1)], ['post', '/cancel', {}]]) assert.equal(await code('a', method, path + tail, body), 'RSVP_CLOSED');
  });

  test('events: simultaneous RSVPs never exceed the capacity and a flat registers once', async () => {
    const id = await published({ capacity: 5, maxPerFlat: 4 });
    const tries = await Promise.all(['a', 'a2', 'b', 'c', 'a', 'b'].map(who => h.as(people[who]).post('/api/v1/resident/events/' + id + '/rsvp').send(going(2))));
    const ok = tries.filter(res => res.status === 201).length;
    assert.ok(ok >= 1 && ok <= 2 && tries.every(res => res.status === 201 || res.status === 409));
    const rows = await M.EventRsvp.find({ eventId: id, status: 'CONFIRMED' }).lean();
    assert.deepEqual([rows.length, new Set(rows.map(item => String(item.flatId))).size], [ok, ok]);
    assert.equal((await M.CommunityEvent.findById(id).lean()).reserved, ok * 2);
  });

  test('events: cancelling tells registered residents and invalidates tokens; attendance is marked once', async () => {
    const id = await published({ tokensEnabled: true });
    await call('c', 'post', '/events/' + id + '/rsvp', going(2), 201);
    await rejects(events.adminCheckIn(admin(), id, (await events.adminRsvps(socs.green, id, { page: 1, limit: 5 })).items[0].id), 'EVENT_CLOSED');
    await M.CommunityEvent.updateOne({ _id: id }, { $set: { startsAt: new Date(Date.now() - 1000) } });
    const rsvp = (await events.adminRsvps(socs.green, id, { page: 1, limit: 5 })).items[0];
    assert.equal((await events.adminCheckIn(admin(), id, rsvp.id)).checkedIn, 2);
    await rejects(events.adminCheckIn(admin(), id, rsvp.id), 'ALREADY_CHECKED_IN');
    assert.deepEqual((await call('c', 'get', '/events?phase=ONGOING')).items.map(item => [item.id, item.rsvp.tokenStatus]), [[id, 'USED']]);
    const other = await published();
    await call('c', 'post', '/events/' + other + '/rsvp', going(1), 201);
    await events.cancelEvent(admin(), other, 'Heavy rain');
    const seen = await call('c', 'get', '/events/' + other);
    assert.deepEqual([seen.status, seen.cancelReason, seen.rsvp.status, seen.rsvp.tokenStatus], ['CANCELLED', 'Heavy rain', 'CANCELLED', 'INVALID']);
    assert.ok(await M.Notification.exists({ userId: people.c.user.id, type: 'EVENT_CANCELLED' }));
    assert.equal(await code('c', 'post', '/events/' + other + '/rsvp', going(1)), 'EVENT_CANCELLED');
    await rejects(events.updateEvent(admin(), other, { title: 'New' }), 'EVENT_CLOSED');
    await events.completeEvent(admin(), id);
    assert.ok((await call('c', 'get', '/events?phase=PAST')).items.some(item => item.id === id));
  });

  test('events: records from before RSVPs still work', async () => {
    const old = await M.CommunityEvent.create({ societyId: socs.green, title: 'Older event', startsAt: new Date(Date.now() + 3600e3), status: 'PUBLISHED' });
    assert.deepEqual((({ canRsvp, capacity }) => [canRsvp, capacity])(await call('a', 'get', '/events/' + old.id)), [false, null]);
    assert.equal(await code('a', 'post', '/events/' + old.id + '/rsvp', going(1)), 'RSVP_NOT_OFFERED');
  });

  /* ------------------------------------------------------------- amenities */

  const hall = async (name, extra = {}, society) => amenities.createAmenity(admin(society), amenities.amenitySchemas.create.parse({ name, openDays: [0, 1, 2, 3, 4, 5, 6], opensAt: '08:00', closesAt: '20:00', slotMinutes: 120, maxPersons: 20, feeMinor: 50000, depositMinor: 100000, advanceDays: 10, cancelHours: 24, ...extra }));
  const ahead = (days = 3) => zoned.shiftDay(today(), days);
  const booking = (extra = {}) => ({ date: ahead(), startTime: '10:00', persons: 5, purpose: 'Birthday', acceptTerms: true, ...extra });

  test('amenities: configuration is validated; listing, slots and society isolation', async () => {
    await rejects(hall('Bad', { closesAt: '07:00' }), 'INVALID_TIME');
    assert.throws(() => amenities.amenitySchemas.create.parse({ name: 'x', openDays: [0], opensAt: '08:10', closesAt: '09:00', slotMinutes: 30, maxPersons: 1 }));
    const row = await hall('Party hall');
    await rejects(hall('Party hall'), 'AMENITY_EXISTS');
    await M.Amenity.create({ societyId: socs.green, name: 'Old garden' });
    assert.deepEqual((await call('a', 'get', '/amenities')).items.map(item => [item.name, item.bookable]), [['Old garden', false], ['Party hall', true]]);
    const day = await call('a', 'get', '/amenities/' + row.id + '/slots?date=' + ahead());
    assert.deepEqual(day.slots.map(slot => slot.startTime), ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00']);
    assert.ok(day.slots.every(slot => slot.available));
    assert.match((await call('a', 'get', '/amenities/' + row.id + '/slots?date=' + ahead(11))).message, /10 days/);
    await call('silver', 'get', '/amenities/' + row.id, undefined, 404);
    await call('silver', 'post', '/amenities/' + row.id + '/bookings', booking(), 404);
    await rejects(amenities.updateAmenity(admin('silver'), row.id, { name: 'Mine' }), 'NOT_FOUND');
  });

  test('amenities: request, approval, rejection needs a reason, conflict, resident notifications', async () => {
    const { id } = await hall('Theatre'), path = '/amenities/' + id + '/bookings';
    for (const wrong of [{ acceptTerms: false }, { persons: 0 }, { purpose: '' }, { startTime: '10:07' }]) await call('a', 'post', path, booking(wrong), 400);
    assert.equal(await code('a', 'post', path, booking({ startTime: '09:00' }), 400), 'INVALID_SLOT');
    assert.equal(await code('a', 'post', path, booking({ persons: 21 }), 400), 'TOO_MANY_PERSONS');
    assert.equal(await code('a', 'post', path, booking({ date: ahead(-1) }), 400), 'INVALID_DATE');
    const made = await call('a', 'post', path, booking({ notes: 'Need chairs' }), 201);
    assert.deepEqual([made.status, made.feeMinor, made.depositMinor, made.flat, made.startTime, made.endTime], ['PENDING', 50000, 100000, 'A-101', '10:00', '12:00']);
    assert.ok(await M.Notification.exists({ userId: people.admin.user.id, type: 'AMENITY_BOOKING' }));
    assert.equal(await code('b', 'post', path, booking()), 'SLOT_UNAVAILABLE'); // a pending request already holds it
    assert.equal(await code('a2', 'post', path, booking()), 'ALREADY_BOOKED');
    assert.equal((await call('b', 'get', '/amenities/' + id + '/slots?date=' + ahead())).slots.find(slot => slot.startTime === '10:00').available, false);
    await call('b', 'get', '/amenity-bookings/' + made.id, undefined, 404);
    await rejects(amenities.approveBooking(admin('silver'), made.id), 'NOT_FOUND');
    assert.equal((await amenities.approveBooking(admin(), made.id, 'Collect the key')).status, 'APPROVED');
    await rejects(amenities.approveBooking(admin(), made.id), 'INVALID_STATUS');
    assert.ok(await M.Notification.exists({ userId: people.a.user.id, title: 'Booking approved' }));
    // The resident reads their own notifications of the active society only.
    const inbox = async who => (await h.as(people[who]).get('/api/v1/notifications?limit=5').expect(200)).body.data;
    const mine = await inbox('a');
    assert.deepEqual([mine.items[0].title, mine.items[0].read, mine.items[0].resourceType, mine.items[0].resourceId], ['Booking approved', false, 'AmenityBooking', made.id]);
    assert.ok(!(await inbox('b')).items.some(row => row.resourceId === made.id));
    await h.as(people.a).post('/api/v1/notifications/read').send({ userId: people.b.user.id }).expect(400);
    await h.as(people.a).post('/api/v1/notifications/read').send({}).expect(200);
    assert.ok((await inbox('a')).items.every(row => row.read));
    await h.as(people.a).get('/api/v1/notifications?limit=500').expect(400);
    const second = await call('b', 'post', path, booking({ startTime: '12:00' }), 201);
    assert.throws(() => amenities.amenitySchemas.reason.parse({ reason: '  ' }));
    await amenities.closeBooking(admin(), second.id, 'REJECTED', 'Maintenance work');
    const seen = await call('b', 'get', '/amenity-bookings/' + second.id);
    assert.deepEqual([seen.status, seen.rejectionReason], ['REJECTED', 'Maintenance work']);
    await call('c', 'post', path, booking({ startTime: '12:00' }), 201); // the rejected slot is free again
    assert.deepEqual((await amenities.adminBookings(socs.green, { page: 1, limit: 20, amenityId: id, search: 'Asha' })).items.map(item => [item.resident, item.flat, item.purpose, item.notes]), [['Asha One', 'A-101', 'Birthday', 'Need chairs']]);
    assert.equal((await amenities.adminBookings(socs.silver, { page: 1, limit: 20 })).items.length, 0);
    assert.equal((await amenities.remarkBooking(admin(), made.id, 'Bring ID')).adminRemarks, 'Bring ID');
  });

  test('amenities: two residents can never hold the same slot', async () => {
    const { id } = await hall('Court', { approvalRequired: false });
    const post = who => h.as(people[who]).post('/api/v1/resident/amenities/' + id + '/bookings').send(booking());
    assert.deepEqual((await Promise.all(['a', 'b', 'c', 'a2', 'b', 'c'].map(post))).map(res => res.status).sort(), [201, 409, 409, 409, 409, 409]);
    assert.equal(await M.AmenityBooking.countDocuments({ amenityId: id, status: 'APPROVED' }), 1);
    const shared = await hall('Pool', { approvalRequired: false, bookingsPerSlot: 2 });
    const pool = who => h.as(people[who]).post('/api/v1/resident/amenities/' + shared.id + '/bookings').send(booking());
    assert.deepEqual((await Promise.all(['a', 'b', 'c'].map(pool))).map(res => res.status).sort(), [201, 201, 409]);
    // a longer slot set later still cannot overlap what is booked
    await amenities.updateAmenity(admin(), id, { slotMinutes: 240 });
    assert.equal((await call('c', 'get', '/amenities/' + id + '/slots?date=' + ahead())).slots.find(slot => slot.startTime === '08:00').available, false);
    // a booking from before slot keys blocks its time too
    const old = await hall('Gym', { approvalRequired: false });
    await M.AmenityBooking.create({ societyId: socs.green, userId: people.b.user.id, amenityId: old.id, startsAt: zoned.zonedInstant(ahead(), '10:30', 'Asia/Kolkata'), endsAt: zoned.zonedInstant(ahead(), '11:00', 'Asia/Kolkata'), status: 'APPROVED' });
    assert.equal(await code('a', 'post', '/amenities/' + old.id + '/bookings', booking()), 'SLOT_UNAVAILABLE');
  });

  test('amenities: cancellation policy, booking limit, completed bookings, inactive amenity', async () => {
    const { id } = await hall('Lawn', { approvalRequired: false, maxActivePerFlat: 1 }), path = '/amenities/' + id + '/bookings';
    const made = await call('a', 'post', path, booking(), 201);
    assert.equal(made.canCancel, true);
    assert.equal(await code('a', 'post', path, booking({ startTime: '14:00' })), 'BOOKING_LIMIT');
    assert.equal((await call('a2', 'post', '/amenity-bookings/' + made.id + '/cancel', {})).status, 'CANCELLED');
    assert.equal(await code('a', 'post', '/amenity-bookings/' + made.id + '/cancel', {}), 'INVALID_STATUS');
    const soon = await call('a', 'post', path, booking(), 201);
    await amenities.updateAmenity(admin(), id, { cancelHours: 240 });
    assert.equal(await code('a', 'post', '/amenity-bookings/' + soon.id + '/cancel', {}), 'CANCELLATION_CLOSED');
    assert.equal((await amenities.closeBooking(admin(), soon.id, 'CANCELLED', 'Repairs')).cancelReason, 'Repairs');
    await M.AmenityBooking.updateOne({ _id: soon.id }, { $set: { status: 'APPROVED', startsAt: new Date(Date.now() - 7200e3), endsAt: new Date(Date.now() - 3600e3) } });
    assert.deepEqual((await call('a', 'get', '/amenity-bookings?status=COMPLETED')).items.map(item => item.id), [soon.id]);
    await amenities.updateAmenity(admin(), id, { status: 'INACTIVE' });
    await call('a', 'get', '/amenities/' + id, undefined, 404);
    await call('a', 'post', path, booking(), 404);
  });
});
