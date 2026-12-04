import { Types } from 'mongoose';
import { NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { DomesticStaff, Flat, StaffAttendance } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { AppError, errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { maskMobile } from '../utils/phone';
import { dayRange, minutesBetween, zonedDayRange } from '../utils/time';
import { audit } from './audit.service';
import { notify } from './notification.service';
import type { SocietyService } from './society.service';
import { flatLabels, type GuardContext, type VisitorService } from './visitor.service';

export class StaffService {
  constructor(private visitors: VisitorService, private society: SocietyService) {}

  /** Tells the residents of the staff member's flats about the movement, if the society allows it. */
  private async notifyResidents(ctx: GuardContext, staff: { _id: Types.ObjectId; name: string; flatIds?: Types.ObjectId[] | null }, entering: boolean) {
    if (!await this.society.dailyHelpNotifications(ctx.assignment.societyId)) return;
    const residents = (await Promise.all((staff.flatIds ?? []).map(flatId => this.visitors.residentIds(ctx.assignment.societyId, flatId)))).flat();
    await notify({ userIds: residents, societyId: ctx.assignment.societyId, app: 'resident', type: entering ? NOTIFICATION_TYPES.staffEntry : NOTIFICATION_TYPES.staffExit,
      title: entering ? 'Daily help arrived' : 'Daily help left', message: `${staff.name} ${entering ? 'entered through' : 'left through'} ${ctx.assignment.gateName}.`,
      resourceType: 'staff', resourceId: String(staff._id) });
  }

  private enabled(ctx: GuardContext) {
    if (!ctx.assignment.settings.dailyHelpEnabled || !ctx.assignment.enabledModules.includes('dailyHelp')) throw errors.moduleDisabled('domestic staff');
  }

  private async view(rows: { _id: Types.ObjectId; name: string; category: string; status: string; flatIds?: Types.ObjectId[] | null; mobileNumber?: string | null; photo?: string | null }[]) {
    const labels = await flatLabels(rows.flatMap(row => row.flatIds ?? []));
    const open = await StaffAttendance.find({ staffId: { $in: rows.map(row => row._id) }, open: true }).select('staffId inAt gateId').lean();
    return rows.map(row => {
      const attendance = open.find(item => item.staffId.equals(row._id));
      return { id: String(row._id), name: row.name, category: row.category, status: row.status, photo: row.photo ?? null, mobileNumber: maskMobile(row.mobileNumber),
        flats: (row.flatIds ?? []).flatMap(id => labels.get(String(id)) ?? []), inside: Boolean(attendance), checkedInAt: attendance?.inAt ?? null,
        attendanceId: attendance ? String(attendance._id) : null };
    });
  }

  async list(ctx: GuardContext, query: PageInput & { category?: string; flatId?: string; search?: string; inside?: boolean }) {
    this.enabled(ctx);
    const filter: Record<string, unknown> = { societyId: ctx.assignment.societyId, status: 'ACTIVE',
      ...(query.category ? { category: query.category } : {}), ...(query.flatId ? { flatIds: query.flatId } : {}),
      ...(query.search ? { name: new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } : {}) };
    if (query.inside !== undefined) {
      const open = await StaffAttendance.find({ societyId: ctx.assignment.societyId, open: true }).select('staffId').lean();
      filter._id = query.inside ? { $in: open.map(row => row.staffId) } : { $nin: open.map(row => row.staffId) };
    }
    const [rows, total] = await Promise.all([
      DomesticStaff.find(filter).sort({ name: 1, _id: 1 }).skip(skip(query)).limit(query.limit).lean(),
      DomesticStaff.countDocuments(filter),
    ]);
    return pageResult(await this.view(rows), total, query);
  }

  async get(ctx: GuardContext, id: string) {
    this.enabled(ctx);
    const row = await DomesticStaff.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (!row) throw errors.notFound('Staff member');
    const { start, end } = dayRange(new Date(), ctx.assignment.timezone);
    const today = await StaffAttendance.find({ staffId: row._id, societyId: ctx.assignment.societyId, inAt: { $gte: start, $lt: end } }).sort({ inAt: -1 }).lean();
    return { ...(await this.view([row]))[0]!, todayAttendance: today.map(item => ({ id: String(item._id), inAt: item.inAt, outAt: item.outAt ?? null })) };
  }

  /** Verifies the staff member is active and assigned to at least one active, occupied flat. */
  private async authorized(ctx: GuardContext, id: string) {
    const staff = await DomesticStaff.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (!staff) throw errors.notFound('Staff member');
    if (staff.status !== 'ACTIVE') throw errors.forbidden('STAFF_INACTIVE', 'This staff member is not authorized for entry');
    const flats = await Flat.find({ _id: { $in: staff.flatIds ?? [] }, societyId: ctx.assignment.societyId, status: 'ACTIVE' }).select('_id').lean();
    const occupied = (await Promise.all(flats.map(flat => this.visitors.residentIds(ctx.assignment.societyId, flat._id)))).some(ids => ids.length > 0);
    if (!occupied) throw errors.forbidden('STAFF_NO_ASSIGNED_FLAT', 'This staff member has no active flat assignment');
    return staff;
  }

  async checkIn(ctx: GuardContext, id: string) {
    this.enabled(ctx);
    const staff = await this.authorized(ctx, id);
    try {
      const row = await StaffAttendance.create({ societyId: ctx.assignment.societyId, staffId: staff._id, gateId: ctx.assignment.gateId, inAt: new Date(),
        guardId: ctx.assignment.guardId, checkedInBy: ctx.userId, open: true });
      await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.staff.checked_in', resourceType: 'staff_attendance', resourceId: row._id });
      publish([rooms.gate(ctx.assignment.societyId, ctx.assignment.gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId: ctx.assignment.societyId });
      await this.notifyResidents(ctx, staff, true);
      return { attendanceId: String(row._id), staffId: id, name: staff.name, inAt: row.inAt, outAt: null };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new AppError(409, 'STAFF_ALREADY_INSIDE', 'Staff member is already checked in');
      throw error;
    }
  }

  async checkOut(ctx: GuardContext, id: string) {
    this.enabled(ctx);
    const now = new Date();
    const row = await StaffAttendance.findOneAndUpdate({ staffId: id, societyId: ctx.assignment.societyId, open: true },
      { $set: { outAt: now, checkedOutBy: ctx.userId, checkOutGateId: ctx.assignment.gateId }, $unset: { open: 1 } }, { returnDocument: 'after' }).lean();
    if (!row) {
      if (!await DomesticStaff.exists({ _id: id, societyId: ctx.assignment.societyId })) throw errors.notFound('Staff member');
      throw errors.conflict('STAFF_NOT_INSIDE', 'Staff member is not checked in');
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.staff.checked_out', resourceType: 'staff_attendance', resourceId: row._id });
    publish([rooms.gate(ctx.assignment.societyId, ctx.assignment.gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId: ctx.assignment.societyId });
    const staff = await DomesticStaff.findById(row.staffId).select('name flatIds').lean();
    if (staff) await this.notifyResidents(ctx, staff, false);
    return { attendanceId: String(row._id), staffId: id, inAt: row.inAt, outAt: row.outAt ?? null, durationMinutes: minutesBetween(row.inAt, now) };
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
    return this.attendancePage(ctx, { societyId: ctx.assignment.societyId, ...(query.staffId ? { staffId: query.staffId } : {}),
      ...(query.from || query.to ? { inAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}) }, query);
  }
}
