import { randomUUID } from 'node:crypto';
import { AuditLog, CommunityEvent, EventRsvp } from '../src/models/shared';
import { createSociety, login, setupApp, teardown } from './helpers';

const V1 = '/api/v1/guard';
let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };
beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

const HOUR = 3600_000;
let serial = 0;
async function token(event: object = {}, rsvp: object = {}, society = soc) {
  const row = await CommunityEvent.create({ societyId: society.society._id, title: 'Fictional Dinner', startsAt: new Date(Date.now() - HOUR), endsAt: new Date(Date.now() + HOUR), status: 'PUBLISHED', singleEntry: true, ...event } as never) as unknown as { _id: unknown };
  const code = 'EVT-AAAA-BBBB-' + String(++serial).padStart(4, '2');
  await EventRsvp.create({ societyId: society.society._id, eventId: row._id, flatId: society.flats[0]!._id, userId: society.residents[0]!._id, adults: 2, children: 1, guests: 0, total: 3, status: 'CONFIRMED', paymentStatus: 'NOT_REQUIRED', amountMinor: 0, token: code, tokenStatus: 'ACTIVE', checkedIn: 0, checkIns: [], ...rsvp } as never);
  return code;
}
const post = (path: string, body: object) => ctx.api().post(V1 + '/events' + path).set(auth).send(body);
const enter = (code: string, extra: object = {}) => post('/check-in', { code, clientRequestId: randomUUID(), ...extra });

describe('Event tokens', () => {
  test('a valid token is verified without recording, then admits the flat exactly once', async () => {
    const code = await token();
    const seen = (await post('/verify-token', { code: code.toLowerCase() }).expect(200)).body.data;
    expect(seen).toMatchObject({ valid: true, problem: null, event: 'Fictional Dinner', total: 3, remaining: 3, checkedIn: 0 });
    expect(seen.flat.label).toContain('101');
    expect(JSON.stringify(seen)).not.toMatch(/Resident 101|\+91/);
    const id = randomUUID();
    expect((await post('/check-in', { code, clientRequestId: id }).expect(200)).body.data).toMatchObject({ checkedIn: 3, duplicate: false, registered: 3, eventCheckedIn: 3 });
    expect((await post('/check-in', { code, clientRequestId: id }).expect(200)).body.data.duplicate).toBe(true);
    expect((await enter(code).expect(409)).body.error.code).toBe('TOKEN_ALREADY_USED');
    expect((await post('/verify-token', { code })).body.data).toMatchObject({ valid: false, problem: { code: 'TOKEN_ALREADY_USED' } });
    expect(await AuditLog.countDocuments({ action: 'guard.event.checked_in' })).toBe(1);
  });
  test('two guards scanning at once admit it once', async () => {
    const code = await token();
    expect((await Promise.all([enter(code), enter(code), enter(code)])).map(res => res.status).sort()).toEqual([200, 409, 409]);
  });
  test('a token for separate arrivals counts people up to the registered total', async () => {
    const code = await token({ singleEntry: false });
    expect((await enter(code, { persons: 2 }).expect(200)).body.data).toMatchObject({ checkedIn: 2, remaining: 1, valid: true });
    expect((await enter(code, { persons: 2 }).expect(409)).body.error.code).toBe('TOO_MANY_PERSONS');
    await enter(code, { persons: 1 }).expect(200);
    expect((await enter(code).expect(409)).body.error.code).toBe('TOKEN_ALREADY_USED');
  });
  test.each([
    ['EVENT_CANCELLED', { status: 'CANCELLED' }, {}], ['RSVP_CANCELLED', {}, { status: 'CANCELLED', tokenStatus: 'INVALID' }], ['TOKEN_INVALID', {}, { tokenStatus: 'INVALID' }],
    ['TOKEN_EXPIRED', { endsAt: new Date(Date.now() - 1000) }, {}], ['TOKEN_EXPIRED', { status: 'COMPLETED' }, {}], ['EVENT_NOT_OPEN', { startsAt: new Date(Date.now() + 5 * HOUR), endsAt: new Date(Date.now() + 6 * HOUR) }, {}],
  ])('%s is refused', async (code, event, rsvp) => {
    const value = await token(event, rsvp);
    expect((await post('/verify-token', { code: value }).expect(200)).body.data).toMatchObject({ valid: false, remaining: 0, problem: { code } });
    expect((await enter(value).expect(409)).body.error.code).toBe(code);
  });
  test('visitor codes, unknown tokens and tokens of another society are refused; an event token is no visitor pass', async () => {
    expect((await enter('eyJhbGciOiJIUzI1NiJ9.visitor.pass').expect(400)).body.error.code).toBe('NOT_EVENT_TOKEN');
    await enter('EVT-ZZZZ-ZZZZ-ZZZZ').expect(404);
    const other = await createSociety();
    await enter(await token({}, {}, other)).expect(404);
    const mine = await token();
    const pass = await ctx.api().post(V1 + '/passes/verify-code').set(auth).send({ code: mine });
    expect(pass.status).toBeGreaterThanOrEqual(400);
    await ctx.api().post(V1 + '/events/verify-token').send({ code: mine }).expect(401);
  });
});
