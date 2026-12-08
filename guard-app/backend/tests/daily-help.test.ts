import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { DomesticStaff, Notification, ResidentMedia, StaffAttendance } from '../src/models/shared';
import { createGuard, createSociety, login, setupApp, teardown, uniqueMobile } from './helpers';

const V1 = '/api/v1/guard/daily-help';
let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let other: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };
let otherAuth: { Authorization: string };
beforeAll(async () => {
  ctx = await setupApp();
  [soc, other] = [await createSociety(), await createSociety()];
  auth = (await login(ctx.api, soc.mobile)).auth;
  otherAuth = (await login(ctx.api, other.mobile)).auth;
});
afterAll(teardown);

type Row = { _id: Types.ObjectId };
const KEY = randomBytes(32).toString('hex');
const expiry = () => new Date(Math.floor(Date.now() / 1000) * 1000 + 86_400_000);
const helper = (name: string, extra: object = {}) => DomesticStaff.create({ societyId: soc.society._id, name, category: 'Maid', status: 'ACTIVE', approvalStatus: 'APPROVED', mobileNumber: uniqueMobile(),
  flatId: soc.flats[0]!._id, flatIds: [soc.flats[0]!._id], ...extra } as never) as unknown as Promise<Row>;
const token = (id: unknown, at: Date, key = KEY, society: unknown = soc.society._id) => {
  const payload = `MEH1.${id}.${Math.floor(+at / 1000)}`;
  return payload + '.' + createHmac('sha256', key).update(payload + '.' + society).digest('base64url');
};
const move = (way: 'in' | 'out', row: Row, body: object = {}, as = auth) => ctx.api().post(`${V1}/${row._id}/check-${way}`).set(as).send(body);
const get = async (path: string, as = auth) => (await ctx.api().get(V1 + path).set(as)).body.data;
const names = async (path: string, as = auth) => (await get(path, as)).items.map((item: { name: string }) => item.name);

describe('Daily help entry and exit', () => {
  test('an approved helper enters and leaves; who, where and how is stored and residents are told once', async () => {
    const row = await helper('Asha One');
    const entered = await move('in', row);
    expect(entered.status).toBe(201);
    const stored = await StaffAttendance.findById(entered.body.data.attendanceId).lean();
    expect(stored).toMatchObject({ societyId: soc.society._id, gateId: soc.gate._id, open: true, entryMethod: 'MANUAL', flatId: soc.flats[0]!._id });
    expect(stored!.guardId && stored!.checkedInBy).toBeTruthy();
    expect((await move('in', row)).body.error.code).toBe('STAFF_ALREADY_INSIDE');
    const left = await move('out', row);
    expect([left.status, left.body.data.durationMinutes]).toEqual([200, 0]);
    expect((await move('out', row)).body.error.code).toBe('STAFF_NOT_INSIDE');
    const sent = await Notification.find({ userId: soc.residents[0]!._id, type: /^DAILY_HELP_/ }).lean();
    expect(sent.map(item => item.type).sort()).toEqual(['DAILY_HELP_ENTRY', 'DAILY_HELP_EXIT']);
    expect(await Notification.countDocuments({ userId: soc.residents[1]!._id, type: /^DAILY_HELP_/ })).toBe(0);
  });

  test.each([['PENDING', 'STAFF_NOT_APPROVED'], ['REJECTED', 'STAFF_REJECTED'], ['SUSPENDED', 'STAFF_SUSPENDED']])('%s helpers are refused and not listed', async (approvalStatus, code) => {
    const row = await helper('Blocked ' + approvalStatus, { approvalStatus });
    const res = await move('in', row);
    expect([res.status, res.body.error.code]).toEqual([403, code]);
    expect(await names('/search?q=Blocked ' + approvalStatus)).toEqual([]);
    expect(await StaffAttendance.countDocuments({ staffId: row._id })).toBe(0);
    expect((await get('/' + row._id)).canEnter).toBe(false);
  });

  test('simultaneous requests make one visit; a retry with the same id returns it', async () => {
    const row = await helper('Asha Race');
    const all = await Promise.all([1, 2, 3, 4].map(() => move('in', row, { clientRequestId: randomUUID() })));
    expect(all.map(res => res.status).sort()).toEqual([201, 409, 409, 409]);
    await move('out', row);
    const id = randomUUID();
    const same = await Promise.all([1, 2, 3].map(() => move('in', row, { clientRequestId: id })));
    expect(new Set(same.map(res => res.body.data?.attendanceId)).size).toBe(1);
    const exit = randomUUID();
    const gone = await Promise.all([1, 2, 3].map(() => move('out', row, { clientRequestId: exit })));
    expect(gone.map(res => res.status)).toEqual([200, 200, 200]);
    expect(await StaffAttendance.countDocuments({ staffId: row._id })).toBe(2);
  });

  test('a helper suspended while inside can still leave', async () => {
    const row = await helper('Asha Inside');
    await move('in', row);
    await DomesticStaff.updateOne({ _id: row._id }, { approvalStatus: 'SUSPENDED' });
    expect(await names('/search?q=Asha Inside')).toEqual(['Asha Inside']);
    expect((await move('out', row)).status).toBe(200);
    expect(await names('/search?q=Asha Inside')).toEqual([]);
  });

  test('one person at two flats has one visit; both flats are told; suspension at one flat blocks both', async () => {
    const mobileNumber = uniqueMobile();
    const first = await helper('Twin Flats', { mobileNumber });
    const second = await helper('Twin Flats', { mobileNumber, flatId: soc.flats[1]!._id, flatIds: [soc.flats[1]!._id] });
    const before = await Notification.countDocuments({ userId: soc.residents[1]!._id, type: 'DAILY_HELP_ENTRY' });
    await move('in', first);
    expect((await move('in', second)).body.error.code).toBe('STAFF_ALREADY_INSIDE');
    expect(await Notification.countDocuments({ userId: soc.residents[1]!._id, type: 'DAILY_HELP_ENTRY' })).toBe(before + 1);
    expect((await get('/' + second._id)).inside).toBe(true);
    expect((await names('/inside')).filter((name: string) => name === 'Twin Flats')).toHaveLength(1);
    expect((await move('out', second)).status).toBe(200);
    await DomesticStaff.updateOne({ _id: second._id }, { approvalStatus: 'SUSPENDED' });
    expect((await move('in', first)).body.error.code).toBe('STAFF_SUSPENDED');
    expect(await names('/search?q=Twin')).toEqual([]);
  });

  test('another society, an unassigned guard and an anonymous caller are refused', async () => {
    const row = await helper('Asha Private');
    expect((await move('in', row, {}, otherAuth)).status).toBe(404);
    expect((await move('out', row, {}, otherAuth)).status).toBe(404);
    expect((await ctx.api().get(`${V1}/${row._id}`).set(otherAuth)).status).toBe(404);
    expect(await names('/search?q=Asha Private', otherAuth)).toEqual([]);
    expect((await ctx.api().post(`${V1}/${row._id}/check-in`).send({})).status).toBe(401);
    const off = await createGuard(soc.society._id, other.gate._id); // a gate of another society
    const offAuth = (await login(ctx.api, off.mobile)).auth;
    const refused = await move('in', row, {}, offAuth);
    expect(refused.status).toBe(403);
    expect(await StaffAttendance.countDocuments({ staffId: row._id })).toBe(0);
  });
});

describe('Daily help search and photo', () => {
  test('search by mobile digits; results hold no full number or identity', async () => {
    await helper('Digits Person', { mobileNumber: '+919833377755' });
    const found = (await get('/search?q=98333 77755')).items[0];
    expect(found).toMatchObject({ name: 'Digits Person', inside: false, canEnter: true, hasPhoto: false });
    expect(await names('/search?q=775')).toEqual([]); // too short to look somebody up by number
    expect(JSON.stringify(found)).not.toMatch(/9833377755|identity|qrKey|address/);
  });

  test('the photo is only served inside the society', async () => {
    const row = await helper('Photo Person');
    expect((await ctx.api().get(`${V1}/${row._id}/photo`).set(auth)).status).toBe(404);
    await ResidentMedia.create({ societyId: soc.society._id, kind: 'DAILY_HELP', ownerId: row._id, mime: 'image/png', bytes: 3, content: Buffer.from('abc'), uploadedBy: soc.residents[0]!._id } as never);
    expect((await get(`/${row._id}/photo`)).photo).toBe('data:image/png;base64,YWJj');
    expect((await ctx.api().get(`${V1}/${row._id}/photo`).set(otherAuth)).status).toBe(404);
  });
});

describe('Daily help QR', () => {
  const scan = (value: string, as = auth) => ctx.api().post(V1 + '/scan').set(as).send({ token: value });

  test('a valid code identifies the person without recording anything; the confirmation stores QR', async () => {
    const at = expiry(), row = await helper('Qr Person', { qrKey: KEY, qrExpiresAt: at }), value = token(row._id, at);
    const found = await scan(value);
    expect([found.status, found.body.data.name, found.body.data.canEnter]).toEqual([200, 'Qr Person', true]);
    expect(JSON.stringify(found.body)).not.toContain(KEY);
    expect(await StaffAttendance.countDocuments({ staffId: row._id })).toBe(0);
    const entered = await move('in', row, { qrToken: value });
    expect((await StaffAttendance.findById(entered.body.data.attendanceId).lean())!.entryMethod).toBe('QR');
    await move('out', row, { qrToken: value });
    expect((await StaffAttendance.findById(entered.body.data.attendanceId).lean())!.exitMethod).toBe('QR');
  });

  test('forged, altered, expired, revoked, foreign and swapped codes are refused', async () => {
    const at = expiry(), row = await helper('Qr Strict', { qrKey: KEY, qrExpiresAt: at }), value = token(row._id, at);
    const refusal = async (text: string, as = auth) => { const res = await scan(text, as); return [res.status, res.body.error?.code]; };
    expect(await refusal(token(row._id, at, 'a'.repeat(64)))).toEqual([403, 'STAFF_QR_INVALID']);
    expect(await refusal(token(row._id, new Date(+at + 86_400_000)).replace(/[^.]+$/, value.split('.').at(-1)!))).toEqual([403, 'STAFF_QR_INVALID']);
    expect(await refusal('not-a-token-at-all')).toEqual([403, 'STAFF_QR_INVALID']);
    expect(await refusal(value, otherAuth)).toEqual([403, 'STAFF_QR_INVALID']);
    const past = new Date(Date.now() - 60_000), old = await helper('Qr Old', { qrKey: KEY, qrExpiresAt: past });
    expect(await refusal(token(old._id, past))).toEqual([403, 'STAFF_QR_EXPIRED']);
    const another = await helper('Qr Another');
    expect((await move('in', another, { qrToken: value })).body.error.code).toBe('STAFF_QR_INVALID');
    await DomesticStaff.updateOne({ _id: row._id }, { $unset: { qrKey: 1, qrExpiresAt: 1 } });
    expect(await refusal(value)).toEqual([403, 'STAFF_QR_INVALID']);
  });

  test('a code never overrides the approval', async () => {
    const at = expiry(), row = await helper('Qr Suspended', { qrKey: KEY, qrExpiresAt: at, approvalStatus: 'SUSPENDED' });
    expect((await scan(token(row._id, at))).body.data).toMatchObject({ canEnter: false, problem: 'This person is suspended by the society office' });
    expect((await move('in', row, { qrToken: token(row._id, at) })).body.error.code).toBe('STAFF_SUSPENDED');
  });
});
