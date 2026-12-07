import type { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { HttpError } from '../http.js';
import { EvBooking, evStatuses, EvStation, Vehicle } from './models.js';
import { conflict, displayStatus, duplicate, flatLabels, iso, loadVehicle, missing, pageOf, policyOf, tellFlat, type Actor, type FlatScope } from './service.js';

/*
 * EV charging. Off until the society switches evChargingEnabled on. Bookings are whole half hours; the unique index on
 * slotKeys makes overlapping bookings of one connector impossible.
 * Charge = hours used × ratePerHour + metered kWh × ratePerKwh, with the rates that applied when it was booked.
 */

/** A charger integration implements this. None is connected yet, so sessions are started and stopped by hand and an administrator enters the meter reading. */
export interface ChargerAdapter {
  start(session: { stationId: string; connector: number; bookingId: string }): Promise<void>;
  /** Energy delivered in kWh, when the charger measures it. */
  stop(session: { stationId: string; connector: number; bookingId: string }): Promise<{ energyKwh?: number }>;
}
const manualCharger: ChargerAdapter = { start: async () => {}, stop: async () => ({}) };
let charger = manualCharger;
export const setChargerAdapter = (adapter?: ChargerAdapter) => { charger = adapter ?? manualCharger; };

const HALF_HOUR = 30 * 60_000;
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const station = { name: line(60), location: z.string().trim().max(100).regex(/^[^\p{Cc}<>]*$/u), connectors: z.number().int().min(1).max(20), powerKw: z.number().min(0).max(500), ratePerHour: z.number().min(0).max(10000),
  ratePerKwh: z.number().min(0).max(1000), status: z.enum(['ACTIVE', 'INACTIVE']) };
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) };
export const evSchemas = {
  stationCreate: z.strictObject(station).partial().required({ name: true, connectors: true }), stationUpdate: z.strictObject(station).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  day: z.strictObject({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }).refine(value => Date.parse(value.to) > Date.parse(value.from) && Date.parse(value.to) - Date.parse(value.from) <= 8 * 24 * 3600_000, 'Ask for at most 8 days'),
  book: z.strictObject({ stationId: objectId, vehicleId: objectId, startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }) }),
  list: z.strictObject({ ...paging, status: z.enum(evStatuses).optional() }),
  usage: z.strictObject({ energyKwh: z.number().min(0).max(500) }),
  report: z.strictObject({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() }),
};

type StationRow = { _id: Types.ObjectId; name: string; location?: string | null; connectors: number; powerKw?: number | null; ratePerHour: number; ratePerKwh: number; status: string };
const stationView = (row: StationRow) => ({ id: String(row._id), name: row.name, location: row.location ?? null, connectors: row.connectors, powerKw: row.powerKw ?? null, ratePerHour: row.ratePerHour, ratePerKwh: row.ratePerKwh, status: row.status });
type BookingRow = { _id: Types.ObjectId; stationId: Types.ObjectId; connector: number; vehicleId: Types.ObjectId; flatId: Types.ObjectId; userId: Types.ObjectId; startsAt: Date; endsAt: Date; status: string; startedAt?: Date | null; endedAt?: Date | null;
  energyKwh?: number | null; amount?: number | null; ratePerHour?: number | null; ratePerKwh?: number | null };
async function bookingViews(rows: BookingRow[]) {
  const [stations, vehicles, labels] = await Promise.all([EvStation.find({ _id: { $in: rows.map(row => row.stationId) } }).select('name').lean(), Vehicle.find({ _id: { $in: rows.map(row => row.vehicleId) } }).select('registrationNumber removedRegistration').lean(), flatLabels(rows.map(row => row.flatId))]);
  return rows.map(row => {
    const vehicle = vehicles.find(item => item._id.equals(row.vehicleId));
    return { id: String(row._id), stationId: String(row.stationId), station: stations.find(item => item._id.equals(row.stationId))?.name ?? null, connector: row.connector, vehicleId: String(row.vehicleId), vehicle: vehicle?.removedRegistration ?? vehicle?.registrationNumber ?? null,
      flat: labels.get(String(row.flatId)) ?? null, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), status: row.status, startedAt: iso(row.startedAt), endedAt: iso(row.endedAt), energyKwh: row.energyKwh ?? null, amount: row.amount ?? null };
  });
}
const one = async (row: BookingRow) => (await bookingViews([row]))[0]!;
export async function requireEv(societyId: string) {
  if (!(await policyOf(societyId)).evChargingEnabled) throw new HttpError(403, 'EV_CHARGING_DISABLED', 'EV charging is not enabled for this society');
}

/* ------------------------------------------------------------ administrators */

export const adminStations = async (societyId: string) => ({ items: (await EvStation.find({ societyId }).sort({ name: 1 }).lean()).map(row => stationView(row as unknown as StationRow)) });
const nameTaken = (error: unknown) => duplicate(error) ? conflict('STATION_EXISTS', 'A charging station with this name already exists') : error;
export async function createStation(actor: Actor, input: z.infer<typeof evSchemas.stationCreate>) {
  const row = new EvStation({ ratePerHour: 0, ratePerKwh: 0, status: 'ACTIVE', ...input, societyId: actor.societyId });
  try { await row.save(); } catch (error) { throw nameTaken(error); }
  await actor.audit('ev.station.created', 'EvStation', String(row._id));
  return stationView(row.toObject() as unknown as StationRow);
}
export async function updateStation(actor: Actor, id: string, input: z.infer<typeof evSchemas.stationUpdate>) {
  let row;
  try { row = await EvStation.findOneAndUpdate({ _id: id, societyId: actor.societyId }, { $set: input }, { returnDocument: 'after', runValidators: true }).lean(); } catch (error) { throw nameTaken(error); }
  if (!row) throw missing('Charging station');
  await actor.audit('ev.station.updated', 'EvStation', id, Object.keys(input));
  return stationView(row as unknown as StationRow);
}
export async function listBookings(scope: { societyId: string; flatId?: string }, query: z.infer<typeof evSchemas.list>) {
  const filter = { ...scope, ...(query.status && { status: query.status }) };
  const [rows, total] = await Promise.all([EvBooking.find(filter as never).sort({ startsAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), EvBooking.countDocuments(filter as never)]);
  return { items: await bookingViews(rows as unknown as BookingRow[]), pagination: pageOf(query, total) };
}
function charge(row: BookingRow, endedAt: Date, energyKwh = 0) {
  const hours = row.startedAt ? Math.max(0, +endedAt - +row.startedAt) / 3600_000 : 0;
  return Math.round((hours * (row.ratePerHour ?? 0) + energyKwh * (row.ratePerKwh ?? 0)) * 100) / 100;
}
/** The meter reading of a finished session, entered by an administrator. */
export async function recordUsage(actor: Actor, id: string, input: { energyKwh: number }) {
  const row = await EvBooking.findOne({ _id: id, societyId: actor.societyId }).lean() as unknown as BookingRow | null;
  if (!row) throw missing('Booking');
  if (row.status !== 'COMPLETED' || !row.endedAt) throw conflict('INVALID_STATUS', 'Only a finished charging session has a meter reading');
  const saved = await EvBooking.findOneAndUpdate({ _id: id, societyId: actor.societyId }, { $set: { energyKwh: input.energyKwh, amount: charge(row, row.endedAt, input.energyKwh) } }, { returnDocument: 'after' }).lean();
  await actor.audit('ev.usage.recorded', 'EvBooking', id, ['energyKwh']);
  return one(saved as unknown as BookingRow);
}
export async function evReport(societyId: string, query: { from?: string; to?: string }) {
  const rows = await EvBooking.find({ societyId, ...((query.from || query.to) && { startsAt: { ...(query.from && { $gte: new Date(query.from) }), ...(query.to && { $lt: new Date(query.to) }) } }) }).lean() as unknown as BookingRow[];
  const stations = await EvStation.find({ societyId }).sort({ name: 1 }).select('name').lean();
  const total = (list: BookingRow[]) => {
    const done = list.filter(row => row.status === 'COMPLETED');
    return { bookings: list.length, completed: done.length, cancelled: list.filter(row => row.status === 'CANCELLED').length, hours: Math.round(done.reduce((sum, row) => sum + (row.startedAt && row.endedAt ? +row.endedAt - +row.startedAt : 0), 0) / 36_000) / 100,
      energyKwh: done.reduce((sum, row) => sum + (row.energyKwh ?? 0), 0), amount: Math.round(done.reduce((sum, row) => sum + (row.amount ?? 0), 0) * 100) / 100 };
  };
  return { ...total(rows), stations: stations.map(item => ({ id: String(item._id), name: item.name, ...total(rows.filter(row => row.stationId.equals(item._id))) })) };
}

/* ----------------------------------------------------------------- residents */

/** Stations in use with the periods already taken. Nothing tells who holds them. */
export async function residentStations(societyId: string, query: { from: string; to: string }) {
  await requireEv(societyId);
  const rows = await EvStation.find({ societyId, status: 'ACTIVE' }).sort({ name: 1 }).lean();
  const busy = await EvBooking.find({ societyId, status: { $in: ['BOOKED', 'CHARGING'] }, startsAt: { $lt: new Date(query.to) }, endsAt: { $gt: new Date(query.from) } }).select('stationId connector startsAt endsAt').sort({ startsAt: 1 }).lean();
  return { items: rows.map(row => ({ ...stationView(row as unknown as StationRow), booked: busy.filter(item => item.stationId.equals(row._id)).map(item => ({ connector: item.connector, startsAt: item.startsAt.toISOString(), endsAt: item.endsAt.toISOString() })) })) };
}
const MAX_OPEN = 3;
export async function bookCharger(actor: Actor, scope: FlatScope, input: z.infer<typeof evSchemas.book>) {
  await requireEv(scope.societyId);
  const starts = Date.parse(input.startsAt), ends = Date.parse(input.endsAt), now = Date.now();
  if (starts % HALF_HOUR || ends % HALF_HOUR || ends <= starts || ends - starts > 6 * 3600_000) throw conflict('INVALID_WINDOW', 'Book whole half hours, at most 6 hours');
  if (starts < now - HALF_HOUR || starts > now + 7 * 24 * 3600_000) throw conflict('INVALID_WINDOW', 'Book from now up to 7 days ahead');
  const vehicle = await loadVehicle({ societyId: scope.societyId, flatId: scope.flatId }, input.vehicleId);
  if (displayStatus(vehicle) !== 'APPROVED') throw conflict('VEHICLE_NOT_APPROVED', 'Only an approved, active vehicle can be charged');
  if (!vehicle.isElectric) throw conflict('NOT_ELECTRIC', 'Mark this vehicle as electric first');
  const row = await EvStation.findOne({ _id: input.stationId, societyId: scope.societyId, status: 'ACTIVE' }).lean();
  if (!row) throw missing('Charging station');
  if (await EvBooking.countDocuments({ societyId: scope.societyId, flatId: scope.flatId, status: { $in: ['BOOKED', 'CHARGING'] }, endsAt: { $gt: new Date() } }) >= MAX_OPEN) throw conflict('TOO_MANY_BOOKINGS', 'Your flat already has ' + MAX_OPEN + ' open bookings');
  const halves = Array.from({ length: (ends - starts) / HALF_HOUR }, (_, index) => starts + index * HALF_HOUR);
  for (let connector = 1; connector <= row.connectors; connector++) {
    try {
      const saved = await EvBooking.create({ societyId: scope.societyId, stationId: row._id, connector, vehicleId: vehicle._id, flatId: scope.flatId, userId: actor.id, startsAt: new Date(starts), endsAt: new Date(ends), status: 'BOOKED',
        slotKeys: halves.map(at => connector + '@' + at), ratePerHour: row.ratePerHour, ratePerKwh: row.ratePerKwh });
      await actor.audit('ev.booked', 'EvBooking', String(saved._id));
      await tellFlat(scope.societyId, scope.flatId, 'EV charging booked', row.name + ' is booked for ' + vehicle.registrationNumber + '.', 'EV_BOOKING', 'EvBooking', saved._id);
      return await one(saved.toObject() as unknown as BookingRow);
    } catch (error) { if (!duplicate(error)) throw error; }
  }
  throw conflict('SLOT_UNAVAILABLE', 'No connector is free for this time');
}
async function load(scope: FlatScope, id: string) {
  const row = await EvBooking.findOne({ _id: objectId.parse(id), societyId: scope.societyId, flatId: scope.flatId }).lean();
  if (!row) throw missing('Booking');
  return row as unknown as BookingRow;
}
export async function moveBooking(actor: Actor, scope: FlatScope, id: string, step: 'cancel' | 'start' | 'stop') {
  const row = await load(scope, id);
  const now = new Date();
  const session = { stationId: String(row.stationId), connector: row.connector, bookingId: id };
  if (step !== 'stop' && row.status !== 'BOOKED') throw conflict('INVALID_STATUS', 'This booking is ' + row.status.toLowerCase());
  if (step === 'stop' && row.status !== 'CHARGING') throw conflict('INVALID_STATUS', 'Charging has not started');
  if (step === 'start' && (now < new Date(+row.startsAt - 10 * 60_000) || now >= row.endsAt)) throw conflict('OUTSIDE_WINDOW', 'Charging can start only during the booked time');
  let change: Record<string, unknown>;
  if (step === 'cancel') change = { $set: { status: 'CANCELLED' }, $unset: { slotKeys: 1 } };
  else if (step === 'start') { await charger.start(session); change = { $set: { status: 'CHARGING', startedAt: now } }; }
  else {
    const { energyKwh } = await charger.stop(session);
    change = { $set: { status: 'COMPLETED', endedAt: now, amount: charge(row, now, energyKwh), ...(energyKwh !== undefined && { energyKwh }) }, $unset: { slotKeys: 1 } };
  }
  const saved = await EvBooking.findOneAndUpdate({ _id: row._id, status: row.status } as never, change as never, { returnDocument: 'after' }).lean();
  if (!saved) throw conflict('INVALID_STATUS', 'This booking was changed in the meantime');
  await actor.audit('ev.' + step, 'EvBooking', id, ['status']);
  const words = { cancel: 'Charging booking cancelled', start: 'Charging started', stop: 'Charging finished' };
  await tellFlat(scope.societyId, scope.flatId, words[step], (await one(saved as unknown as BookingRow)).vehicle ?? '', 'EV_BOOKING', 'EvBooking', id);
  return one(saved as unknown as BookingRow);
}
