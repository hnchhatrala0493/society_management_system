import type { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { allows, authorityFor, forbidden, requirePermission } from '../access/authority.js';
import { conflict, cursorQuery, define, notFound, page } from '../core/routes.js';
import { audit } from '../platform/models.js';
import { Flat, membershipStatuses, Notification, SocietyMembership } from '../resident/models.js';
import { describeMemberships } from './views.js';

const reason = z.string().trim().min(1).max(500).regex(/^[^\p{Cc}<>]+$/u);
const list = z.strictObject({ ...cursorQuery, societyId: objectId, flatId: objectId.optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE', 'CANCELLED']).optional() });
const pendingList = z.strictObject({ ...cursorQuery, societyId: objectId });
const statusChange = z.strictObject({ status: z.enum(['APPROVED', 'SUSPENDED', 'INACTIVE']), reason: reason.optional() });
const moveOut = z.strictObject({ moveOutDate: z.iso.datetime().optional(), reason: reason.optional() });
// Allowed manual status transitions for an existing resident.
const transitions: Record<string, string[]> = { APPROVED: ['SUSPENDED', 'INACTIVE'], SUSPENDED: ['APPROVED', 'INACTIVE'] };

async function loadMembership(id: string) {
  const row = await SocietyMembership.findById(objectId.parse(id)).lean();
  if (!row) throw notFound('Resident');
  return row;
}

/** Moves a membership between statuses atomically, recording who did it and why. */
async function transition(id: Types.ObjectId, from: string[], to: typeof membershipStatuses[number], actorId: string, extra: { reason?: string; set?: Record<string, unknown> } = {}) {
  return SocietyMembership.findOneAndUpdate({ _id: id, status: { $in: from as typeof membershipStatuses[number][] } }, {
    $set: { status: to, ...(extra.reason !== undefined && { decisionReason: extra.reason }), ...extra.set },
    $push: { statusHistory: { status: to, at: new Date(), by: actorId, reason: extra.reason } },
  }, { returnDocument: 'after', runValidators: true }).lean();
}

const notify = (row: { userId: Types.ObjectId; societyId: Types.ObjectId }, title: string, message: string, type: string) =>
  Notification.create({ userId: row.userId, societyId: row.societyId, title, message, type });

export function residentAdminRoutes() {
  return [
    define({ method: 'get', path: '/residents/join-requests', tag: 'Residents', summary: 'Pending join requests of a society, oldest first',
      roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER, COMMITTEE_MEMBER', query: pendingList, run: async ({ identity, query }) => {
        await requirePermission(identity.claims.sub, query.societyId, 'residents:read');
        const rows = await SocietyMembership.find({ societyId: query.societyId, status: 'PENDING', ...(query.before && { _id: { $gt: query.before } }) })
          .sort({ _id: 1 }).limit(query.limit + 1).lean();
        return page(await describeMemberships(rows, { fullMobile: true }), query.limit);
      } }),

    ...(['approve', 'reject'] as const).map(action => define({
      method: 'post', path: '/residents/join-requests/:id/' + action, tag: 'Residents',
      summary: action === 'approve' ? 'Approve a join request' : 'Reject a join request (reason required)', roles: 'SOCIETY_ADMIN, SUPER_ADMIN',
      body: action === 'approve' ? z.strictObject({ reason: reason.optional() }).optional() : z.strictObject({ reason }),
      run: async ({ identity, params, body }) => {
        const row = await loadMembership(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'residents:approve');
        if (String(row.userId) === identity.claims.sub) throw forbidden('You cannot decide your own request');
        if (action === 'approve' && !await Flat.exists({ _id: row.flatId, societyId: row.societyId, status: 'ACTIVE' })) {
          throw conflict('FLAT_INACTIVE', 'The requested flat is no longer active');
        }
        const now = new Date();
        const updated = await transition(row._id, ['PENDING'], action === 'approve' ? 'APPROVED' : 'REJECTED', identity.claims.sub, {
          reason: body?.reason, set: action === 'approve' ? { approvedAt: now, approvedBy: identity.claims.sub, moveInDate: row.moveInDate ?? now } : {} });
        if (!updated) throw conflict('INVALID_STATUS', 'This request is no longer pending');
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'resident.' + (action === 'approve' ? 'approved' : 'rejected'),
          resourceType: 'SocietyMembership', resourceId: String(row._id) });
        await notify(row, action === 'approve' ? 'Membership approved' : 'Join request declined',
          action === 'approve' ? 'Your society membership is approved. Welcome home!' : 'Your join request was declined. ' + (body?.reason ?? ''),
          action === 'approve' ? 'MEMBERSHIP_APPROVED' : 'MEMBERSHIP_REJECTED');
        return (await describeMemberships([updated], { fullMobile: true, history: true }))[0];
      } })),

    define({ method: 'get', path: '/residents', tag: 'Residents', summary: 'Resident directory of a society', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER, COMMITTEE_MEMBER',
      query: list, run: async ({ identity, query }) => {
        await requirePermission(identity.claims.sub, query.societyId, 'residents:read');
        const rows = await SocietyMembership.find({ societyId: query.societyId, status: query.status ?? 'APPROVED',
          ...(query.flatId && { flatId: query.flatId }), ...(query.before && { _id: { $lt: query.before } }) }).sort({ _id: -1 }).limit(query.limit + 1).lean();
        return page(await describeMemberships(rows, { fullMobile: true }), query.limit);
      } }),

    define({ method: 'get', path: '/residents/:id', tag: 'Residents', summary: 'One resident membership with its approval history',
      roles: 'Society staff, or the resident', run: async ({ identity, params }) => {
        const row = await loadMembership(params.id!);
        const own = String(row.userId) === identity.claims.sub;
        if (!own && !allows(await authorityFor(identity.claims.sub, String(row.societyId)), 'residents:read')) throw notFound('Resident');
        return (await describeMemberships([row], { fullMobile: true, history: true }))[0];
      } }),

    define({ method: 'patch', path: '/residents/:id/status', tag: 'Residents', summary: 'Suspend, reactivate or deactivate a resident',
      roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: statusChange, run: async ({ identity, params, body }) => {
        const row = await loadMembership(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'residents:manage');
        if (String(row.userId) === identity.claims.sub) throw forbidden('You cannot change your own membership');
        const from = Object.entries(transitions).filter(([, targets]) => targets.includes(body.status)).map(([source]) => source);
        const updated = await transition(row._id, from, body.status, identity.claims.sub, { reason: body.reason });
        if (!updated) throw conflict('INVALID_TRANSITION', 'A ' + row.status + ' resident cannot become ' + body.status);
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'resident.status_' + body.status.toLowerCase(),
          resourceType: 'SocietyMembership', resourceId: String(row._id) });
        return (await describeMemberships([updated], { fullMobile: true, history: true }))[0];
      } }),

    define({ method: 'post', path: '/residents/:id/move-out', tag: 'Residents', summary: 'Record a move-out. A past or present date ends access immediately',
      roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: moveOut, run: async ({ identity, params, body }) => {
        const row = await loadMembership(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'residents:manage');
        const date = body.moveOutDate ? new Date(body.moveOutDate) : new Date();
        const immediate = date.getTime() <= Date.now();
        const updated = immediate
          ? await transition(row._id, ['APPROVED', 'SUSPENDED'], 'INACTIVE', identity.claims.sub, { reason: body.reason, set: { moveOutDate: date } })
          : await SocietyMembership.findOneAndUpdate({ _id: row._id, status: 'APPROVED' }, { $set: { moveOutDate: date } }, { returnDocument: 'after' }).lean();
        if (!updated) throw conflict('INVALID_STATUS', 'Only a current resident can move out');
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'resident.moved_out', resourceType: 'SocietyMembership', resourceId: String(row._id) });
        return (await describeMemberships([updated], { fullMobile: true, history: true }))[0];
      } }),
  ];
}
