const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');
const { categories, categoryBody } = require('../dist/society-settings/config.js');
const { rulesFrom } = require('../dist/society-settings/rules.js');

/* Society Settings through the Resident API. Fictional data only; the integration part needs TEST_MONGODB_URI and TEST_REDIS_URL. */
describe('Settings definitions', () => {
  test('the defaults are valid and unknown or malformed values are refused', () => {
    for (const category of categories.filter(item => !['general', 'maintenance'].includes(item.key))) {
      const values = Object.fromEntries(category.fields.map(field => [field.key, field.default]));
      const check = change => categoryBody(category).safeParse({ revision: 'x'.repeat(24), values: { ...values, ...change } }).success;
      assert.ok(check({}), category.key);
      assert.ok(!check({ societyId: '507f1f77bcf86cd799439011' }), category.key);
      for (const field of category.fields) assert.ok(!check({ [field.key]: { $gt: 1 } }), category.key + '.' + field.key);
      for (const field of category.fields.filter(item => item.type === 'integer')) assert.ok(!check({ [field.key]: field.max + 1 }) && !check({ [field.key]: field.min - 1 }) && !check({ [field.key]: 1.5 }));
    }
    const general = change => categoryBody(categories[0]).safeParse({ revision: 'x'.repeat(24), values: { name: 'A', registrationNumber: '', logo: '', description: '', address: '', country: 'IN', state: '', city: '', postalCode: '', contactEmail: '', contactMobile: '', officePhone: '', ...change } });
    assert.ok(general({}).success);
    assert.equal(general({ contactMobile: '98765 43210' }).data.values.contactMobile, '+919876543210');
    for (const wrong of [{ name: ' ' }, { logo: 'http://example.org/a.png' }, { logo: 'javascript:alert(1)' }, { contactEmail: 'nope' }, { officePhone: '12' }, { name: '<b>' }]) assert.ok(!general(wrong).success, JSON.stringify(wrong));
  });
  test('a society without saved settings keeps the behaviour it had', () => {
    const rules = rulesFrom(null);
    assert.equal(rules.visitors.invitationsEnabled && rules.amenities.bookingEnabled && rules.events.enabled && rules.noticeBoard.enabled && rules.vehicles.registrationEnabled, true);
    assert.deepEqual([rules.visitors.qrValidityHours, rules.amenities.maxAdvanceDays, rules.events.maxPerFlat, rules.noticeBoard.defaultExpiryDays], [null, null, null, null]);
    assert.deepEqual(rulesFrom({ visitors: { maxGuests: 2 } }).visitors.maxGuests, 2);
  });
});

describe('Society settings (Resident App)', { skip: !enabled, timeout: 180000 }, () => {
  let h, M;
  const people = {}, flats = {}, socs = {}, base = '/api/v1/society/settings';
  const read = async (who, status = 200) => (await h.as(people[who]).get(base).expect(status)).body;
  const category = async (who, key) => (await read(who)).data.categories.find(item => item.key === key);
  const put = (who, path, body) => h.as(people[who]).put(base + '/' + path).send(body);
  async function save(who, key, change, status = 200) {
    const row = await category(who, key);
    return (await put(who, row.path, { revision: row.revision, values: { ...row.values, ...change } }).expect(status)).body;
  }
  async function person(who, number, flat, grant) {
    people[who] = await h.person(number, 'Fictional ' + who);
    if (flat) await live(who, flat);
    if (grant) await M.AdminGrant.create({ userId: people[who].user.id, societyId: flat.societyId, role: grant });
  }
  const live = (who, flat) => M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
  const actor = (who = 'admin', key = 'a') => ({ id: people[who].user.id, societyId: socs[key], role: 'SOCIETY_ADMIN', audit: async () => {} });
  const rejects = (promise, code) => assert.rejects(promise, error => error.code === code || assert.fail(error.code + ' ' + error.message));

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/platform/models.js'), ...require('../dist/billing/models.js'), ...require('../dist/events/models.js'), ...require('../dist/amenities/models.js'), ...require('../dist/society-settings/models.js') };
    for (const key of ['a', 'b']) {
      const society = await M.Society.create({ name: 'Fictional ' + key.toUpperCase(), societyCode: 'SET' + key.toUpperCase(), timezone: 'Asia/Kolkata', city: 'Surat', state: 'Gujarat', postalCode: '395001' });
      socs[key] = society.id;
      const block = await M.Block.create({ societyId: society.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 3 });
      for (let n = 101; n < 110; n++) flats[key + n] = await M.Flat.create({ societyId: society.id, blockId: block.id, flatNumber: String(n), floorNumber: 1 });
    }
    await person('admin', '9811300001', flats.a101, 'SOCIETY_ADMIN');
    await person('second', '9811300002', flats.a102, 'SOCIETY_ADMIN');
    await person('adminB', '9811300003', flats.b101, 'SOCIETY_ADMIN');
    await person('secretary', '9811300004', flats.a103, 'COMMITTEE_MEMBER');
    await person('treasurer', '9811300005', flats.a104, 'ACCOUNTANT');
    await person('manager', '9811300006', flats.a105, 'SOCIETY_MANAGER');
    await person('supervisor', '9811300007', flats.a109, 'SECURITY_SUPERVISOR');
    await person('resident', '9811300008', flats.a106);
    await person('guard', '9811300009');
    await M.SecurityGuard.create({ societyId: socs.a, userId: people.guard.user.id, status: 'ACTIVE' });
    await person('superAdmin', '9811300010', flats.a107);
    await require('../dist/auth/models.js').User.updateOne({ _id: people.superAdmin.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    // Society Admin of both societies; resident of both.
    await person('both', '9811300011', flats.a108, 'SOCIETY_ADMIN');
    await live('both', flats.b102);
    await M.AdminGrant.create({ userId: people.both.user.id, societyId: socs.b, role: 'SOCIETY_ADMIN' });
  });
  after(async () => h?.close());

  test('1. the Society Admin of A reads and updates A, and the change is recorded', async () => {
    const first = (await read('admin')).data;
    assert.equal(first.society.id, socs.a);
    assert.deepEqual(first.categories.map(item => item.path), ['general', 'maintenance', 'visitors', 'vehicles', 'parking', 'amenities', 'events', 'notifications', 'notice-board', 'resident-app-maintenance', 'guard-app-maintenance', 'security']);
    const saved = (await save('admin', 'visitors', { maxGuests: 3 })).data;
    assert.equal(saved.values.maxGuests, 3);
    assert.equal(saved.updatedBy, 'Fictional admin');
    const doc = await M.SocietySettings.findOne({ societyId: socs.a }).lean();
    assert.equal(String(doc.createdBy), people.admin.user.id);
    assert.equal(String(doc.updatedBy), people.admin.user.id);
    const [entry] = await M.SocietySettingChange.find().lean();
    assert.deepEqual([String(entry.societyId), String(entry.updatedBy), entry.category, entry.changes], [socs.a, people.admin.user.id, 'visitors', [{ field: 'maxGuests', from: null, to: 3 }]]);
    const history = (await h.as(people.second).get(base + '/history?category=visitors').expect(200)).body.data;
    assert.equal(history.items[0].changes[0].label, 'Most guests per invitation');
    assert.equal(await M.AuditLog.countDocuments({ societyId: socs.a, action: 'society.settings.visitors.updated' }), 1);
    assert.equal(await M.Notification.countDocuments({ type: 'SOCIETY_SETTINGS_CHANGED', societyId: socs.a }), 2); // the two other Society Admins
  });

  test('2-3. nothing in a request reaches another society', async () => {
    assert.equal((await h.as(people.admin).get(base + '?societyId=' + socs.b).expect(200)).body.data.society.id, socs.a);
    const row = await category('admin', 'visitors');
    await put('admin', 'visitors', { revision: row.revision, societyId: socs.b, values: row.values }).expect(400);
    await put('admin', 'visitors', { revision: row.revision, values: { ...row.values, societyId: socs.b } }).expect(400);
    await h.as(people.admin).put(base + '/visitors?societyId=' + socs.b).send({ revision: row.revision, values: { ...row.values, maxGuests: 4 } }).expect(200);
    assert.equal((await category('adminB', 'visitors')).values.maxGuests, null);
    assert.equal(await M.SocietySettings.countDocuments({ societyId: socs.b }), 0);
    assert.deepEqual((await h.as(people.adminB).get(base + '/history').expect(200)).body.data.items, []);
    for (const method of ['get', 'patch']) await h.as(people.admin)[method]('/api/v1/societies/' + socs.b + '/settings').send(method === 'patch' ? { parkingEnabled: false } : undefined).expect(403);
  });

  test('4-9, 12. every other role gets 403 and a missing or false session 401', async () => {
    const row = await category('admin', 'security');
    const paths = (await read('admin')).data.categories.map(item => item.path);
    for (const who of ['secretary', 'treasurer', 'manager', 'supervisor', 'resident', 'guard', 'superAdmin']) {
      assert.equal((await read(who, 403)).error.code, 'SOCIETY_ADMIN_REQUIRED', who);
      await h.as(people[who]).get(base + '/history').expect(403);
      for (const path of paths) assert.equal((await put(who, path, { revision: row.revision, values: row.values }).expect(403)).body.error.code, 'SOCIETY_ADMIN_REQUIRED', who + ' ' + path);
      await put(who, 'security', {}).expect(403);
      await h.as(people[who]).get('/api/v1/societies/' + socs.a + '/settings').expect(403);
      await h.as(people[who]).patch('/api/v1/societies/' + socs.a + '/settings').send({ parkingEnabled: false }).expect(403);
    }
    for (const token of [undefined, 'Bearer nonsense']) {
      const auth = req => token ? req.set('Authorization', token) : req;
      await auth(h.api.get(base)).expect(401);
      await auth(h.api.get(base + '/history')).expect(401);
      for (const path of paths) await auth(h.api.put(base + '/' + path)).send({}).expect(401);
    }
    assert.deepEqual((await category('admin', 'security')).values, row.values);
  });

  test('a wider permission set or a pending, revoked or inactive grant does not open the settings', async () => {
    await M.Role.create({ code: 'SOCIETY_MANAGER', permissions: [{ code: 'settings:read', scope: 'SOCIETY' }, { code: 'settings:update', scope: 'SOCIETY' }] });
    await read('manager', 403);
    await M.Role.deleteMany({});
    for (const status of ['PENDING', 'REVOKED']) {
      await M.AdminGrant.updateOne({ userId: people.second.user.id }, { $set: { status } });
      await read('second', 403);
    }
    await M.AdminGrant.updateOne({ userId: people.second.user.id }, { $set: { status: 'APPROVED' } });
    await M.Society.updateOne({ _id: socs.b }, { $set: { status: 'SUSPENDED' } });
    await read('adminB', 403);
    await M.Society.updateOne({ _id: socs.b }, { $set: { status: 'ACTIVE' } });
    await read('adminB');
  });

  test('10-11. switching the active society switches the settings, and never shows the previous ones', async () => {
    const use = key => h.as(people.both).post('/api/v1/auth/switch-society').send({ societyId: socs[key] }).expect(200);
    await h.as(people.both).get(base).expect(409); // two homes and none selected
    await save('adminB', 'visitors', { maxGuests: 9 });
    await use('a');
    const inA = await category('both', 'visitors'), unchanged = await category('both', 'vehicles');
    assert.equal(inA.values.maxGuests, 4);
    await use('b');
    assert.equal((await read('both')).data.society.id, socs.b);
    const inB = await category('both', 'visitors');
    assert.equal(inB.values.maxGuests, 9);
    // A form loaded for A cannot be saved into B.
    assert.equal((await put('both', 'visitors', { revision: inA.revision, values: inA.values }).expect(409)).body.error.code, 'SETTINGS_CHANGED');
    // Not even when both societies have the same values.
    assert.deepEqual((await category('both', 'vehicles')).values, unchanged.values);
    await put('both', 'vehicles', { revision: unchanged.revision, values: { ...unchanged.values, registrationEnabled: false } }).expect(409);
    assert.match((await h.as(people.both).get(base).expect(200)).headers['cache-control'], /no-store/);
    // Administrator of only one of the two homes.
    await M.AdminGrant.updateOne({ userId: people.both.user.id, societyId: socs.a }, { $set: { status: 'REVOKED' } });
    await use('a');
    await read('both', 403);
    const dashboard = async () => (await h.as(people.both).get('/api/v1/dashboard/resident')).body.data;
    assert.equal((await dashboard()).canManageSociety, false);
    await use('b');
    assert.equal((await dashboard()).canManageSociety, true);
  });

  test('a stale form, an invalid value and a feature locked by MyEgate are refused', async () => {
    const row = await category('admin', 'amenities'), send = values => put('second', 'amenities', { revision: row.revision, values: { ...row.values, ...values } });
    await save('admin', 'amenities', { maxAdvanceDays: 10 });
    await send({ maxAdvanceDays: 20 }).expect(409);
    for (const wrong of [{ maxAdvanceDays: -1 }, { minCancelHours: 'x' }, { bookingEnabled: 'yes' }, { other: true }]) await send(wrong).expect(400);
    await M.Society.updateOne({ _id: socs.b }, { $set: { moduleConfig: { amenities: false } } });
    const locked = await category('adminB', 'amenities');
    assert.deepEqual([locked.values.bookingEnabled, locked.fields.find(item => item.key === 'bookingEnabled').locked], [false, true]);
    await put('adminB', 'amenities', { revision: locked.revision, values: { ...locked.values, bookingEnabled: true } }).expect(409);
    await M.Society.updateOne({ _id: socs.b }, { $unset: { moduleConfig: 1 } });
    // Two first saves at once leave one document.
    await M.SocietySettings.deleteMany({ societyId: socs.b });
    const [events, parking] = [await category('adminB', 'events'), await category('adminB', 'parking')];
    await Promise.all([put('adminB', 'events', { revision: events.revision, values: { ...events.values, maxPerFlat: 4 } }).expect(200), put('adminB', 'parking', { revision: parking.revision, values: { ...parking.values, areas: ['Basement 1'] } }).expect(200)]);
    assert.equal(await M.SocietySettings.countDocuments({ societyId: socs.b }), 1);
  });

  test('general settings update the society everywhere and keep Society Setup in step', async () => {
    await M.Society.updateOne({ _id: socs.a }, { $set: { setup: { basic: { name: 'Fictional A' }, address: { city: 'Surat' } }, cityId: socs.b } });
    await save('admin', 'general', { name: 'Fictional A Heights', contactEmail: 'office@example.org', contactMobile: '9876543210', officePhone: '+912612345678', city: 'Vapi' });
    const row = await M.Society.findById(socs.a).lean();
    assert.deepEqual([row.name, row.contact.officeEmail, row.contact.officeMobile, row.city, row.cityId, row.setupVersion], ['Fictional A Heights', 'office@example.org', '+912612345678', 'Vapi', undefined, 1]);
    assert.deepEqual([row.setup.basic.name, row.setup.basic.contact, row.setup.address.city], ['Fictional A Heights', '+919876543210', 'Vapi']);
    await save('admin', 'general', { contactEmail: '' });
    assert.equal((await M.Society.findById(socs.a).lean()).contact.officeEmail, undefined);
    await save('admin', 'general', { postalCode: '12' }, 400);
    await save('admin', 'general', { name: 'Fictional B', city: 'Surat' }, 409);
    assert.equal((await read('second')).data.society.name, 'Fictional A Heights');
  });

  test('maintenance settings reach only future invoices', async () => {
    const start = (await category('admin', 'maintenance')).values.billingStart;
    await save('admin', 'maintenance', { enabled: true, amountMinor: 0 }, 400);
    await save('admin', 'maintenance', { enabled: true, amountMinor: 100000, dueDays: 10 });
    const billing = require('../dist/billing/service.js');
    await billing.adminInvoices(socs.a, { page: 1, limit: 100 });
    const before = await M.MaintenanceInvoice.find({ societyId: socs.a }).lean();
    assert.ok(before.length >= 6);
    await save('admin', 'maintenance', { amountMinor: 200000, lateFeeEnabled: true, lateFeeMinor: 5000 });
    assert.deepEqual(await M.MaintenanceInvoice.find({ societyId: socs.a }).lean(), before);
    assert.equal((await category('admin', 'maintenance')).values.billingStart, start);
    assert.equal((await M.MaintenanceSetting.findOne({ societyId: socs.a }).lean()).amountMinor, 200000);
  });

  test('visitor settings bind new invitations and never lengthen a pass', async () => {
    const invite = (extra = {}) => h.as(people.resident).post('/api/v1/resident/visitors/invitations').send({ visitorName: 'Guest', mobileNumber: '+919876543210', visitorType: 'GUEST', purpose: 'Visit', expectedArrivalAt: new Date(Date.now() + 3600e3).toISOString(), ...extra });
    const old = (await invite().expect(201)).body.data;
    await save('admin', 'visitors', { qrValidityHours: 1, maxGuests: 2 });
    const short = (await invite().expect(201)).body.data;
    assert.ok(new Date(short.expiresAt) - new Date(short.expectedArrivalAt) <= 3600e3);
    assert.ok(new Date(short.qr.expiresAt) <= new Date(short.expiresAt));
    assert.equal((await invite({ visitorCount: 3 }).expect(409)).body.error.code, 'TOO_MANY_GUESTS');
    // A longer end through the other endpoint is shortened as well.
    const edited = (await h.as(people.resident).patch('/api/v1/visitors/invitations/' + short.id).send({ validUntil: new Date(Date.now() + 20 * 3600e3).toISOString() }).expect(200)).body.data;
    assert.ok(new Date(edited.validUntil ?? edited.expiresAt) - new Date(short.expectedArrivalAt) <= 3600e3);
    await save('admin', 'visitors', { qrValidityHours: 24 });
    const wide = (await invite().expect(201)).body.data;
    assert.equal(new Date(wide.expiresAt) - new Date(wide.expectedArrivalAt), Math.min(h.config.VISITOR_PASS_HOURS, 24) * 3600e3);
    await save('admin', 'visitors', { guestPhotoRequired: true });
    const bare = (await invite().expect(201)).body.data;
    assert.equal(bare.qr, null);
    assert.equal((await h.as(people.resident).get('/api/v1/resident/visitors/invitations/' + bare.id + '/qr').expect(409)).body.error.code, 'GUEST_PHOTO_REQUIRED');
    await save('admin', 'visitors', { guestPhotoRequired: false, invitationsEnabled: false, walkInApprovalRequired: false });
    assert.equal((await invite().expect(403)).body.error.code, 'INVITATIONS_DISABLED');
    await h.as(people.resident).get('/api/v1/resident/visitors/invitations/' + old.id + '/qr').expect(200); // history is kept
    assert.equal((await M.VisitorInvitation.findById(old.id).lean()).expiresAt.toISOString(), old.expiresAt);
    assert.equal((await M.SocietySettings.findOne({ societyId: socs.a }).lean()).visitorApprovalRequired, false);
    await save('admin', 'visitors', { invitationsEnabled: true, walkInApprovalRequired: true });
  });

  test('vehicle and parking settings', async () => {
    const add = number => h.as(people.resident).post('/api/v1/resident/vehicles').send({ vehicleType: 'TWO_WHEELER', registrationNumber: number });
    await add('GJ05AB1001').expect(201);
    await save('admin', 'vehicles', { maxTwoWheelersPerFlat: 1 });
    assert.equal((await add('GJ05AB1002').expect(409)).body.error.code, 'FLAT_LIMIT_REACHED');
    await save('admin', 'vehicles', { registrationEnabled: false, maxTwoWheelersPerFlat: null });
    await add('GJ05AB1003').expect(403);
    await save('admin', 'vehicles', { registrationEnabled: true, approvalRequired: false });
    assert.equal((await add('GJ05AB1004').expect(201)).body.data.approvalStatus, 'APPROVED');
    const parking = require('../dist/vehicles/parking.js');
    const early = await parking.createSlot(actor(), { name: 'P-1', location: 'Old yard' });
    await save('admin', 'parking', { areas: ['Basement 1', 'Basement 2'], visitorParkingAvailable: false });
    await rejects(parking.createSlot(actor(), { name: 'P-2', location: 'Roof' }), 'UNKNOWN_AREA');
    await parking.createSlot(actor(), { name: 'P-2', location: 'basement 1' });
    await rejects(parking.createSlot(actor(), { name: 'V-1', location: 'Basement 1', visitor: true }), 'VISITOR_PARKING_DISABLED');
    await parking.updateSlot(actor(), early.id, { location: 'Old yard', remarks: 'kept' });
    await save('admin', 'parking', { slotManagementEnabled: false });
    await rejects(parking.createSlot(actor(), { name: 'P-3', location: 'Basement 1' }), 'SLOTS_DISABLED');
  });

  test('amenity settings bind new bookings', async () => {
    const amenities = require('../dist/amenities/service.js'), { localDay, shiftDay } = require('../dist/core/zoned.js');
    const hall = await amenities.createAmenity(actor(), { name: 'Hall', openDays: [0, 1, 2, 3, 4, 5, 6], opensAt: '06:00', closesAt: '22:00', slotMinutes: 60, maxPersons: 10, approvalRequired: false });
    const book = (days, startTime) => h.as(people.resident).post('/api/v1/resident/amenities/' + hall.id + '/bookings').send({ date: shiftDay(localDay('Asia/Kolkata'), days), startTime, persons: 1, purpose: 'Test', acceptTerms: true });
    await save('admin', 'amenities', { maxAdvanceDays: 5 });
    const first = (await book(2, '10:00').expect(201)).body.data;
    assert.deepEqual([first.status, first.canCancel], ['APPROVED', true]);
    await book(6, '10:00').expect(400);
    await save('admin', 'amenities', { approvalRequired: true, minCancelHours: 720, maxActivePerFlat: 2 });
    const second = (await book(2, '12:00').expect(201)).body.data;
    assert.deepEqual([second.status, second.canCancel], ['PENDING', false]);
    assert.equal((await h.as(people.resident).get('/api/v1/resident/amenity-bookings/' + first.id)).body.data?.canCancel ?? (await amenities.bookingDetail({ societyId: socs.a }, first.id)).canCancel, true);
    assert.equal((await book(2, '14:00').expect(409)).body.error.code, 'BOOKING_LIMIT');
    await save('admin', 'amenities', { bookingEnabled: false });
    assert.equal((await book(2, '16:00').expect(403)).body.error.code, 'BOOKING_DISABLED');
    assert.equal(await M.AmenityBooking.countDocuments({ societyId: socs.a }), 2);
  });

  test('event settings bind new events', async () => {
    const events = require('../dist/events/service.js');
    const make = extra => events.createEvent(actor(), { title: 'Party', eventType: 'DINNER', venue: 'Lawn', startsAt: new Date(Date.now() + 48 * 3600e3).toISOString(), endsAt: new Date(Date.now() + 50 * 3600e3).toISOString(), ...extra });
    const list = status => h.as(people.resident).get('/api/v1/resident/events').expect(status);
    const old = await make({ guestsAllowed: true, maxPerFlat: 8 });
    await events.publishEvent(actor(), old.id);
    const rsvp = id => h.as(people.resident).post('/api/v1/resident/events/' + id + '/rsvp').send({ adults: 1, children: 0 });
    await rsvp(old.id).expect(201);
    await save('admin', 'events', { guestsAllowed: false, maxPerFlat: 4, rsvpCancelHours: 72 });
    await rejects(make({ guestsAllowed: true }), 'GUESTS_NOT_ALLOWED');
    await rejects(make({ maxPerFlat: 5 }), 'TOO_MANY_PERSONS');
    const next = await make({});
    assert.deepEqual([next.maxPerFlat, next.guestsAllowed], [4, false]);
    await events.publishEvent(actor(), next.id);
    await rsvp(next.id).expect(201);
    const home = { userId: people.resident.user.id, societyId: socs.a, flatId: flats.a106.id };
    await rejects(events.cancelRsvp(actor('resident'), home, next.id), 'CANCELLATION_CLOSED');
    await events.cancelRsvp(actor('resident'), home, old.id); // made before the rule
    assert.equal((await events.updateEvent(actor(), old.id, { guestsAllowed: true, maxPerFlat: 8, title: 'Party 2' })).maxPerFlat, 8);
    await save('admin', 'events', { rsvpRequired: false });
    assert.equal((await make({})).canRsvp, false);
    const draft = await make({});
    await save('admin', 'events', { enabled: false });
    await list(403);
    await rejects(make({}), 'EVENTS_DISABLED');
    await rejects(events.publishEvent(actor(), draft.id), 'EVENTS_DISABLED');
    await save('admin', 'events', { enabled: true });
    await list(200);
  });

  test('notice board and notification settings', async () => {
    const notices = require('../dist/notices/service.js');
    const write = (role, extra = {}) => notices.createNotice({ ...actor(), role, audit: async () => {} }, notices.noticeSchemas.create.parse({ title: 'Hello', description: 'Text', category: 'General', status: 'PUBLISHED', ...extra }));
    const told = async () => M.Notification.countDocuments({ societyId: socs.a, type: 'NOTICE_PUBLISHED' });
    await write('COMMITTEE_MEMBER');
    const start = await told();
    assert.ok(start > 0);
    await save('admin', 'noticeBoard', { publishingRoles: ['SOCIETY_MANAGER'], defaultExpiryDays: 7, notify: 'IMPORTANT' });
    await rejects(write('COMMITTEE_MEMBER'), 'PUBLISHING_NOT_ALLOWED');
    await write('COMMITTEE_MEMBER', { status: 'DRAFT' });
    const row = await write('SOCIETY_MANAGER');
    assert.equal(await told(), start);
    const days = (new Date(row.expiryAt) - new Date(row.publishAt)) / 86400e3;
    assert.equal(Math.round(days), 7);
    await write('SOCIETY_ADMIN', { priority: 'URGENT' });
    const urgent = await told();
    assert.ok(urgent > start);
    await save('admin', 'notifications', { noticeBoard: false, visitors: false });
    await write('SOCIETY_ADMIN', { priority: 'URGENT' });
    assert.equal(await told(), urgent);
    const { notify } = require('../dist/core/events.js');
    for (const type of ['VISITOR_CHECKED_IN', 'VISITOR_REQUESTED']) await notify([people.resident.user.id], socs.a, { title: 't', message: 'm', type });
    assert.deepEqual([await M.Notification.countDocuments({ type: 'VISITOR_CHECKED_IN' }), await M.Notification.countDocuments({ type: 'VISITOR_REQUESTED' })], [0, 1]);
    await save('admin', 'noticeBoard', { enabled: false });
    await h.as(people.resident).get('/api/v1/resident/notices').expect(403);
    await rejects(write('SOCIETY_ADMIN'), 'NOTICE_BOARD_DISABLED');
  });

  test('the change history can be narrowed and holds no other society', async () => {
    await M.SocietySettingChange.collection.insertOne({ societyId: (await M.Society.findById(socs.a))._id, category: 'visitors', updatedBy: flats.a101._id, source: 'ADMIN_WEB', changes: [{ field: 'maxGuests', from: 1, to: 2 }], createdAt: new Date(Date.now() - 100 * 86400e3) });
    const total = async () => (await h.as(people.admin).get(base + '/history?limit=50').expect(200)).body.data.pagination.total;
    const all = await total();
    await save('admin', 'security', { historyDays: '30' });
    assert.equal(await total(), all); // one more, one hidden
    assert.ok((await h.as(people.admin).get(base + '/history?limit=50')).body.data.items.every(item => item.at > new Date(Date.now() - 30 * 86400e3).toISOString()));
    assert.ok(!JSON.stringify((await h.as(people.adminB).get(base + '/history?limit=50')).body).includes('Fictional admin"'));
    const before = await M.Notification.countDocuments({ type: 'SOCIETY_SETTINGS_CHANGED' });
    await save('admin', 'security', { adminActionNotifications: false });
    assert.equal(await M.Notification.countDocuments({ type: 'SOCIETY_SETTINGS_CHANGED' }), before);
  });
});
