import { Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { notify } from '../core/events.js';
import { HttpError } from '../http.js';
import { detectFile } from '../media.js';
import { Block, Flat, Notice, NoticeAttachment, NoticeRead, SocietyMembership } from '../resident/models.js';
import { rulesOf } from '../society-settings/rules.js';
import { liveNotices, noticesFor, type Reader } from './visibility.js';

/*
 * Notice board, shared by the Admin API (manages notices) and the Resident API (reads them).
 * - A resident sees a notice when it is published, its publish time has come, it has not expired and it addresses them.
 * - Society, author and reader always come from the session. Archiving keeps the notice and its read records.
 */
export const noticeCategories = ['General', 'Maintenance', 'Meeting', 'Festival / Event', 'Emergency', 'Water / Electricity', 'Security', 'Billing', 'Other'] as const;
/** 'Event' is the name used before 'Festival / Event'; it stays accepted. */
const category = z.enum([...noticeCategories, 'Event']);
export const priorities = ['NORMAL', 'IMPORTANT', 'URGENT'] as const;
export const audiences = ['ALL_RESIDENTS', 'OWNERS_ONLY', 'TENANTS_ONLY', 'SELECTED_BLOCKS'] as const;
export const noticeStatuses = ['DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'ARCHIVED'] as const;
export const ATTACHMENT_LIMIT = 2 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]+$/u);
const text = z.string().trim().min(1).max(5000).regex(/^(?:[^\p{Cc}]|[\t\n\r])+$/u);
const instant = z.iso.datetime({ offset: true });
const fields = {
  title: line(150), description: text, category, priority: z.enum(priorities), targetAudience: z.enum(audiences), targetBlockIds: z.array(objectId).max(200),
  publishAt: instant.nullable(), expiryAt: instant.nullable(), isPinned: z.boolean(),
};
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) };
const search = z.string().trim().max(60).optional();
export const noticeSchemas = {
  create: z.strictObject({ title: fields.title, description: text, category, priority: fields.priority.default('NORMAL'), targetAudience: fields.targetAudience.default('ALL_RESIDENTS'),
    targetBlockIds: fields.targetBlockIds.default([]), publishAt: instant.nullish(), expiryAt: instant.nullish(), isPinned: z.boolean().default(false),
    status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT') }),
  update: z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  publish: z.strictObject({ publishAt: instant.optional() }),
  attachment: z.strictObject({ name: z.string().trim().min(1).max(120).regex(/^[\w .()-]+$/), content: z.string().min(4).max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }),
  adminList: z.strictObject({ ...paging, status: z.enum([...noticeStatuses, 'SCHEDULED', 'EXPIRED']).optional(), category: category.optional(), priority: z.enum(priorities).optional(), search }),
  residentList: z.strictObject({ ...paging, category: category.optional(), priority: z.enum(priorities).optional(), unread: z.enum(['true', 'false']).optional(), search }),
};

const attachmentOut = z.object({ id: z.string(), name: z.string(), mime: z.string(), bytes: z.number() });
const noticeOut = z.object({ id: z.string(), title: z.string(), description: z.string(), category: z.string().nullable(), priority: z.string(), isPinned: z.boolean(),
  publishAt: z.string(), expiryAt: z.string().nullable(), attachments: z.array(attachmentOut) });
const adminOut = noticeOut.extend({ status: z.string(), state: z.string(), targetAudience: z.string(), targetBlockIds: z.array(z.string()), createdBy: z.string().nullable(),
  createdByRole: z.string().nullable(), createdAt: z.string().nullable(), updatedAt: z.string().nullable(), readCount: z.number() });
const residentOut = noticeOut.extend({ read: z.boolean() });
const pagination = z.object({ page: z.number(), limit: z.number(), total: z.number(), hasMore: z.boolean() });
export const noticeOutputs = {
  admin: adminOut, adminList: z.object({ items: z.array(adminOut), pagination }), resident: residentOut,
  residentList: z.object({ items: z.array(residentOut), unreadCount: z.number(), pagination }),
  read: z.object({ id: z.string(), read: z.literal(true), readAt: z.string() }),
  stats: z.object({ audienceCount: z.number(), readCount: z.number(), unreadCount: z.number(), readers: z.array(z.object({ name: z.string(), flat: z.string(), readAt: z.string() })) }),
};

type Filter = Record<string, unknown>;
export type NoticeActor = { id: string; role: string; societyId: string; audit: (action: string, id: string, changed?: string[]) => Promise<void> };
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bad = (code: string, field: string, message: string) => Object.assign(new HttpError(400, code, message), { field });
const missing = () => new HttpError(404, 'NOTICE_NOT_FOUND', 'Notice unavailable');

type Row = { _id: Types.ObjectId; title?: string | null; body?: string | null; category?: string | null; priority?: string | null; isPinned?: boolean | null; publishedAt: Date; expiresAt?: Date | null;
  status?: string | null; targetAudience?: string | null; targetBlockIds?: Types.ObjectId[] | null; blockId?: Types.ObjectId | null; createdBy?: Types.ObjectId | null; createdByRole?: string | null;
  attachments?: { _id?: unknown; name?: string | null; mime?: string | null; bytes?: number | null }[] | null; createdAt?: Date; updatedAt?: Date };
const view = (row: Row) => ({
  id: String(row._id), title: row.title ?? '', description: row.body ?? '', category: row.category ?? null, priority: row.priority ?? 'NORMAL', isPinned: Boolean(row.isPinned),
  publishAt: row.publishedAt.toISOString(), expiryAt: row.expiresAt?.toISOString() ?? null,
  attachments: (row.attachments ?? []).map(file => ({ id: String(file._id), name: file.name ?? '', mime: file.mime ?? '', bytes: file.bytes ?? 0 })),
});
function adminView(row: Row, readCount = 0, now = new Date()) {
  const status = row.status ?? 'PUBLISHED';
  const blocks = row.targetBlockIds?.length ? row.targetBlockIds : row.blockId ? [row.blockId] : [];
  return { ...view(row), status, state: status !== 'PUBLISHED' ? status : row.publishedAt > now ? 'SCHEDULED' : row.expiresAt && row.expiresAt <= now ? 'EXPIRED' : 'PUBLISHED',
    targetAudience: row.targetAudience && row.targetAudience !== 'ALL_RESIDENTS' ? row.targetAudience : blocks.length ? 'SELECTED_BLOCKS' : 'ALL_RESIDENTS', targetBlockIds: blocks.map(String),
    createdBy: row.createdBy ? String(row.createdBy) : null, createdByRole: row.createdByRole ?? null, createdAt: row.createdAt?.toISOString() ?? null, updatedAt: row.updatedAt?.toISOString() ?? null, readCount };
}
const pageOf = (query: { page: number; limit: number }, total: number) => ({ page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total });
const order = { isPinned: -1, publishedAt: -1, _id: -1 } as const;
function listFilters(query: { category?: string; priority?: string; search?: string }) {
  const conditions: Filter[] = [];
  if (query.category) conditions.push({ category: query.category === 'Festival / Event' ? { $in: ['Festival / Event', 'Event'] } : query.category });
  if (query.priority) conditions.push({ priority: query.priority === 'NORMAL' ? { $in: [null, 'NORMAL'] } : query.priority });
  if (query.search) { const term = new RegExp(escape(query.search), 'i'); conditions.push({ $or: [{ title: term }, { body: term }] }); }
  return conditions;
}

/* ---------------------------------------------------------------- residents */

export async function residentNotices(reader: Reader & { userId: string }, query: z.infer<typeof noticeSchemas.residentList>) {
  const mine = noticesFor(reader);
  const read = await NoticeRead.distinct('noticeId', { societyId: reader.societyId, userId: reader.userId });
  const readSet = new Set(read.map(String));
  const filter: Filter = { $and: [mine, ...listFilters(query), ...(query.unread === 'true' ? [{ _id: { $nin: read } }] : [])] };
  const [rows, total, unreadCount] = await Promise.all([
    Notice.find(filter).sort(order).skip((query.page - 1) * query.limit).limit(query.limit).lean(), Notice.countDocuments(filter),
    Notice.countDocuments({ $and: [mine, { _id: { $nin: read } }] }),
  ]);
  return { items: (rows as Row[]).map(row => ({ ...view(row), read: readSet.has(String(row._id)) })), unreadCount, pagination: pageOf(query, total) };
}
async function residentNoticeRow(reader: Reader, noticeId: string) {
  const row = await Notice.findOne({ $and: [noticesFor(reader), { _id: new Types.ObjectId(objectId.parse(noticeId)) }] }).lean();
  if (!row) throw missing();
  return row as Row;
}
export async function residentNotice(reader: Reader & { userId: string }, noticeId: string) {
  const row = await residentNoticeRow(reader, noticeId);
  return { ...view(row), read: Boolean(await NoticeRead.exists({ societyId: reader.societyId, userId: reader.userId, noticeId: row._id })) };
}
export async function markNoticeRead(reader: Reader & { userId: string; membershipId: string }, noticeId: string) {
  const row = await residentNoticeRow(reader, noticeId);
  const key = { societyId: reader.societyId, userId: reader.userId, noticeId: row._id };
  const write = () => NoticeRead.findOneAndUpdate(key, { $setOnInsert: { membershipId: reader.membershipId, readAt: new Date() } }, { upsert: true, returnDocument: 'after' }).lean();
  // Two simultaneous first reads: the unique index lets one insert win and the other then finds it.
  const record = await write().catch((error: { code?: number }) => { if (error.code === 11000) return write(); throw error; });
  const at = record?.readAt ?? (record as { createdAt?: Date } | null)?.createdAt ?? new Date();
  return { id: String(row._id), read: true as const, readAt: at.toISOString() };
}
async function attachmentOf(row: Row, societyId: string, attachmentId: string) {
  const file = row.attachments?.find(item => String(item._id) === attachmentId);
  const stored = file && await NoticeAttachment.findOne({ _id: attachmentId, societyId, noticeId: row._id });
  if (!file || !stored) throw new HttpError(404, 'NOT_FOUND', 'Attachment unavailable');
  return { name: file.name ?? 'attachment', mime: file.mime ?? 'application/octet-stream', content: Buffer.from(stored.content) };
}
export const residentAttachment = async (reader: Reader, noticeId: string, attachmentId: string) =>
  attachmentOf(await residentNoticeRow(reader, noticeId), reader.societyId, objectId.parse(attachmentId));

/* ------------------------------------------------------------ administrators */

async function load(societyId: string, noticeId: string) {
  const row = await Notice.findOne({ _id: noticeId, societyId }).lean();
  if (!row) throw missing();
  return row as Row;
}
async function checkAudience(societyId: string, audience: string, blockIds: string[]) {
  if (audience !== 'SELECTED_BLOCKS') return [];
  const unique = [...new Set(blockIds)];
  if (!unique.length) throw bad('BLOCKS_REQUIRED', 'targetBlockIds', 'Select at least one block');
  if (await Block.countDocuments({ _id: { $in: unique }, societyId, status: 'ACTIVE' }) !== unique.length) throw new HttpError(404, 'BLOCK_NOT_FOUND', 'Block unavailable in this society');
  return unique;
}
function checkDates(publishAt: Date, expiryAt: Date | null | undefined) {
  if (expiryAt && (expiryAt <= publishAt || expiryAt <= new Date())) throw bad('INVALID_DATE', 'expiryAt', 'The expiry must be later than now and later than the publishing time');
}
async function audienceMembers(societyId: string, row: Row) {
  const { targetAudience, targetBlockIds } = adminView(row);
  const type = targetAudience === 'OWNERS_ONLY' ? { residentType: 'OWNER' as const } : targetAudience === 'TENANTS_ONLY' ? { residentType: 'TENANT' as const } : {};
  const flats = targetBlockIds.length ? await Flat.distinct('_id', { societyId, blockId: { $in: targetBlockIds } }) : undefined;
  return SocietyMembership.find({ societyId, status: 'APPROVED', ...type, $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }],
    ...(flats && { flatId: { $in: flats as never[] } }) }).select('userId flatId').lean();
}
async function announce(societyId: string, row: Row) {
  if (adminView(row).state !== 'PUBLISHED') return;
  const { notify: wanted } = (await rulesOf(societyId)).noticeBoard;
  if (wanted === 'NONE' || (wanted === 'IMPORTANT' && !['IMPORTANT', 'URGENT'].includes(row.priority ?? ''))) return;
  const people = [...new Set((await audienceMembers(societyId, row)).map(member => String(member.userId)))];
  await notify(people, societyId, { title: row.priority === 'URGENT' ? 'Urgent notice' : 'New notice', message: row.title ?? 'A notice was published',
    type: 'NOTICE_PUBLISHED', resourceType: 'Notice', resourceId: String(row._id) });
}

/** The society may narrow who publishes; the permission itself is checked by the route. Society Admins always may. */
async function checkPublishing(actor: NoticeActor) {
  const { noticeBoard } = await rulesOf(actor.societyId);
  if (!noticeBoard.enabled) throw new HttpError(409, 'NOTICE_BOARD_DISABLED', 'The notice board is switched off in Society Settings');
  if (actor.role !== 'SOCIETY_ADMIN' && !noticeBoard.publishingRoles.includes(actor.role)) throw new HttpError(403, 'PUBLISHING_NOT_ALLOWED', 'Your society does not let your role publish notices');
  return noticeBoard;
}
export async function createNotice(actor: NoticeActor, input: z.infer<typeof noticeSchemas.create>, recordId?: Types.ObjectId) {
  if (input.status === 'PUBLISHED') await checkPublishing(actor);
  const publishAt = input.publishAt ? new Date(input.publishAt) : new Date();
  const { defaultExpiryDays } = (await rulesOf(actor.societyId)).noticeBoard;
  const expiryAt = input.expiryAt ? new Date(input.expiryAt) : defaultExpiryDays ? new Date(publishAt.getTime() + defaultExpiryDays * 86_400_000) : undefined;
  checkDates(publishAt, expiryAt);
  const blocks = await checkAudience(actor.societyId, input.targetAudience, input.targetBlockIds);
  const row = (await Notice.create({ ...(recordId && { _id: recordId }), societyId: actor.societyId, title: input.title, body: input.description, category: input.category, priority: input.priority,
    isPinned: input.isPinned, targetAudience: input.targetAudience, ...(blocks.length && { targetBlockIds: blocks }), publishedAt: publishAt, ...(expiryAt && { expiresAt: expiryAt }),
    status: input.status, createdBy: actor.id, createdByRole: actor.role } as never) as unknown as { toObject(): Row }).toObject();
  await actor.audit('notice.created', String(row._id));
  await announce(actor.societyId, row);
  return adminView(row);
}
export async function updateNotice(actor: NoticeActor, noticeId: string, input: z.infer<typeof noticeSchemas.update>) {
  const row = await load(actor.societyId, noticeId);
  if (row.status === 'ARCHIVED') throw new HttpError(409, 'NOTICE_ARCHIVED', 'An archived notice cannot be changed');
  const current = adminView(row);
  const publishAt = input.publishAt ? new Date(input.publishAt) : input.publishAt === null ? new Date() : row.publishedAt;
  const expiryAt = input.expiryAt === undefined ? row.expiresAt : input.expiryAt ? new Date(input.expiryAt) : null;
  if (input.publishAt !== undefined || input.expiryAt !== undefined) checkDates(publishAt, expiryAt);
  const audience = input.targetAudience ?? current.targetAudience;
  const blocks = input.targetAudience || input.targetBlockIds ? await checkAudience(actor.societyId, audience, input.targetBlockIds ?? current.targetBlockIds) : undefined;
  const { title, category: kind, priority, isPinned } = input;
  const set = { ...(title && { title }), ...(kind && { category: kind }), ...(priority && { priority }), ...(isPinned !== undefined && { isPinned }), ...(input.description && { body: input.description }),
    publishedAt: publishAt, ...(expiryAt && { expiresAt: expiryAt }), ...(blocks && { targetAudience: audience, targetBlockIds: blocks }), updatedBy: actor.id };
  const unset = { ...(!expiryAt && { expiresAt: 1 }), ...(blocks && { blockId: 1 }) };
  await Notice.updateOne({ _id: noticeId, societyId: actor.societyId }, { $set: set, ...(Object.keys(unset).length && { $unset: unset }) } as never, { runValidators: true });
  await actor.audit('notice.updated', noticeId, Object.keys(input));
  // A scheduled notice brought forward to now reaches residents with this change.
  if (current.state === 'SCHEDULED') await announce(actor.societyId, await load(actor.societyId, noticeId));
  return adminNotice(actor.societyId, noticeId);
}
async function move(actor: NoticeActor, noticeId: string, from: string[], set: Filter, action: string) {
  const states = from.includes('PUBLISHED') ? [...from, null] : from;
  const row = await Notice.findOneAndUpdate({ _id: noticeId, societyId: actor.societyId, status: { $in: states } } as never, { $set: { ...set, updatedBy: actor.id } } as never, { returnDocument: 'after' }).lean();
  if (!row) {
    await load(actor.societyId, noticeId);
    throw new HttpError(409, 'INVALID_STATUS', 'The notice is not in a state that allows this');
  }
  await actor.audit(action, noticeId, ['status']);
  return row as unknown as Row;
}
/** Publishes now, or at a later time. A draft with a planned future time keeps it unless another time is given. */
export async function publishNotice(actor: NoticeActor, noticeId: string, input: { publishAt?: string }) {
  await checkPublishing(actor);
  const current = await load(actor.societyId, noticeId);
  const planned = current.status === 'DRAFT' && current.publishedAt > new Date() ? current.publishedAt : new Date();
  const publishAt = input.publishAt ? new Date(input.publishAt) : planned;
  checkDates(publishAt, current.expiresAt);
  const row = await move(actor, noticeId, ['DRAFT', 'UNPUBLISHED'], { status: 'PUBLISHED', publishedAt: publishAt }, 'notice.published');
  await announce(actor.societyId, row);
  return adminView(row);
}
export const unpublishNotice = async (actor: NoticeActor, noticeId: string) => adminView(await move(actor, noticeId, ['PUBLISHED'], { status: 'UNPUBLISHED' }, 'notice.unpublished'));
export const archiveNotice = async (actor: NoticeActor, noticeId: string) =>
  adminView(await move(actor, noticeId, ['DRAFT', 'PUBLISHED', 'UNPUBLISHED'], { status: 'ARCHIVED', isPinned: false }, 'notice.archived'));

export async function adminNotices(societyId: string, query: z.infer<typeof noticeSchemas.adminList>) {
  const now = new Date();
  const state: Filter = query.status === 'SCHEDULED' ? { status: { $in: [null, 'PUBLISHED'] }, publishedAt: { $gt: now } }
    : query.status === 'EXPIRED' ? { status: { $in: [null, 'PUBLISHED'] }, expiresAt: { $lte: now } }
    : query.status === 'PUBLISHED' ? liveNotices(societyId, now) : { status: query.status ?? { $ne: 'ARCHIVED' } };
  const filter: Filter = { $and: [{ societyId: new Types.ObjectId(societyId) }, state, ...listFilters(query)] };
  const [rows, total] = await Promise.all([Notice.find(filter).sort(order).skip((query.page - 1) * query.limit).limit(query.limit).lean(), Notice.countDocuments(filter)]);
  const reads = await NoticeRead.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { societyId: new Types.ObjectId(societyId), noticeId: { $in: rows.map(row => row._id) } } }, { $group: { _id: '$noticeId', count: { $sum: 1 } } }]);
  const counts = new Map(reads.map(row => [String(row._id), row.count]));
  return { items: (rows as Row[]).map(row => adminView(row, counts.get(String(row._id)), now)), pagination: pageOf(query, total) };
}
export async function adminNotice(societyId: string, noticeId: string) {
  const [row, reads] = await Promise.all([load(societyId, noticeId), NoticeRead.countDocuments({ societyId, noticeId })]);
  return adminView(row, reads);
}
export async function noticeReadStats(societyId: string, noticeId: string) {
  const row = await load(societyId, noticeId);
  const flatOf = new Map((await audienceMembers(societyId, row)).map(member => [String(member.userId), String(member.flatId)]));
  const reads = (await NoticeRead.find({ societyId, noticeId }).sort({ _id: -1 }).lean()).filter(read => flatOf.has(String(read.userId)));
  const shown = reads.slice(0, 100);
  const [users, flats] = await Promise.all([User.find({ _id: { $in: shown.map(read => read.userId) } }).select('fullName').lean(),
    Flat.find({ _id: { $in: shown.map(read => flatOf.get(String(read.userId))!) }, societyId }).select('flatNumber blockId').lean()]);
  const blocks = await Block.find({ _id: { $in: flats.map(flat => flat.blockId) } }).select('blockCode').lean();
  const label = (flatId?: string) => {
    const flat = flats.find(item => String(item._id) === flatId);
    const code = flat && blocks.find(item => item._id.equals(flat.blockId))?.blockCode;
    return flat ? (code && !flat.flatNumber.startsWith(code + '-') ? code + '-' : '') + flat.flatNumber : '';
  };
  return { audienceCount: flatOf.size, readCount: reads.length, unreadCount: flatOf.size - reads.length, readers: shown.map(read => ({
    name: users.find(user => user._id.equals(read.userId))?.fullName ?? 'Resident', flat: label(flatOf.get(String(read.userId))), readAt: (read.readAt ?? read._id.getTimestamp()).toISOString() })) };
}

export async function addAttachment(actor: NoticeActor, noticeId: string, input: z.infer<typeof noticeSchemas.attachment>) {
  const row = await load(actor.societyId, noticeId);
  if (row.status === 'ARCHIVED') throw new HttpError(409, 'NOTICE_ARCHIVED', 'An archived notice cannot be changed');
  const content = Buffer.from(input.content, 'base64');
  const mime = detectFile(content);
  if (!mime || content.length > ATTACHMENT_LIMIT) throw new HttpError(400, 'INVALID_FILE', 'Use a PNG, JPEG, WebP or PDF file of at most 2 MB');
  const _id = new Types.ObjectId();
  await NoticeAttachment.create({ _id, societyId: actor.societyId, noticeId, content });
  // The size condition in the filter keeps the limit even for simultaneous uploads.
  const changed = await Notice.updateOne({ _id: noticeId, societyId: actor.societyId, ['attachments.' + (MAX_ATTACHMENTS - 1)]: { $exists: false } } as never,
    { $push: { attachments: { _id, name: input.name, mime, bytes: content.length } }, $set: { updatedBy: actor.id } } as never);
  if (!changed.modifiedCount) {
    await NoticeAttachment.deleteOne({ _id });
    throw new HttpError(409, 'TOO_MANY_ATTACHMENTS', 'A notice holds at most ' + MAX_ATTACHMENTS + ' attachments');
  }
  await actor.audit('notice.attachment.added', noticeId, ['attachments']);
  return adminNotice(actor.societyId, noticeId);
}
export async function removeAttachment(actor: NoticeActor, noticeId: string, attachmentId: string) {
  const row = await load(actor.societyId, noticeId);
  if (row.status === 'ARCHIVED') throw new HttpError(409, 'NOTICE_ARCHIVED', 'An archived notice cannot be changed');
  const changed = await Notice.updateOne({ _id: noticeId, societyId: actor.societyId, 'attachments._id': attachmentId } as never,
    { $pull: { attachments: { _id: attachmentId } }, $set: { updatedBy: actor.id } } as never);
  if (!changed.modifiedCount) throw new HttpError(404, 'NOT_FOUND', 'Attachment unavailable');
  await NoticeAttachment.deleteOne({ _id: attachmentId, societyId: actor.societyId, noticeId });
  await actor.audit('notice.attachment.removed', noticeId, ['attachments']);
  return adminNotice(actor.societyId, noticeId);
}
export const adminAttachment = async (societyId: string, noticeId: string, attachmentId: string) => attachmentOf(await load(societyId, noticeId), societyId, attachmentId);
