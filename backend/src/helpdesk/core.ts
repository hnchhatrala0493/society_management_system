import mongoose, { model, Schema, Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { flatResidentIds, notify } from '../core/events.js';
import { conflict, notFound } from '../core/routes.js';

/*
 * Helpdesk complaints. A resident raises one for the active flat (Resident App, /resident/complaints); the society office
 * progresses it in the Admin Portal (/admin/complaints, web/backend/src/complaints-admin.ts). Both sides write one
 * timeline on the record, so the resident always sees what the office did and why.
 *
 * Status: OPEN -> IN_PROGRESS -> RESOLVED -> CLOSED. A resident can reopen a RESOLVED complaint within 7 days, or close it.
 * Repairs inside the flat stay repair requests (/resident/maintenance-requests); complaints are about the society.
 *
 * This file is shared with the Admin API, so it imports nothing that registers the Resident API's platform models.
 */
export const complaintCategories = ['Security', 'Cleanliness', 'Noise', 'Parking', 'Water supply', 'Electricity', 'Lift', 'Neighbour', 'Staff behaviour', 'Common area', 'Other'] as const;
export const complaintStatuses = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export const complaintPriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type ComplaintStatus = typeof complaintStatuses[number];
export const REOPEN_DAYS = 7;
export const MAX_OPEN_PER_FLAT = 20;
const MAX_UPDATES = 100;
const oid = Schema.Types.ObjectId;

const update = new Schema({ at: { type: Date, required: true }, by: { type: oid, ref: 'User', required: true }, side: { type: String, enum: ['RESIDENT', 'OFFICE'], required: true },
  status: { type: String, enum: complaintStatuses }, note: { type: String, maxlength: 1000 } }, { _id: true });
export const Complaint = model('Complaint', new Schema({
  societyId: { type: oid, ref: 'Society', required: true }, flatId: { type: oid, ref: 'Flat', required: true }, raisedBy: { type: oid, ref: 'User', required: true },
  number: { type: Number, required: true }, category: { type: String, enum: complaintCategories, required: true }, title: { type: String, required: true, maxlength: 120 },
  description: { type: String, required: true, maxlength: 2000 }, priority: { type: String, enum: complaintPriorities, default: 'MEDIUM', required: true },
  status: { type: String, enum: complaintStatuses, default: 'OPEN', required: true }, assignedTo: { type: String, maxlength: 80 },
  resolvedAt: Date, closedAt: Date, updates: { type: [update], default: [] },
}, { collection: 'complaints', timestamps: true, strict: 'throw' })
  .index({ societyId: 1, status: 1, createdAt: -1 }).index({ societyId: 1, flatId: 1, createdAt: -1 }).index({ societyId: 1, number: 1 }, { unique: true }));

export const text = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{Cc}]|[\t\n\r])+$/u, 'Remove control characters');

export type ComplaintRow = { _id: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; raisedBy: Types.ObjectId; number: number; category: string; title: string; description: string;
  priority: string; status: string; assignedTo?: string | null; resolvedAt?: Date | null; closedAt?: Date | null; createdAt: Date; updatedAt: Date;
  updates?: { _id: Types.ObjectId; at: Date; by: Types.ObjectId; side: string; status?: string | null; note?: string | null }[] };

/** One complaint as both apps show it. Office staff appear as "Society office", never by name or number. */
export async function complaintView(row: ComplaintRow, options: { flat?: string | null; viewerId?: string; side: 'RESIDENT' | 'OFFICE'; detail?: boolean }) {
  const names = options.detail ? new Map((await User.find({ _id: { $in: [row.raisedBy, ...(row.updates ?? []).map(item => item.by)] } }).select('fullName').lean())
    .map(user => [String(user._id), user.fullName ?? null])) : new Map<string, string | null>();
  const reopenUntil = row.status === 'RESOLVED' && row.resolvedAt ? new Date(row.resolvedAt.getTime() + REOPEN_DAYS * 86_400_000) : null;
  return {
    id: String(row._id), number: row.number, reference: 'C-' + String(row.number).padStart(5, '0'), category: row.category, title: row.title, description: row.description,
    priority: row.priority, status: row.status, flat: options.flat ?? null, assignedTo: row.assignedTo ?? null,
    raisedByMe: options.viewerId ? String(row.raisedBy) === options.viewerId : false,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null, closedAt: row.closedAt?.toISOString() ?? null,
    canReopen: Boolean(reopenUntil && reopenUntil > new Date()), canClose: row.status === 'RESOLVED', canComment: row.status !== 'CLOSED',
    ...(options.detail && {
      raisedBy: options.side === 'OFFICE' ? names.get(String(row.raisedBy)) ?? null : undefined,
      updates: (row.updates ?? []).map(item => ({ id: String(item._id), at: item.at.toISOString(), side: item.side, status: item.status ?? null, note: item.note ?? null,
        by: item.side === 'OFFICE' && options.side === 'RESIDENT' ? 'Society office' : names.get(String(item.by)) ?? (item.side === 'OFFICE' ? 'Society office' : 'Resident') })),
    }),
  };
}

const statusLabels: Record<ComplaintStatus, string> = { OPEN: 'reopened', IN_PROGRESS: 'in progress', RESOLVED: 'resolved', CLOSED: 'closed' };

/**
 * Applies a change atomically: only from the expected statuses, appending one timeline entry. Returns the updated record,
 * or throws INVALID_STATUS when someone else changed it first.
 */
export async function changeComplaint(filter: { _id: Types.ObjectId | string; societyId: string }, from: readonly string[], change: { actorId: string; side: 'RESIDENT' | 'OFFICE';
  status?: ComplaintStatus; note?: string; priority?: string; assignedTo?: string | null }) {
  const now = new Date();
  const set: Record<string, unknown> = {};
  if (change.status) set.status = change.status;
  if (change.status === 'RESOLVED') set.resolvedAt = now;
  if (change.status === 'CLOSED') set.closedAt = now;
  if (change.status === 'OPEN' || change.status === 'IN_PROGRESS') Object.assign(set, { resolvedAt: null, closedAt: null });
  if (change.priority) set.priority = change.priority;
  if (change.assignedTo !== undefined) set.assignedTo = change.assignedTo || null;
  const row = await Complaint.findOneAndUpdate({ ...filter, status: { $in: from }, [`updates.${MAX_UPDATES - 1}`]: { $exists: false } } as never, {
    $set: set, $push: { updates: { at: now, by: change.actorId, side: change.side, ...(change.status && { status: change.status }), ...(change.note && { note: change.note }) } },
  }, { returnDocument: 'after', runValidators: true }).lean<ComplaintRow>();
  if (!row) {
    const current = await Complaint.findOne(filter as never).select('status updates').lean<ComplaintRow>();
    if (!current) throw notFound('Complaint');
    if ((current.updates?.length ?? 0) >= MAX_UPDATES) throw conflict('TOO_MANY_UPDATES', 'This complaint has reached its update limit. Raise a new one.');
    throw conflict('INVALID_STATUS', 'This complaint is ' + current.status.toLowerCase().replace('_', ' ') + ' and cannot be changed this way');
  }
  await writeAudit({ societyId: filter.societyId, actorId: change.actorId, action: 'complaint.' + (change.status ? 'status_' + change.status.toLowerCase() : 'commented'),
    resourceType: 'Complaint', resourceId: String(row._id) });
  return row;
}

/** Tells the flat's residents about an office update. */
export async function tellFlat(row: ComplaintRow, message: string) {
  await notify(await flatResidentIds(String(row.societyId), row.flatId), String(row.societyId), { title: 'Complaint C-' + String(row.number).padStart(5, '0'),
    message, type: 'COMPLAINT_UPDATED', resourceType: 'Complaint', resourceId: String(row._id) });
}
export const officeMessage = (row: ComplaintRow, status?: ComplaintStatus, note?: string) =>
  (status ? 'Your complaint "' + row.title + '" is now ' + statusLabels[status] + '.' : 'The society office replied to "' + row.title + '".') + (note ? ' ' + note : '');

/** Writes to the shared audit log through whichever API registered the AuditLog model (both use the `auditlogs` collection). */
export async function writeAudit(entry: { societyId: string; actorId: string; action: string; resourceType: string; resourceId: string; actorRole?: string }) {
  await mongoose.model('AuditLog').create(entry);
}
