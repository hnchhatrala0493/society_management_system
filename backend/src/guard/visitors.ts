import { createHash } from 'node:crypto';
import { Types, type QueryFilter } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { HttpError } from '../http.js';
import { Block, Flat, Society, Visitor, type VisitorRecord } from '../resident/models.js';
import { membershipContext, type Identity } from '../resident/service.js';
import type { resolveAssignments } from './service.js';

export type Assignment = ReturnType<typeof resolveAssignments>[number];
const phrase = (limit: number) => z.string().trim().min(1).max(limit).regex(/^[^\p{Cc}]+$/u);
const categories = ['Guest', 'Delivery', 'Cab', 'Domestic staff', 'Service provider', 'Contractor', 'Vehicle', 'Other'] as const;
export const visitorInput = z.strictObject({
  submissionId: z.uuid(), flatId: objectId, name: phrase(80), purpose: phrase(120), category: z.enum(categories),
  vehicleNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{4,16}$/).optional(),
}).refine(row => !['Cab', 'Vehicle'].includes(row.category) || Boolean(row.vehicleNumber), { path: ['vehicleNumber'], message: 'Vehicle number required' });
export const listInput = z.strictObject({ before: objectId.optional() });
export const decisionInput = z.strictObject({ decision: z.enum(['APPROVED', 'REJECTED']) });
export const transitions = { 'check-in': ['APPROVED', 'CHECKED_IN'], 'check-out': ['CHECKED_IN', 'CHECKED_OUT'],
  cancel: ['PENDING', 'CANCELLED'] } as const;
type Action = keyof typeof transitions;
const missing = () => new HttpError(404, 'VISIT_NOT_FOUND', 'Visitor request unavailable');
const conflict = () => new HttpError(409, 'VISIT_STATE_CONFLICT', 'Visitor state changed or the request expired');
const scope = (assignment: Assignment) => ({ societyId: assignment.societyId, gateId: assignment.gateId });
const fields = 'fullName purpose category vehicleNumber flatId status createdAt approvalExpiresAt checkedInAt checkedOutAt';
type VisitorView = { _id: Types.ObjectId; flatId: Types.ObjectId; fullName?: string | null; purpose?: string | null; category?: string | null;
  vehicleNumber?: string | null; status: string; createdAt: Date; approvalExpiresAt?: Date | null; checkedInAt?: Date | null; checkedOutAt?: Date | null };

export function visitorView(row: VisitorView, now = new Date()) {
  return { id: String(row._id), flatId: String(row.flatId), name: row.fullName ?? '', purpose: row.purpose ?? '',
    category: row.category ?? 'Other', vehicleNumber: row.vehicleNumber ?? null, createdAt: row.createdAt.toISOString(),
    status: ['PENDING', 'APPROVED'].includes(row.status) && row.approvalExpiresAt && row.approvalExpiresAt <= now ? 'EXPIRED' : row.status,
    expiresAt: row.approvalExpiresAt ?? null, checkedInAt: row.checkedInAt ?? null, checkedOutAt: row.checkedOutAt ?? null };
}

export async function guardFlats(assignment: Assignment, before?: string) {
  const blocks = await Block.find({ societyId: assignment.societyId, status: 'ACTIVE' }).select('blockName').lean();
  const labels = new Map(blocks.map(block => [String(block._id), block.blockName]));
  const rows = await Flat.find({ societyId: assignment.societyId, status: 'ACTIVE', blockId: { $in: blocks.map(row => row._id) },
    ...(before && { _id: { $lt: before } }) }).select('blockId flatNumber').sort({ _id: -1 }).limit(51).lean();
  const items = rows.slice(0, 50).map(row => ({ id: String(row._id), label: labels.get(String(row.blockId)) + ' · ' + row.flatNumber }));
  return { items, nextCursor: rows.length > 50 ? items.at(-1)?.id ?? null : null };
}

export async function guardVisits(assignment: Assignment, before?: string) {
  const rows = await visitPage(scope(assignment), before);
  const items = rows.slice(0, 50).map(row => visitorView(row));
  return { items, nextCursor: rows.length > 50 ? items.at(-1)?.id ?? null : null };
}

export async function guardVisit(assignment: Assignment, id: string) {
  const row = await Visitor.findOne({ _id: id, ...scope(assignment) }).select(fields).lean();
  if (!row) throw missing();
  return visitorView(row);
}

export async function requestVisit(assignment: Assignment, input: z.infer<typeof visitorInput>) {
  const flat = await Flat.findOne({ _id: input.flatId, societyId: assignment.societyId, status: 'ACTIVE' }).select('blockId').lean();
  if (!flat || !await Block.exists({ _id: flat.blockId, societyId: assignment.societyId, status: 'ACTIVE' })) {
    throw new HttpError(404, 'FLAT_NOT_FOUND', 'Flat unavailable');
  }
  const id = new Types.ObjectId(createHash('sha256').update(JSON.stringify(['guard-visitor', assignment.societyId, assignment.gateId, assignment.guardId, input.submissionId])).digest('hex').slice(0, 24));
  const now = new Date();
  const record = { ...scope(assignment), guardId: assignment.guardId, flatId: input.flatId,
    fullName: input.name, category: input.category, purpose: input.purpose, vehicleNumber: input.vehicleNumber };
  try {
    const row = await Visitor.create({ _id: id, ...record, status: 'PENDING', approvalExpiresAt: new Date(now.getTime() + 900_000) });
    return visitorView(row);
  } catch (error) {
    if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 11000) throw error;
    const row = await Visitor.findOne({ _id: id, ...record, vehicleNumber: input.vehicleNumber ?? { $exists: false } }).select(fields).lean();
    if (!row) throw conflict();
    return visitorView(row);
  }
}

export async function updateVisit(assignment: Assignment, id: string, action: Action, actorId: string) {
  const [previous, next] = transitions[action];
  const now = new Date();
  const filter = { _id: id, ...scope(assignment) };
  const row = await Visitor.findOneAndUpdate({ ...filter, status: previous,
    ...(action === 'check-in' && { decisionBy: { $type: 'objectId' }, approvalExpiresAt: { $gt: now } }),
  }, { $set: { status: next, lastGateActorId: actorId,
    ...(action === 'check-in' && { checkedInAt: now }), ...(action === 'check-out' && { checkedOutAt: now }),
  } }, { returnDocument: 'after' }).select(fields).lean();
  if (row) return visitorView(row);
  const existing = await Visitor.findOne(filter).select(fields).lean();
  if (!existing) throw missing();
  if (existing.status === next) return visitorView(existing);
  throw conflict();
}

async function residentScope(identity: Identity) {
  const { active } = await membershipContext(identity);
  if (!active) throw new HttpError(403, 'MEMBERSHIP_REQUIRED', 'An approved active flat membership is required');
  if (!await Society.exists({ _id: active.society.id, status: 'ACTIVE', 'moduleConfig.visitors': true })) {
    throw new HttpError(403, 'VISITOR_MODULE_DISABLED', 'Visitor management is disabled');
  }
  return { societyId: active.society.id, flatId: active.flat.id, gateId: { $type: 'objectId' as const } };
}

async function visitPage(filter: QueryFilter<VisitorRecord>, before?: string) {
  const anchor = before ? await Visitor.findOne({ ...filter, _id: before }).select('createdAt').lean() : undefined;
  if (before && !anchor) throw missing();
  return Visitor.find({ ...filter, ...(anchor && { $or: [
    { createdAt: { $lt: anchor.createdAt } }, { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
  ] }) }).select(fields).sort({ createdAt: -1, _id: -1 }).limit(51).lean();
}

export async function residentApprovals(identity: Identity, before?: string) {
  const filter = await residentScope(identity);
  const rows = await visitPage({ ...filter, status: 'PENDING', approvalExpiresAt: { $gt: new Date() } }, before);
  const items = rows.slice(0, 50).map(row => visitorView(row));
  return { items, nextCursor: rows.length > 50 ? items.at(-1)?.id ?? null : null };
}

export async function decideVisit(identity: Identity, id: string, decision: z.infer<typeof decisionInput>['decision']) {
  const filter = { _id: id, ...await residentScope(identity) };
  const now = new Date();
  const row = await Visitor.findOneAndUpdate({ ...filter, status: 'PENDING', approvalExpiresAt: { $gt: now } },
    { $set: { status: decision, decidedAt: now, decisionBy: identity.claims.sub } },
    { returnDocument: 'after' }).select(fields).lean();
  if (row) return visitorView(row);
  if (!await Visitor.exists(filter)) throw missing();
  throw conflict();
}

export async function guardCounts(assignment: Assignment) {
  const filter = scope(assignment);
  const now = new Date();
  const [pending, inside] = await Promise.all([
    Visitor.countDocuments({ ...filter, status: 'PENDING', approvalExpiresAt: { $gt: now } }),
    Visitor.countDocuments({ ...filter, status: 'CHECKED_IN' }),
  ]);
  return { pending, inside };
}
