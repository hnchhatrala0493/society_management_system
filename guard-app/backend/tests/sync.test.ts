import { randomUUID } from 'node:crypto';
import { Visitor } from '../src/models/shared';
import { createSociety, login, residentDecides, setupApp, teardown } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };

beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

const sync = (records: unknown[]) => ctx.api().post('/api/guard/sync/batch').set(auth).send({ deviceId: 'device-sync-01', records });
const visitorRecord = (extra: Record<string, unknown> = {}) => ({ clientRecordId: randomUUID(), operation: 'visitor.create', clientTimestamp: new Date().toISOString(),
  payload: { flatId: String(soc.flats[0]!._id), name: 'Offline Visitor', purpose: 'Visit', category: 'Guest', ...extra } });

describe('Offline sync', () => {
  test('an offline visitor is created as an approval request, never pre-approved', async () => {
    const record = visitorRecord();
    const res = await sync([record]);
    expect(res.status).toBe(200);
    expect(res.body.data.results[0]).toMatchObject({ status: 'APPLIED', clientRecordId: record.clientRecordId });
    const row = await Visitor.findById(res.body.data.results[0].resourceId).lean();
    expect(row!.status).toBe('PENDING');
  });

  test('an offline record cannot set an approval status', async () => {
    const res = await sync([visitorRecord({ status: 'APPROVED' })]);
    expect(res.body.data.results[0]).toMatchObject({ status: 'REJECTED', error: { code: 'VALIDATION_ERROR' } });
  });

  test('an offline check-in of an unapproved visitor is a conflict with server state', async () => {
    const created = await sync([visitorRecord()]);
    const visitorId = created.body.data.results[0].resourceId;
    const res = await sync([{ clientRecordId: randomUUID(), operation: 'visitor.check-in', payload: { visitorId } }]);
    expect(res.body.data.results[0]).toMatchObject({ status: 'CONFLICT', error: { code: 'APPROVAL_PENDING' } });
    expect(res.body.data.results[0].serverState).toMatchObject({ id: visitorId, status: 'PENDING' });
    expect((await Visitor.findById(visitorId).lean())!.status).toBe('PENDING');
  });

  test('replayed records are reported as duplicates and reused keys are rejected', async () => {
    const created = await sync([visitorRecord()]);
    const visitorId = created.body.data.results[0].resourceId;
    await residentDecides(visitorId, soc.residents[0]!._id, 'APPROVED');
    const checkIn = { clientRecordId: randomUUID(), operation: 'visitor.check-in', payload: { visitorId } };
    expect((await sync([checkIn])).body.data.results[0].status).toBe('APPLIED');
    expect((await sync([checkIn])).body.data.results[0].status).toBe('DUPLICATE');
    const reuse = await sync([{ ...checkIn, operation: 'visitor.check-out' }]);
    expect(reuse.body.data.results[0]).toMatchObject({ status: 'REJECTED', error: { code: 'IDEMPOTENCY_CONFLICT' } });
  });

  test('records from another society are not applied', async () => {
    const other = await createSociety();
    const res = await sync([visitorRecord({ flatId: String(other.flats[0]!._id) })]);
    expect(res.body.data.results[0].status).toBe('REJECTED');
  });

  test('batch processes mixed records and reports a summary; status and changes are available', async () => {
    const res = await sync([
      visitorRecord(),
      { clientRecordId: randomUUID(), operation: 'parcel.create', payload: { flatId: String(soc.flats[1]!._id), carrier: 'Amazon' } },
      { clientRecordId: randomUUID(), operation: 'incident.create', payload: { category: 'Other', description: 'Logged offline', priority: 'LOW', location: 'Lobby' } },
    ]);
    expect(res.body.data.summary.applied).toBe(3);
    expect((await ctx.api().get('/api/guard/sync/status').set(auth)).status).toBe(200);
    const since = new Date(Date.now() - 3_600_000).toISOString();
    expect((await ctx.api().get(`/api/guard/sync/changes?since=${since}`).set(auth)).status).toBe(200);
  });

  test('rejects malformed batches', async () => {
    expect((await sync([])).status).toBe(400);
    expect((await sync([{ clientRecordId: randomUUID(), operation: 'visitor.approve', payload: {} }])).status).toBe(400);
  });
});
