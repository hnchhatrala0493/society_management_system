import type { Request } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { flatResidentIds, notify } from '../../../backend/src/core/events';
import { changeComplaint, Complaint, complaintCategories, complaintPriorities, complaintStatuses, complaintView, officeMessage, tellFlat, text,
  type ComplaintStatus } from '../../../backend/src/helpdesk/core';
import { HttpError } from '../../../backend/src/http';
import { formatFlat } from '../../../backend/src/residents/views';
import { Block, Delivery, Flat, MaintenanceRequest } from '../../../backend/src/resident/models';
import { requireActiveSociety, type Permission } from './access';
import { AuditLog } from './setup/models';

/*
 * The society office's service desk in the Admin Portal: helpdesk complaints raised in the Resident App, progressing
 * repair requests, and handing parcels over. The society always comes from the session; every record is looked up inside it.
 * Each change writes an audit entry and tells the residents of the flat.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string; platform?: boolean };
type Actor = { userId: string; context: Awaited<ReturnType<typeof requireActiveSociety>> };
type Route = { method: 'get' | 'post'; path: string; permission: Permission; body?: z.ZodType; output: z.ZodType; id?: boolean; query?: string[];
  run: (actor: Actor, req: Request) => Promise<unknown> };
const anything = z.any();
const page = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });
const idOf = (req: Request) => objectId.parse(req.params.id);
/** "A-101" labels, as the Resident App shows them. */
async function flatLabels(ids: Types.ObjectId[]) {
  const flats = await Flat.find({ _id: { $in: [...new Set(ids.map(String))] } }).select('blockId flatNumber').lean<{ _id: Types.ObjectId; blockId: Types.ObjectId; flatNumber: string }[]>();
  const blocks = await Block.find({ _id: { $in: flats.map(row => row.blockId) } }).select('blockCode').lean<{ _id: Types.ObjectId; blockCode?: string }[]>();
  const codes = new Map(blocks.map(row => [String(row._id), row.blockCode ?? '']));
  return new Map(flats.map(row => [String(row._id), formatFlat(codes.get(String(row.blockId)) ?? '', row.flatNumber)]));
}
type RepairRow = { _id: Types.ObjectId; flatId: Types.ObjectId; title?: string | null; status: string; assignedTo?: string | null; officeNote?: string | null; resolvedAt?: Date | null };
type ParcelRow = { _id: Types.ObjectId; flatId: Types.ObjectId; carrier?: string | null; status: string; collectedAt?: Date | null; collectedByName?: string | null };

/** Office transitions. A resident closes or reopens from RESOLVED in the Resident App. */
const officeMoves: Record<ComplaintStatus, readonly ComplaintStatus[]> = {
  OPEN: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'], IN_PROGRESS: ['RESOLVED', 'CLOSED', 'OPEN'], RESOLVED: ['IN_PROGRESS', 'CLOSED'], CLOSED: [],
};
const repairStatuses = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REOPENED'] as const;
const repairMoves: Record<string, readonly string[]> = {
  OPEN: ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], REOPENED: ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], ASSIGNED: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['RESOLVED', 'CLOSED'], RESOLVED: ['CLOSED', 'REOPENED'], CLOSED: ['REOPENED'],
};
const repairLabels: Record<string, string> = { ASSIGNED: 'assigned', IN_PROGRESS: 'in progress', RESOLVED: 'resolved', CLOSED: 'closed', REOPENED: 'reopened', OPEN: 'open' };

export const serviceDeskInputs = {
  complaintStatus: z.strictObject({ status: z.enum(complaintStatuses), note: text(1000).optional(),
    priority: z.enum(complaintPriorities).optional(), assignedTo: z.string().trim().max(80).optional() })
    .refine(value => value.status !== 'CLOSED' || Boolean(value.note), { path: ['note'], message: 'Say why the complaint is closed' }),
  complaintComment: z.strictObject({ note: text(1000) }),
  repairStatus: z.strictObject({ status: z.enum(repairStatuses), note: z.string().trim().max(500).optional(), assignedTo: z.string().trim().max(80).optional() }),
  deliveryHandover: z.strictObject({ status: z.enum(['COLLECTED', 'RETURNED']), collectedByName: z.string().trim().min(1).max(80).optional() })
    .refine(value => value.status !== 'COLLECTED' || Boolean(value.collectedByName), { path: ['collectedByName'], message: 'Who collected the parcel?' }),
};

async function audit(actor: Actor, action: string, resourceType: string, resourceId: Types.ObjectId | string) {
  await AuditLog.create({ societyId: actor.context.id, actorId: actor.userId, actorRole: actor.context.role, action, resourceType, resourceId });
}

export function serviceDeskRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    // Helpdesk complaints
    { method: 'get', path: '/admin/complaints', permission: 'maintenance:read', output: anything, query: ['status', 'category', 'page', 'limit'], async run(actor, req) {
      const query = page.extend({ status: z.enum([...complaintStatuses, 'ACTIVE']).optional(), category: z.enum(complaintCategories).optional() }).strict().parse(req.query);
      const filter = { societyId: actor.context.id, ...(query.status === 'ACTIVE' ? { status: { $in: ['OPEN', 'IN_PROGRESS'] } } : query.status ? { status: query.status } : {}),
        ...(query.category && { category: query.category }) };
      const [rows, total, counts] = await Promise.all([
        Complaint.find(filter as never).select('-updates').sort({ _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
        Complaint.countDocuments(filter as never),
        Complaint.aggregate<{ _id: string; n: number }>([{ $match: { societyId: new Types.ObjectId(actor.context.id) } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      ]);
      const labels = await flatLabels(rows.map(row => row.flatId));
      return { items: await Promise.all(rows.map(row => complaintView(row as never, { flat: labels.get(String(row.flatId)), side: 'OFFICE' }))),
        counts: Object.fromEntries(complaintStatuses.map(status => [status, counts.find(item => item._id === status)?.n ?? 0])),
        pagination: { page: query.page, limit: query.limit, total }, categories: complaintCategories };
    } },
    { method: 'get', path: '/admin/complaints/:id', id: true, permission: 'maintenance:read', output: anything, async run(actor, req) {
      const row = await Complaint.findOne({ _id: idOf(req), societyId: actor.context.id }).lean();
      if (!row) throw new HttpError(404, 'NOT_FOUND', 'Complaint not found');
      const labels = await flatLabels([row.flatId]);
      return complaintView(row as never, { flat: labels.get(String(row.flatId)), side: 'OFFICE', detail: true });
    } },
    { method: 'post', path: '/admin/complaints/:id/status', id: true, permission: 'maintenance:manage', body: serviceDeskInputs.complaintStatus, output: anything, async run(actor, req) {
      const input = serviceDeskInputs.complaintStatus.parse(req.body);
      const from = (Object.keys(officeMoves) as ComplaintStatus[]).filter(status => officeMoves[status].includes(input.status));
      const row = await changeComplaint({ _id: idOf(req), societyId: actor.context.id }, from, { actorId: actor.userId, side: 'OFFICE', status: input.status, note: input.note,
        priority: input.priority, ...(input.assignedTo !== undefined && { assignedTo: input.assignedTo }) });
      await tellFlat(row as never, officeMessage(row as never, input.status, input.note));
      const labels = await flatLabels([row.flatId]);
      return complaintView(row, { flat: labels.get(String(row.flatId)), side: 'OFFICE', detail: true });
    } },
    { method: 'post', path: '/admin/complaints/:id/comments', id: true, permission: 'maintenance:manage', body: serviceDeskInputs.complaintComment, output: anything, async run(actor, req) {
      const input = serviceDeskInputs.complaintComment.parse(req.body);
      const row = await changeComplaint({ _id: idOf(req), societyId: actor.context.id }, ['OPEN', 'IN_PROGRESS', 'RESOLVED'], { actorId: actor.userId, side: 'OFFICE', note: input.note });
      await tellFlat(row as never, officeMessage(row as never, undefined, input.note));
      const labels = await flatLabels([row.flatId]);
      return complaintView(row, { flat: labels.get(String(row.flatId)), side: 'OFFICE', detail: true });
    } },

    // Repair requests
    { method: 'post', path: '/admin/maintenance/requests/:id/status', id: true, permission: 'maintenance:manage', body: serviceDeskInputs.repairStatus, output: anything, async run(actor, req) {
      const input = serviceDeskInputs.repairStatus.parse(req.body);
      const from = Object.keys(repairMoves).filter(status => repairMoves[status]!.includes(input.status));
      const set: Record<string, unknown> = { status: input.status, ...(input.note !== undefined && { officeNote: input.note || null }),
        ...(input.assignedTo !== undefined && { assignedTo: input.assignedTo || null }), ...(input.status === 'RESOLVED' && { resolvedAt: new Date() }) };
      const row = await MaintenanceRequest.findOneAndUpdate({ _id: idOf(req), societyId: actor.context.id, status: { $in: from } }, { $set: set },
        { returnDocument: 'after', runValidators: true }).lean<RepairRow>();
      if (!row) {
        const current = await MaintenanceRequest.findOne({ _id: idOf(req), societyId: actor.context.id }).select('status').lean<RepairRow>();
        if (!current) throw new HttpError(404, 'NOT_FOUND', 'Repair request not found');
        throw new HttpError(409, 'INVALID_STATUS', 'A ' + current.status.toLowerCase().replace('_', ' ') + ' request cannot be marked ' + repairLabels[input.status]);
      }
      await audit(actor, 'maintenance.request.status_' + input.status.toLowerCase(), 'MaintenanceRequest', row._id);
      await notify(await flatResidentIds(actor.context.id, row.flatId), actor.context.id, { title: 'Repair request ' + repairLabels[input.status],
        message: '"' + (row.title ?? 'Your request') + '" is now ' + repairLabels[input.status] + '.' + (input.assignedTo ? ' Assigned to ' + input.assignedTo + '.' : '') + (input.note ? ' ' + input.note : ''),
        type: 'MAINTENANCE_REQUEST_UPDATED', resourceType: 'MaintenanceRequest', resourceId: String(row._id) });
      return { id: String(row._id), status: row.status, assignedTo: row.assignedTo ?? null, officeNote: row.officeNote ?? null, resolvedAt: row.resolvedAt?.toISOString() ?? null };
    } },

    // Parcels
    { method: 'post', path: '/admin/deliveries/:id/handover', id: true, permission: 'deliveries:manage', body: serviceDeskInputs.deliveryHandover, output: anything, async run(actor, req) {
      const input = serviceDeskInputs.deliveryHandover.parse(req.body);
      const now = new Date();
      const row = await Delivery.findOneAndUpdate({ _id: idOf(req), societyId: actor.context.id, status: 'PENDING' }, { $set: { status: input.status,
        ...(input.status === 'COLLECTED' && { collectedAt: now, collectedByName: input.collectedByName, collectionHandledBy: actor.userId }) } },
      { returnDocument: 'after' }).lean<ParcelRow>();
      if (!row) {
        if (!await Delivery.exists({ _id: idOf(req), societyId: actor.context.id })) throw new HttpError(404, 'NOT_FOUND', 'Delivery not found');
        throw new HttpError(409, 'ALREADY_HANDLED', 'This parcel was already collected or returned');
      }
      await audit(actor, 'delivery.' + input.status.toLowerCase(), 'Delivery', row._id);
      await notify(await flatResidentIds(actor.context.id, row.flatId), actor.context.id, { title: input.status === 'COLLECTED' ? 'Parcel collected' : 'Parcel returned',
        message: input.status === 'COLLECTED' ? 'Your parcel' + (row.carrier ? ' from ' + row.carrier : '') + ' was collected by ' + input.collectedByName + '.'
          : 'Your parcel' + (row.carrier ? ' from ' + row.carrier : '') + ' was returned to the sender.', type: 'DELIVERY_' + input.status, resourceType: 'Delivery', resourceId: String(row._id) });
      return { id: String(row._id), status: row.status, collectedAt: row.collectedAt?.toISOString() ?? null, collectedByName: row.collectedByName ?? null };
    } },
  ];
  return entries.map(entry => ({
    method: entry.method, path: entry.path, body: entry.body, output: entry.output, id: entry.id, authenticated: true, permission: entry.permission,
    queryParameters: (entry.query ?? []).map(name => ({ name, in: 'query', required: false, schema: { type: 'string' } })),
    async run(req: Request) {
      const { claims, adminActiveSocietyId } = await identity(req);
      const context = await requireActiveSociety(claims.sub, adminActiveSocietyId, entry.permission);
      return entry.run({ userId: claims.sub, context }, req);
    },
  }));
}
