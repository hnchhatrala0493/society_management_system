const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { randomBytes, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { User, Session } = require('../dist/backend/src/auth/models');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { Society, Block, Flat, SocietyMembership } = require('../dist/backend/src/resident/models');
const { eventModels, EventRsvp } = require('../dist/backend/src/events/models');
const { amenityModels, AmenityBooking } = require('../dist/backend/src/amenities/models');
const { billingModels, MaintenanceInvoice } = require('../dist/backend/src/billing/models');
const amenities = require('../dist/backend/src/amenities/service');
const { localDay, shiftDay } = require('../dist/backend/src/core/zoned');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/* Maintenance billing, events and amenities in the Admin API. Test-only services, fictional data. */
describe('Billing, events and amenities (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const tokens = {};
  let api, redis, green, silver, flat, other, resident;
  const call = (role, method, path, body, status = 200) => {
    let req = api[method]('/api/v1/admin' + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
    if (role) req = req.set('Authorization', 'Bearer ' + tokens[role]);
    return (body === undefined ? req : req.send(body)).expect(status).then(res => res.body.data ?? res.body);
  };
  const today = localDay('Asia/Kolkata');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_bea_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Session, AdminGrant, Society, ...eventModels, ...amenityModels, ...billingModels, ...setupModels].map(model => model.init()));
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    [green, silver] = await Society.create([{ name: 'Fictional Lake View', societyCode: 'BLAKE', timezone: 'Asia/Kolkata' }, { name: 'Fictional Hill View', societyCode: 'BHILL', timezone: 'Asia/Kolkata' }]);
    const staff = [['admin', 'SOCIETY_ADMIN', green], ['manager', 'SOCIETY_MANAGER', green], ['committee', 'COMMITTEE_MEMBER', green], ['accountant', 'ACCOUNTANT', green], ['silverAdmin', 'SOCIETY_ADMIN', silver]];
    for (const [index, [name, role, society]] of staff.entries()) {
      const user = await User.create({ mobileNumber: '+91900000707' + index, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, { deviceId: 'bea-' + name, platform: 'web', appVersion: '1.0.0' }, 'web-admin')).tokens.accessToken;
    }
    const block = await Block.create({ societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 });
    [flat, other] = await Flat.create([{ societyId: green.id, blockId: block.id, flatNumber: '101', floorNumber: 1 }, { societyId: green.id, blockId: block.id, flatNumber: '102', floorNumber: 1 }]);
    resident = await User.create({ mobileNumber: '+919000007080', countryCode: '+91', fullName: 'Fictional Resident' });
    await SocietyMembership.create({ userId: resident.id, societyId: green.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('permissions: who may view and change what', async () => {
    const nav = (await call('admin', 'get', '/bootstrap')).activeSociety;
    assert.ok(nav.navigation.some(item => item.path === '/billing'));
    for (const code of ['billing:read', 'billing:manage', 'events:manage', 'amenities:manage']) assert.ok(nav.permissions.includes(code), code);
    await call('manager', 'get', '/billing/settings');
    await call('manager', 'post', '/billing/settings', {}, 403);
    for (const who of ['committee', 'accountant']) for (const path of ['/billing/settings', '/billing/invoices', '/events', '/amenity-bookings']) await call(who, 'get', path, undefined, 403);
    await call('committee', 'post', '/events', {}, 403);
    await call(null, 'get', '/billing/settings', undefined, 401);
  });

  test('billing: configure, invoices, payment, receipt, reversal, audit and isolation', async () => {
    const first = await call('admin', 'get', '/billing/settings');
    assert.deepEqual([first.saved, first.enabled, first.version], [false, false, 0]);
    const body = { enabled: true, frequency: 'QUARTERLY', amountMinor: 450000, charges: [{ name: 'Sinking fund', amountMinor: 50000 }], billingStart: today.slice(0, 8) + '01', dueDays: 60, instructions: '', lateFeeEnabled: false, appliesTo: 'ALL', overrides: [{ flatId: other.id, amountMinor: 300000 }], version: 0 };
    await call('admin', 'post', '/billing/settings', { ...body, frequency: 'DAILY' }, 400);
    await call('admin', 'post', '/billing/settings', { ...body, societyId: silver.id }, 400);
    const saved = await call('admin', 'post', '/billing/settings', body);
    assert.deepEqual([saved.frequency, saved.version, saved.periods.length], ['QUARTERLY', 1, 1]);
    const list = await call('admin', 'get', '/billing/invoices?status=PENDING');
    assert.deepEqual(list.items.map(row => [row.flat, row.amountMinor, row.resident]).sort(), [['A-101', 500000, 'Fictional Resident'], ['A-102', 350000, null]]);
    const id = list.items.find(row => row.flat === 'A-101').id;
    await call('silverAdmin', 'get', '/billing/invoices/' + id, undefined, 404);
    await call('silverAdmin', 'post', '/billing/invoices/' + id + '/payments', { submissionId: randomUUID(), amountMinor: 1, method: 'CASH', receivedOn: today }, 404);
    await call('manager', 'post', '/billing/invoices/' + id + '/payments', { submissionId: randomUUID(), amountMinor: 1, method: 'CASH', receivedOn: today }, 403);
    const paid = await call('admin', 'post', '/billing/invoices/' + id + '/payments', { submissionId: randomUUID(), amountMinor: 500000, method: 'CHEQUE', reference: '00123', receivedOn: today });
    assert.equal(paid.status, 'PAID');
    assert.deepEqual((await call('admin', 'get', '/billing/invoices?status=PAID')).summary.receivedMinor, 500000);
    const receipt = await call('admin', 'get', '/billing/invoices/' + id + '/receipts/' + paid.payments[0].id);
    assert.ok(Buffer.from(receipt.content, 'base64').toString('latin1').includes('Fictional Lake View'));
    await call('admin', 'post', '/billing/invoices/' + id + '/payments/' + paid.payments[0].id + '/reverse', {}, 400);
    assert.equal((await call('admin', 'post', '/billing/invoices/' + id + '/payments/' + paid.payments[0].id + '/reverse', { reason: 'Bounced' })).status, 'PENDING');
    await call('admin', 'post', '/billing/settings', { ...body, frequency: 'MONTHLY', version: 1 }, 409);
    assert.equal(await MaintenanceInvoice.countDocuments({ societyId: green.id, frequency: 'QUARTERLY', amountMinor: { $in: [500000, 350000] } }), 2);
    const actions = await AuditLog.distinct('action', { societyId: green.id });
    for (const action of ['billing.settings.saved', 'billing.payment.recorded', 'billing.payment.reversed']) assert.ok(actions.includes(action), action);
    // a society with many flats may list them all
    await call('admin', 'post', '/billing/settings', { ...body, version: 1, flatIds: Array.from({ length: 900 }, () => flat.id) });
  });

  test('events: create, image, publish, RSVP dashboard, check-in, cancel and isolation', async () => {
    const hour = n => new Date(Date.now() + n * 3600e3).toISOString();
    const event = await call('manager', 'post', '/events', { title: 'Fictional Diwali', eventType: 'FESTIVAL', startsAt: hour(1), endsAt: hour(5), venue: 'Lawn', capacity: 50, maxPerFlat: 5, guestsAllowed: true });
    await call('admin', 'post', '/events', { title: 'x', eventType: 'PARTY', startsAt: hour(1), endsAt: hour(2), venue: 'y' }, 400);
    assert.equal((await call('admin', 'post', '/events/' + event.id + '/image', { content: png })).hasImage, true);
    assert.equal((await call('admin', 'get', '/events/' + event.id + '/image')).mime, 'image/png');
    await call('admin', 'post', '/events/' + event.id + '/image', { content: Buffer.from('<svg/>').toString('base64') }, 400);
    await call('silverAdmin', 'get', '/events/' + event.id, undefined, 404);
    await call('silverAdmin', 'post', '/events/' + event.id + '/publish', {}, 404);
    assert.equal((await call('admin', 'post', '/events/' + event.id + '/publish', {})).status, 'PUBLISHED');
    await call('admin', 'post', '/events/' + event.id + '/publish', {}, 409);
    const rsvp = await EventRsvp.create({ societyId: green.id, eventId: event.id, flatId: flat.id, userId: resident.id, adults: 2, children: 1, guests: 1, total: 4, status: 'CONFIRMED', amountMinor: 0, paymentStatus: 'NOT_REQUIRED', token: 'EVT-TEST-TEST-TEST', tokenStatus: 'ACTIVE', checkedIn: 0 });
    const rows = (await call('admin', 'get', '/events/' + event.id + '/rsvps?search=101&status=CONFIRMED')).items;
    assert.deepEqual(rows.map(row => [row.flat, row.resident, row.total]), [['A-101', 'Fictional Resident', 4]]);
    assert.equal((await call('admin', 'post', '/events/' + event.id + '/rsvps/' + rsvp.id + '/check-in', {})).checkedIn, 4);
    await call('admin', 'post', '/events/' + event.id + '/rsvps/' + rsvp.id + '/check-in', {}, 409);
    const { stats } = await call('admin', 'get', '/events/' + event.id);
    assert.deepEqual([stats.registeredFlats, stats.adults, stats.children, stats.guests, stats.checkedIn, stats.pendingCheckIn], [1, 2, 1, 1, 4, 0]);
    await call('admin', 'post', '/events/' + event.id + '/cancel', {}, 400);
    assert.equal((await call('admin', 'post', '/events/' + event.id + '/cancel', { reason: 'Rain' })).status, 'CANCELLED');
    await call('admin', 'patch', '/events/' + event.id, { title: 'Later' }, 409);
  });

  test('amenities: configure, approve, reject with a reason; office bookings and resident bookings share the same slots', async () => {
    const hall = await call('admin', 'post', '/amenity-settings', { name: 'Hall', openDays: [0, 1, 2, 3, 4, 5, 6], opensAt: '08:00', closesAt: '20:00', slotMinutes: 60, maxPersons: 10 });
    assert.deepEqual([hall.bookable, hall.approvalRequired], [true, true]);
    assert.deepEqual(await call('admin', 'get', '/amenities'), [{ id: hall.id, label: 'Hall' }]); // the older lookup is unchanged
    await call('silverAdmin', 'patch', '/amenity-settings/' + hall.id, { name: 'Mine' }, 404);
    const date = shiftDay(today, 2);
    const actor = { id: resident.id, societyId: green.id, audit: async () => {} }, home = { userId: resident.id, societyId: green.id, flatId: flat.id };
    const book = async startTime => amenities.createBooking(actor, home, hall.id, amenities.amenitySchemas.book.parse({ date, startTime, persons: 2, purpose: 'Party', acceptTerms: true }));
    const [one, two] = [await book('10:00'), await book('12:00')];
    await call('silverAdmin', 'post', '/amenity-bookings/' + one.id + '/approve', {}, 404);
    await call('committee', 'post', '/amenity-bookings/' + one.id + '/approve', {}, 403);
    assert.equal((await call('admin', 'post', '/amenity-bookings/' + one.id + '/approve', { remarks: 'OK' })).status, 'APPROVED');
    for (const wrong of [{}, { reason: '' }, { reason: '   ' }]) await call('admin', 'post', '/amenity-bookings/' + two.id + '/reject', wrong, 400);
    assert.equal((await call('admin', 'post', '/amenity-bookings/' + two.id + '/reject', { reason: 'Closed' })).rejectionReason, 'Closed');
    const office = (startTime, endTime) => ({ submissionId: randomUUID(), amenityId: hall.id, flatId: flat.id, userId: resident.id, date, startTime, endTime });
    await call('admin', 'post', '/bookings', office('09:30', '10:30'), 409);
    await call('admin', 'post', '/bookings', office('14:10', '15:20'));
    for (const time of ['14:00', '15:00']) await assert.rejects(book(time), { code: 'ALREADY_BOOKED' });
    const pair = await Promise.all([1, 2].map(() => api.post('/api/v1/admin/bookings').set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1').set('Authorization', 'Bearer ' + tokens.admin).send(office('17:00', '18:00'))));
    assert.deepEqual(pair.map(res => res.status).sort(), [200, 409]);
    assert.equal(await AmenityBooking.countDocuments({ amenityId: hall.id, status: 'APPROVED' }), 3);
    assert.equal((await call('admin', 'get', '/amenity-bookings?status=APPROVED&date=' + date)).items.length, 3);
    assert.equal((await call('silverAdmin', 'get', '/amenity-bookings')).items.length, 0);
    assert.equal((await call('admin', 'post', '/amenity-bookings/' + one.id + '/cancel', { reason: 'Repairs' })).status, 'CANCELLED');
  });
});
