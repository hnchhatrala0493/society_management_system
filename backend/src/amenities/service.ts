import { Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { notify } from '../core/events.js';
import { localDay, localTime, shiftDay, societyZone, weekday, zonedInstant } from '../core/zoned.js';
import { HttpError } from '../http.js';
import { withMedia } from '../media.js';
import { SocietyMembership } from '../resident/models.js';
import { rulesOf, type Rules } from '../society-settings/rules.js';
import { bad, conflict, duplicate, flatLabels, iso, missing, pageOf, searchedFlats, tellAdmins, type Actor } from '../vehicles/service.js';
import { Amenity, AmenityBooking, bookingStatuses } from './models.js';

/*
 * Amenities and bookings. Callers pass the society and flat taken from the session. Slots are worked out from the amenity's
 * hours in the society's timezone; a booking holds its time through the unique slotKeys index (models.ts).
 */
const QUARTER = 15 * 60_000;
const word = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const text = (max: number) => z.string().trim().max(max).regex(/^(?:[^\p{Cc}<>]|[\n\r\t])*$/u);
const whole = (min: number, max: number) => z.number().int().min(min).max(max);
const clock = z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Use a quarter hour');
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const fields = {
  name: word(80), description: text(2000), location: text(120), openDays: z.array(whole(0, 6)).min(1).max(7), opensAt: clock, closesAt: clock, slotMinutes: whole(15, 1440).multipleOf(15), maxPersons: whole(1, 5000), bookingsPerSlot: whole(1, 50),
  maxActivePerFlat: whole(1, 50), feeMinor: whole(0, 10_000_000), depositMinor: whole(0, 10_000_000), advanceDays: whole(0, 365), cancelHours: whole(0, 720), cancellationPolicy: text(1000), rules: text(3000), approvalRequired: z.boolean(),
  blockedDates: z.array(z.iso.date()).max(366), status: z.enum(['ACTIVE', 'INACTIVE']),
};
export const amenitySchemas = {
  create: z.strictObject(fields).partial().required({ name: true, openDays: true, opensAt: true, closesAt: true, slotMinutes: true, maxPersons: true }),
  update: z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  image: z.strictObject({ content: z.base64().max(700_000) }),
  slots: z.strictObject({ date: z.iso.date() }),
  book: z.strictObject({ date: z.iso.date(), startTime: clock, persons: whole(1, 5000), purpose: word(120), notes: text(500).default(''), acceptTerms: z.literal(true) }),
  list: z.strictObject({ ...paging, status: z.enum(bookingStatuses).optional() }),
  adminList: z.strictObject({ ...paging, status: z.enum(bookingStatuses).optional(), amenityId: objectId.optional(), date: z.iso.date().optional(), search: z.string().trim().max(60).optional() }),
  cancel: z.strictObject({ reason: word(300).optional() }),
  approve: z.strictObject({ remarks: word(300).optional() }),
  reason: z.strictObject({ reason: word(300) }),
  remarks: z.strictObject({ remarks: word(300) }),
};

type AmenityRow = { _id: Types.ObjectId; societyId: Types.ObjectId; name: string; status: string; description?: string | null; location?: string | null; openDays?: number[] | null; opensAt?: string | null; closesAt?: string | null; slotMinutes?: number | null; maxPersons?: number | null; bookingsPerSlot?: number | null;
  maxActivePerFlat?: number | null; feeMinor?: number | null; depositMinor?: number | null; advanceDays?: number | null; cancelHours?: number | null; cancellationPolicy?: string | null; rules?: string | null; approvalRequired?: boolean | null; blockedDates?: string[] | null };
type BookingRow = { cancelHours?: number | null; _id: Types.ObjectId; societyId: Types.ObjectId; userId: Types.ObjectId; amenityId: Types.ObjectId; flatId?: Types.ObjectId | null; startsAt: Date; endsAt: Date; status: string; persons?: number | null; purpose?: string | null; notes?: string | null; feeMinor?: number | null; depositMinor?: number | null;
  slotKeys?: string[] | null; adminRemarks?: string | null; rejectionReason?: string | null; cancelReason?: string | null; decidedAt?: Date | null; createdAt?: Date };

/* ------------------------------------------------------------------ amenities */

const configured = (row: AmenityRow) => Boolean(row.opensAt && row.closesAt && row.slotMinutes);
function amenityView(row: AmenityRow, uploaded: Set<string>) {
  return { id: String(row._id), name: row.name, status: row.status, description: row.description ?? '', location: row.location ?? '', openDays: row.openDays ?? [0, 1, 2, 3, 4, 5, 6], opensAt: row.opensAt ?? null, closesAt: row.closesAt ?? null, slotMinutes: row.slotMinutes ?? null, maxPersons: row.maxPersons ?? null,
    bookingsPerSlot: row.bookingsPerSlot ?? 1, maxActivePerFlat: row.maxActivePerFlat ?? 3, feeMinor: row.feeMinor ?? 0, depositMinor: row.depositMinor ?? 0, advanceDays: row.advanceDays ?? 30, cancelHours: row.cancelHours ?? 0, cancellationPolicy: row.cancellationPolicy ?? '', rules: row.rules ?? '', approvalRequired: row.approvalRequired ?? true,
    blockedDates: row.blockedDates ?? [], hasImage: uploaded.has(String(row._id)), bookable: row.status === 'ACTIVE' && configured(row) };
}
const views = async (rows: AmenityRow[]) => { const uploaded = await withMedia('AMENITY', rows.map(row => row._id)); return rows.map(row => amenityView(row, uploaded)); };
export async function loadAmenity(societyId: string, id: string, active = false) {
  const row = objectId.safeParse(id).success ? await Amenity.findOne({ _id: id, societyId, ...(active && { status: 'ACTIVE' }) } as never).lean() as unknown as AmenityRow | null : null;
  if (!row) throw missing('Amenity');
  return row;
}
/** What residents see and book by: the amenity's own rules within the society's. Past bookings are not affected. */
const within = (row: AmenityRow, rules: Rules['amenities']): AmenityRow => ({ ...row, approvalRequired: rules.approvalRequired || row.approvalRequired, advanceDays: Math.min(row.advanceDays ?? 30, rules.maxAdvanceDays ?? 365), cancelHours: Math.max(row.cancelHours ?? 0, rules.minCancelHours),
  maxActivePerFlat: Math.min(row.maxActivePerFlat ?? 3, rules.maxActivePerFlat ?? 50) });
async function residentViews(societyId: string, rows: AmenityRow[]) {
  const { amenities } = await rulesOf(societyId);
  return (await views(rows.map(row => within(row, amenities)))).map(view => ({ ...view, bookable: view.bookable && amenities.bookingEnabled }));
}
export const amenityDetail = async (societyId: string, id: string, active = false) => { const row = await loadAmenity(societyId, id, active); return (active ? await residentViews(societyId, [row]) : await views([row]))[0]!; };
export async function listAmenities(societyId: string, active = false) {
  const rows = await Amenity.find({ societyId, ...(active && { status: 'ACTIVE' }) } as never).sort({ name: 1 }).limit(200).lean() as unknown as AmenityRow[];
  return { items: active ? await residentViews(societyId, rows) : await views(rows) };
}

const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const hhmm = (value: number) => String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
function checkHours(row: { opensAt?: string | null; closesAt?: string | null; slotMinutes?: number | null }) {
  if (!row.opensAt || !row.closesAt || !row.slotMinutes) return;
  if (minutes(row.closesAt) <= minutes(row.opensAt)) throw bad('INVALID_TIME', 'closesAt', 'The closing time must be after the opening time');
  if (minutes(row.closesAt) - minutes(row.opensAt) < row.slotMinutes) throw bad('INVALID_TIME', 'slotMinutes', 'At least one slot must fit between opening and closing time');
}
const taken = (error: unknown) => duplicate(error) ? conflict('AMENITY_EXISTS', 'An amenity with this name already exists') : error;
export async function createAmenity(actor: Actor, input: z.infer<typeof amenitySchemas.create>) {
  checkHours(input);
  const row = new Amenity({ status: 'ACTIVE', approvalRequired: true, ...input, societyId: actor.societyId });
  try { await row.save(); } catch (error) { throw taken(error); }
  await actor.audit('amenity.created', 'Amenity', row.id);
  return amenityDetail(actor.societyId, row.id);
}
export async function updateAmenity(actor: Actor, id: string, input: z.infer<typeof amenitySchemas.update>) {
  checkHours({ ...await loadAmenity(actor.societyId, id), ...input });
  try { await Amenity.updateOne({ _id: id, societyId: actor.societyId }, { $set: input }, { runValidators: true }); } catch (error) { throw taken(error); }
  await actor.audit('amenity.updated', 'Amenity', id, Object.keys(input));
  return amenityDetail(actor.societyId, id);
}

/* ------------------------------------------------------------------ slots */

/** Every quarter hour the period touches, for one space of the amenity. */
export function slotKeysFor(startsAt: Date, endsAt: Date, space: number) {
  const keys: string[] = [];
  for (let at = Math.floor(+startsAt / QUARTER); at * QUARTER < +endsAt; at++) keys.push(at + '#' + space);
  return keys;
}
export function slotTimes(row: Pick<AmenityRow, 'opensAt' | 'closesAt' | 'slotMinutes'>) {
  if (!row.opensAt || !row.closesAt || !row.slotMinutes) return [];
  const list: { startTime: string; endTime: string }[] = [];
  for (let at = minutes(row.opensAt); at + row.slotMinutes <= minutes(row.closesAt); at += row.slotMinutes) list.push({ startTime: hhmm(at), endTime: hhmm(at + row.slotMinutes) });
  return list;
}
const holding = { status: { $in: ['PENDING', 'APPROVED'] } };
/** Which spaces of a period are free. A booking from before slot keys blocks every space. */
function freeSpaces(spaces: number, startsAt: Date, endsAt: Date, bookings: BookingRow[]) {
  const overlapping = bookings.filter(item => item.startsAt < endsAt && item.endsAt > startsAt);
  if (overlapping.some(item => !item.slotKeys?.length)) return [];
  return Array.from({ length: spaces }, (_, space) => space).filter(space => { const keys = slotKeysFor(startsAt, endsAt, space); return !overlapping.some(item => keys.some(key => item.slotKeys!.includes(key))); });
}
const overlappingBookings = (row: AmenityRow, startsAt: Date, endsAt: Date) => AmenityBooking.find({ amenityId: row._id, ...holding, startsAt: { $lt: endsAt }, endsAt: { $gt: startsAt } } as never).select('startsAt endsAt slotKeys').lean() as unknown as Promise<BookingRow[]>;
function dayProblem(row: AmenityRow, date: string, today: string) {
  if (date < today) return 'Choose today or a later date';
  if (date > shiftDay(today, row.advanceDays ?? 30)) return 'This amenity can be booked up to ' + (row.advanceDays ?? 30) + ' days ahead';
  if (!(row.openDays ?? [0, 1, 2, 3, 4, 5, 6]).includes(weekday(date))) return 'Closed on this day';
  if (row.blockedDates?.includes(date)) return 'Not available on this date';
  return null;
}
export async function amenitySlots(societyId: string, id: string, date: string) {
  const [found, zone, { amenities: rules }] = await Promise.all([loadAmenity(societyId, id, true), societyZone(societyId), rulesOf(societyId)]), row = within(found, rules);
  const problem = !rules.bookingEnabled ? 'Your society has switched amenity booking off' : !configured(row) ? 'Booking is not set up for this amenity yet' : dayProblem(row, date, localDay(zone));
  if (problem) return { date, message: problem, slots: [] };
  const now = new Date(), times = slotTimes(row).map(slot => ({ ...slot, startsAt: zonedInstant(date, slot.startTime, zone), endsAt: zonedInstant(date, slot.endTime, zone) }));
  const bookings = await overlappingBookings(row, times[0]!.startsAt, times.at(-1)!.endsAt), spaces = row.bookingsPerSlot ?? 1;
  return { date, message: null, slots: times.map(slot => { const left = slot.startsAt <= now ? 0 : freeSpaces(spaces, slot.startsAt, slot.endsAt, bookings).length; return { startTime: slot.startTime, endTime: slot.endTime, startsAt: slot.startsAt.toISOString(), endsAt: slot.endsAt.toISOString(), available: left > 0, left }; }) };
}

/* ------------------------------------------------------------------ bookings */

export const shownStatus = (row: Pick<BookingRow, 'status' | 'endsAt'>) => row.status === 'APPROVED' && row.endsAt < new Date() ? 'COMPLETED' : row.status;
const statusFilter = (status?: string) => { const now = new Date(); return !status ? {} : status === 'COMPLETED' ? { $or: [{ status: 'COMPLETED' }, { status: 'APPROVED', endsAt: { $lt: now } }] } : status === 'APPROVED' ? { status, endsAt: { $gte: now } } : { status }; };
async function bookingViews(rows: BookingRow[], zone: string) {
  const [amenities, users, homes] = await Promise.all([Amenity.find({ _id: { $in: rows.map(row => row.amenityId) } }).lean() as unknown as Promise<AmenityRow[]>, User.find({ _id: { $in: rows.map(row => row.userId) } }).select('fullName').lean(),
    // Bookings from before flats were stored on them.
    SocietyMembership.find({ userId: { $in: rows.filter(row => !row.flatId).map(row => row.userId) }, societyId: { $in: rows.map(row => row.societyId) }, status: 'APPROVED' }).select('userId societyId flatId').lean()]);
  const flatOf = (row: BookingRow) => row.flatId ?? homes.find(item => item.userId.equals(row.userId) && item.societyId.equals(row.societyId))?.flatId;
  const labels = await flatLabels(rows.flatMap(row => flatOf(row) ?? []));
  return rows.map(row => {
    const amenity = amenities.find(item => item._id.equals(row.amenityId)), status = shownStatus(row), flat = flatOf(row);
    const cancelUntil = new Date(+row.startsAt - Math.max(amenity?.cancelHours ?? 0, row.cancelHours ?? 0) * 3600_000);
    return { id: String(row._id), amenityId: String(row.amenityId), amenity: amenity?.name ?? 'Amenity', location: amenity?.location ?? '', date: localDay(zone, row.startsAt), startTime: localTime(zone, row.startsAt), endTime: localTime(zone, row.endsAt), startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), status,
      resident: users.find(item => item._id.equals(row.userId))?.fullName ?? 'Resident', flat: flat ? labels.get(String(flat)) ?? null : null, persons: row.persons ?? null, purpose: row.purpose ?? null, notes: row.notes ?? '', feeMinor: row.feeMinor ?? 0, depositMinor: row.depositMinor ?? 0, adminRemarks: row.adminRemarks ?? null,
      rejectionReason: row.rejectionReason ?? null, cancelReason: row.cancelReason ?? null, cancelUntil: cancelUntil.toISOString(), canCancel: ['PENDING', 'APPROVED'].includes(status) && new Date() < cancelUntil, cancellationPolicy: amenity?.cancellationPolicy ?? '', decidedAt: iso(row.decidedAt), createdAt: iso(row.createdAt) };
  });
}
type Scope = { societyId: string; flatId?: string };
async function loadBooking(scope: Scope, id: string) {
  const row = objectId.safeParse(id).success ? await AmenityBooking.findOne({ _id: id, ...scope } as never).lean() as unknown as BookingRow | null : null;
  if (!row) throw missing('Booking');
  return row;
}
export async function bookingDetail(scope: Scope, id: string) { return (await bookingViews([await loadBooking(scope, id)], await societyZone(scope.societyId)))[0]!; }
async function listed(filter: object, query: { page: number; limit: number }, societyId: string, sort: Record<string, 1 | -1>) {
  const [rows, total, zone] = await Promise.all([AmenityBooking.find(filter as never).sort(sort).skip((query.page - 1) * query.limit).limit(query.limit).lean() as unknown as Promise<BookingRow[]>, AmenityBooking.countDocuments(filter as never), societyZone(societyId)]);
  return { items: await bookingViews(rows, zone), pagination: pageOf(query, total) };
}
export const flatBookings = (scope: { societyId: string; flatId: string }, query: z.infer<typeof amenitySchemas.list>) => listed({ ...scope, ...statusFilter(query.status) }, query, scope.societyId, { startsAt: -1, _id: -1 });
export async function adminBookings(societyId: string, query: z.infer<typeof amenitySchemas.adminList>) {
  const and: object[] = [statusFilter(query.status)];
  if (query.date) { const zone = await societyZone(societyId); and.push({ startsAt: { $gte: zonedInstant(query.date, '00:00', zone), $lt: zonedInstant(shiftDay(query.date, 1), '00:00', zone) } }); }
  if (query.search) {
    const flats = await searchedFlats(societyId, query.search);
    const users = await User.find({ _id: { $in: await SocietyMembership.distinct('userId', { societyId }) }, fullName: new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).distinct('_id');
    and.push({ $or: [{ flatId: { $in: flats } }, { userId: { $in: users } }] });
  }
  return listed({ societyId, ...(query.amenityId && { amenityId: query.amenityId }), $and: and }, query, societyId, query.status === 'PENDING' ? { startsAt: 1, _id: 1 } : { startsAt: -1, _id: -1 });
}

const when = (date: string, start: string, end: string) => date + ', ' + start + '–' + end;
export async function createBooking(actor: Actor, home: { userId: string; societyId: string; flatId: string }, amenityId: string, input: z.infer<typeof amenitySchemas.book>) {
  const [found, zone, { amenities: rules }] = await Promise.all([loadAmenity(home.societyId, amenityId, true), societyZone(home.societyId), rulesOf(home.societyId)]), row = within(found, rules);
  if (!rules.bookingEnabled) throw new HttpError(403, 'BOOKING_DISABLED', 'Your society has switched amenity booking off');
  if (!configured(row)) throw conflict('NOT_BOOKABLE', 'Booking is not set up for this amenity yet');
  const problem = dayProblem(row, input.date, localDay(zone));
  if (problem) throw bad('INVALID_DATE', 'date', problem);
  const slot = slotTimes(row).find(item => item.startTime === input.startTime);
  if (!slot) throw bad('INVALID_SLOT', 'startTime', 'Choose one of the available slots');
  if (row.maxPersons && input.persons > row.maxPersons) throw bad('TOO_MANY_PERSONS', 'persons', 'At most ' + row.maxPersons + ' persons');
  const startsAt = zonedInstant(input.date, slot.startTime, zone), endsAt = zonedInstant(input.date, slot.endTime, zone), now = new Date();
  if (startsAt <= now) throw bad('INVALID_SLOT', 'startTime', 'This slot has already started');
  const open = await AmenityBooking.countDocuments({ societyId: home.societyId, flatId: home.flatId, amenityId: row._id, ...holding, endsAt: { $gt: now } } as never);
  if (open >= (row.maxActivePerFlat ?? 3)) throw conflict('BOOKING_LIMIT', 'Your flat already has ' + open + ' open bookings of this amenity');
  if (await AmenityBooking.exists({ societyId: home.societyId, flatId: home.flatId, amenityId: row._id, ...holding, startsAt: { $lt: endsAt }, endsAt: { $gt: startsAt } } as never)) throw conflict('ALREADY_BOOKED', 'Your flat has already booked this slot');
  const full = conflict('SLOT_UNAVAILABLE', 'This slot was just booked. Choose another one');
  const approved = row.approvalRequired === false;
  for (const space of freeSpaces(row.bookingsPerSlot ?? 1, startsAt, endsAt, await overlappingBookings(row, startsAt, endsAt))) {
    const booking = new AmenityBooking({ societyId: home.societyId, userId: home.userId, flatId: home.flatId, amenityId: row._id, startsAt, endsAt, status: approved ? 'APPROVED' : 'PENDING', persons: input.persons, purpose: input.purpose, notes: input.notes, feeMinor: row.feeMinor ?? 0, depositMinor: row.depositMinor ?? 0,
      ...(rules.minCancelHours > 0 && { cancelHours: rules.minCancelHours }), slotKeys: slotKeysFor(startsAt, endsAt, space), termsAcceptedAt: now, history: [{ action: approved ? 'BOOKED' : 'REQUESTED', at: now, by: home.userId }] });
    try { await booking.save(); } catch (error) { if (duplicate(error)) continue; throw error; } // another request took this space
    await actor.audit('amenity.booking.created', 'AmenityBooking', booking.id);
    await tellAdmins(home.societyId, approved ? 'Amenity booked' : 'Amenity booking to approve', row.name + ' · ' + when(input.date, slot.startTime, slot.endTime), 'AMENITY_BOOKING', 'AmenityBooking', booking._id);
    return bookingDetail({ societyId: home.societyId, flatId: home.flatId }, booking.id);
  }
  throw full;
}
const entry = (action: string, by: string, note?: string) => ({ action, at: new Date(), by, ...(note && { note }) });
async function tellResident(row: BookingRow, title: string, extra: string) {
  const [view] = await bookingViews([row], await societyZone(String(row.societyId)));
  await notify([String(row.userId)], String(row.societyId), { title, message: view!.amenity + ' · ' + when(view!.date, view!.startTime, view!.endTime) + (extra && '. ' + extra), type: 'AMENITY_BOOKING', resourceType: 'AmenityBooking', resourceId: String(row._id) });
}
export async function cancelOwnBooking(actor: Actor, home: { societyId: string; flatId: string }, id: string, reason?: string) {
  const row = await loadBooking(home, id), [view] = await bookingViews([row], await societyZone(home.societyId));
  if (!['PENDING', 'APPROVED'].includes(view!.status)) throw conflict('INVALID_STATUS', 'This booking can no longer be cancelled');
  if (!view!.canCancel) throw conflict('CANCELLATION_CLOSED', 'The time to cancel this booking has passed. Contact the society office');
  const saved = await AmenityBooking.updateOne({ _id: row._id, ...holding } as never, { $set: { status: 'CANCELLED', cancelReason: reason ?? 'Cancelled by the resident' }, $unset: { slotKeys: 1 }, $push: { history: entry('CANCELLED', actor.id, reason) } });
  if (!saved.modifiedCount) throw conflict('INVALID_STATUS', 'This booking just changed. Reload and try again');
  await actor.audit('amenity.booking.cancelled', 'AmenityBooking', id, ['status']);
  await tellAdmins(home.societyId, 'Amenity booking cancelled', view!.amenity + ' · ' + when(view!.date, view!.startTime, view!.endTime), 'AMENITY_BOOKING', 'AmenityBooking', row._id);
  return bookingDetail(home, id);
}
export async function approveBooking(actor: Actor, id: string, remarks?: string) {
  const row = await loadBooking({ societyId: actor.societyId }, id), amenity = await loadAmenity(actor.societyId, String(row.amenityId));
  if (row.status !== 'PENDING') throw conflict('INVALID_STATUS', 'Only a pending booking can be approved');
  if (row.startsAt <= new Date()) throw conflict('SLOT_PASSED', 'This slot has already started');
  if (amenity.status !== 'ACTIVE') throw conflict('AMENITY_INACTIVE', 'This amenity is switched off');
  const others = (await overlappingBookings(amenity, row.startsAt, row.endsAt)).filter(item => !item._id.equals(row._id));
  let keys = row.slotKeys?.length ? row.slotKeys : null;
  if (keys ? others.some(item => !item.slotKeys?.length) : others.length) throw conflict('SLOT_UNAVAILABLE', 'Another booking already uses this slot');
  keys ??= Array.from({ length: amenity.bookingsPerSlot ?? 1 }, (_, space) => slotKeysFor(row.startsAt, row.endsAt, space)).flat();
  let saved;
  // Writing the keys again makes the unique index confirm that nobody else holds the slot.
  try { saved = await AmenityBooking.findOneAndUpdate({ _id: row._id, societyId: actor.societyId, status: 'PENDING' }, { $set: { status: 'APPROVED', slotKeys: keys, decidedBy: actor.id, decidedAt: new Date(), ...(remarks && { adminRemarks: remarks }) }, $push: { history: entry('APPROVED', actor.id, remarks) } }, { returnDocument: 'after' }).lean(); }
  catch (error) { throw duplicate(error) ? conflict('SLOT_UNAVAILABLE', 'Another booking already uses this slot') : error; }
  if (!saved) throw conflict('INVALID_STATUS', 'Only a pending booking can be approved');
  await actor.audit('amenity.booking.approved', 'AmenityBooking', id, ['status']);
  await tellResident(saved as unknown as BookingRow, 'Booking approved', remarks ?? '');
  return bookingDetail({ societyId: actor.societyId }, id);
}
export async function closeBooking(actor: Actor, id: string, status: 'REJECTED' | 'CANCELLED', reason: string) {
  const row = await loadBooking({ societyId: actor.societyId }, id), from = status === 'REJECTED' ? ['PENDING'] : ['PENDING', 'APPROVED'];
  const saved = shownStatus(row) !== 'COMPLETED' && await AmenityBooking.findOneAndUpdate({ _id: row._id, societyId: actor.societyId, status: { $in: from } } as never, { $set: { status, decidedBy: actor.id, decidedAt: new Date(), [status === 'REJECTED' ? 'rejectionReason' : 'cancelReason']: reason }, $unset: { slotKeys: 1 }, $push: { history: entry(status, actor.id, reason) } } as never, { returnDocument: 'after' }).lean();
  if (!saved) throw conflict('INVALID_STATUS', status === 'REJECTED' ? 'Only a pending booking can be rejected' : 'This booking can no longer be cancelled');
  await actor.audit('amenity.booking.' + status.toLowerCase(), 'AmenityBooking', id, ['status']);
  await tellResident(saved as unknown as BookingRow, status === 'REJECTED' ? 'Booking rejected' : 'Booking cancelled', reason);
  return bookingDetail({ societyId: actor.societyId }, id);
}
export async function remarkBooking(actor: Actor, id: string, remarks: string) {
  await loadBooking({ societyId: actor.societyId }, id);
  await AmenityBooking.updateOne({ _id: id, societyId: actor.societyId }, { $set: { adminRemarks: remarks }, $push: { history: entry('REMARK', actor.id, remarks) } });
  await actor.audit('amenity.booking.remarked', 'AmenityBooking', id, ['adminRemarks']);
  return bookingDetail({ societyId: actor.societyId }, id);
}

const amenity = z.looseObject({ id: z.string(), name: z.string(), feeMinor: z.number(), depositMinor: z.number(), approvalRequired: z.boolean(), bookable: z.boolean() });
const booking = z.looseObject({ id: z.string(), amenity: z.string(), date: z.string(), startTime: z.string(), endTime: z.string(), status: z.string(), rejectionReason: z.string().nullable(), canCancel: z.boolean() });
export const amenityOutputs = { amenity, list: z.object({ items: z.array(amenity) }), slots: z.object({ date: z.string(), message: z.string().nullable(), slots: z.array(z.object({ startTime: z.string(), endTime: z.string(), startsAt: z.string(), endsAt: z.string(), available: z.boolean(), left: z.number() })) }), booking, bookings: z.object({ items: z.array(booking), pagination: z.looseObject({}) }) };
