import { Types } from 'mongoose';
import { VehicleVisit } from '../models/guard';
import { GuardAttendance, GuardShift, Parcel, StaffAttendance, Visitor, type VisitorDoc } from '../models/shared';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { dayRange, minutesBetween, zonedDayRange } from '../utils/time';
import type { DashboardService } from './dashboard.service';
import { attendanceView } from './shift.service';
import type { StaffService } from './staff.service';
import { views, type GuardContext } from './visitor.service';

const MAX_RANGE_DAYS = 31;
type Range = PageInput & { from?: Date; to?: Date };

/** Gate-level reports for the guard's current assignment. Ranges are capped at 31 days. */
export class ReportService {
  constructor(private dashboard: DashboardService, private staff: StaffService) {}

  private range(ctx: GuardContext, query: Range) {
    const to = query.to ?? new Date();
    const from = query.from ?? dayRange(to, ctx.assignment.timezone).start;
    if (from >= to) throw errors.invalid('INVALID_DATE_RANGE', '`from` must be before `to`');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) throw errors.invalid('DATE_RANGE_TOO_LARGE', `Date range cannot exceed ${MAX_RANGE_DAYS} days`);
    return { from, to };
  }

  async daily(ctx: GuardContext, date?: string) {
    const { start, end } = date ? zonedDayRange(date, ctx.assignment.timezone) : dayRange(new Date(), ctx.assignment.timezone);
    const gate = { societyId: new Types.ObjectId(ctx.assignment.societyId), gateId: new Types.ObjectId(ctx.assignment.gateId) };
    const [statistics, byCategory, byHour, parcels, staffEntries] = await Promise.all([
      this.dashboard.statistics(ctx, start),
      Visitor.aggregate([{ $match: { ...gate, createdAt: { $gte: start, $lt: end } } }, { $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
      Visitor.aggregate([{ $match: { ...gate, checkedInAt: { $gte: start, $lt: end } } },
        { $group: { _id: { $hour: { date: '$checkedInAt', timezone: ctx.assignment.timezone } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
      Parcel.countDocuments({ societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, createdAt: { $gte: start, $lt: end } }),
      StaffAttendance.countDocuments({ societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, inAt: { $gte: start, $lt: end } }),
    ]);
    return { date: date ?? start.toISOString().slice(0, 10), from: start, to: end, gate: { id: ctx.assignment.gateId, name: ctx.assignment.gateName },
      statistics, parcelsReceived: parcels, staffEntries,
      visitorsByCategory: byCategory.map(row => ({ category: row._id ?? 'Other', count: row.count })),
      checkInsByHour: byHour.map(row => ({ hour: row._id, count: row.count })) };
  }

  private async visitorReport(ctx: GuardContext, query: Range, extra: Record<string, unknown> = {}) {
    const { from, to } = this.range(ctx, query);
    const filter = { societyId: new Types.ObjectId(ctx.assignment.societyId), gateId: new Types.ObjectId(ctx.assignment.gateId), createdAt: { $gte: from, $lt: to }, ...extra };
    const [rows, total, byStatus, byCategory] = await Promise.all([
      Visitor.find(filter).sort({ createdAt: -1 }).skip(skip(query)).limit(query.limit).lean<(VisitorDoc & { _id: Types.ObjectId })[]>(),
      Visitor.countDocuments(filter),
      Visitor.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Visitor.aggregate([{ $match: filter }, { $group: { _id: '$category', count: { $sum: 1 } } }]),
    ]);
    return { from, to, totals: { total, byStatus: Object.fromEntries(byStatus.map(row => [row._id, row.count])),
      byCategory: Object.fromEntries(byCategory.map(row => [row._id ?? 'Other', row.count])) }, ...pageResult(await views(rows), total, query) };
  }

  visitors(ctx: GuardContext, query: Range) { return this.visitorReport(ctx, query); }

  async deliveries(ctx: GuardContext, query: Range) {
    const report = await this.visitorReport(ctx, query, { category: 'Delivery' });
    const parcelFilter = { societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, createdAt: { $gte: report.from, $lt: report.to } };
    const [received, collected] = await Promise.all([Parcel.countDocuments(parcelFilter), Parcel.countDocuments({ ...parcelFilter, status: 'COLLECTED' })]);
    return { ...report, parcels: { received, collected, pending: received - collected } };
  }

  async staffAttendance(ctx: GuardContext, query: Range) {
    const { from, to } = this.range(ctx, query);
    const page = await this.staff.history(ctx, { ...query, from, to });
    const rows = await StaffAttendance.find({ societyId: ctx.assignment.societyId, inAt: { $gte: from, $lt: to } }).select('staffId inAt outAt').lean();
    const perStaff = new Map<string, { entries: number; minutes: number }>();
    for (const row of rows) {
      const entry = perStaff.get(String(row.staffId)) ?? { entries: 0, minutes: 0 };
      entry.entries++; entry.minutes += row.outAt ? minutesBetween(row.inAt, row.outAt) : 0;
      perStaff.set(String(row.staffId), entry);
    }
    return { from, to, totals: { entries: rows.length, uniqueStaff: perStaff.size }, perStaff: [...perStaff].map(([staffId, value]) => ({ staffId, ...value })), ...page };
  }

  async shiftSummary(ctx: GuardContext, query: Range) {
    const { from, to } = this.range(ctx, { ...query, from: query.from ?? new Date(Date.now() - 7 * 86_400_000) });
    const filter = { guardId: ctx.assignment.guardId, societyId: ctx.assignment.societyId, startsAt: { $gte: from, $lt: to } };
    const [shifts, total] = await Promise.all([
      GuardShift.find(filter).sort({ startsAt: -1 }).skip(skip(query)).limit(query.limit).lean(),
      GuardShift.countDocuments(filter),
    ]);
    const attendance = await GuardAttendance.find({ shiftId: { $in: shifts.map(row => row._id) } }).lean();
    const items = await Promise.all(shifts.map(async shift => {
      const record = attendance.find(row => row.shiftId.equals(shift._id));
      const window = record ? { $gte: record.inAt, $lt: record.outAt ?? new Date() } : null;
      const [checkIns, checkOuts, vehicles] = window ? await Promise.all([
        Visitor.countDocuments({ societyId: ctx.assignment.societyId, checkInGateId: shift.gateId, checkedInAt: window }),
        Visitor.countDocuments({ societyId: ctx.assignment.societyId, checkOutGateId: shift.gateId, checkedOutAt: window }),
        VehicleVisit.countDocuments({ societyId: ctx.assignment.societyId, gateId: shift.gateId, entryAt: window }),
      ]) : [0, 0, 0];
      return { shiftId: String(shift._id), name: shift.name ?? null, status: shift.status, startsAt: shift.startsAt, endsAt: shift.endsAt, gateId: String(shift.gateId),
        attendance: attendanceView(record), activity: { visitorCheckIns: checkIns, visitorCheckOuts: checkOuts, vehicleEntries: vehicles } };
    }));
    return { from, to, ...pageResult(items, total, query) };
  }
}
