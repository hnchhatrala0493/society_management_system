import mongoose, { type ClientSession, type Types } from 'mongoose';
import { z } from 'zod';
import { Session, User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { HttpError } from '../http.js';
import { Block, Flat, membershipStatuses, Notification, openRequestStatuses, roles, Society, SocietyMembership } from '../resident/models.js';
import { formatFlat } from '../residents/views.js';

/*
 * Society-office review of resident join requests (self-onboarding and legacy join requests alike).
 * Used by the Admin Web API; it carries no route or permission logic of its own: callers pass a reviewer whose
 * society comes from their authorized session, and every query here is scoped to that society.
 *
 * Rules:
 *  - The flat, its block and the society are re-validated at decision time; nothing the resident sent is trusted.
 *  - Approval needs the office to confirm OWNER or TENANT; selecting a flat never makes anyone an owner by itself.
 *    A second owner for a flat needs an explicit confirmAdditionalOwner.
 *  - Decisions are idempotent: repeating the decision already taken returns the request unchanged.
 *  - Status change and the resident's notification commit together when the server supports transactions.
 *  - Nobody reviews their own request.
 *
 * This module imports no Admin Web or platform model: the Admin Web API registers its own AuditLog model, so the
 * caller supplies the audit writer.
 */

export type Reviewer = {
  id: string;
  societyId: string;
  audit: (action: string, membershipId: string, session?: ClientSession) => Promise<void>;
};

/** Runs work in a transaction, or without one on a standalone server that cannot run transactions. */
export async function transactional<T>(work: (session?: ClientSession) => Promise<T>) {
  const session = await mongoose.startSession();
  try { return await session.withTransaction(() => work(session)); }
  catch (error) {
    const code = typeof error === 'object' && error && 'code' in error ? error.code : undefined;
    if (code === 20 || code === 263) return work(); // IllegalOperation (standalone server), OperationNotSupportedInTransaction
    throw error;
  } finally { await session.endSession(); }
}

/**
 * A session that never chose a membership uses the only one there is. Before a resident gets a second one, this pins their
 * sessions to the first, so that an approval does not take them out of the society they are using.
 */
export async function keepCurrentHome(userId: string) {
  const homes = await SocietyMembership.find({ userId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('societyId flatId').lean();
  const [home] = homes;
  if (!home || homes.length > 1 || !await Society.exists({ _id: home.societyId, status: 'ACTIVE' }) || !await Flat.exists({ _id: home.flatId, status: 'ACTIVE' })) return;
  await Session.updateMany({ userId, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() }, activeMembershipId: { $exists: false } }, { $set: { activeMembershipId: home._id } });
}

const note = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{Cc}<>]|[\n\r\t])+$/u, 'Remove control characters and angle brackets');
const queueStatus = z.enum(['OPEN', 'PENDING', 'NEEDS_INFORMATION', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']);
export const reviewSchemas = {
  list: z.strictObject({
    status: queueStatus.default('OPEN'),
    q: z.string().trim().max(60).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
  approve: z.strictObject({
    residentType: z.enum(['OWNER', 'TENANT']).describe('Confirmed by the society office; the type the resident asked for is not applied automatically'),
    note: note(500).optional(),
    confirmAdditionalOwner: z.boolean().optional().describe('Required when the flat already has an approved owner'),
  }),
  reject: z.strictObject({ reason: note(500) }),
  requestInformation: z.strictObject({ message: note(1000) }),
};

const person = z.object({ userId: objectId, fullName: z.string().nullable(), mobileNumber: z.string().nullable() });
const item = z.object({
  id: objectId, reference: z.string().nullable(), status: z.string(), source: z.enum(['SELF_ONBOARDING', 'JOIN_REQUEST']),
  requestedResidentType: z.string(), applicant: person,
  block: z.object({ id: objectId, name: z.string(), code: z.string() }).nullable(),
  flat: z.object({ id: objectId, number: z.string(), formattedNumber: z.string(), status: z.string() }).nullable(),
  submittedAt: z.iso.datetime().nullable(), reviewedAt: z.iso.datetime().nullable(),
});
export const reviewOutputs = {
  list: z.object({ items: z.array(item), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number() }),
    counts: z.object({ PENDING: z.number(), NEEDS_INFORMATION: z.number() }) }),
  detail: item.extend({
    residentType: z.string().describe('Current resident type; equals the requested one until the office decides'),
    decisionReason: z.string().nullable(), requestedInformation: z.string().nullable(), informationRequestedAt: z.iso.datetime().nullable(),
    informationResponse: z.string().nullable(), informationProvidedAt: z.iso.datetime().nullable(),
    applicantAccount: z.object({ mobileVerified: z.boolean(), accountCreatedAt: z.iso.datetime().nullable(), profileCompleted: z.boolean() }),
    occupancy: z.object({ approvedOwners: z.number(), approvedTenants: z.number(), otherOpenRequests: z.number() }),
    reviewedBy: person.omit({ mobileNumber: true }).nullable(),
    history: z.array(z.object({ status: z.string(), at: z.iso.datetime(), note: z.string().nullable(),
      actor: z.object({ userId: objectId, fullName: z.string().nullable(), role: z.enum(['RESIDENT', 'SOCIETY_OFFICE']) }) })),
    alreadyDecided: z.boolean().optional().describe('True when the call repeated a decision already taken'),
  }),
};

type Row = {
  _id: Types.ObjectId; userId: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; residentType: string; status: string;
  requestedResidentType?: string | null; source?: string | null; requestReference?: string | null; requestedAt?: Date | null; createdAt?: Date | null; reviewedAt?: Date | null;
  reviewedBy?: Types.ObjectId | null; approvedAt?: Date | null; approvedBy?: Types.ObjectId | null; decisionReason?: string | null;
  requestedInformation?: string | null; informationRequestedAt?: Date | null; informationResponse?: string | null; informationProvidedAt?: Date | null;
  statusHistory?: { status: string; at: Date; by: Types.ObjectId; reason?: string | null }[] | null;
};

const iso = (value?: Date | null) => value?.toISOString() ?? null;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const notFound = () => new HttpError(404, 'REQUEST_NOT_FOUND', 'No resident request with this id in your society');
type Status = typeof membershipStatuses[number];
const open: Status[] = [...openRequestStatuses];

async function summaries(rows: Row[]) {
  const [users, flats] = await Promise.all([
    User.find({ _id: { $in: rows.map(row => row.userId) } }).select('fullName mobileNumber').lean(),
    Flat.find({ _id: { $in: rows.map(row => row.flatId) } }).select('blockId flatNumber status').lean(),
  ]);
  const blocks = await Block.find({ _id: { $in: flats.map(flat => flat.blockId) } }).select('blockName blockCode').lean();
  const userBy = new Map(users.map(user => [String(user._id), user]));
  const flatBy = new Map(flats.map(flat => [String(flat._id), flat]));
  const blockBy = new Map(blocks.map(block => [String(block._id), block]));
  return rows.map(row => {
    const user = userBy.get(String(row.userId));
    const flat = flatBy.get(String(row.flatId));
    const block = flat ? blockBy.get(String(flat.blockId)) : undefined;
    return {
      id: String(row._id), reference: row.requestReference ?? null, status: row.status,
      source: row.source === 'SELF_ONBOARDING' ? 'SELF_ONBOARDING' as const : 'JOIN_REQUEST' as const,
      requestedResidentType: requestedType(row),
      applicant: { userId: String(row.userId), fullName: user?.fullName ?? null, mobileNumber: user?.mobileNumber ?? null },
      block: block ? { id: String(block._id), name: block.blockName, code: block.blockCode } : null,
      flat: flat ? { id: String(flat._id), number: flat.flatNumber, formattedNumber: block ? formatFlat(block.blockCode, flat.flatNumber) : flat.flatNumber,
        status: flat.status } : null,
      submittedAt: iso(row.requestedAt ?? row.createdAt), reviewedAt: iso(row.reviewedAt ?? row.approvedAt),
    };
  });
}

/** The type the resident asked for: the decision may change residentType, so approval keeps the request in requestedResidentType. */
function requestedType(row: Row) {
  return row.requestedResidentType ?? row.residentType;
}

/** Requests of the reviewer's society, oldest first while open, newest first otherwise. */
export async function listRequests(societyId: string, input: z.input<typeof reviewSchemas.list>) {
  const { status, q, page, limit } = reviewSchemas.list.parse(input);
  const statuses: Status[] = status === 'OPEN' ? open : status === 'ALL' ? [...open, 'APPROVED', 'REJECTED', 'CANCELLED'] : [status];
  // Decided rows come only from requests, so the queue never turns into the resident directory.
  const filter: Record<string, unknown> = { societyId, status: { $in: statuses } };
  if (!statuses.every(value => open.includes(value))) {
    filter.$and = [{ $or: [{ status: { $in: open } }, { requestedAt: { $exists: true } }] }];
  }
  if (q) {
    const pattern = new RegExp(escape(q), 'i');
    // Mobile search only for phone-like input, so a flat such as A-102 does not match numbers containing 102.
    const digits = /^[+\d\s-]+$/.test(q) ? q.replace(/\D/g, '') : '';
    const [users, flats] = await Promise.all([
      User.find({ $or: [{ fullName: pattern }, ...(digits.length >= 4 ? [{ mobileNumber: new RegExp(escape(digits)) }] : [])] })
        .select('_id').limit(500).lean(),
      Flat.find({ societyId, flatNumber: new RegExp(escape(q.replace(/^.*[-\s]/, '')), 'i') }).select('_id').limit(500).lean(),
    ]);
    filter.$or = [{ requestReference: new RegExp('^' + escape(q.toUpperCase())) }, { userId: { $in: users.map(user => user._id) } },
      { flatId: { $in: flats.map(flat => flat._id) } }];
  }
  const ascending = statuses.every(value => open.includes(value));
  const [rows, total, counts] = await Promise.all([
    SocietyMembership.find(filter).sort({ requestedAt: ascending ? 1 : -1, _id: ascending ? 1 : -1 }).skip((page - 1) * limit).limit(limit).lean<Row[]>(),
    SocietyMembership.countDocuments(filter),
    SocietyMembership.aggregate<{ _id: string; n: number }>([
      { $match: { societyId: new mongoose.Types.ObjectId(societyId), status: { $in: open } } }, { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
  ]);
  const count = (key: string) => counts.find(entry => entry._id === key)?.n ?? 0;
  return { items: await summaries(rows), pagination: { page, limit, total }, counts: { PENDING: count('PENDING'), NEEDS_INFORMATION: count('NEEDS_INFORMATION') } };
}

async function load(societyId: string, id: string, session?: ClientSession) {
  const row = await SocietyMembership.findOne({ _id: objectId.parse(id), societyId }).session(session ?? null).lean<Row>();
  if (!row) throw notFound();
  return row;
}

async function describe(row: Row, extra: { alreadyDecided?: boolean } = {}) {
  const [summary] = await summaries([row]) as [Awaited<ReturnType<typeof summaries>>[number]];
  const actorIds = [...new Set([...(row.statusHistory ?? []).map(entry => String(entry.by)), ...(row.reviewedBy ? [String(row.reviewedBy)] : [])])];
  const [actors, applicant, approvedOwners, approvedTenants, otherOpenRequests] = await Promise.all([
    User.find({ _id: { $in: actorIds } }).select('fullName').lean(),
    User.findById(row.userId).select('mobileVerifiedAt createdAt profileCompleted').lean(),
    SocietyMembership.countDocuments({ societyId: row.societyId, flatId: row.flatId, status: 'APPROVED', residentType: 'OWNER', _id: { $ne: row._id } }),
    SocietyMembership.countDocuments({ societyId: row.societyId, flatId: row.flatId, status: 'APPROVED', residentType: 'TENANT', _id: { $ne: row._id } }),
    SocietyMembership.countDocuments({ societyId: row.societyId, flatId: row.flatId, status: { $in: open }, _id: { $ne: row._id } }),
  ]);
  const name = new Map(actors.map(actor => [String(actor._id), actor.fullName ?? null]));
  return {
    ...summary,
    residentType: row.residentType,
    decisionReason: row.decisionReason ?? null, requestedInformation: row.requestedInformation ?? null, informationRequestedAt: iso(row.informationRequestedAt),
    informationResponse: row.informationResponse ?? null, informationProvidedAt: iso(row.informationProvidedAt),
    applicantAccount: { mobileVerified: Boolean(applicant?.mobileVerifiedAt), accountCreatedAt: iso(applicant?.createdAt), profileCompleted: Boolean(applicant?.profileCompleted) },
    occupancy: { approvedOwners, approvedTenants, otherOpenRequests },
    reviewedBy: row.reviewedBy ? { userId: String(row.reviewedBy), fullName: name.get(String(row.reviewedBy)) ?? null } : null,
    history: (row.statusHistory ?? []).map(entry => ({ status: entry.status, at: entry.at.toISOString(), note: entry.reason ?? null,
      actor: { userId: String(entry.by), fullName: name.get(String(entry.by)) ?? null,
        role: String(entry.by) === String(row.userId) ? 'RESIDENT' as const : 'SOCIETY_OFFICE' as const } })),
    ...extra,
  };
}

export async function requestDetail(societyId: string, id: string) {
  return describe(await load(societyId, id));
}

function notOwn(reviewer: Reviewer, row: Row) {
  if (String(row.userId) === reviewer.id) throw new HttpError(403, 'SELF_REVIEW', 'You cannot review your own request');
}

const invalidStatus = (status: string) => new HttpError(409, 'INVALID_STATUS', `This request is ${status.toLowerCase().replace('_', ' ')} and cannot be changed`);

async function notify(row: Row, title: string, message: string, type: string, session?: ClientSession) {
  await Notification.create([{ userId: row.userId, societyId: row.societyId, title, message, type,
    data: { resourceType: 'SocietyMembership', resourceId: String(row._id), app: 'RESIDENT' } }], { session });
}

const label = async (row: Row) => (await summaries([row]))[0]!;
const placeOf = (summary: Awaited<ReturnType<typeof label>>) => (summary.flat?.formattedNumber ? ' for ' + summary.flat.formattedNumber : '');

/**
 * Approves an open request. The office confirms the resident type; the flat must still be an active flat of an active
 * block of the reviewer's society. A flat that already has an approved owner needs confirmAdditionalOwner for another owner.
 */
export async function approveRequest(reviewer: Reviewer, id: string, input: z.input<typeof reviewSchemas.approve>) {
  const body = reviewSchemas.approve.parse(input);
  const result = await transactional(async session => {
    const row = await load(reviewer.societyId, id, session);
    notOwn(reviewer, row);
    if (row.status === 'APPROVED') return { row, repeated: true };
    if (!open.includes(row.status as Status)) throw invalidStatus(row.status);
    const flat = await Flat.findOne({ _id: row.flatId, societyId: reviewer.societyId, status: 'ACTIVE' }).select('blockId').session(session ?? null).lean();
    const block = flat && await Block.exists({ _id: flat.blockId, societyId: reviewer.societyId, status: 'ACTIVE' }).session(session ?? null);
    if (!flat || !block) throw new HttpError(409, 'FLAT_INACTIVE', 'The requested flat is no longer an active flat of this society');
    if (body.residentType === 'OWNER' && !body.confirmAdditionalOwner && await SocietyMembership.exists({
      societyId: reviewer.societyId, flatId: row.flatId, status: 'APPROVED', residentType: 'OWNER', _id: { $ne: row._id } }).session(session ?? null)) {
      throw new HttpError(409, 'FLAT_HAS_OWNER', 'This flat already has an approved owner. Confirm to add another owner, or approve as tenant.');
    }
    await keepCurrentHome(String(row.userId));
    const now = new Date();
    const updated = await SocietyMembership.findOneAndUpdate({ _id: row._id, societyId: reviewer.societyId, status: { $in: open } }, {
      $set: { status: 'APPROVED', residentType: body.residentType, requestedResidentType: row.requestedResidentType ?? row.residentType, role: roles[body.residentType], approvedAt: now, approvedBy: reviewer.id,
        reviewedAt: now, reviewedBy: reviewer.id, moveInDate: now },
      $unset: { onboardingOpenKey: 1, decisionReason: 1 },
      $push: { statusHistory: { status: 'APPROVED', at: now, by: reviewer.id,
        reason: body.note ?? (body.residentType !== row.residentType ? 'Approved as ' + body.residentType.toLowerCase() : undefined) } },
    }, { returnDocument: 'after', runValidators: true, session }).lean<Row>();
    if (!updated) throw new HttpError(409, 'REQUEST_CHANGED', 'This request changed while you were reviewing it. Reload and try again.');
    const summary = await label(updated);
    await notify(updated, 'Membership approved', `Your request${placeOf(summary)} is approved. Open MyEgate to complete your profile.`, 'MEMBERSHIP_APPROVED', session);
    await reviewer.audit('resident.onboarding_approved', String(updated._id), session);
    return { row: updated, repeated: false };
  });
  return describe(result.row, result.repeated ? { alreadyDecided: true } : {});
}

/** Rejects an open request with a reason the resident will see. */
export async function rejectRequest(reviewer: Reviewer, id: string, input: z.input<typeof reviewSchemas.reject>) {
  const { reason } = reviewSchemas.reject.parse(input);
  const result = await transactional(async session => {
    const row = await load(reviewer.societyId, id, session);
    notOwn(reviewer, row);
    if (row.status === 'REJECTED') return { row, repeated: true };
    if (!open.includes(row.status as Status)) throw invalidStatus(row.status);
    const now = new Date();
    const updated = await SocietyMembership.findOneAndUpdate({ _id: row._id, societyId: reviewer.societyId, status: { $in: open } }, {
      $set: { status: 'REJECTED', decisionReason: reason, reviewedAt: now, reviewedBy: reviewer.id },
      $unset: { onboardingOpenKey: 1 },
      $push: { statusHistory: { status: 'REJECTED', at: now, by: reviewer.id, reason } },
    }, { returnDocument: 'after', runValidators: true, session }).lean<Row>();
    if (!updated) throw new HttpError(409, 'REQUEST_CHANGED', 'This request changed while you were reviewing it. Reload and try again.');
    const summary = await label(updated);
    await notify(updated, 'Join request declined', `Your request${placeOf(summary)} was declined. Reason: ${reason}`, 'MEMBERSHIP_REJECTED', session);
    await reviewer.audit('resident.onboarding_rejected', String(updated._id), session);
    return { row: updated, repeated: false };
  });
  return describe(result.row, result.repeated ? { alreadyDecided: true } : {});
}

/** Sends an open request back to the resident with a question; the resident answers from the app and it returns to PENDING. */
export async function requestInformation(reviewer: Reviewer, id: string, input: z.input<typeof reviewSchemas.requestInformation>) {
  const { message } = reviewSchemas.requestInformation.parse(input);
  const result = await transactional(async session => {
    const row = await load(reviewer.societyId, id, session);
    notOwn(reviewer, row);
    if (row.status === 'NEEDS_INFORMATION' && row.requestedInformation === message) return { row, repeated: true };
    if (!open.includes(row.status as Status)) throw invalidStatus(row.status);
    const now = new Date();
    const updated = await SocietyMembership.findOneAndUpdate({ _id: row._id, societyId: reviewer.societyId, status: { $in: open } }, {
      $set: { status: 'NEEDS_INFORMATION', requestedInformation: message, informationRequestedAt: now },
      $unset: { informationResponse: 1, informationProvidedAt: 1 },
      $push: { statusHistory: { status: 'NEEDS_INFORMATION', at: now, by: reviewer.id, reason: message.slice(0, 500) } },
    }, { returnDocument: 'after', runValidators: true, session }).lean<Row>();
    if (!updated) throw new HttpError(409, 'REQUEST_CHANGED', 'This request changed while you were reviewing it. Reload and try again.');
    await notify(updated, 'Your society office needs more information', message, 'RESIDENT_INFORMATION_REQUESTED', session);
    await reviewer.audit('resident.onboarding_information_requested', String(updated._id), session);
    return { row: updated, repeated: false };
  });
  return describe(result.row, result.repeated ? { alreadyDecided: true } : {});
}
