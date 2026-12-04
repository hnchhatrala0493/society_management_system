import { randomUUID } from 'node:crypto';
import { DomesticStaff, GuardAttendance, Notification, Parcel, Vehicle } from '../src/models/shared';
import { createGuard, createSociety, login, residentDecides, setupApp, teardown, visitorBody } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };

beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

const api = () => ctx.api();

describe('Deliveries and parcels', () => {
  test('a delivery visit requires resident approval before check-in', async () => {
    const created = await api().post('/api/guard/deliveries').set(auth).send(visitorBody(soc.flats[0]!._id, { category: undefined, deliveryCategory: 'Food', company: 'QuickEats' }));
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ category: 'Delivery', status: 'PENDING' });
    expect((await api().post(`/api/guard/deliveries/${created.body.data.id}/check-in`).set(auth)).status).toBe(409);
    await residentDecides(created.body.data.id, soc.residents[0]!._id, 'APPROVED');
    expect((await api().post(`/api/guard/deliveries/${created.body.data.id}/check-in`).set(auth)).status).toBe(200);
    // A regular visitor id is not reachable through the delivery endpoints.
    const guest = await api().post('/api/guard/visitors').set(auth).send(visitorBody(soc.flats[0]!._id));
    expect((await api().get(`/api/guard/deliveries/${guest.body.data.id}`).set(auth)).status).toBe(404);
  });

  test('records a parcel, notifies residents, and confirms collection once', async () => {
    const body = { clientRequestId: randomUUID(), flatId: String(soc.flats[1]!._id), carrier: 'BlueDart', packageCount: 2 };
    const created = await api().post('/api/guard/parcels').set(auth).send(body);
    expect(created.status).toBe(201);
    expect((await api().post('/api/guard/parcels').set(auth).send(body)).status).toBe(200);
    expect(await Parcel.countDocuments({ flatId: soc.flats[1]!._id })).toBe(1);
    expect(await Notification.countDocuments({ userId: soc.residents[1]!._id, type: 'PARCEL_ARRIVED' })).toBe(1);

    const pending = await api().get('/api/guard/parcels/pending').set(auth);
    expect(pending.body.data.items.map((p: { id: string }) => p.id)).toContain(created.body.data.id);
    const collect = await api().post(`/api/guard/parcels/${created.body.data.id}/collect`).set(auth).send({ collectedByName: 'Resident 102' });
    expect(collect.status).toBe(200);
    expect(collect.body.data.status).toBe('COLLECTED');
    const again = await api().post(`/api/guard/parcels/${created.body.data.id}/collect`).set(auth).send({ collectedByName: 'Someone' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('PARCEL_ALREADY_COLLECTED');
  });

  test('a collector must be a resident of the flat when named', async () => {
    const created = await api().post('/api/guard/parcels').set(auth).send({ clientRequestId: randomUUID(), flatId: String(soc.flats[1]!._id), carrier: 'DTDC' });
    const res = await api().post(`/api/guard/parcels/${created.body.data.id}/collect`).set(auth)
      .send({ collectedByName: 'Neighbour', collectorUserId: String(soc.residents[0]!._id) });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('COLLECTOR_NOT_AUTHORIZED');
  });
});

describe('Vehicles', () => {
  test('admits a registered resident vehicle once and checks it out', async () => {
    await Vehicle.create({ societyId: soc.society._id, flatId: soc.flats[0]!._id, registrationNumber: 'MH12AB1234', status: 'ACTIVE' });
    const res = await api().post('/api/guard/vehicles/check-in').set(auth).send({ clientRequestId: randomUUID(), vehicleNumber: 'MH12AB1234', vehicleType: 'Car' });
    expect(res.status).toBe(201);
    expect(res.body.data.authorization).toBe('RESIDENT_VEHICLE');
    const dup = await api().post('/api/guard/vehicles/check-in').set(auth).send({ clientRequestId: randomUUID(), vehicleNumber: 'MH12AB1234', vehicleType: 'Car' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('VEHICLE_ALREADY_INSIDE');
    expect((await api().post(`/api/guard/vehicles/${res.body.data.id}/check-out`).set(auth)).status).toBe(200);
    expect((await api().post(`/api/guard/vehicles/${res.body.data.id}/check-out`).set(auth)).status).toBe(409);
  });

  test('refuses an unregistered vehicle without an approved visitor', async () => {
    const res = await api().post('/api/guard/vehicles/check-in').set(auth).send({ clientRequestId: randomUUID(), vehicleNumber: 'KA01ZZ9999', vehicleType: 'Car' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('VEHICLE_NOT_AUTHORIZED');
    const pending = await api().post('/api/guard/visitors').set(auth).send(visitorBody(soc.flats[0]!._id));
    const linked = await api().post('/api/guard/vehicles/check-in').set(auth)
      .send({ clientRequestId: randomUUID(), vehicleNumber: 'KA01ZZ9999', vehicleType: 'Car', visitorId: pending.body.data.id });
    expect(linked.status).toBe(403);
  });
});

describe('Domestic staff', () => {
  test('checks staff in and out and refuses duplicates', async () => {
    const staff = await DomesticStaff.create({ societyId: soc.society._id, name: 'Sunita', category: 'Maid', status: 'ACTIVE', flatIds: [soc.flats[0]!._id] });
    const list = await api().get('/api/guard/staff').set(auth);
    expect(list.body.data.items.map((s: { id: string }) => s.id)).toContain(String(staff._id));
    const first = await api().post(`/api/guard/staff/${staff._id}/check-in`).set(auth).send({});
    expect(first.status).toBe(201);
    const dup = await api().post(`/api/guard/staff/${staff._id}/check-in`).set(auth).send({});
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('STAFF_ALREADY_INSIDE');
    const out = await api().post(`/api/guard/staff/${staff._id}/check-out`).set(auth).send({});
    expect(out.status).toBe(200);
    expect(out.body.data.outAt).toBeTruthy();
    expect((await api().post(`/api/guard/staff/${staff._id}/check-out`).set(auth).send({})).body.error.code).toBe('STAFF_NOT_INSIDE');
    const attendance = await api().get('/api/guard/staff/attendance').set(auth);
    expect(attendance.body.data.items.length).toBeGreaterThan(0);
  });

  test('refuses inactive staff and staff from another society', async () => {
    const inactive = await DomesticStaff.create({ societyId: soc.society._id, name: 'Raju', category: 'Driver', status: 'INACTIVE', flatIds: [soc.flats[0]!._id] });
    expect((await api().post(`/api/guard/staff/${inactive._id}/check-in`).set(auth).send({})).body.error.code).toBe('STAFF_INACTIVE');
    const other = await createSociety();
    const foreign = await DomesticStaff.create({ societyId: other.society._id, name: 'Meena', category: 'Cook', status: 'ACTIVE', flatIds: [other.flats[0]!._id] });
    expect((await api().post(`/api/guard/staff/${foreign._id}/check-in`).set(auth).send({})).status).toBe(404);
  });
});

describe('Shifts and attendance', () => {
  test('start -> break -> end break -> handover -> end, with invalid transitions refused', async () => {
    // A dedicated guard: ending the shift ends gate access for that guard.
    const shiftGuard = await createGuard(soc.society._id, soc.gate._id);
    const auth = (await login(ctx.api, shiftGuard.mobile)).auth;
    const start = await api().post('/api/guard/shifts/start').set(auth).send({});
    expect(start.status).toBe(201);
    expect(start.body.data.state).toBe('ON_DUTY');
    expect((await api().post('/api/guard/shifts/start').set(auth).send({})).status).toBe(409);
    expect((await api().post('/api/guard/shifts/break/end').set(auth)).body.error.code).toBe('INVALID_ATTENDANCE_TRANSITION');
    expect((await api().post('/api/guard/shifts/break/start').set(auth)).body.data.state).toBe('ON_BREAK');
    expect((await api().post('/api/guard/shifts/break/start').set(auth)).status).toBe(409);
    expect((await api().post('/api/guard/shifts/break/end').set(auth)).body.data.state).toBe('ON_DUTY');
    const handover = await api().post('/api/guard/shifts/handover').set(auth).send({ notes: 'All quiet. Gate 2 light faulty.', keysHandedOver: true });
    expect(handover.status).toBe(201);
    expect((await api().post('/api/guard/shifts/handover').set(auth).send({ notes: 'again' })).body.error.code).toBe('HANDOVER_EXISTS');
    const end = await api().post('/api/guard/shifts/end').set(auth).send({});
    expect(end.status).toBe(200);
    expect(end.body.data.state).toBe('COMPLETED');
    expect((await api().post('/api/guard/shifts/end').set(auth).send({})).status).toBe(403);
    const att = await GuardAttendance.findOne({ guardId: shiftGuard.guard._id }).lean();
    expect(att!.breaks).toHaveLength(1);
    expect(att!.breaks![0]!.endedAt).toBeTruthy();

    expect((await api().get('/api/guard/shifts/today').set(auth)).body.data.shifts.length).toBeGreaterThan(0);
    expect((await api().get('/api/guard/attendance').set(auth)).status).toBe(200);
    expect((await api().get('/api/guard/attendance/summary').set(auth)).status).toBe(200);
  });
});

describe('Incidents', () => {
  test('creates idempotently, lists, comments and rejects future times', async () => {
    const body = { clientRequestId: randomUUID(), category: 'Safety', description: 'Broken lock on the rear gate', priority: 'HIGH', location: 'Back Gate' };
    const created = await api().post('/api/guard/incidents').set(auth).send(body);
    expect(created.status).toBe(201);
    const retry = await api().post('/api/guard/incidents').set(auth).send(body);
    expect(retry.body.data.id).toBe(created.body.data.id);
    const comment = await api().post(`/api/guard/incidents/${created.body.data.id}/comments`).set(auth).send({ body: 'Maintenance informed' });
    expect(comment.status).toBe(201);
    expect((await api().get('/api/guard/incidents').set(auth)).body.data.items.length).toBeGreaterThan(0);
    const future = await api().post('/api/guard/incidents').set(auth).send({ ...body, clientRequestId: randomUUID(), incidentAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(future.status).toBe(400);
  });
});

describe('Dashboard, directory, notifications and devices', () => {
  test('dashboard reflects live data for the assigned gate', async () => {
    const res = await api().get('/api/guard/dashboard').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('statistics');
    expect(res.body.data).toHaveProperty('assignment');
    expect(res.body.data.assignment.societyId).toBe(soc.societyId);
  });

  test('directory hides resident contact details', async () => {
    const flats = await api().get('/api/guard/flats').set(auth);
    expect(flats.status).toBe(200);
    const detail = await api().get(`/api/guard/flats/${soc.flats[0]!._id}`).set(auth);
    expect(detail.status).toBe(200);
    expect(JSON.stringify(detail.body)).not.toContain(soc.residents[0]!.mobileNumber);
    const search = await api().get('/api/guard/residents/search?q=101').set(auth);
    expect(search.status).toBe(200);
  });

  test('notifications are private to the guard and can be marked read', async () => {
    const other = await Notification.create({ userId: soc.residents[0]!._id, societyId: soc.society._id, title: 'Private', message: 'not for guards', type: 'GENERAL', isRead: false });
    const mine = await Notification.create({ userId: soc.guardUser._id, societyId: soc.society._id, title: 'Shift', message: 'Shift starts soon', type: 'GENERAL', isRead: false });
    expect((await api().patch(`/api/guard/notifications/${other._id}/read`).set(auth)).status).toBe(404);
    expect((await api().get('/api/guard/notifications/unread-count').set(auth)).body.data.count).toBeGreaterThan(0);
    expect((await api().patch(`/api/guard/notifications/${mine._id}/read`).set(auth)).status).toBe(200);
    expect((await api().patch('/api/guard/notifications/read-all').set(auth)).status).toBe(200);
    expect((await api().get('/api/guard/notifications/unread-count').set(auth)).body.data.count).toBe(0);
  });

  test('registers and removes an Expo push token', async () => {
    const reg = await api().post('/api/guard/devices/register').set(auth)
      .send({ token: 'ExponentPushToken[abcdefghijklmnop]', platform: 'android', deviceId: 'device-abc-123' });
    expect(reg.status).toBe(201);
    expect((await api().post('/api/guard/devices/register').set(auth).send({ token: 'not-a-token', platform: 'android', deviceId: 'device-abc-123' })).status).toBe(400);
    expect((await api().delete(`/api/guard/devices/${reg.body.data.id}`).set(auth)).status).toBe(200);
  });

  test('reports are bounded to 31 days', async () => {
    expect((await api().get('/api/guard/reports/daily').set(auth)).status).toBe(200);
    const from = new Date(Date.now() - 40 * 86_400_000).toISOString();
    expect((await api().get(`/api/guard/reports/visitors?from=${from}`).set(auth)).status).toBe(400);
  });
});
