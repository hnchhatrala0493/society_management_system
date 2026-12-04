import { randomUUID } from 'node:crypto';
import { processResidentDecisions } from '../src/jobs/decision-watcher.job';
import { GuardShift, Notification, Visitor } from '../src/models/shared';
import { createGuard, createSociety, login, residentDecides, residentToken, setupApp, teardown, visitorBody } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };

beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

const create = (body = visitorBody(soc.flats[0]!._id)) => ctx.api().post('/api/guard/visitors').set(auth).send(body);

describe('Visitor creation', () => {
  test('creates a pending visitor and notifies the flat residents', async () => {
    const res = await create(visitorBody(soc.flats[0]!._id, { mobileNumber: '9876543210', vehicleNumber: 'mh 12 ab 1234' }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ success: true, data: { status: 'PENDING', approvalStatus: 'PENDING', visitStatus: 'AWAITING_APPROVAL',
      societyId: soc.societyId, gateId: String(soc.gate._id), flat: { label: expect.stringContaining('101') } } });
    const notes = await Notification.find({ userId: soc.residents[0]!._id }).lean();
    expect(notes.length).toBeGreaterThan(0);
    // The resident notification carries no backend secret or token.
    expect(JSON.stringify(notes)).not.toMatch(/token/i);
  });

  test('is idempotent on clientRequestId and rejects key reuse for a different visitor', async () => {
    const body = visitorBody(soc.flats[0]!._id);
    const first = await create(body);
    const again = await create(body);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await Visitor.countDocuments({ _id: first.body.data.id })).toBe(1);
    const reuse = await create({ ...body, name: 'Someone Else' });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  test('validates input and requires category-specific fields', async () => {
    const missing = await create({ ...visitorBody(soc.flats[0]!._id), name: '' } as never);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');
    const cab = await create(visitorBody(soc.flats[0]!._id, { category: 'Cab' }));
    expect(cab.status).toBe(400);
    const unknownField = await create(visitorBody(soc.flats[0]!._id, { status: 'APPROVED' }));
    expect(unknownField.status).toBe(400);
  });

  test('rejects flats from another society and flats without residents', async () => {
    const other = await createSociety();
    const foreign = await create(visitorBody(other.flats[0]!._id));
    expect(foreign.status).toBe(404);
    const empty = await create(visitorBody(soc.emptyFlat._id));
    expect(empty.status).toBe(409);
    expect(empty.body.error.code).toBe('NO_ACTIVE_RESIDENT');
  });

  test('is blocked when the visitor module is disabled for the society', async () => {
    const off = await createSociety({ modules: { visitors: false } });
    const offAuth = (await login(ctx.api, off.mobile)).auth;
    const res = await ctx.api().post('/api/guard/visitors').set(offAuth).send(visitorBody(off.flats[0]!._id));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MODULE_DISABLED');
  });

  test('works for a society whose module switches were never set (created in the admin portal)', async () => {
    const unset = await createSociety({ modules: {} });
    const unsetAuth = (await login(ctx.api, unset.mobile)).auth;
    expect((await ctx.api().post('/api/guard/visitors').set(unsetAuth).send(visitorBody(unset.flats[0]!._id))).status).toBe(201);
  });
});

describe('Resident approval and check-in', () => {
  test('a guard cannot check in a visitor before the resident approves', async () => {
    const { body } = await create();
    const res = await ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('APPROVAL_PENDING');
    expect((await Visitor.findById(body.data.id).lean())!.status).toBe('PENDING');
  });

  test('a guard cannot set an approval status through the API', async () => {
    const { body } = await create();
    const res = await ctx.api().patch(`/api/guard/visitors/${body.data.id}`).set(auth).send({ status: 'APPROVED' });
    expect(res.status).toBe(400);
    expect((await Visitor.findById(body.data.id).lean())!.status).toBe('PENDING');
  });

  test('a resident token is not accepted by the guard API', async () => {
    const token = await residentToken(ctx.env, soc.residents[0]!._id);
    const res = await ctx.api().get('/api/guard/visitors').set('Authorization', 'Bearer ' + token);
    expect(res.status).toBe(401);
  });

  test('approval -> check-in -> check-out, with duplicate check-in and check-out refused', async () => {
    const { body } = await create();
    const id = body.data.id;
    await residentDecides(id, soc.residents[0]!._id, 'APPROVED');
    const status = await ctx.api().get(`/api/guard/visitors/${id}/approval-status`).set(auth);
    expect(status.body.data).toMatchObject({ approvalStatus: 'APPROVED', canCheckIn: true });

    const checkIn = await ctx.api().post(`/api/guard/visitors/${id}/check-in`).set(auth);
    expect(checkIn.status).toBe(200);
    expect(checkIn.body.data).toMatchObject({ status: 'CHECKED_IN', visitStatus: 'CHECKED_IN' });
    expect(checkIn.body.data.entryTime).toBeTruthy();

    const twice = await ctx.api().post(`/api/guard/visitors/${id}/check-in`).set(auth);
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('ALREADY_CHECKED_IN');

    const inside = await ctx.api().get('/api/guard/visitors/inside').set(auth);
    expect(inside.body.data.items.map((v: { id: string }) => v.id)).toContain(id);

    const out = await ctx.api().post(`/api/guard/visitors/${id}/check-out`).set(auth);
    expect(out.status).toBe(200);
    expect(out.body.data.status).toBe('CHECKED_OUT');
    const outTwice = await ctx.api().post(`/api/guard/visitors/${id}/check-out`).set(auth);
    expect(outTwice.status).toBe(409);
    expect(outTwice.body.error.code).toBe('ALREADY_CHECKED_OUT');

    const history = await ctx.api().get('/api/guard/visitors/history').set(auth);
    expect(history.body.data.items.map((v: { id: string }) => v.id)).toContain(id);
  });

  test('concurrent check-ins succeed exactly once', async () => {
    const { body } = await create();
    await residentDecides(body.data.id, soc.residents[0]!._id, 'APPROVED');
    const results = await Promise.all([1, 2, 3].map(() => ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(auth)));
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(results.filter(r => r.status === 409)).toHaveLength(2);
  });

  test('a rejected visitor cannot be checked in', async () => {
    const { body } = await create();
    await residentDecides(body.data.id, soc.residents[0]!._id, 'REJECTED');
    const res = await ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VISITOR_REJECTED');
  });

  test('an expired approval cannot be used; approval can be requested again', async () => {
    const { body } = await create();
    await residentDecides(body.data.id, soc.residents[0]!._id, 'APPROVED');
    await Visitor.updateOne({ _id: body.data.id }, { $set: { approvalExpiresAt: new Date(Date.now() - 1000), approvalRequestedAt: new Date(Date.now() - 3_600_000) } });
    const res = await ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('APPROVAL_EXPIRED');
    const again = await ctx.api().post(`/api/guard/visitors/${body.data.id}/request-approval`).set(auth);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ status: 'PENDING', approvalStatus: 'PENDING' });
  });

  test('a pending visitor can be cancelled, then cannot be checked in', async () => {
    const { body } = await create();
    const cancel = await ctx.api().post(`/api/guard/visitors/${body.data.id}/cancel`).set(auth).send({ reason: 'Left the gate' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.status).toBe('CANCELLED');
    const res = await ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(auth);
    expect(res.status).toBe(409);
  });

  test('the decision watcher notifies the creating guard exactly once and extends the window', async () => {
    const { body } = await create();
    await residentDecides(body.data.id, soc.residents[0]!._id, 'APPROVED');
    const before = (await Visitor.findById(body.data.id).lean())!;
    expect(await processResidentDecisions(ctx.env)).toBeGreaterThanOrEqual(1);
    await processResidentDecisions(ctx.env);
    const after = (await Visitor.findById(body.data.id).lean())!;
    expect(after.guardDecisionNotifiedAt).toBeTruthy();
    expect(after.approvalExpiresAt!.getTime()).toBeGreaterThanOrEqual(before.approvalExpiresAt!.getTime());
    const notes = await Notification.find({ userId: soc.guardUser._id, 'data.resourceId': body.data.id }).lean();
    expect(notes).toHaveLength(1);
  });
});

describe('Tenant and gate isolation', () => {
  test('a guard from another society cannot read or act on a visitor', async () => {
    const { body } = await create();
    await residentDecides(body.data.id, soc.residents[0]!._id, 'APPROVED');
    const other = await createSociety();
    const otherAuth = (await login(ctx.api, other.mobile)).auth;
    const read = await ctx.api().get(`/api/guard/visitors/${body.data.id}`).set(otherAuth);
    expect(read.status).toBe(404);
    const act = await ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(otherAuth);
    expect(act.status).toBe(404);
    expect((await Visitor.findById(body.data.id).lean())!.status).toBe('APPROVED');
  });

  test('a societyId in the body cannot redirect a write to another society', async () => {
    const other = await createSociety();
    const res = await create({ ...visitorBody(soc.flats[0]!._id), societyId: other.societyId } as never);
    expect(res.status).toBe(400);
  });

  test('a guard at another gate of the same society cannot check in this gate\'s visitor', async () => {
    const { body } = await create();
    await residentDecides(body.data.id, soc.residents[0]!._id, 'APPROVED');
    const second = await createGuard(soc.society._id, soc.otherGate._id);
    const secondAuth = (await login(ctx.api, second.mobile)).auth;
    const res = await ctx.api().post(`/api/guard/visitors/${body.data.id}/check-in`).set(secondAuth);
    expect(res.status).toBe(404);
  });

  test('a guard without a current shift has no visitor access', async () => {
    // Guards can only sign in during a shift; this one's shift ends after sign-in.
    const offShift = await createGuard(soc.society._id, soc.gate._id);
    const offAuth = (await login(ctx.api, offShift.mobile)).auth;
    await GuardShift.updateOne({ _id: offShift.shift!._id }, { $set: { endsAt: new Date(Date.now() - 2 * 3_600_000), startsAt: new Date(Date.now() - 8 * 3_600_000) } });
    const res = await ctx.api().get('/api/guard/visitors').set(offAuth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('GUARD_SHIFT_REQUIRED');
  });

  test('lists are paginated and scoped', async () => {
    const res = await ctx.api().get('/api/guard/visitors?page=1&limit=2').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.items.length).toBeLessThanOrEqual(2);
    expect(res.body.data.pagination).toMatchObject({ page: 1, limit: 2 });
    for (const v of res.body.data.items) expect(v.societyId).toBe(soc.societyId);
    const bad = await ctx.api().get('/api/guard/visitors?limit=1000').set(auth);
    expect(bad.status).toBe(400);
    const missing = await ctx.api().get(`/api/guard/visitors/${randomUUID()}`).set(auth);
    expect(missing.status).toBe(400);
  });
});
