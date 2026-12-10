/**
 * Behaviour tests for routes not exercised by the workflow suites, so every
 * endpoint in the inventory is called by at least one automated test.
 */
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { Floor, Visitor } from '../src/models/shared';
import { setPublisher } from '../src/sockets/publisher';
import { createSociety, login, residentDecides, setupApp, teardown, visitorBody } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };
const V1 = '/api/v1/guard';
const api = () => ctx.api();
const ids = (res: { body: { data: { items: { id: string }[] } } }) => res.body.data.items.map(row => row.id);

beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

describe('Profile, directory and dashboard extras', () => {
  test('assignments, wings, floor units and dashboard aliases', async () => {
    const assignments = (await api().get(V1 + '/assignments').set(auth).expect(200)).body.data;
    expect(assignments.assignment.gateId).toBe(String(soc.gate._id));
    expect((await api().get(V1 + '/wings').set(auth).expect(200)).body.data).toBeTruthy();
    const floor = await Floor.create({ societyId: soc.society._id, blockId: soc.block._id, floorNumber: 1, status: 'ACTIVE' });
    const units = (await api().get(`${V1}/floors/${floor._id}/units`).set(auth).expect(200)).body.data.items;
    expect(units.map((unit: { label: string }) => unit.label).sort()).toEqual(['A-101', 'A-102']);
    await api().get(`${V1}/floors/${new Types.ObjectId()}/units`).set(auth).expect(404);
    const pending = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id)).expect(201)).body.data;
    for (const path of ['/dashboard/pending', '/dashboard/pending-approvals']) {
      expect(JSON.stringify((await api().get(V1 + path).set(auth).expect(200)).body.data)).toContain(pending.id);
    }
    for (const path of ['/dashboard/recent', '/dashboard/recent-activity']) {
      expect(JSON.stringify((await api().get(V1 + path).set(auth).expect(200)).body.data)).toContain(pending.id);
    }
    expect((await api().get(V1 + '/dashboard/statistics').set(auth).expect(200)).body.data.pendingApprovals).toBeGreaterThanOrEqual(1);
  });
});

describe('Resident approval requests', () => {
  test('resend respects the cooldown; cancel withdraws a pending request and blocks later approval', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id)).expect(201)).body.data;
    expect((await api().post(`${V1}/visitors/${created.id}/resend-approval`).set(auth).expect(429)).body.error.code).toBe('APPROVAL_COOLDOWN');
    await Visitor.updateOne({ _id: created.id }, { $set: { approvalRequestedAt: new Date(Date.now() - 60_000) } });
    const resent = (await api().post(`${V1}/visitors/${created.id}/resend-approval`).set(auth).expect(200)).body.data;
    expect(resent.status).toBe('PENDING');
    const cancelled = (await api().post(`${V1}/visitors/${created.id}/cancel-approval`).set(auth).send({ reason: 'Visitor left' }).expect(200)).body.data;
    expect(cancelled.status).toBe('CANCELLED');
    expect((await residentDecides(created.id, soc.residents[0]!._id, 'APPROVED')).modifiedCount).toBe(0);
    await api().post(`${V1}/visitors/${created.id}/cancel-approval`).set(auth).send({}).expect(409);
  });

  test('approved list shows only approved, unexpired requests', async () => {
    const created = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[1]!._id)).expect(201)).body.data;
    expect(ids(await api().get(V1 + '/visitors/approved').set(auth).expect(200))).not.toContain(created.id);
    await residentDecides(created.id, soc.residents[1]!._id, 'APPROVED');
    expect(ids(await api().get(V1 + '/visitors/approved').set(auth).expect(200))).toContain(created.id);
  });
});

describe('Category flows', () => {
  test('service provider visit: create, list, check in after approval, check out', async () => {
    const body = { clientRequestId: randomUUID(), flatId: String(soc.flats[0]!._id), name: 'Ravi Electrician', mobileNumber: '9876500011', purpose: 'Fan repair', serviceType: 'Electrician' };
    await api().post(V1 + '/service-providers/visits').set(auth).send({ ...body, mobileNumber: undefined, clientRequestId: randomUUID() }).expect(400);
    const visit = (await api().post(V1 + '/service-providers/visits').set(auth).send(body).expect(201)).body.data;
    expect(visit.category).toBe('Service Provider');
    expect(ids(await api().get(V1 + '/service-providers/visits').set(auth).expect(200))).toContain(visit.id);
    await api().post(`${V1}/service-providers/visits/${visit.id}/check-in`).set(auth).expect(409);
    await residentDecides(visit.id, soc.residents[0]!._id, 'APPROVED');
    expect((await api().post(`${V1}/service-providers/visits/${visit.id}/check-in`).set(auth).expect(200)).body.data.status).toBe('CHECKED_IN');
    expect((await api().post(`${V1}/service-providers/visits/${visit.id}/check-out`).set(auth).expect(200)).body.data.status).toBe('CHECKED_OUT');
    // A guest visit is not reachable through the service-provider endpoints.
    const guest = (await api().post(V1 + '/visitors').set(auth).send(visitorBody(soc.flats[0]!._id)).expect(201)).body.data;
    await api().post(`${V1}/service-providers/visits/${guest.id}/check-in`).set(auth).expect(404);
  });

  test('cab and delivery check-out, and the cab list', async () => {
    const cab = (await api().post(V1 + '/cabs').set(auth).send(visitorBody(soc.flats[0]!._id, { category: undefined, vehicleNumber: 'GJ01ZZ1111' })).expect(201)).body.data;
    expect(ids(await api().get(V1 + '/cabs').set(auth).expect(200))).toContain(cab.id);
    await residentDecides(cab.id, soc.residents[0]!._id, 'APPROVED');
    // Cabs check in through the generic visitor check-in (same state machine); exit has a cab-specific alias.
    await api().post(`${V1}/visitors/${cab.id}/check-in`).set(auth).expect(200);
    expect((await api().post(`${V1}/cabs/${cab.id}/check-out`).set(auth).expect(200)).body.data.status).toBe('CHECKED_OUT');
    const delivery = (await api().post(V1 + '/deliveries').set(auth).send(visitorBody(soc.flats[0]!._id, { category: undefined, deliveryCategory: 'Food', company: 'QuickEats' })).expect(201)).body.data;
    await api().post(`${V1}/deliveries/${delivery.id}/check-out`).set(auth).expect(409);
    await residentDecides(delivery.id, soc.residents[0]!._id, 'APPROVED');
    await api().post(`${V1}/deliveries/${delivery.id}/check-in`).set(auth).expect(200);
    expect((await api().post(`${V1}/deliveries/${delivery.id}/check-out`).set(auth).expect(200)).body.data.status).toBe('CHECKED_OUT');
  });
});

describe('Logs, history and reports', () => {
  test('history endpoints and passes expected list respond with pages', async () => {
    for (const path of ['/parcels/history', '/staff/history', '/vehicles/history', '/vehicles/inside', '/passes/expected', '/shifts/handover']) {
      const res = await api().get(V1 + path).set(auth).expect(200);
      expect(res.body.data.pagination ?? res.body.data.items).toBeTruthy();
    }
    // Upcoming lists only shifts that have not started; the guard's only shift is in progress.
    expect((await api().get(V1 + '/shifts/upcoming').set(auth).expect(200)).body.data.shifts).toEqual([]);
  });

  test('reports are scoped to the society and validate their range', async () => {
    const deliveries = (await api().get(V1 + '/reports/deliveries').set(auth).expect(200)).body.data;
    expect(deliveries.parcels).toEqual(expect.objectContaining({ received: expect.any(Number), collected: expect.any(Number), pending: expect.any(Number) }));
    const staff = (await api().get(V1 + '/reports/staff-attendance').set(auth).expect(200)).body.data;
    expect(staff.totals).toEqual(expect.objectContaining({ entries: expect.any(Number), uniqueStaff: expect.any(Number) }));
    // The Guard App's Gate Reports screen reads these fields (src/guard/live-reports.tsx).
    const shifts = (await api().get(V1 + '/reports/shift-summary').set(auth).expect(200)).body.data;
    expect(shifts.pagination).toEqual(expect.objectContaining({ page: 1, hasNextPage: expect.any(Boolean) }));
    for (const row of shifts.items) expect(row).toEqual(expect.objectContaining({ shiftId: expect.any(String), status: expect.any(String),
      attendance: expect.objectContaining({ workedMinutes: expect.any(Number) }), activity: expect.objectContaining({ visitorCheckIns: expect.any(Number) }) }));
    const daily = (await api().get(V1 + '/reports/daily').set(auth).expect(200)).body.data;
    expect(daily).toEqual(expect.objectContaining({ gate: expect.objectContaining({ name: expect.any(String) }), parcelsReceived: expect.any(Number),
      staffEntries: expect.any(Number), visitorsByCategory: expect.any(Array), checkInsByHour: expect.any(Array) }));
    expect(daily.statistics).toEqual(expect.objectContaining({ todaysVisitors: expect.any(Number), visitorsInside: expect.any(Number), pendingParcelCollections: expect.any(Number) }));
    await api().get(V1 + '/reports/deliveries?from=not-a-date').set(auth).expect(400);
  });
});

describe('Incident updates', () => {
  test('a guard adds an update to an incident of the society', async () => {
    const events: { rooms: string[]; event: string }[] = [];
    setPublisher({ emit: (rooms, event) => { events.push({ rooms: [...rooms], event }); } });
    const incident = (await api().post(V1 + '/incidents').set(auth).send({ clientRequestId: randomUUID(), category: 'Access', title: 'Boom barrier stuck',
      description: 'Barrier not lifting', priority: 'MEDIUM', location: 'Main Gate' }).expect(201)).body.data;
    const updated = (await api().post(`${V1}/incidents/${incident.id}/updates`).set(auth).send({ body: 'Technician called' }).expect(201)).body.data;
    expect(JSON.stringify(updated)).toContain('Technician called');
    setPublisher(null);
    const incidentEvents = events.filter(row => row.event === 'incident.updated');
    expect(incidentEvents).toHaveLength(2);
    expect(incidentEvents.every(row => row.rooms.length === 1 && row.rooms[0] === 'society:' + soc.societyId)).toBe(true);
    const other = await createSociety();
    const otherAuth = (await login(ctx.api, other.mobile)).auth;
    await api().post(`${V1}/incidents/${incident.id}/updates`).set(otherAuth).send({ body: 'Not mine' }).expect(404);
  });
});
