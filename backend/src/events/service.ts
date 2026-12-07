import { randomInt } from 'node:crypto';
import { Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { notify } from '../core/events.js';
import { HttpError } from '../http.js';
import { withMedia } from '../media.js';
import { SocietyMembership } from '../resident/models.js';
import { rulesOf, type Rules } from '../society-settings/rules.js';
import { bad, conflict, duplicate, flatLabels, iso, missing, pageOf, searchedFlats, type Actor } from '../vehicles/service.js';
import { CommunityEvent, EventRsvp, eventStatuses, eventTypes } from './models.js';

/*
 * Society events, RSVPs and entry tokens. Callers pass the society and flat taken from the session.
 *  - `reserved` on the event is raised in the same update that checks the capacity, so it cannot be oversold.
 *  - A flat has at most one confirmed RSVP per event (unique index).
 *  - The guard scans tokens through the Guard API (guard-app/backend/src/services/event.service.ts).
 */
const word = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const text = (max: number) => z.string().trim().max(max).regex(/^(?:[^\p{Cc}<>]|[\n\r\t])*$/u);
const instant = z.iso.datetime({ offset: true });
const whole = (min: number, max: number) => z.number().int().min(min).max(max);
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const fields = {
  title: word(120), description: text(3000), eventType: z.enum(eventTypes), startsAt: instant, endsAt: instant, venue: word(120), rsvpOpensAt: instant.nullable(), rsvpClosesAt: instant, capacity: whole(1, 100_000).nullable(), maxPerFlat: whole(1, 100),
  guestsAllowed: z.boolean(), tokensEnabled: z.boolean(), singleEntry: z.boolean(), feeMinor: whole(0, 10_000_000), instructions: text(1000),
};
const people = { adults: whole(0, 100), children: whole(0, 100), guests: whole(0, 100).default(0), guestNames: z.array(word(80)).max(30).default([]), notes: text(500).default('') };
const anyone = (row: { adults: number; children: number; guests: number; guestNames: string[] }) => row.adults + row.children + row.guests > 0;
export const eventSchemas = {
  create: z.strictObject(fields).partial().required({ title: true, eventType: true, startsAt: true, endsAt: true, venue: true }),
  update: z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  cancel: z.strictObject({ reason: word(300) }),
  image: z.strictObject({ content: z.base64().max(700_000) }),
  adminList: z.strictObject({ ...paging, status: z.enum(eventStatuses).optional(), search: z.string().trim().max(60).optional() }),
  rsvpList: z.strictObject({ ...paging, status: z.enum(['CONFIRMED', 'CANCELLED']).optional(), entry: z.enum(['CHECKED_IN', 'PENDING']).optional(), search: z.string().trim().max(60).optional() }),
  residentList: z.strictObject({ ...paging, phase: z.enum(['UPCOMING', 'ONGOING', 'PAST']).default('UPCOMING') }),
  rsvp: z.strictObject(people).refine(anyone, { path: ['adults'], message: 'Select at least one person' }).refine(row => row.guestNames.length <= row.guests, { path: ['guestNames'], message: 'More names than guests' }),
  checkIn: z.strictObject({ persons: whole(1, 100).optional() }),
  payment: z.strictObject({ reference: word(80) }),
};
type RsvpInput = z.infer<typeof eventSchemas.rsvp>;
export type EventRow = { _id: Types.ObjectId; societyId: Types.ObjectId; title: string; venue?: string | null; image?: string | null; startsAt: Date; endsAt?: Date | null; status: string; description?: string | null; eventType?: string | null; rsvpOpensAt?: Date | null;
  rsvpClosesAt?: Date | null; capacity?: number | null; maxPerFlat?: number | null; guestsAllowed?: boolean | null; tokensEnabled?: boolean | null; singleEntry?: boolean | null; feeMinor?: number | null; instructions?: string | null; reserved?: number | null; rsvpCancelHours?: number | null; publishedAt?: Date | null; cancelReason?: string | null };
type RsvpRow = { _id: Types.ObjectId; eventId: Types.ObjectId; flatId: Types.ObjectId; userId: Types.ObjectId; adults: number; children: number; guests: number; guestNames?: string[] | null; total: number; notes?: string | null; status: string; amountMinor: number; paymentStatus: string;
  paymentReference?: string | null; token?: string | null; tokenStatus?: string | null; checkedIn: number; checkIns: { at: Date; persons: number }[]; cancelReason?: string | null; createdAt?: Date; updatedAt?: Date };

const HOUR = 3600_000;
const endOf = (row: Pick<EventRow, 'startsAt' | 'endsAt'>) => row.endsAt ?? new Date(+row.startsAt + 12 * HOUR);
export function phaseOf(row: Pick<EventRow, 'startsAt' | 'endsAt' | 'status'>, now = new Date()) {
  if (row.status === 'COMPLETED' || endOf(row) < now) return 'PAST';
  return row.startsAt > now ? 'UPCOMING' : 'ONGOING';
}
/** Why the flat cannot send or change an RSVP now; null when it can. */
export function rsvpProblem(row: EventRow, now = new Date()) {
  if (row.status === 'CANCELLED') return ['EVENT_CANCELLED', 'This event was cancelled'] as const;
  if (row.status !== 'PUBLISHED' || phaseOf(row, now) === 'PAST') return ['EVENT_CLOSED', 'This event is over'] as const;
  if (!row.rsvpClosesAt) return ['RSVP_NOT_OFFERED', 'This event does not take RSVPs'] as const;
  if (row.rsvpOpensAt && now < row.rsvpOpensAt) return ['RSVP_NOT_OPEN', 'RSVP has not opened yet'] as const;
  if (now > row.rsvpClosesAt) return ['RSVP_CLOSED', 'The RSVP deadline has passed'] as const;
  return null;
}
const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Easy to type at the gate. The EVT- prefix keeps it apart from visitor passes and vehicle tags. */
export const newToken = () => 'EVT-' + [0, 1, 2].map(() => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')).join('-');

function eventView(row: EventRow, uploaded: Set<string>) {
  const problem = rsvpProblem(row), reserved = row.reserved ?? 0;
  return { id: String(row._id), title: row.title, description: row.description ?? '', eventType: row.eventType ?? 'OTHER', venue: row.venue ?? null, startsAt: row.startsAt.toISOString(), endsAt: iso(row.endsAt), status: row.status, phase: phaseOf(row), hasImage: uploaded.has(String(row._id)), image: row.image ?? null,
    rsvpOpensAt: iso(row.rsvpOpensAt), rsvpClosesAt: iso(row.rsvpClosesAt), capacity: row.capacity ?? null, available: row.capacity == null ? null : Math.max(0, row.capacity - reserved), maxPerFlat: row.maxPerFlat ?? null, guestsAllowed: row.guestsAllowed ?? false,
    tokensEnabled: row.tokensEnabled ?? false, singleEntry: row.singleEntry ?? true, feeMinor: row.feeMinor ?? 0, instructions: row.instructions ?? '', cancelReason: row.cancelReason ?? null, canRsvp: !problem, rsvpMessage: problem?.[1] ?? null, registered: reserved };
}
const views = async (rows: EventRow[]) => { const uploaded = await withMedia('EVENT', rows.map(row => row._id)); return rows.map(row => eventView(row, uploaded)); };
const one = async (row: EventRow) => (await views([row]))[0]!;
export async function loadEvent(societyId: string, id: string) {
  const row = objectId.safeParse(id).success ? await CommunityEvent.findOne({ _id: id, societyId }).lean() as unknown as EventRow | null : null;
  if (!row) throw missing('Event');
  return row;
}
function rsvpView(row: RsvpRow, event: EventRow) {
  const live = row.status === 'CONFIRMED' && event.status === 'PUBLISHED' && row.tokenStatus === 'ACTIVE';
  const used = row.checkedIn > 0 && ((event.singleEntry ?? true) || row.checkedIn >= row.total);
  return { id: String(row._id), eventId: String(row.eventId), adults: row.adults, children: row.children, guests: row.guests, guestNames: row.guestNames ?? [], total: row.total, notes: row.notes ?? '', status: row.status, amountMinor: row.amountMinor, paymentStatus: row.paymentStatus, paymentReference: row.paymentReference ?? null,
    token: row.token ?? null, tokenStatus: !row.token ? null : used ? 'USED' : !live ? 'INVALID' : endOf(event) < new Date() ? 'EXPIRED' : 'ACTIVE', checkedIn: row.checkedIn, checkedInAt: iso(row.checkIns[0]?.at), cancelReason: row.cancelReason ?? null, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt) };
}

/* ------------------------------------------------------------------ administrators */

const dates = ['startsAt', 'endsAt', 'rsvpOpensAt', 'rsvpClosesAt'] as const;
function checked(row: { startsAt: Date; endsAt?: Date | null; rsvpOpensAt?: Date | null; rsvpClosesAt?: Date | null; maxPerFlat?: number | null; capacity?: number | null }) {
  if (row.endsAt && row.endsAt <= row.startsAt) throw bad('INVALID_TIME', 'endsAt', 'The event must end after it starts');
  if (row.rsvpClosesAt && row.rsvpClosesAt > endOf(row)) throw bad('INVALID_TIME', 'rsvpClosesAt', 'RSVP must close before the event ends');
  if (row.rsvpOpensAt && row.rsvpClosesAt && row.rsvpOpensAt >= row.rsvpClosesAt) throw bad('INVALID_TIME', 'rsvpOpensAt', 'RSVP must open before it closes');
  if (row.capacity != null && row.maxPerFlat != null && row.maxPerFlat > row.capacity) throw bad('INVALID_CAPACITY', 'maxPerFlat', 'Persons per flat cannot exceed the capacity');
}
const dated = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).map(([key, value]) => [key, (dates as readonly string[]).includes(key) && typeof value === 'string' ? new Date(value) : value]));

/** The society's rules bind what is new; an event keeps what it was made with. */
function checkRules(rules: Rules['events'], input: { guestsAllowed?: boolean; tokensEnabled?: boolean; maxPerFlat?: number }, row?: EventRow) {
  if (input.guestsAllowed && !row?.guestsAllowed && !rules.guestsAllowed) throw bad('GUESTS_NOT_ALLOWED', 'guestsAllowed', 'Society Settings do not allow guests at events');
  if (input.tokensEnabled && !row?.tokensEnabled && !rules.tokensEnabled) throw bad('TOKENS_DISABLED', 'tokensEnabled', 'Society Settings do not allow entry tokens');
  if (input.maxPerFlat && rules.maxPerFlat && input.maxPerFlat > Math.max(rules.maxPerFlat, row?.maxPerFlat ?? 0)) throw bad('TOO_MANY_PERSONS', 'maxPerFlat', 'Society Settings allow up to ' + rules.maxPerFlat + ' persons per flat');
}
const switchedOff = () => conflict('EVENTS_DISABLED', 'Events are switched off in Society Settings');
export async function createEvent(actor: Actor, input: z.infer<typeof eventSchemas.create>) {
  const { events: rules } = await rulesOf(actor.societyId);
  if (!rules.enabled) throw switchedOff();
  checkRules(rules, input);
  const values = { description: '', guestsAllowed: false, tokensEnabled: rules.tokensEnabled, singleEntry: true, feeMinor: 0, instructions: '', maxPerFlat: Math.min(rules.maxPerFlat ?? 10, 10, input.capacity ?? 10), ...input, rsvpClosesAt: rules.rsvpRequired ? input.rsvpClosesAt ?? input.startsAt : undefined, rsvpOpensAt: rules.rsvpRequired ? input.rsvpOpensAt : undefined, ...(rules.rsvpCancelHours > 0 && { rsvpCancelHours: rules.rsvpCancelHours }) };
  const row = new CommunityEvent({ ...dated({ ...values, rsvpOpensAt: values.rsvpOpensAt ?? undefined, capacity: values.capacity ?? undefined }), societyId: actor.societyId, status: 'DRAFT', reserved: 0, createdBy: actor.id });
  checked(row as never);
  await row.save();
  await actor.audit('event.created', 'CommunityEvent', row.id);
  return one(row.toObject() as unknown as EventRow);
}
export async function updateEvent(actor: Actor, id: string, input: z.infer<typeof eventSchemas.update>) {
  const row = await loadEvent(actor.societyId, id);
  if (row.status === 'CANCELLED' || row.status === 'COMPLETED') throw conflict('EVENT_CLOSED', 'A cancelled or completed event cannot be changed');
  checkRules((await rulesOf(actor.societyId)).events, input, row);
  const changes = dated(input), next = { ...row, ...changes } as EventRow;
  checked(next);
  if ('feeMinor' in input && input.feeMinor !== (row.feeMinor ?? 0) && await EventRsvp.exists({ eventId: row._id, status: 'CONFIRMED' })) throw conflict('EVENT_HAS_RSVPS', 'The fee cannot change after residents have registered');
  // The capacity is compared with the places taken inside the update itself.
  const saved = await CommunityEvent.findOneAndUpdate({ _id: row._id, societyId: actor.societyId, status: row.status, ...(next.capacity != null && { $or: [{ reserved: { $lte: next.capacity } }, { reserved: { $exists: false } }] }) } as never,
    { $set: Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== null)), $unset: Object.fromEntries(Object.entries(changes).filter(([, value]) => value === null).map(([key]) => [key, 1])) } as never, { returnDocument: 'after', runValidators: true }).lean() as unknown as EventRow | null;
  if (!saved) throw conflict('CAPACITY_TOO_LOW', 'More people than this have already registered');
  await actor.audit('event.updated', 'CommunityEvent', id, Object.keys(input));
  if (row.status === 'PUBLISHED' && (+saved.startsAt !== +row.startsAt || saved.venue !== row.venue)) await tellRegistered(saved, 'Event changed', saved.title + ' has a new time or venue. Open the event for details.', 'EVENT_UPDATED');
  return one(saved);
}
async function tellRegistered(event: EventRow, title: string, message: string, type: string) {
  const societyId = String(event.societyId), flats = await EventRsvp.distinct('flatId', { eventId: event._id, status: 'CONFIRMED' });
  const users = await SocietyMembership.distinct('userId', { societyId, flatId: { $in: flats }, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] } as never);
  await notify(users.map(String), societyId, { title, message, type, resourceType: 'CommunityEvent', resourceId: String(event._id) });
}
export async function publishEvent(actor: Actor, id: string) {
  const row = await loadEvent(actor.societyId, id);
  if (row.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Only a draft can be published');
  if (!(await rulesOf(actor.societyId)).events.enabled) throw switchedOff();
  if (phaseOf(row) === 'PAST') throw conflict('INVALID_TIME', 'This event is already over');
  const saved = await CommunityEvent.findOneAndUpdate({ _id: row._id, societyId: actor.societyId, status: 'DRAFT' }, { $set: { status: 'PUBLISHED', publishedAt: new Date() } }, { returnDocument: 'after' }).lean() as unknown as EventRow | null;
  if (!saved) throw conflict('INVALID_STATUS', 'Only a draft can be published');
  await actor.audit('event.published', 'CommunityEvent', id);
  const users = await SocietyMembership.distinct('userId', { societyId: actor.societyId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] } as never);
  await notify(users.map(String), actor.societyId, { title: 'New event', message: row.title + (row.venue ? ' at ' + row.venue : ''), type: 'EVENT_PUBLISHED', resourceType: 'CommunityEvent', resourceId: id });
  return one(saved);
}
/** Tells everybody registered and invalidates the tokens that have not been used. */
export async function cancelEvent(actor: Actor, id: string, reason: string) {
  const saved = await CommunityEvent.findOneAndUpdate({ _id: id, societyId: actor.societyId, status: { $in: ['DRAFT', 'PUBLISHED'] } }, { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } }, { returnDocument: 'after' }).lean() as unknown as EventRow | null;
  if (!saved) { await loadEvent(actor.societyId, id); throw conflict('INVALID_STATUS', 'This event cannot be cancelled'); }
  await actor.audit('event.cancelled', 'CommunityEvent', id, ['status']);
  await tellRegistered(saved, 'Event cancelled', saved.title + ' was cancelled: ' + reason, 'EVENT_CANCELLED');
  await EventRsvp.updateMany({ eventId: saved._id, status: 'CONFIRMED', checkedIn: 0 }, { $set: { tokenStatus: 'INVALID', status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'The event was cancelled' } });
  return one(saved);
}
export async function completeEvent(actor: Actor, id: string) {
  const row = await loadEvent(actor.societyId, id);
  if (row.status !== 'PUBLISHED' || row.startsAt > new Date()) throw conflict('INVALID_STATUS', 'Only a published event that has started can be completed');
  const saved = await CommunityEvent.findOneAndUpdate({ _id: row._id, societyId: actor.societyId, status: 'PUBLISHED' }, { $set: { status: 'COMPLETED', completedAt: new Date() } }, { returnDocument: 'after' }).lean() as unknown as EventRow | null;
  if (!saved) throw conflict('INVALID_STATUS', 'This event cannot be completed');
  await actor.audit('event.completed', 'CommunityEvent', id, ['status']);
  return one(saved);
}
export async function adminEvents(societyId: string, query: z.infer<typeof eventSchemas.adminList>) {
  const filter = { societyId, ...(query.status && { status: query.status }), ...(query.search && { title: new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }) };
  const [rows, total] = await Promise.all([CommunityEvent.find(filter).sort({ startsAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean() as unknown as Promise<EventRow[]>, CommunityEvent.countDocuments(filter)]);
  return { items: await views(rows), pagination: pageOf(query, total) };
}
/** One event with its attendance figures. */
export async function adminEvent(societyId: string, id: string) {
  const row = await loadEvent(societyId, id);
  const [sums] = await EventRsvp.aggregate<Record<string, number>>([{ $match: { eventId: row._id } }, { $group: { _id: null, flats: { $sum: { $cond: [{ $eq: ['$status', 'CONFIRMED'] }, 1, 0] } }, cancelled: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
    ...Object.fromEntries(['adults', 'children', 'guests', 'total', 'checkedIn'].map(key => [key, { $sum: { $cond: [{ $eq: ['$status', 'CONFIRMED'] }, '$' + key, 0] } }])) } }]);
  const of = (key: string) => sums?.[key] ?? 0;
  return { ...await one(row), stats: { registeredFlats: of('flats'), attendees: of('total'), adults: of('adults'), children: of('children'), guests: of('guests'), available: row.capacity == null ? null : Math.max(0, row.capacity - (row.reserved ?? 0)), checkedIn: of('checkedIn'), pendingCheckIn: Math.max(0, of('total') - of('checkedIn')), cancelledRsvps: of('cancelled') } };
}
async function adminRsvpViews(event: EventRow, rows: RsvpRow[]) {
  const [labels, users] = await Promise.all([flatLabels(rows.map(row => row.flatId)), User.find({ _id: { $in: rows.map(row => row.userId) } }).select('fullName').lean()]);
  return rows.map(row => ({ ...rsvpView(row, event), flat: labels.get(String(row.flatId)) ?? null, resident: users.find(item => item._id.equals(row.userId))?.fullName ?? 'Resident' }));
}
export async function adminRsvps(societyId: string, id: string, query: z.infer<typeof eventSchemas.rsvpList>) {
  const event = await loadEvent(societyId, id);
  const filter = { societyId, eventId: event._id, ...(query.status && { status: query.status }), ...(query.entry && { status: 'CONFIRMED', checkedIn: query.entry === 'CHECKED_IN' ? { $gt: 0 } : 0 }), ...(query.search && { flatId: { $in: await searchedFlats(societyId, query.search) } }) };
  const [rows, total] = await Promise.all([EventRsvp.find(filter as never).sort({ _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean() as unknown as Promise<RsvpRow[]>, EventRsvp.countDocuments(filter as never)]);
  return { items: await adminRsvpViews(event, rows), pagination: pageOf(query, total) };
}
async function loadRsvp(societyId: string, eventId: string, id: string) {
  const row = await EventRsvp.findOne({ _id: id, societyId, eventId }).lean() as unknown as RsvpRow | null;
  if (!row) throw missing('RSVP');
  return row;
}
/** Attendance marked from the office, for events without tokens or a forgotten phone. */
export async function adminCheckIn(actor: Actor, eventId: string, id: string, persons?: number) {
  const event = await loadEvent(actor.societyId, eventId), row = await loadRsvp(actor.societyId, eventId, id);
  if (event.status !== 'PUBLISHED' || phaseOf(event) === 'UPCOMING' && +event.startsAt - Date.now() > 3 * HOUR) throw conflict('EVENT_CLOSED', 'Attendance can be marked from 3 hours before the event');
  const count = persons ?? row.total - row.checkedIn;
  const saved = count > 0 && await EventRsvp.findOneAndUpdate({ _id: row._id, status: 'CONFIRMED', checkedIn: event.singleEntry ?? true ? 0 : row.checkedIn, total: { $gte: row.checkedIn + count } } as never, { $inc: { checkedIn: count }, $push: { checkIns: { at: new Date(), by: actor.id, persons: count } } }, { returnDocument: 'after' }).lean() as unknown as RsvpRow | null;
  if (!saved) throw conflict('ALREADY_CHECKED_IN', 'This RSVP was already checked in or cancelled, or that is more people than registered');
  await actor.audit('event.attendance.marked', 'EventRsvp', id, ['checkedIn']);
  return (await adminRsvpViews(event, [saved]))[0]!;
}
/** The office confirms it received the fee of a paid event. */
export async function recordRsvpPayment(actor: Actor, eventId: string, id: string, reference: string) {
  const event = await loadEvent(actor.societyId, eventId);
  await loadRsvp(actor.societyId, eventId, id);
  const saved = await EventRsvp.findOneAndUpdate({ _id: id, societyId: actor.societyId, eventId, status: 'CONFIRMED', paymentStatus: 'DUE' } as never, { $set: { paymentStatus: 'PAID', paymentReference: reference, paidRecordedBy: actor.id, paidRecordedAt: new Date() } }, { returnDocument: 'after' }).lean() as unknown as RsvpRow | null;
  if (!saved) throw conflict('INVALID_STATUS', 'No payment is due for this RSVP');
  await actor.audit('event.payment.recorded', 'EventRsvp', id, ['paymentStatus']);
  return (await adminRsvpViews(event, [saved]))[0]!;
}

/* ------------------------------------------------------------------ residents */

type Home = { userId: string; societyId: string; flatId: string };
const visible = { $or: [{ status: { $in: ['PUBLISHED', 'COMPLETED'] } }, { status: 'CANCELLED', publishedAt: { $exists: true } }] };
async function withMine(home: Home, rows: EventRow[]) {
  const [list, mine] = await Promise.all([views(rows), EventRsvp.find({ societyId: home.societyId, flatId: home.flatId, eventId: { $in: rows.map(row => row._id) } } as never).sort({ _id: -1 }).lean() as unknown as Promise<RsvpRow[]>]);
  return list.map((view, index) => {
    const own = mine.filter(item => item.eventId.equals(rows[index]!._id)), found = own.find(item => item.status === 'CONFIRMED') ?? own[0];
    return { ...view, rsvp: found ? rsvpView(found, rows[index]!) : null };
  });
}
export async function residentEvents(home: Home, query: z.infer<typeof eventSchemas.residentList>) {
  const now = new Date(), ended = { $or: [{ status: 'COMPLETED' }, { endsAt: { $lt: now } }, { endsAt: { $exists: false }, startsAt: { $lt: new Date(+now - 12 * HOUR) } }] };
  const phase = { UPCOMING: { startsAt: { $gt: now }, status: { $ne: 'COMPLETED' } }, ONGOING: { startsAt: { $lte: now }, $nor: [ended] }, PAST: ended }[query.phase];
  const filter = { societyId: home.societyId, $and: [visible, phase] };
  const [rows, total] = await Promise.all([CommunityEvent.find(filter as never).sort({ startsAt: query.phase === 'PAST' ? -1 : 1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean() as unknown as Promise<EventRow[]>, CommunityEvent.countDocuments(filter as never)]);
  return { items: await withMine(home, rows), pagination: pageOf(query, total) };
}
export async function visibleEvent(societyId: string, id: string) {
  const row = await loadEvent(societyId, id);
  if (row.status === 'DRAFT' || (row.status === 'CANCELLED' && !row.publishedAt)) throw missing('Event');
  return row;
}
export async function residentEvent(home: Home, id: string) { return (await withMine(home, [await visibleEvent(home.societyId, id)]))[0]!; }

function counted(event: EventRow, input: RsvpInput) {
  const problem = rsvpProblem(event);
  if (problem) throw conflict(problem[0], problem[1]);
  if (input.guests && !event.guestsAllowed) throw bad('GUESTS_NOT_ALLOWED', 'guests', 'Guests are not allowed at this event');
  const total = input.adults + input.children + input.guests;
  if (event.maxPerFlat && total > event.maxPerFlat) throw bad('TOO_MANY_PERSONS', 'adults', 'At most ' + event.maxPerFlat + ' persons per flat');
  return { adults: input.adults, children: input.children, guests: input.guests, guestNames: input.guestNames, notes: input.notes, total, amountMinor: total * (event.feeMinor ?? 0) };
}
async function reserve(event: EventRow, places: number) {
  const done = await CommunityEvent.updateOne({ _id: event._id, status: 'PUBLISHED', $expr: { $or: [{ $eq: [{ $ifNull: ['$capacity', null] }, null] }, { $lte: [{ $add: [{ $ifNull: ['$reserved', 0] }, places] }, '$capacity'] }] } } as never, { $inc: { reserved: places } });
  if (!done.modifiedCount) throw conflict('EVENT_FULL', 'There are not enough places left');
}
const release = (eventId: Types.ObjectId, places: number) => CommunityEvent.updateOne({ _id: eventId }, { $inc: { reserved: -places } });

export async function createRsvp(actor: Actor, home: Home, id: string, input: RsvpInput) {
  const event = await visibleEvent(home.societyId, id), values = counted(event, input);
  if (await EventRsvp.exists({ eventId: event._id, flatId: home.flatId, status: 'CONFIRMED' } as never)) throw conflict('RSVP_EXISTS', 'Your flat has already registered. Change that RSVP instead');
  await reserve(event, values.total);
  try {
    const row = await new EventRsvp({ ...values, societyId: home.societyId, eventId: event._id, flatId: home.flatId, userId: home.userId, status: 'CONFIRMED', paymentStatus: values.amountMinor ? 'DUE' : 'NOT_REQUIRED', checkedIn: 0, checkIns: [], ...(event.tokensEnabled && { token: newToken(), tokenStatus: 'ACTIVE' }) }).save();
    await actor.audit('event.rsvp.created', 'EventRsvp', row.id);
  } catch (error) {
    await release(event._id, values.total);
    throw duplicate(error) ? conflict('RSVP_EXISTS', 'Your flat has already registered. Change that RSVP instead') : error;
  }
  return residentEvent(home, id);
}
async function activeRsvp(home: Home, eventId: string) {
  const row = await EventRsvp.findOne({ societyId: home.societyId, flatId: home.flatId, eventId, status: 'CONFIRMED' } as never).lean() as unknown as RsvpRow | null;
  if (!row) throw missing('RSVP');
  if (row.checkedIn > 0) throw conflict('ALREADY_CHECKED_IN', 'Your flat has already entered the event');
  return row;
}
export async function updateRsvp(actor: Actor, home: Home, id: string, input: RsvpInput) {
  const event = await visibleEvent(home.societyId, id), values = counted(event, input), row = await activeRsvp(home, id);
  if (row.paymentStatus === 'PAID' && values.amountMinor !== row.amountMinor) throw conflict('RSVP_PAID', 'The fee is already paid. Ask the society office to change the number of persons');
  const more = values.total - row.total;
  if (more > 0) await reserve(event, more);
  const saved = await EventRsvp.updateOne({ _id: row._id, status: 'CONFIRMED', checkedIn: 0, total: row.total, paymentStatus: row.paymentStatus } as never, { $set: { ...values, ...(row.paymentStatus !== 'PAID' && { paymentStatus: values.amountMinor ? 'DUE' : 'NOT_REQUIRED' }) } });
  if (!saved.matchedCount) { if (more > 0) await release(event._id, more); throw conflict('RSVP_CHANGED', 'This RSVP just changed. Reload and try again'); }
  if (more < 0) await release(event._id, -more);
  await actor.audit('event.rsvp.updated', 'EventRsvp', String(row._id), ['total']);
  return residentEvent(home, id);
}
export async function cancelRsvp(actor: Actor, home: Home, id: string) {
  const event = await visibleEvent(home.societyId, id), row = await activeRsvp(home, id), problem = rsvpProblem(event);
  if (problem) throw new HttpError(409, problem[0], problem[1]);
  if (event.rsvpCancelHours && Date.now() > +event.startsAt - event.rsvpCancelHours * HOUR) throw conflict('CANCELLATION_CLOSED', 'An RSVP can be cancelled until ' + event.rsvpCancelHours + ' hours before the event');
  const saved = await EventRsvp.updateOne({ _id: row._id, status: 'CONFIRMED', checkedIn: 0, total: row.total } as never, { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Cancelled by the resident', ...(row.token && { tokenStatus: 'INVALID' }) } });
  if (!saved.modifiedCount) throw conflict('RSVP_CHANGED', 'This RSVP just changed. Reload and try again');
  await release(event._id, row.total);
  await actor.audit('event.rsvp.cancelled', 'EventRsvp', String(row._id), ['status']);
  return residentEvent(home, id);
}

const event = z.looseObject({ id: z.string(), title: z.string(), startsAt: z.string(), endsAt: z.string().nullable(), status: z.string(), phase: z.string(), capacity: z.number().nullable(), available: z.number().nullable(), feeMinor: z.number(), canRsvp: z.boolean(), rsvp: z.looseObject({ id: z.string(), total: z.number(), token: z.string().nullable(), tokenStatus: z.string().nullable(), status: z.string() }).nullable() });
export const eventOutputs = { event, list: z.object({ items: z.array(event), pagination: z.looseObject({}) }) };
