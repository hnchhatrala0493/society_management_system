import { randomBytes, randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { SocietyMembership, Visitor, VisitorInvitation, VisitorPass } from '../src/models/shared';
import { sha256 } from '../src/utils/crypto';
import { createSociety, login, setupApp, teardown } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
let soc: Awaited<ReturnType<typeof createSociety>>;
let auth: { Authorization: string };

beforeAll(async () => {
  ctx = await setupApp();
  soc = await createSociety();
  auth = (await login(ctx.api, soc.mobile)).auth;
});
afterAll(teardown);

/** Mirrors what the Resident API stores: only a digest of the QR token. */
async function issuePass(options: { societyId?: Types.ObjectId; flatId?: Types.ObjectId; invitedBy?: Types.ObjectId; expiresInMs?: number;
  validFromMs?: number; revoked?: boolean; maxUses?: number } = {}) {
  const token = randomBytes(24).toString('base64url');
  const now = Date.now();
  const invitation = await VisitorInvitation.create({ societyId: options.societyId ?? soc.society._id, flatId: options.flatId ?? soc.flats[0]!._id,
    invitedBy: options.invitedBy ?? soc.residents[0]!._id, validFrom: new Date(now + (options.validFromMs ?? -60_000)),
    expiresAt: new Date(now + (options.expiresInMs ?? 3_600_000)), status: 'PENDING', guestName: 'Anita Sharma', guestCount: 2, purpose: 'Dinner' });
  await VisitorPass.create({ societyId: invitation.societyId, invitationId: invitation._id, tokenDigest: sha256(token),
    expiresAt: invitation.expiresAt, ...(options.revoked ? { revokedAt: new Date() } : {}), ...(options.maxUses ? { maxUses: options.maxUses } : {}) });
  return { token, invitation };
}

const verify = (token: string) => ctx.api().post('/api/guard/passes/verify').set(auth).send({ token });
const checkIn = (token: string, clientRequestId = randomUUID()) => ctx.api().post('/api/guard/passes/check-in').set(auth).send({ token, clientRequestId });

describe('QR visitor passes', () => {
  test('verifies a valid pass without exposing resident contact details', async () => {
    const { token } = await issuePass();
    const res = await verify(token);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ valid: true, guestName: 'Anita Sharma', guestCount: 2, usesRemaining: 1, invitedBy: 'Resident 1.' });
    expect(JSON.stringify(res.body.data)).not.toContain(soc.residents[0]!.mobileNumber);
  });

  test('checks in once and rejects replay of the same QR', async () => {
    const { token } = await issuePass();
    const first = await checkIn(token);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ status: 'CHECKED_IN', source: 'PASS' });
    const replay = await checkIn(token);
    expect(replay.status).toBe(409);
    expect(replay.body.error.code).toBe('PASS_ALREADY_USED');
    expect(await Visitor.countDocuments({ source: 'PASS', fullName: 'Anita Sharma', societyId: soc.society._id, _id: first.body.data.id })).toBe(1);
  });

  test('a retried check-in with the same clientRequestId is idempotent', async () => {
    const { token } = await issuePass();
    const key = randomUUID();
    const first = await checkIn(token, key);
    const retry = await checkIn(token, key);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body.data.id).toBe(first.body.data.id);
  });

  test('concurrent scans of one pass consume it once', async () => {
    const { token } = await issuePass();
    const results = await Promise.all([1, 2, 3, 4].map(() => checkIn(token)));
    expect(results.filter(r => r.status === 201)).toHaveLength(1);
  });

  test('rejects expired, not-yet-valid and revoked passes', async () => {
    const expired = await issuePass({ expiresInMs: -1000, validFromMs: -7_200_000 });
    expect((await verify(expired.token)).body.error.code).toBe('PASS_EXPIRED');
    const early = await issuePass({ validFromMs: 3_600_000, expiresInMs: 7_200_000 });
    expect((await verify(early.token)).body.error.code).toBe('PASS_NOT_YET_VALID');
    const revoked = await issuePass({ revoked: true });
    expect((await verify(revoked.token)).body.error.code).toBe('PASS_REVOKED');
    expect((await checkIn(revoked.token)).status).toBe(409);
  });

  test('rejects a pass from another society and an unknown token', async () => {
    const other = await createSociety();
    const foreign = await issuePass({ societyId: other.society._id, flatId: other.flats[0]!._id, invitedBy: other.residents[0]!._id });
    const res = await verify(foreign.token);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('PASS_INVALID');
    expect((await verify(randomBytes(24).toString('base64url'))).status).toBe(404);
  });

  test('rejects a pass whose inviting resident has moved out', async () => {
    const { token } = await issuePass({ flatId: soc.flats[2]!._id, invitedBy: soc.residents[2]!._id });
    await SocietyMembership.updateOne({ userId: soc.residents[2]!._id }, { $set: { status: 'INACTIVE' } });
    const res = await verify(token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PASS_RESIDENT_UNAUTHORIZED');
  });

  test('lists expected visitors for today', async () => {
    await issuePass();
    const res = await ctx.api().get('/api/guard/passes/expected-visitors').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.items.length).toBeGreaterThan(0);
  });
});
