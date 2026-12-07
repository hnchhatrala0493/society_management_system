import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import type { Config } from '../config.js';
import { emit, flatResidentIds, notify, rooms } from '../core/events.js';
import { conflict, cursorQuery, define, notFound, page, type Limiter } from '../core/routes.js';
import { HttpError } from '../http.js';
import { audit, VisitorInvitation, VisitorInvitationPhoto, VisitorPass } from '../platform/models.js';
import { rulesOf } from '../society-settings/rules.js';
import { sniffImage } from '../residents/onboarding.js';
import { Visitor } from '../resident/models.js';
import { categories, flatLabels, guardAssignment, invitationStatus, invitationView, mobile, newPassToken, openToken, passDigest,
  phrase, residentFlat, sealToken, settingsOf, vehicle, visitorView } from './common.js';

const HOUR = 3_600_000;
const types = ['ONE_TIME', 'FREQUENT', 'PRE_APPROVED', 'SERVICE_PROVIDER'] as const;
const windowLimit = { ONE_TIME: 24 * HOUR, PRE_APPROVED: 24 * HOUR, SERVICE_PROVIDER: 24 * HOUR, FREQUENT: 30 * 24 * HOUR };
const invitationFields = {
  guestName: phrase(80), guestMobile: mobile.optional(), guestCount: z.number().int().min(1).max(20).default(1),
  purpose: phrase(120).optional(), category: z.enum(categories).default('Guest'), vehicleNumber: vehicle.optional(),
};
const createInput = z.strictObject({ ...invitationFields, visitorType: z.enum(types).default('ONE_TIME'),
  validFrom: z.iso.datetime({ offset: true }).optional(), validUntil: z.iso.datetime({ offset: true }),
  maxUses: z.number().int().min(1).max(60).optional() });
const updateInput = z.strictObject({ guestName: invitationFields.guestName.optional(), guestMobile: invitationFields.guestMobile,
  guestCount: z.number().int().min(1).max(20).optional(), purpose: invitationFields.purpose, vehicleNumber: invitationFields.vehicleNumber,
  validUntil: z.iso.datetime({ offset: true }).optional() }).refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const listInput = z.strictObject({ ...cursorQuery, status: z.enum(['INVITED', 'USED', 'CANCELLED', 'EXPIRED']).optional() });
const tokenInput = z.strictObject({ token: z.string().trim().min(16).max(512) });
const redeemInput = z.strictObject({ token: z.string().trim().min(16).max(512), clientRequestId: z.uuid(),
  visitorCount: z.number().int().min(1).max(20).optional(), vehicleNumber: vehicle.optional() });
const passError = (code: string, message: string, status = 409) => new HttpError(status, code, message);
const PHOTO_RETENTION = 7 * 24 * HOUR;
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
const sendPhoto = (res: import('express').Response, photo: { mime: string; content: { buffer: Uint8Array } }) => {
  res.set({ 'Content-Type': photo.mime, 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' });
  res.send(Buffer.from(photo.content.buffer));
};

export function validateWindow(type: typeof types[number], from: Date, until: Date, now = new Date()) {
  if (from.getTime() < now.getTime() - 5 * 60_000) throw conflict('INVALID_WINDOW', 'The visit cannot start in the past');
  if (from.getTime() > now.getTime() + 30 * 24 * HOUR) throw conflict('INVALID_WINDOW', 'Invite at most 30 days ahead');
  if (until <= from) throw conflict('INVALID_WINDOW', 'The end must be after the start');
  if (until.getTime() - from.getTime() > windowLimit[type]) throw conflict('INVALID_WINDOW', type === 'FREQUENT' ? 'A frequent pass lasts at most 30 days' : 'This pass lasts at most 24 hours');
}

export async function loadInvitation(id: string, scope: { societyId: string; flatId: string }) {
  const row = await VisitorInvitation.findOne({ _id: objectId.parse(id), societyId: scope.societyId, flatId: scope.flatId }).lean();
  if (!row) throw notFound('Invitation');
  return row;
}

export async function passFor(config: Config, invitationId: Types.ObjectId) {
  const pass = await VisitorPass.findOne({ invitationId, revokedAt: { $exists: false } }).sort({ _id: -1 }).select('+tokenCipher').lean();
  if (!pass) return null;
  const token = pass.tokenCipher ? openToken(config, pass.tokenCipher) : null;
  return { passId: String(pass._id), token, qrData: token, expiresAt: pass.expiresAt.toISOString(), maxUses: pass.maxUses ?? 1,
    useCount: pass.useCount ?? 0, consumed: Boolean(pass.consumedAt) || (pass.useCount ?? 0) >= (pass.maxUses ?? 1) };
}

/**
 * Validates a scanned token for the guard's society: authenticity, tenant, revocation, window, usage and that the inviting
 * resident still holds an approved membership of the flat. Mirrors guard-app/backend PassService.inspect.
 */
async function inspect(token: string, societyId: string) {
  const settings = await settingsOf(societyId);
  if (settings.qrVisitorPassEnabled === false) throw new HttpError(403, 'PASS_DISABLED', 'QR visitor passes are disabled for this society');
  const now = new Date();
  const pass = await VisitorPass.findOne({ tokenDigest: passDigest(token) }).lean();
  if (!pass || String(pass.societyId) !== societyId) throw passError('PASS_INVALID', 'This pass is not valid for this society', 404);
  const invitation = await VisitorInvitation.findOne({ _id: pass.invitationId, societyId }).lean();
  if (!invitation) throw passError('PASS_INVALID', 'This pass is not valid for this society', 404);
  if (pass.revokedAt || invitation.status === 'REVOKED') throw passError('PASS_REVOKED', 'This pass was cancelled by the resident');
  if (pass.expiresAt <= now || invitation.expiresAt <= now || invitation.status === 'EXPIRED') throw passError('PASS_EXPIRED', 'This pass has expired');
  if (invitation.validFrom > now) throw passError('PASS_NOT_YET_VALID', 'This pass is not valid yet');
  const maxUses = pass.maxUses ?? 1;
  const used = pass.useCount ?? (pass.consumedAt ? maxUses : 0);
  if (used >= maxUses) throw passError('PASS_ALREADY_USED', 'This pass has already been used');
  if (!(await flatResidentIds(societyId, invitation.flatId)).includes(String(invitation.invitedBy))) {
    throw passError('PASS_RESIDENT_UNAUTHORIZED', 'The inviting resident is no longer authorized for this flat', 403);
  }
  return { pass, invitation, maxUses, used };
}

async function passSummary(data: Awaited<ReturnType<typeof inspect>>) {
  const [labels, inviter] = await Promise.all([flatLabels([data.invitation.flatId]), User.findById(data.invitation.invitedBy).select('fullName').lean()]);
  const parts = (inviter?.fullName ?? '').trim().split(/\s+/).filter(Boolean);
  return { valid: true, passId: String(data.pass._id), invitationId: String(data.invitation._id), guestName: data.invitation.guestName ?? 'Guest',
    guestCount: data.invitation.guestCount ?? 1, purpose: data.invitation.purpose ?? null, vehicleNumber: data.invitation.vehicleNumber ?? null,
    visitorType: data.invitation.visitorType ?? 'ONE_TIME', flat: labels.get(String(data.invitation.flatId)) ?? null,
    invitedBy: parts.length > 1 ? parts[0] + ' ' + parts.at(-1)![0] + '.' : parts[0] ?? 'Resident',
    validFrom: data.invitation.validFrom.toISOString(),
    expiresAt: (data.pass.expiresAt < data.invitation.expiresAt ? data.pass.expiresAt : data.invitation.expiresAt).toISOString(),
    usesRemaining: data.maxUses - data.used,
    // Optional guest photo the resident added; fetch with the guard's token from GET /visitors/pass/:passId/photo.
    photoUrl: await VisitorInvitationPhoto.exists({ invitationId: data.invitation._id }) ? '/api/v1/visitors/pass/' + String(data.pass._id) + '/photo' : null };
}

type Scope = Awaited<ReturnType<typeof residentFlat>>;
type InvitationFields = { validFrom: Date; expiresAt: Date; guestName: string; guestMobile?: string; guestCount: number; purpose?: string; category: string;
  vehicleNumber?: string; visitorType: typeof types[number]; maxUses: number; company?: string; instructions?: string; expectedArrivalAt?: Date; expectedDepartureAt?: Date };

/** The society may shorten a pass, never lengthen it: the limits of validateWindow still apply. */
async function latestEnd(societyId: string, type: typeof types[number], from: Date) {
  const { qrValidityHours, frequentPassDays } = (await rulesOf(societyId)).visitors;
  const hours = type === 'FREQUENT' ? frequentPassDays && frequentPassDays * 24 : qrValidityHours;
  return hours ? new Date(from.getTime() + hours * HOUR) : null;
}
const earlier = (a: Date, b: Date | null) => b && b < a ? b : a;

/** Stores an invitation for the resident's own flat. The scope always comes from the membership, never from the request. */
export async function addInvitation(actorId: string, scope: Scope, input: InvitationFields) {
  const { visitors } = await rulesOf(scope.societyId);
  if (!visitors.invitationsEnabled) throw new HttpError(403, 'INVITATIONS_DISABLED', 'Your society has switched visitor invitations off');
  if (visitors.maxGuests && input.guestCount > visitors.maxGuests) throw conflict('TOO_MANY_GUESTS', 'Your society allows up to ' + visitors.maxGuests + ' guests per invitation');
  // Early arrival does not use up the validity: it counts from the expected arrival.
  const fields = { ...input, expiresAt: earlier(input.expiresAt, await latestEnd(scope.societyId, input.visitorType, input.expectedArrivalAt ?? input.validFrom)) };
  validateWindow(fields.visitorType, fields.validFrom, fields.expiresAt);
  if (await VisitorInvitation.countDocuments({ societyId: scope.societyId, flatId: scope.flatId, status: 'PENDING', expiresAt: { $gt: new Date() } }) >= 50) {
    throw conflict('TOO_MANY_INVITATIONS', 'Cancel some open invitations first');
  }
  const row = (await VisitorInvitation.create({ ...fields, societyId: scope.societyId, flatId: scope.flatId, invitedBy: actorId, status: 'PENDING' })).toObject();
  await audit({ societyId: scope.societyId, actorId, action: 'visitor.invited', resourceType: 'VisitorInvitation', resourceId: String(row._id) });
  await notify(await flatResidentIds(scope.societyId, scope.flatId), scope.societyId, { title: 'Visitor invited', message: fields.guestName + ' has been invited to ' + scope.flat,
    type: 'VISITOR_INVITED', resourceType: 'VisitorInvitation', resourceId: String(row._id) });
  return row;
}

export async function issuePass(config: Config, actorId: string, scope: Scope, row: { _id: Types.ObjectId; status: string; expiresAt: Date; maxUses?: number | null }) {
  if ((await settingsOf(scope.societyId)).qrVisitorPassEnabled === false) throw new HttpError(403, 'PASS_DISABLED', 'QR visitor passes are disabled for this society');
  if ((await rulesOf(scope.societyId)).visitors.guestPhotoRequired && !await VisitorInvitationPhoto.exists({ invitationId: row._id })) {
    throw conflict('GUEST_PHOTO_REQUIRED', 'Your society asks for a photo of the guest. Add it to get the QR pass');
  }
  if (invitationStatus(row) !== 'INVITED') throw conflict('INVALID_STATUS', 'Passes can be issued only for open invitations');
  await VisitorPass.updateMany({ invitationId: row._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  const token = newPassToken();
  await VisitorPass.create({ societyId: scope.societyId, invitationId: row._id, tokenDigest: passDigest(token), tokenCipher: sealToken(config, token),
    expiresAt: row.expiresAt, maxUses: row.maxUses ?? 1, useCount: 0, issuedBy: actorId });
  await audit({ societyId: scope.societyId, actorId, action: 'visitor.pass_issued', resourceType: 'VisitorInvitation', resourceId: String(row._id) });
  return (await passFor(config, row._id))!;
}

export async function cancelInvitation(actorId: string, scope: Scope, invitationId: Types.ObjectId) {
  const now = new Date();
  const updated = await VisitorInvitation.findOneAndUpdate({ _id: invitationId, societyId: scope.societyId, flatId: scope.flatId, status: { $in: ['PENDING', 'ACCEPTED'] } },
    { $set: { status: 'REVOKED', revokedAt: now, revokedBy: actorId } }, { returnDocument: 'after' }).lean();
  if (!updated) throw conflict('INVALID_STATUS', 'This invitation is already closed');
  await VisitorPass.updateMany({ invitationId, revokedAt: { $exists: false } }, { $set: { revokedAt: now } });
  await VisitorInvitationPhoto.deleteOne({ invitationId });
  await audit({ societyId: scope.societyId, actorId, action: 'visitor.invitation_cancelled', resourceType: 'VisitorInvitation', resourceId: String(invitationId) });
  await notify(await flatResidentIds(scope.societyId, scope.flatId), scope.societyId, { title: 'Invitation cancelled',
    message: 'The invitation for ' + (updated.guestName ?? 'your guest') + ' was cancelled', type: 'VISITOR_INVITATION_CANCELLED',
    resourceType: 'VisitorInvitation', resourceId: String(invitationId) });
  return updated;
}

export function invitationRoutes(config: Config, limit: Limiter) {
  return [
    define({ method: 'post', path: '/visitors/invitations', tag: 'Visitors', summary: 'Invite a visitor to your active flat', status: 201,
      roles: 'RESIDENT_OWNER, RESIDENT_TENANT, FAMILY_MEMBER', body: createInput, run: async ({ identity, body }) => {
        await limit('visitor-invite', identity.claims.sub, 30, 3600);
        const scope = await residentFlat(identity, 'visitors:invite');
        const from = body.validFrom ? new Date(body.validFrom) : new Date();
        const until = new Date(body.validUntil);
        const row = await addInvitation(identity.claims.sub, scope, { validFrom: from, expiresAt: until,
          guestName: body.guestName, guestMobile: body.guestMobile, guestCount: body.guestCount, purpose: body.purpose, category: body.category,
          vehicleNumber: body.vehicleNumber, visitorType: body.visitorType, maxUses: body.visitorType === 'FREQUENT' ? body.maxUses ?? 30 : 1 });
        return invitationView(row, new Map([[scope.flatId, scope.flat]]));
      } }),

    define({ method: 'get', path: '/visitors/invitations', tag: 'Visitors', summary: 'Invitations of your active flat', query: listInput,
      run: async ({ identity, query }) => {
        const scope = await residentFlat(identity, 'visitors:read');
        const now = new Date();
        const status = { INVITED: { status: 'PENDING', expiresAt: { $gt: now } }, USED: { status: 'ACCEPTED', expiresAt: { $gt: now } },
          CANCELLED: { status: 'REVOKED' }, EXPIRED: { status: { $ne: 'REVOKED' }, expiresAt: { $lte: now } } }[query.status ?? 'INVITED'];
        const rows = await VisitorInvitation.find({ societyId: scope.societyId, flatId: scope.flatId, ...(query.status ? status : {}), ...(query.before && { _id: { $lt: query.before } }) } as never)
          .sort({ _id: -1 }).limit(query.limit + 1).lean();
        const labels = new Map([[scope.flatId, scope.flat]]);
        return page(rows.map(row => invitationView(row, labels)), query.limit);
      } }),

    define({ method: 'get', path: '/visitors/invitations/:id', tag: 'Visitors', summary: 'One invitation of your flat', run: async ({ identity, params }) => {
      const scope = await residentFlat(identity, 'visitors:read');
      const row = await loadInvitation(params.id!, scope);
      return { ...invitationView(row, new Map([[scope.flatId, scope.flat]])), visits: (await Visitor.find({ societyId: scope.societyId, invitationId: row._id })
        .sort({ _id: -1 }).limit(20).lean()).map(visit => visitorView(visit, new Map([[scope.flatId, scope.flat]]))) };
    } }),

    define({ method: 'patch', path: '/visitors/invitations/:id', tag: 'Visitors', summary: 'Edit an unused invitation', body: updateInput,
      run: async ({ identity, params, body }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        if (invitationStatus(row) !== 'INVITED') throw conflict('INVALID_STATUS', 'Only an open, unused invitation can be edited');
        const { validUntil, ...fields } = body;
        const visitorType = (row.visitorType ?? 'ONE_TIME') as typeof types[number];
        const until = validUntil ? earlier(new Date(validUntil), await latestEnd(scope.societyId, visitorType, row.expectedArrivalAt ?? row.validFrom)) : row.expiresAt;
        if (validUntil) validateWindow(visitorType, new Date(Math.max(row.validFrom.getTime(), Date.now())), until);
        const updated = await VisitorInvitation.findOneAndUpdate({ _id: row._id, societyId: scope.societyId, flatId: scope.flatId, status: 'PENDING' },
          { $set: { ...fields, expiresAt: until } }, { returnDocument: 'after', runValidators: true }).lean();
        if (!updated) throw conflict('INVALID_STATUS', 'Only an open, unused invitation can be edited');
        if (validUntil) await VisitorPass.updateMany({ invitationId: row._id, revokedAt: { $exists: false }, expiresAt: { $gt: until } }, { $set: { expiresAt: until } });
        return invitationView(updated, new Map([[scope.flatId, scope.flat]]));
      } }),

    define({ method: 'post', path: '/visitors/invitations/:id/cancel', tag: 'Visitors', summary: 'Cancel an invitation and its passes',
      run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        const updated = await cancelInvitation(identity.claims.sub, scope, row._id);
        return invitationView(updated, new Map([[scope.flatId, scope.flat]]));
      } }),

    define({ method: 'post', path: '/visitors/invitations/:id/pass', tag: 'Visitor passes', summary: 'Issue a QR gate pass. Replaces any earlier pass for the invitation',
      status: 201, run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        return issuePass(config, identity.claims.sub, scope, await loadInvitation(params.id!, scope));
      } }),

    define({ method: 'get', path: '/visitors/invitations/:id/pass', tag: 'Visitor passes', summary: 'Show the current QR pass of an invitation',
      run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:read');
        const row = await loadInvitation(params.id!, scope);
        const pass = await passFor(config, row._id);
        if (!pass) throw notFound('Pass');
        return { ...pass, invitationStatus: invitationStatus(row) };
      } }),

    define({ method: 'post', path: '/visitors/invitations/:id/revoke-pass', tag: 'Visitor passes', summary: 'Revoke the QR pass; the invitation stays open',
      run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        const result = await VisitorPass.updateMany({ invitationId: row._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
        if (!result.modifiedCount) throw notFound('Active pass');
        await audit({ societyId: scope.societyId, actorId: identity.claims.sub, action: 'visitor.pass_revoked', resourceType: 'VisitorInvitation', resourceId: String(row._id) });
        return { invitationId: String(row._id), revoked: result.modifiedCount };
      } }),

    define({ method: 'post', path: '/visitors/invitations/:id/photo', tag: 'Visitor passes', status: 201,
      summary: 'Add or replace the guest photo of an open invitation (JPEG, PNG or WebP, up to 512 KB, raw image body)',
      roles: 'RESIDENT_OWNER, RESIDENT_TENANT, FAMILY_MEMBER', upload: { types: photoTypes, limit: '512kb' },
      run: async ({ identity, params, body }) => {
        await limit('visitor-photo', identity.claims.sub, 30, 3600);
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        if (invitationStatus(row) !== 'INVITED') throw conflict('INVALID_STATUS', 'Photos can be added only to open invitations');
        const content = body as unknown as Buffer;
        const mime = sniffImage(content);
        if (!mime) throw new HttpError(415, 'UNSUPPORTED_IMAGE', 'Upload a JPEG, PNG or WebP image');
        await VisitorInvitationPhoto.updateOne({ invitationId: row._id }, { $set: { societyId: scope.societyId, mime, bytes: content.length, content,
          uploadedBy: identity.claims.sub, deleteAfter: new Date(row.expiresAt.getTime() + PHOTO_RETENTION) } }, { upsert: true });
        await audit({ societyId: scope.societyId, actorId: identity.claims.sub, action: 'visitor.photo_added', resourceType: 'VisitorInvitation', resourceId: String(row._id) });
        return { invitationId: String(row._id), hasPhoto: true, photoUrl: '/api/v1/visitors/invitations/' + String(row._id) + '/photo', bytes: content.length };
      } }),

    define({ method: 'get', path: '/visitors/invitations/:id/photo', tag: 'Visitor passes', summary: 'The guest photo of one of your flat\'s invitations (image)',
      run: async ({ identity, params, res }) => {
        const scope = await residentFlat(identity, 'visitors:read');
        const row = await loadInvitation(params.id!, scope);
        const photo = await VisitorInvitationPhoto.findOne({ invitationId: row._id }).select('+content mime').lean();
        if (!photo) throw notFound('Photo');
        sendPhoto(res, photo);
      } }),

    define({ method: 'delete', path: '/visitors/invitations/:id/photo', tag: 'Visitor passes', summary: 'Remove the guest photo of an invitation',
      run: async ({ identity, params }) => {
        const scope = await residentFlat(identity, 'visitors:invite');
        const row = await loadInvitation(params.id!, scope);
        const result = await VisitorInvitationPhoto.deleteOne({ invitationId: row._id });
        if (result.deletedCount) await audit({ societyId: scope.societyId, actorId: identity.claims.sub, action: 'visitor.photo_removed', resourceType: 'VisitorInvitation', resourceId: String(row._id) });
        return { invitationId: String(row._id), hasPhoto: false };
      } }),

    define({ method: 'get', path: '/visitors/pass/:id/photo', tag: 'Visitor passes', summary: 'Guest photo of a pass, for the guard checking it (image)',
      roles: 'SECURITY_GUARD on a current gate shift of the pass\'s society', run: async ({ identity, params, res }) => {
        const assignment = await guardAssignment(identity);
        await limit('pass-photo', identity.claims.sub, 120, 60);
        const pass = await VisitorPass.findOne({ _id: objectId.parse(params.id), societyId: assignment.societyId, revokedAt: { $exists: false } }).select('invitationId').lean();
        // Another society's pass, or a revoked one, answers like a missing photo.
        const photo = pass && await VisitorInvitationPhoto.findOne({ invitationId: pass.invitationId, societyId: assignment.societyId }).select('+content mime').lean();
        if (!photo) throw notFound('Photo');
        sendPhoto(res, photo);
      } }),

    define({ method: 'post', path: '/visitors/pass/verify', tag: 'Visitor passes', summary: 'Check a scanned pass without using it',
      roles: 'SECURITY_GUARD on a current gate shift', body: tokenInput, run: async ({ identity, body }) => {
        const assignment = await guardAssignment(identity);
        await limit('pass-verify', identity.claims.sub, 60, 60);
        return passSummary(await inspect(body.token, assignment.societyId));
      } }),

    define({ method: 'post', path: '/visitors/pass/redeem', tag: 'Visitor passes', summary: 'Admit a visitor with a pass. Single atomic use; retries with the same clientRequestId are idempotent',
      roles: 'SECURITY_GUARD on a current gate shift', body: redeemInput, run: async ({ identity, body }) => {
        const assignment = await guardAssignment(identity);
        await limit('pass-redeem', identity.claims.sub, 30, 60);
        const { societyId, gateId } = assignment;
        const visitorId = new Types.ObjectId(createHash('sha256').update(JSON.stringify(['guard-pass-checkin', societyId, identity.claims.sub, body.clientRequestId])).digest('hex').slice(0, 24));
        const existing = await Visitor.findOne({ _id: visitorId, societyId }).lean();
        if (existing) return { visitor: visitorView(existing, await flatLabels([existing.flatId])), duplicate: true };
        const data = await inspect(body.token, societyId);
        const now = new Date();
        const consumed = await VisitorPass.findOneAndUpdate({ _id: data.pass._id, societyId, revokedAt: { $exists: false }, expiresAt: { $gt: now },
          $expr: { $lt: [{ $ifNull: ['$useCount', 0] }, { $ifNull: ['$maxUses', 1] }] } },
        { $inc: { useCount: 1 }, $set: { lastUsedAt: now } }, { returnDocument: 'after' }).lean();
        if (!consumed) throw passError('PASS_ALREADY_USED', 'This pass has already been used');
        if ((consumed.useCount ?? 1) >= (consumed.maxUses ?? 1)) await VisitorPass.updateOne({ _id: consumed._id }, { $set: { consumedAt: now } });
        try {
          await Visitor.create({ _id: visitorId, societyId, gateId, guardId: assignment.guardId, flatId: data.invitation.flatId,
            fullName: data.invitation.guestName ?? 'Guest', mobileNumber: data.invitation.guestMobile ?? undefined, category: data.invitation.category ?? 'Guest',
            purpose: data.invitation.purpose ?? 'Pre-approved guest', visitorType: data.invitation.visitorType ?? 'PRE_APPROVED',
            visitorCount: body.visitorCount ?? data.invitation.guestCount ?? 1, vehicleNumber: body.vehicleNumber ?? data.invitation.vehicleNumber ?? undefined,
            source: 'PASS', passId: data.pass._id, invitationId: data.invitation._id, createdBy: identity.claims.sub, status: 'CHECKED_IN',
            decisionBy: data.invitation.invitedBy, decidedAt: data.invitation.createdAt ?? now, approvalExpiresAt: consumed.expiresAt,
            company: data.invitation.company ?? undefined, expectedDepartureAt: data.invitation.expectedDepartureAt ?? undefined,
            approvalRequestCount: 0, checkedInAt: now, checkInGateId: gateId, checkedInBy: identity.claims.sub, lastGateActorId: identity.claims.sub });
        } catch (error) {
          await VisitorPass.updateOne({ _id: consumed._id }, { $inc: { useCount: -1 }, $unset: { consumedAt: 1 } });
          throw error;
        }
        await VisitorInvitation.updateOne({ _id: data.invitation._id, status: 'PENDING' }, { $set: { status: 'ACCEPTED' } });
        await audit({ societyId, actorId: identity.claims.sub, action: 'visitor.pass_redeemed', resourceType: 'Visitor', resourceId: String(visitorId) });
        const row = (await Visitor.findById(visitorId).lean())!;
        const visitor = visitorView(row, await flatLabels([row.flatId]));
        await notify(await flatResidentIds(societyId, row.flatId), societyId, { title: 'Visitor arrived', message: visitor.name + ' entered with your pass',
          type: 'VISITOR_CHECKED_IN', resourceType: 'Visitor', resourceId: visitor.id });
        emit([rooms.flat(societyId, String(row.flatId)), rooms.gate(societyId, gateId), rooms.society(societyId)], 'visitor:checked-in', { visitor });
        return { visitor, duplicate: false };
      } }),
  ];
}
