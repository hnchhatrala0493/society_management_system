import { randomUUID } from 'node:crypto';
import { SocietySettings } from '../src/models/shared';
import { allowedDuringMaintenance, MAINTENANCE_ALLOWED_OPERATIONS } from '../src/services/maintenance.service';
import { guardRoutes } from '../src/routes/guard.routes';
import { createGuard, createSociety, login, residentDecides, setupApp, teardown, visitorBody } from './helpers';

/* Guard App maintenance mode of one society (SocietySettings.guardAppMaintenance, saved by the Society Admin). Fictional data only. */
let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);

const V1 = '/api/v1/guard';
type Auth = { Authorization: string };
type Soc = Awaited<ReturnType<typeof createSociety>>;
const notice = { title: 'Gate app paused', message: 'Network upgrade at the gate.', expectedEndAt: new Date(Date.now() + 2 * 3_600_000).toISOString() };
const maintain = (soc: Soc, enabled: boolean) => SocietySettings.updateOne({ societyId: soc.society._id },
  { $set: { guardAppMaintenance: { enabled, ...notice } } }, { upsert: true, strict: false });

describe('Guard App maintenance mode', () => {
  let a: Soc, b: Soc, authA: Auth, authB: Auth, inside: string;
  beforeAll(async () => {
    [a, b] = [await createSociety(), await createSociety()];
    authA = (await login(ctx.api, a.mobile)).auth;
    authB = (await login(ctx.api, b.mobile)).auth;
    // A visitor already inside society A before maintenance starts.
    const created = await ctx.api().post(V1 + '/visitors').set(authA).send(visitorBody(a.flats[0]!._id)).expect(201);
    inside = created.body.data.id;
    await residentDecides(inside, a.residents[0]!._id, 'APPROVED');
    await ctx.api().post(V1 + '/visitors/' + inside + '/check-in').set(authA).expect(200);
    await maintain(a, true);
  });

  test('every allowed operation is a real gate route', () => {
    const gate = new Set(guardRoutes(ctx.services).filter(route => route.access === 'assignment').map(route => route.method + ' ' + route.path));
    for (const operation of MAINTENANCE_ALLOWED_OPERATIONS) expect([operation, gate.has(operation)]).toEqual([operation, true]);
    expect(allowedDuringMaintenance('POST', '/visitors')).toBe(false);
    expect(allowedDuringMaintenance('post', '/visitors/:id/check-out')).toBe(true);
  });

  test('the guard sees the notice in duty-status and in /maintenance', async () => {
    const duty = (await ctx.api().get(V1 + '/duty-status').set(authA).expect(200)).body.data;
    expect(duty.maintenance).toEqual({ enabled: true, ...notice });
    const status = (await ctx.api().get(V1 + '/maintenance').set(authA).expect(200)).body.data;
    expect(status).toMatchObject({ society: { id: a.societyId }, enabled: true, ...notice });
    expect(status.allowedOperations).toContain('post /visitors/:id/check-out');
  });

  test('new operations are refused by the server with the admin notice', async () => {
    const attempts: [string, string, object][] = [
      ['post', '/visitors', visitorBody(a.flats[1]!._id)], ['post', '/visitors/check-in', {}], ['post', '/passes/verify-code', { code: '123456' }],
      ['post', '/parcels', {}], ['post', '/deliveries', {}], ['post', '/cabs', {}], ['post', '/vehicles/entry', {}], ['post', '/sync/batch', {}],
      ['post', '/visitors/' + inside + '/request-approval', {}], ['get', '/visitors', {}], ['get', '/flats', {}],
    ];
    for (const [method, path, body] of attempts) {
      const call = ctx.api()[method as 'post'](V1 + path).set(authA);
      const response = await (method === 'post' ? call.send(body) : call);
      expect([method, path, response.status, response.body.error?.code]).toEqual([method, path, 503, 'SOCIETY_MAINTENANCE']);
      expect(response.body.message).toBe(notice.message);
      expect(response.body.error.details[0]).toMatchObject({ code: 'GUARD_APP', societyId: a.societyId, title: notice.title, expectedEndAt: notice.expectedEndAt });
    }
  });

  test('exits, incidents and emergency contacts keep working', async () => {
    await ctx.api().get(V1 + '/dashboard').set(authA).expect(200);
    const list = (await ctx.api().get(V1 + '/visitors/inside').set(authA).expect(200)).body.data.items;
    expect(list.map((row: { id: string }) => row.id)).toContain(inside);
    await ctx.api().get(V1 + '/emergency/contacts').set(authA).expect(200);
    const incident = await ctx.api().post(V1 + '/incidents').set(authA)
      .send({ clientRequestId: randomUUID(), category: 'Safety', description: 'Gate barrier stuck', priority: 'HIGH', location: 'Main Gate' });
    expect(incident.status).toBeLessThan(300);
    const out = await ctx.api().post(V1 + '/visitors/' + inside + '/check-out').set(authA).expect(200);
    expect(out.body.data.status).toBe('CHECKED_OUT');
  });

  test('another society is not affected', async () => {
    const duty = (await ctx.api().get(V1 + '/duty-status').set(authB).expect(200)).body.data;
    expect(duty.maintenance).toEqual({ enabled: false, title: expect.any(String), message: expect.any(String), expectedEndAt: null });
    await ctx.api().post(V1 + '/visitors').set(authB).send(visitorBody(b.flats[0]!._id)).expect(201);
    expect((await ctx.api().get(V1 + '/maintenance').set(authB).expect(200)).body.data).toMatchObject({ enabled: false, title: null, allowedOperations: null });
  });

  test('maintenance never replaces the normal checks: an off-duty guard still cannot check anyone out', async () => {
    const offDuty = await createGuard(a.society._id, a.gate._id, { shift: false });
    const auth = (await login(ctx.api, offDuty.mobile)).auth;
    expect((await ctx.api().get(V1 + '/duty-status').set(auth).expect(200)).body.data.maintenance).toMatchObject({ enabled: true });
    const refused = await ctx.api().post(V1 + '/visitors/' + inside + '/check-out').set(auth);
    expect([refused.status, refused.body.error.code]).toEqual([403, 'GUARD_SHIFT_REQUIRED']);
  });

  test('switching maintenance off reopens the gate', async () => {
    await maintain(a, false);
    await ctx.api().post(V1 + '/visitors').set(authA).send(visitorBody(a.flats[1]!._id)).expect(201);
    expect((await ctx.api().get(V1 + '/duty-status').set(authA).expect(200)).body.data.maintenance.enabled).toBe(false);
  });
});
