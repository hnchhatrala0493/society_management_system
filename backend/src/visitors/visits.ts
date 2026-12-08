import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { allows, authorityFor, flatsWith, requirePermission } from '../access/authority.js';
import type { Config } from '../config.js';
import { emit, flatResidentIds, notify, rooms } from '../core/events.js';
import { cursorQuery, define, notFound, page, type Limiter } from '../core/routes.js';
import { HttpError } from '../http.js';
import { audit } from '../platform/models.js';
import { Block, Flat, Visitor, visitorStatuses, type VisitorRecord } from '../resident/models.js';
import { categories, flatLabels, guardAssignment, mobile, phrase, residentFlat, settingsOf, vehicle, visitorView, visitStateConflict } from './common.js';

const entryInput = z.strictObject({
  submissionId: z.uuid(), flatId: objectId, name: phrase(80), mobileNumber: mobile.optional(), purpose: phrase(120),
  category: z.enum(categories).default('Guest'), visitorType: z.enum(['WALK_IN', 'SERVICE_PROVIDER']).default('WALK_IN'),
  vehicleNumber: vehicle.optional(), visitorCount: z.number().int().min(1).max(20).default(1),
}).refine(row => !['Cab', 'Vehicle'].includes(row.category) || Boolean(row.vehicleNumber), { path: ['vehicleNumber'], message: 'Vehicle number required' });
const historyInput = z.strictObject({ ...cursorQuery, societyId: objectId.optional(), status: z.enum([...visitorStatuses, 'EXPIRED']).optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() });
const decisionInput = z.strictObject({ reason: z.string().trim().max(200).regex(/^[^\p{Cc}<>]*$/u).optional() }).optional();
type Filter = Record<string, unknown>;
const live = (now: Date) => ({ approvalExpiresAt: { $gt: now } });

async function loadVisit(id: string) {
  const row = await Visitor.findById(objectId.parse(id)).lean();
  if (!row) throw notFound('Visitor');
  return row;
}

async function view(row: Parameters<typeof visitorView>[0]) {
  return visitorView(row, await flatLabels([row.flatId]));
}

export function visitRoutes(config: Config, limit: Limiter) {
  return [
    define({ method: 'post', path: '/visitors/entry-request', tag: 'Visitors', summary: 'Register a visitor at the gate and ask the flat to approve. Idempotent per submissionId',
      roles: 'SECURITY_GUARD on a current gate shift', body: entryInput, status: 201, run: async ({ identity, body }) => {
        const assignment = await guardAssignment(identity);
        await limit('visitor-entry', identity.claims.sub, 30, 60);
        const { societyId, gateId } = assignment;
        const flat = await Flat.findOne({ _id: body.flatId, societyId, status: 'ACTIVE' }).select('blockId').lean();
        if (!flat || !await Block.exists({ _id: flat.blockId, societyId, status: 'ACTIVE' })) throw notFound('Flat');
        const id = new Types.ObjectId(createHash('sha256').update(JSON.stringify(['guard-visitor', societyId, gateId, assignment.guardId, body.submissionId])).digest('hex').slice(0, 24));
        const retry = await Visitor.findOne({ _id: id, societyId }).lean();
        if (retry) return { ...(await view(retry)), duplicate: true };
        const now = new Date();
        // Block a second open entry for the same person and flat: pending or approved within the window, or already inside.
        const person = body.mobileNumber ? { mobileNumber: body.mobileNumber } : { fullName: new RegExp('^' + body.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') };
        if (await Visitor.exists({ societyId, flatId: body.flatId, ...person, $or: [{ status: { $in: ['PENDING', 'APPROVED'] }, ...live(now) }, { status: 'CHECKED_IN' }] })) {
          throw visitStateConflict('DUPLICATE_ENTRY', 'This visitor already has an open entry for this flat');
        }
        const approvalRequired = (await settingsOf(societyId)).visitorApprovalRequired !== false;
        const row = await Visitor.create({ _id: id, societyId, flatId: body.flatId, gateId, guardId: assignment.guardId, fullName: body.name,
          mobileNumber: body.mobileNumber, purpose: body.purpose, category: body.category, visitorType: body.visitorType, vehicleNumber: body.vehicleNumber,
          visitorCount: body.visitorCount, source: 'GATE', createdBy: identity.claims.sub, lastGateActorId: identity.claims.sub,
          status: approvalRequired ? 'PENDING' : 'APPROVED', approvalExpiresAt: new Date(now.getTime() + config.VISITOR_APPROVAL_MINUTES * 60_000),
          approvalRequestedAt: now, approvalRequestCount: 1, ...(!approvalRequired && { decisionBy: identity.claims.sub, decidedAt: now }) });
        const visitor = await view(row.toObject());
        await notify(await flatResidentIds(societyId, body.flatId), societyId, { title: 'Visitor at the gate',
          message: body.name + ' (' + body.purpose + ')' + (approvalRequired ? ' is waiting for your approval' : ' has been admitted'),
          type: approvalRequired ? 'VISITOR_REQUESTED' : 'VISITOR_APPROVED', resourceType: 'Visitor', resourceId: visitor.id });
        emit([rooms.flat(societyId, body.flatId), rooms.gate(societyId, gateId)], 'visitor:requested', { visitor });
        await audit({ societyId, actorId: identity.claims.sub, action: 'visitor.entry_requested', resourceType: 'Visitor', resourceId: visitor.id });
        return { ...visitor, duplicate: false };
      } }),

    define({ method: 'get', path: '/visitors/pending', tag: 'Visitors', summary: 'Visitors waiting for your flat\'s approval', run: async ({ identity }) => {
      const scope = await residentFlat(identity, 'visitors:approve');
      const rows = await Visitor.find({ societyId: scope.societyId, flatId: scope.flatId, status: 'PENDING', ...live(new Date()) }).sort({ createdAt: -1 }).limit(50).lean();
      const labels = await flatLabels([scope.flatId]);
      return { items: rows.map(row => visitorView(row, labels)) };
    } }),

    define({ method: 'get', path: '/visitors/history', tag: 'Visitors', summary: 'Visit history: your active flat, or a whole society for staff with societyId',
      query: historyInput, run: async ({ identity, query }) => {
        let filter: Filter;
        if (query.societyId) {
          const authority = await requirePermission(identity.claims.sub, query.societyId, 'visitors:read');
          const flats = flatsWith(authority, 'visitors:read');
          filter = { societyId: query.societyId, ...(flats && { flatId: { $in: flats } }) };
        } else {
          const scope = await residentFlat(identity, 'visitors:read');
          filter = { societyId: scope.societyId, flatId: scope.flatId };
        }
        const now = new Date();
        if (query.status === 'EXPIRED') Object.assign(filter, { status: { $in: ['PENDING', 'APPROVED'] }, approvalExpiresAt: { $lte: now } });
        else if (query.status === 'PENDING' || query.status === 'APPROVED') Object.assign(filter, { status: query.status, ...live(now) });
        else if (query.status) filter.status = query.status;
        if (query.from || query.to) filter.createdAt = { ...(query.from && { $gte: new Date(query.from) }), ...(query.to && { $lt: new Date(query.to) }) };
        if (query.before) filter._id = { $lt: query.before };
        const rows = await Visitor.find(filter as never).sort({ _id: -1 }).limit(query.limit + 1).lean<Array<VisitorRecord & { _id: Types.ObjectId }>>();
        const labels = await flatLabels(rows.map(row => row.flatId));
        return page(rows.map(row => visitorView(row, labels)), query.limit);
      } }),

    define({ method: 'get', path: '/visitors/:id', tag: 'Visitors', summary: 'One visit: flat members, society staff and guards of the society',
      run: async ({ identity, params }) => {
        const row = await loadVisit(params.id!);
        if (!allows(await authorityFor(identity.claims.sub, String(row.societyId)), 'visitors:read', String(row.flatId))) throw notFound('Visitor');
        return view(row);
      } }),

    ...(['approve', 'reject'] as const).map(action => define({ method: 'post', path: '/visitors/:id/' + action, tag: 'Visitors',
      summary: action === 'approve' ? 'Approve a visitor waiting at the gate' : 'Deny a visitor waiting at the gate',
      roles: 'Approved member of the visitor\'s flat', body: decisionInput, run: async ({ identity, params, body }) => {
        const existing = await loadVisit(params.id!);
        const authority = await authorityFor(identity.claims.sub, String(existing.societyId));
        if (!allows(authority, 'visitors:read', String(existing.flatId))) throw notFound('Visitor');
        // Decisions belong to the household, not to staff: membership of the flat plus visitors:approve on it.
        if (!authority.flatIds.includes(String(existing.flatId)) || !allows(authority, 'visitors:approve', String(existing.flatId))) {
          throw new HttpError(403, 'FORBIDDEN', 'Only a member of this flat can decide');
        }
        const now = new Date();
        const status = action === 'approve' ? 'APPROVED' : 'REJECTED';
        const reason = action === 'reject' && body?.reason ? body.reason : undefined;
        const row = await Visitor.findOneAndUpdate({ _id: existing._id, societyId: existing.societyId, flatId: existing.flatId, status: 'PENDING', ...live(now) },
          { $set: { status, decisionBy: identity.claims.sub, decidedAt: now, ...(reason && { rejectionReason: reason }) } }, { returnDocument: 'after' }).lean();
        if (!row) throw visitStateConflict();
        const visitor = await view(row);
        const societyId = String(row.societyId);
        emit([rooms.flat(societyId, String(row.flatId)), ...(row.gateId ? [rooms.gate(societyId, String(row.gateId))] : [])], 'visitor:' + (action === 'approve' ? 'approved' : 'rejected'), { visitor });
        await audit({ societyId, actorId: identity.claims.sub, action: 'visitor.' + status.toLowerCase(), resourceType: 'Visitor', resourceId: visitor.id,
          changedFields: ['status', ...(reason ? ['rejectionReason'] : [])] });
        return visitor;
      } })),

    ...(['check-in', 'check-out'] as const).map(action => define({ method: 'post', path: '/visitors/:id/' + action, tag: 'Visitors',
      summary: action === 'check-in' ? 'Record entry of an approved visitor' : 'Record exit of a visitor inside',
      roles: 'SECURITY_GUARD on a current gate shift', run: async ({ identity, params }) => {
        const assignment = await guardAssignment(identity);
        const existing = await loadVisit(params.id!);
        if (String(existing.societyId) !== assignment.societyId) throw notFound('Visitor');
        const now = new Date();
        const entering = action === 'check-in';
        const row = await Visitor.findOneAndUpdate(entering
          ? { _id: existing._id, societyId: assignment.societyId, status: 'APPROVED', decisionBy: { $type: 'objectId' }, ...live(now) }
          : { _id: existing._id, societyId: assignment.societyId, status: 'CHECKED_IN' },
        { $set: entering ? { status: 'CHECKED_IN', checkedInAt: now, checkInGateId: assignment.gateId, checkedInBy: identity.claims.sub, lastGateActorId: identity.claims.sub }
          : { status: 'CHECKED_OUT', checkedOutAt: now, checkOutGateId: assignment.gateId, checkedOutBy: identity.claims.sub, lastGateActorId: identity.claims.sub } },
        { returnDocument: 'after' }).lean();
        if (!row) {
          const current = (await Visitor.findById(existing._id).select('status').lean())?.status;
          if (entering && (current === 'CHECKED_IN' || current === 'CHECKED_OUT')) throw visitStateConflict('ALREADY_CHECKED_IN', 'This visitor has already entered');
          if (!entering && current === 'CHECKED_OUT') throw visitStateConflict('ALREADY_CHECKED_OUT', 'This visitor has already left');
          throw visitStateConflict(entering ? 'NOT_APPROVED' : 'NOT_INSIDE', entering ? 'The visitor is not approved or the approval expired' : 'The visitor is not inside');
        }
        const visitor = await view(row);
        const societyId = assignment.societyId;
        await notify(await flatResidentIds(societyId, row.flatId), societyId, { title: entering ? 'Visitor entered' : 'Visitor left',
          message: visitor.name + (entering ? ' entered the society' : ' left the society'), type: entering ? 'VISITOR_CHECKED_IN' : 'VISITOR_CHECKED_OUT',
          resourceType: 'Visitor', resourceId: visitor.id });
        emit([rooms.flat(societyId, String(row.flatId)), rooms.gate(societyId, assignment.gateId), rooms.society(societyId)], 'visitor:' + (entering ? 'checked-in' : 'checked-out'), { visitor });
        await audit({ societyId, actorId: identity.claims.sub, action: 'visitor.' + (entering ? 'checked_in' : 'checked_out'), resourceType: 'Visitor', resourceId: visitor.id });
        return visitor;
      } })),
  ];
}
