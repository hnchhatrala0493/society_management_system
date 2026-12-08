import { createHmac, timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import { NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { DomesticStaff, Flat, ResidentMedia, StaffAttendance } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { sha256 } from '../utils/crypto';
import { AppError, errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { maskMobile } from '../utils/phone';
import { dayRange, minutesBetween, zonedDayRange } from '../utils/time';
import { audit } from './audit.service';
import { notify } from './notification.service';
import type { SocietyService } from './society.service';
import { flatLabels, type GuardContext, type VisitorService } from './visitor.service';

/*
 * Daily help at the gate. Residents register helpers and the society office approves them (backend/src/daily-help); this API
 * only reads those records and is the only writer of attendance.
 */
type Ids = Types.ObjectId[] | null | undefined;
type Staff = { _id: Types.ObjectId; name: string; category: string; status: string; flatId?: Types.ObjectId | null; flatIds?: Ids; mobileNumber?: string | null; photo?: string | null; approvalStatus?: string | null;
  otherWorkType?: string | null; workingDays?: string[] | null; preferredArrivalTime?: string | null; preferredDepartureTime?: string | null; qrKey?: string | null; qrExpiresAt?: Date | null };
type Visit = { _id: Types.ObjectId; staffId: Types.ObjectId; linkedStaffIds?: Ids; flatIds?: Ids; inAt: Date; outAt?: Date | null; gateId?: Types.ObjectId | null };
export type StaffMovement = { clientRequestId?: string | undefined; qrToken?: string | undefined };

/** Registrations that may enter. Records from before approvals have no approvalStatus and count as approved. */
export const admittedStaff = { status: 'ACTIVE', approvalStatus: { $in: ['APPROVED', null] } };
const isAdmitted = (row: Staff) => row.status === 'ACTIVE' && (row.approvalStatus ?? 'APPROVED') === 'APPROVED';
/** One person may be registered for several flats; the mobile number tells they are the same, and they have one open visit. */
const personKey = (societyId: string, mobile?: string | null) => mobile ? sha256(societyId + ':' + mobile) : undefined;
const forStaff = (ids: unknown[]) => [{ staffId: { $in: ids } }, { linkedStaffIds: { $in: ids } }];
const covers = (visit: Visit, id: Types.ObjectId) => visit.staffId.equals(id) || Boolean(visit.linkedStaffIds?.some(item => item.equals(id)));
const duplicate = (error: unknown) => (error as { code?: number }).code === 11000;

export class StaffService {
  constructor(private visitors: VisitorService, private society: SocietyService) {}

  /** Tells the residents of every flat the person works for, once each, if the society allows it. */
  private async notifyResidents(ctx: GuardContext, visit: Visit, entering: boolean) {
    const { societyId, gateName } = ctx.assignment;
    if (!await this.society.dailyHelpNotifications(societyId)) return;
    const linked = await DomesticStaff.find({ societyId, _id: { $in: [visit.staffId, ...(visit.linkedStaffIds ?? [])] } } as never).lean() as unknown as Staff[];
    const told = new Set<string>();
    for (const staff of linked) {
      const residents = (await Promise.all((staff.flatIds ?? []).map(flatId => this.visitors.residentIds(societyId, flatId)))).flat();
      const userIds = [...new Set(residents)].filter(id => !told.has(id));
      userIds.forEach(id => told.add(id));
      if (userIds.length) await notify({ userIds, societyId, app: 'resident', type: entering ? NOTIFICATION_TYPES.staffEntry : NOTIFICATION_TYPES.staffExit,
        title: entering ? 'Daily help arrived' : 'Daily help left', message: `${staff.name} ${entering ? 'entered through' : 'left through'} ${gateName}.`, resourceType: 'DailyHelp', resourceId: String(staff._id) });
    }
  }

  private enabled(ctx: GuardContext) {
    if (!ctx.assignment.settings.dailyHelpEnabled || !ctx.assignment.enabledModules.includes('dailyHelp')) throw errors.moduleDisabled('domestic staff');
  }

  private async view(societyId: string, rows: Staff[]) {
    const ids = rows.map(row => row._id);
    const [labels, open, photos, suspended] = await Promise.all([flatLabels(rows.flatMap(row => row.flatIds ?? [])),
      StaffAttendance.find({ societyId, open: true, $or: forStaff(ids) } as never).lean() as unknown as Promise<Visit[]>,
      ResidentMedia.find({ societyId, kind: 'DAILY_HELP', ownerId: { $in: ids } } as never).select('ownerId').lean(), this.suspendedMobiles(societyId, rows)]);
    return rows.map(row => {
      const visit = open.find(item => covers(item, row._id));
      const problem = this.problem(row, suspended);
      return { id: String(row._id), name: row.name, category: row.otherWorkType ?? row.category, status: row.status, approvalStatus: row.approvalStatus ?? 'APPROVED', photo: row.photo ?? null,
        hasPhoto: photos.some(item => item.ownerId.equals(row._id)), mobileNumber: maskMobile(row.mobileNumber), flats: (row.flatIds ?? []).flatMap(id => labels.get(String(id)) ?? []),
        inside: Boolean(visit), checkedInAt: visit?.inAt ?? null, attendanceId: visit ? String(visit._id) : null, canEnter: !problem && !visit, problem: problem?.message ?? null };
    });
  }

  /** Suspension follows the person, whichever flat's registration is used. */
  private async suspendedMobiles(societyId: string, rows: Pick<Staff, 'mobileNumber'>[]) {
    const mobiles = rows.flatMap(row => row.mobileNumber ? [row.mobileNumber] : []);
    return new Set(mobiles.length ? await DomesticStaff.distinct('mobileNumber', { societyId, approvalStatus: 'SUSPENDED', mobileNumber: { $in: mobiles } } as never) as string[] : []);
  }

  /** Why this registration may not enter, if so. */
  private problem(row: Staff, suspended: Set<string>) {
    const approval = row.approvalStatus ?? 'APPROVED';
    if (approval === 'SUSPENDED' || (row.mobileNumber && suspended.has(row.mobileNumber))) return { code: 'STAFF_SUSPENDED', message: 'This person is suspended by the society office' };
    if (approval === 'PENDING') return { code: 'STAFF_NOT_APPROVED', message: 'The society office has not approved this person yet' };
    if (approval === 'REJECTED') return { code: 'STAFF_REJECTED', message: 'The society office rejected this person' };
    if (row.status !== 'ACTIVE') return { code: 'STAFF_INACTIVE', message: 'This staff member is not authorized for entry' };
    return null;
  }

  async list(ctx: GuardContext, query: PageInput & { category?: string; flatId?: string; search?: string; inside?: boolean }) {
    this.enabled(ctx);
    const { societyId } = ctx.assignment;
    const open = await StaffAttendance.find({ societyId, open: true }).select('staffId linkedStaffIds').lean() as unknown as Visit[];
    const inside = open.map(row => row.staffId), covered = open.flatMap(row => [row.staffId, ...(row.linkedStaffIds ?? [])]);
    const blocked = await DomesticStaff.distinct('mobileNumber', { societyId, approvalStatus: 'SUSPENDED', mobileNumber: { $ne: null } } as never);
    // People who may enter, and anyone already inside so that they can always leave.
    const all: Record<string, unknown>[] = [{ societyId }, query.inside ? { _id: { $in: inside } } : query.inside === false ? { ...admittedStaff, mobileNumber: { $nin: blocked }, _id: { $nin: covered } }
      : { $or: [{ ...admittedStaff, mobileNumber: { $nin: blocked } }, { _id: { $in: inside } }] }];
    if (query.category) all.push({ category: query.category });
    if (query.flatId) all.push({ flatIds: query.flatId });
    if (query.search) {
      const digits = query.search.replace(/[\s()+-]/g, '');
      all.push({ $or: [{ name: new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }, ...(/^\d{4,}$/.test(digits) ? [{ mobileNumber: new RegExp(digits) }] : [])] });
    }
    const filter = { $and: all } as never;
    const [rows, total] = await Promise.all([
      DomesticStaff.find(filter).sort({ name: 1, _id: 1 }).skip(skip(query)).limit(query.limit).lean(),
      DomesticStaff.countDocuments(filter),
    ]);
    return pageResult(await this.view(societyId, rows as unknown as Staff[]), total, query);
  }

  private async load(ctx: GuardContext, id: string) {
    const row = await DomesticStaff.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (!row) throw errors.notFound('Staff member');
    return row as unknown as Staff;
  }

  async get(ctx: GuardContext, id: string) {
    this.enabled(ctx);
    const { societyId, timezone } = ctx.assignment, row = await this.load(ctx, id);
    const { start, end } = dayRange(new Date(), timezone);
    const visits = await StaffAttendance.find({ societyId, $or: forStaff([row._id]) } as never).sort({ inAt: -1 }).limit(10).lean() as unknown as Visit[];
    const recent = visits.map(item => ({ id: String(item._id), inAt: item.inAt, outAt: item.outAt ?? null }));
    const [view] = await this.view(societyId, [row]);
    const homeless = view!.canEnter && !await this.hasOccupiedFlat(ctx, row);
    return { ...view!, ...(homeless ? { canEnter: false, problem: 'This staff member has no active flat assignment' } : {}),
      workingDays: row.workingDays ?? [], preferredArrivalTime: row.preferredArrivalTime ?? null, preferredDepartureTime: row.preferredDepartureTime ?? null,
      recentAttendance: recent, todayAttendance: recent.filter(item => item.inAt >= start && item.inAt < end) };
  }

  /** The photo the resident added, as a data URI. */
  async photo(ctx: GuardContext, id: string) {
    this.enabled(ctx);
    const row = await this.load(ctx, id);
    const media = await ResidentMedia.findOne({ societyId: ctx.assignment.societyId, kind: 'DAILY_HELP', ownerId: row._id } as never);
    if (!media?.content) throw errors.notFound('Photo');
    return { photo: `data:${media.mime};base64,${Buffer.from(media.content).toString('base64')}` };
  }

  /**
   * Checks an entry QR: MEH1.<helper>.<expiry seconds>.<HMAC-SHA256 with the helper's own key>. The same format is written by
   * backend/src/daily-help/service.ts. Replacing or removing the key revokes the code.
   */
  private async verifyToken(ctx: GuardContext, token: string) {
    const invalid = () => errors.forbidden('STAFF_QR_INVALID', 'This QR code is not valid. Search for the person instead.');
    const match = /^MEH1\.([a-f0-9]{24})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token.trim());
    if (!match) throw invalid();
    const [, id, expiry, signature] = match as unknown as [string, string, string, string];
    const staff = await DomesticStaff.findOne({ _id: id, societyId: ctx.assignment.societyId }).select('+qrKey').lean() as unknown as Staff | null;
    if (!staff?.qrKey || !staff.qrExpiresAt) throw invalid();
    const expected = createHmac('sha256', staff.qrKey).update(`MEH1.${id}.${expiry}.${ctx.assignment.societyId}`).digest();
    const given = Buffer.from(signature, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalid();
    if (Math.min(Number(expiry) * 1000, +staff.qrExpiresAt) <= Date.now()) throw errors.forbidden('STAFF_QR_EXPIRED', 'This QR code has expired. Ask the resident for a new one.');
    return id;
  }

  async scan(ctx: GuardContext, token: string) {
    this.enabled(ctx);
    const id = await this.verifyToken(ctx, token);
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.staff.qr_scanned', resourceType: 'staff', resourceId: id });
    return this.get(ctx, id);
  }

  /** How the person was identified. A code must belong to this very registration. */
  private async method(ctx: GuardContext, id: string, token?: string) {
    if (!token) return 'MANUAL';
    if (await this.verifyToken(ctx, token) !== id) throw errors.forbidden('STAFF_QR_INVALID', 'This QR code belongs to somebody else');
    return 'QR';
  }

  private async hasOccupiedFlat(ctx: GuardContext, staff: Staff) {
    const { societyId } = ctx.assignment;
    const flats = await Flat.find({ _id: { $in: staff.flatIds ?? [] }, societyId, status: 'ACTIVE' }).select('_id').lean();
    return (await Promise.all(flats.map(flat => this.visitors.residentIds(societyId, flat._id)))).some(ids => ids.length > 0);
  }

  /** Verifies the person is approved, not suspended, active and assigned to at least one active, occupied flat. */
  private async authorized(ctx: GuardContext, id: string) {
    const staff = await this.load(ctx, id);
    const problem = this.problem(staff, await this.suspendedMobiles(ctx.assignment.societyId, [staff]));
    if (problem) throw errors.forbidden(problem.code, problem.message);
    if (!await this.hasOccupiedFlat(ctx, staff)) throw errors.forbidden('STAFF_NO_ASSIGNED_FLAT', 'This staff member has no active flat assignment');
    return staff;
  }

  /** Repeating a request with the same clientRequestId returns the first result instead of failing. */
  async checkIn(ctx: GuardContext, id: string, movement: StaffMovement = {}) {
    this.enabled(ctx);
    const { societyId, gateId, guardId } = ctx.assignment;
    const result = (row: Visit, name: string) => ({ attendanceId: String(row._id), staffId: id, name, inAt: row.inAt, outAt: row.outAt ?? null });
    const repeated = async () => movement.clientRequestId
      ? await StaffAttendance.findOne({ societyId, staffId: id, clientRequestId: movement.clientRequestId, checkedInBy: ctx.userId } as never).lean() as unknown as Visit | null : null;
    const earlier = await repeated();
    if (earlier) return result(earlier, (await this.load(ctx, id)).name);
    const staff = await this.authorized(ctx, id);
    const entryMethod = await this.method(ctx, id, movement.qrToken);
    const same = staff.mobileNumber ? (await DomesticStaff.find({ societyId, mobileNumber: staff.mobileNumber, ...admittedStaff } as never).lean() as unknown as Staff[]).filter(isAdmitted) : [staff];
    const flatIds = [...new Map([staff, ...same].flatMap(row => row.flatIds ?? []).map(flat => [String(flat), flat])).values()];
    const key = personKey(societyId, staff.mobileNumber);
    let row: Visit;
    try {
      row = await StaffAttendance.create({ societyId, staffId: staff._id, linkedStaffIds: same.map(item => item._id), flatIds, flatId: staff.flatId ?? flatIds[0], ...(key ? { personKey: key } : {}),
        gateId, inAt: new Date(), guardId, checkedInBy: ctx.userId, open: true, entryMethod, ...(movement.clientRequestId ? { clientRequestId: movement.clientRequestId } : {}) } as never) as unknown as Visit;
    } catch (error) {
      if (!duplicate(error)) throw error;
      const first = await repeated();
      if (first) return result(first, staff.name);
      throw new AppError(409, 'STAFF_ALREADY_INSIDE', 'Staff member is already checked in');
    }
    await audit({ actorId: ctx.userId, societyId, action: 'guard.staff.checked_in', resourceType: 'staff_attendance', resourceId: row._id });
    publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId });
    await this.notifyResidents(ctx, row, true);
    return result(row, staff.name);
  }

  /** Leaving is never refused for approval reasons: whoever is inside may go out. */
  async checkOut(ctx: GuardContext, id: string, movement: StaffMovement = {}) {
    this.enabled(ctx);
    const { societyId, gateId } = ctx.assignment, now = new Date();
    const staff = await this.load(ctx, id);
    const key = personKey(societyId, staff.mobileNumber);
    const theirs = [...forStaff([staff._id]), ...(key ? [{ personKey: key }] : [])];
    const result = (row: Visit) => ({ attendanceId: String(row._id), staffId: id, name: staff.name, inAt: row.inAt, outAt: row.outAt ?? null, durationMinutes: minutesBetween(row.inAt, row.outAt ?? now) });
    if (movement.clientRequestId) {
      const earlier = await StaffAttendance.findOne({ societyId, exitRequestId: movement.clientRequestId, checkedOutBy: ctx.userId, $or: theirs } as never).lean() as unknown as Visit | null;
      if (earlier) return result(earlier);
    }
    const exitMethod = await this.method(ctx, id, movement.qrToken);
    const row = await StaffAttendance.findOneAndUpdate({ societyId, open: true, $or: theirs } as never,
      { $set: { outAt: now, checkedOutBy: ctx.userId, checkOutGateId: gateId, exitMethod, ...(movement.clientRequestId ? { exitRequestId: movement.clientRequestId } : {}) }, $unset: { open: 1 } } as never, { returnDocument: 'after' }).lean() as unknown as Visit | null;
    if (!row) {
      // Two copies of the same request may arrive together; the second finds the visit already closed by the first.
      const first = movement.clientRequestId && await StaffAttendance.findOne({ societyId, exitRequestId: movement.clientRequestId, checkedOutBy: ctx.userId, $or: theirs } as never).lean() as unknown as Visit | null;
      if (first) return result(first);
      throw errors.conflict('STAFF_NOT_INSIDE', 'Staff member is not checked in');
    }
    await audit({ actorId: ctx.userId, societyId, action: 'guard.staff.checked_out', resourceType: 'staff_attendance', resourceId: row._id });
    publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId });
    await this.notifyResidents(ctx, row, false);
    return result(row);
  }

  private async attendancePage(ctx: GuardContext, filter: Record<string, unknown>, query: PageInput) {
    const [rows, total] = await Promise.all([
      StaffAttendance.find(filter).sort({ inAt: -1 }).skip(skip(query)).limit(query.limit).lean(),
      StaffAttendance.countDocuments(filter),
    ]);
    const staff = await DomesticStaff.find({ _id: { $in: rows.map(row => row.staffId) } }).select('name category').lean();
    return pageResult(rows.map(row => {
      const member = staff.find(item => item._id.equals(row.staffId));
      return { id: String(row._id), staffId: String(row.staffId), name: member?.name ?? 'Unknown', category: member?.category ?? null,
        gateId: row.gateId ? String(row.gateId) : null, inAt: row.inAt, outAt: row.outAt ?? null,
        durationMinutes: row.outAt ? minutesBetween(row.inAt, row.outAt) : null };
    }), total, query);
  }

  attendance(ctx: GuardContext, query: PageInput & { date?: string }) {
    this.enabled(ctx);
    const { start, end } = query.date ? zonedDayRange(query.date, ctx.assignment.timezone) : dayRange(new Date(), ctx.assignment.timezone);
    return this.attendancePage(ctx, { societyId: ctx.assignment.societyId, $or: [{ inAt: { $gte: start, $lt: end } }, { open: true }] }, query);
  }

  history(ctx: GuardContext, query: PageInput & { from?: Date; to?: Date; staffId?: string }) {
    this.enabled(ctx);
    return this.attendancePage(ctx, { societyId: ctx.assignment.societyId, ...(query.staffId ? { $or: forStaff([query.staffId]) } : {}),
      ...(query.from || query.to ? { inAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}) }, query);
  }
}
