import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { AuditLog, Notification, SocietySettings, Visitor, VisitorInvitation, VisitorInvitationPhoto, VisitorPass } from '../src/models/shared';
import { sha256 } from '../src/utils/crypto';
import { createGuard, createSociety, login, setupApp, teardown } from './helpers';

/* Visitor management endpoints in isolation. tests/e2e/visitor-management.spec.cjs runs them together with the Resident API. */
const V1 = '/api/v1/guard';
let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };
const v1 = {
  post: (path: string, body: object = {}, as = auth) => ctx.api().post(V1 + path).set(as).send(body),
  get: (path: string, as = auth) => ctx.api().get(V1 + path).set(as),
};

beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

async function invite() {
  const token = randomBytes(32).toString('base64url');
  const invitation = await VisitorInvitation.create({ societyId: soc.society._id, flatId: soc.flats[0]!._id, invitedBy: soc.residents[0]!._id, status: 'PENDING',
    validFrom: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 3_600_000), guestName: 'Anita Sharma', guestCount: 2, purpose: 'Dinner', guestMobile: '+919812345678' });
  await VisitorPass.create({ societyId: soc.society._id, invitationId: invitation._id, tokenDigest: sha256(token), expiresAt: invitation.expiresAt });
  return { token, id: String(invitation._id) };
}
const walkIn = (extra: object = {}) => ({ clientRequestId: randomUUID(), flatId: String(soc.flats[1]!._id), name: 'Ravi Kumar', mobileNumber: '9812300001', purpose: 'Repair', category: 'MAINTENANCE', ...extra });

test('expected → validate → photo → check-in → pre check-out → check-out', async () => {
  const { token, id } = await invite();
  expect((await v1.get('/visitors/expected').expect(200)).body.data.items.map((row: { invitationId: string }) => row.invitationId)).toContain(id);
  await VisitorInvitationPhoto.create({ societyId: soc.society._id, invitationId: id, mime: 'image/png', bytes: 3, content: Buffer.from('abc'), uploadedBy: soc.residents[0]!._id, deleteAfter: new Date(Date.now() + 1e6) });
  const admit = { invitationId: id, gateId: String(soc.gate._id) };

  // Neither the entry nor the photo is available before the QR is scanned.
  expect((await v1.post('/visitors/check-in', admit).expect(409)).body.error.code).toBe('QR_VALIDATION_REQUIRED');
  await v1.get(`/visitors/invitations/${id}/photo`).expect(404);

  const seen = (await v1.post('/visitors/qr/validate', { qrToken: token }).expect(200)).body.data;
  expect(seen).toMatchObject({ action: 'CHECK_IN', guestName: 'Anita Sharma', hasPhoto: true, society: { id: soc.societyId } });
  expect(JSON.stringify(seen)).not.toContain('9812345678');
  const photo = await v1.get(`/visitors/invitations/${id}/photo`).expect(200);
  expect(photo.body.data.dataUri).toBe('data:image/png;base64,YWJj');
  expect(photo.headers['cache-control']).toContain('no-store');
  // Another guard of the society did not scan it.
  const colleague = await createGuard(soc.society._id, soc.gate._id);
  const colleagueAuth = (await login(ctx.api, colleague.mobile)).auth;
  await v1.get(`/visitors/invitations/${id}/photo`, colleagueAuth).expect(404);
  expect((await v1.post('/visitors/check-in', admit, colleagueAuth).expect(409)).body.error.code).toBe('QR_VALIDATION_REQUIRED');

  const visitor = (await v1.post('/visitors/check-in', admit).expect(201)).body.data;
  expect(visitor).toMatchObject({ visitStatus: 'CHECKED_IN', entryType: 'INVITATION' });
  await v1.get(`/visitors/invitations/${id}/photo`).expect(404);
  expect((await v1.post('/visitors/qr/validate', { qrToken: token }).expect(409)).body.error.code).toBe('ALREADY_CHECKED_IN');
  expect((await v1.post('/visitors/qr/validate', { qrToken: token, intent: 'CHECK_OUT' }).expect(200)).body.data.visitor.id).toBe(visitor.id);

  expect((await v1.post(`/visitors/${visitor.id}/pre-checkout/confirm`).expect(409)).body.error.code).toBe('PRE_CHECKOUT_NOT_REQUESTED');
  await Visitor.updateOne({ _id: visitor.id }, { $set: { preCheckoutStatus: 'REQUESTED' } });
  expect((await v1.post(`/visitors/${visitor.id}/pre-checkout/confirm`).expect(200)).body.data).toMatchObject({ visitStatus: 'CHECKED_IN', preCheckout: { status: 'CONFIRMED_BY_GUARD' } });
  expect((await v1.post(`/visitors/${visitor.id}/check-out`, { verificationNote: 'Bag checked' }).expect(200)).body.data).toMatchObject({ visitStatus: 'CHECKED_OUT', preCheckout: { status: 'CONFIRMED_BY_GUARD' } });
  expect((await v1.post('/visitors/qr/validate', { qrToken: token }).expect(409)).body.error.code).toBe('PASS_ALREADY_USED');
});

test('a walk-in waits for the resident, or enters at once when the society does not ask for approval', async () => {
  const body = walkIn();
  const waiting = (await v1.post('/visitors/manual-check-in', body).expect(201)).body.data;
  expect(waiting).toMatchObject({ approvalRequired: true, checkedIn: false, visitor: { entryType: 'WALK_IN', status: 'PENDING' } });
  expect((await v1.post('/visitors/manual-check-in', { ...body, clientRequestId: randomUUID() }).expect(409)).body.error.code).toBe('DUPLICATE_ENTRY');
  await v1.post('/visitors/manual-check-in', walkIn({ mobileNumber: undefined })).expect(400);
  expect((await v1.post('/visitors/manual-check-in', walkIn({ gateId: String(new Types.ObjectId()) })).expect(403)).body.error.code).toBe('GATE_NOT_ASSIGNED');

  await SocietySettings.updateOne({ societyId: soc.society._id }, { $set: { visitorApprovalRequired: false } }, { upsert: true, strict: false });
  const entered = (await v1.post('/visitors/manual-check-in', walkIn({ mobileNumber: '9812300002' })).expect(201)).body.data;
  expect(entered).toMatchObject({ approvalRequired: false, checkedIn: true, visitor: { visitStatus: 'CHECKED_IN' } });
  expect(await AuditLog.countDocuments({ action: 'guard.visitor.manual_entry', resourceId: entered.visitor.id })).toBe(1);
  expect((await v1.get('/visitors/inside?search=Ravi').expect(200)).body.data.items.map((row: { id: string }) => row.id)).toEqual([entered.visitor.id]);
});

test('the guard can refuse entry after a scan; the invitation stays open and the household is told', async () => {
  const { token, id } = await invite();
  const refuse = { invitationId: id, gateId: String(soc.gate._id), reason: 'Photo ID does not match' };
  // Refusing needs this guard's own fresh scan, like check-in.
  expect((await v1.post('/visitors/qr/reject', refuse).expect(409)).body.error.code).toBe('QR_VALIDATION_REQUIRED');
  await v1.post('/visitors/qr/validate', { qrToken: token }).expect(200);
  await v1.post('/visitors/qr/reject', { ...refuse, reason: 'no' }).expect(res => expect(res.status).toBeGreaterThanOrEqual(400));
  const refused = (await v1.post('/visitors/qr/reject', refuse).expect(200)).body.data;
  expect(refused).toMatchObject({ invitationId: id, refused: true, gate: { id: String(soc.gate._id) } });
  expect(await AuditLog.countDocuments({ action: 'guard.pass.entry_refused', resourceId: id })).toBe(1);
  const note = await Notification.findOne({ type: 'VISITOR_ENTRY_REFUSED', resourceId: id }).lean();
  expect(note).toMatchObject({ title: 'Entry refused at the gate' });
  expect(String((note as { message?: string }).message)).toContain('Photo ID does not match');

  // The validation is used up: no check-in and no second refusal without a new scan. Nothing was consumed.
  expect((await v1.post('/visitors/check-in', { invitationId: id, gateId: String(soc.gate._id) }).expect(409)).body.error.code).toBe('QR_VALIDATION_REQUIRED');
  expect((await v1.post('/visitors/qr/reject', refuse).expect(409)).body.error.code).toBe('QR_VALIDATION_REQUIRED');
  const unused = await VisitorPass.findOne({ invitationId: id }).lean();
  expect(unused?.useCount ?? 0).toBe(0);
  expect(unused?.consumedAt).toBeUndefined();
  expect(await VisitorInvitation.findById(id).lean()).toMatchObject({ status: 'PENDING' });
  await v1.post('/visitors/qr/validate', { qrToken: token }).expect(200);
  expect((await v1.post('/visitors/check-in', { invitationId: id, gateId: String(soc.gate._id) }).expect(201)).body.data.visitStatus).toBe('CHECKED_IN');
});

test('every scan is audited, accepted or refused, without storing the token', async () => {
  const { token, id } = await invite();
  const unknown = randomBytes(32).toString('base64url');
  expect((await v1.post('/visitors/qr/validate', { qrToken: unknown }).expect(404)).body.error.code).toBe('PASS_INVALID');
  const refused = await AuditLog.findOne({ action: 'guard.pass.scan_refused', societyId: soc.society._id }).sort({ _id: -1 }).lean();
  expect(refused?.changedFields).toEqual(['PASS_INVALID', 'CHECK_IN']);
  await v1.post('/visitors/qr/validate', { qrToken: token }).expect(200);
  expect(await AuditLog.countDocuments({ action: 'guard.pass.validated', resourceId: id })).toBe(1);
  const logged = JSON.stringify(await AuditLog.find({ societyId: soc.society._id }).lean());
  expect(logged).not.toContain(token);
  expect(logged).not.toContain(unknown);
});
