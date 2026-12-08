import { Types } from 'mongoose';
import { VehicleVisit } from '../models/guard';
import { DomesticStaff, Parcel, StaffAttendance, Visitor, VisitorInvitation, type VisitorDoc } from '../models/shared';
import { admittedStaff } from './staff.service';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { dayRange } from '../utils/time';
import { attendanceView, type ShiftService } from './shift.service';
import { categoryFilter, views, type GuardContext } from './visitor.service';

/** Dashboard figures are always computed from the database for the guard's society and gate. */
export class DashboardService {
  constructor(private shifts: ShiftService) {}

  async statistics(ctx: GuardContext, at = new Date()) {
    const { societyId, gateId, timezone } = ctx.assignment;
    const { start, end } = dayRange(at, timezone);
    const gate = { societyId: new Types.ObjectId(societyId), gateId: new Types.ObjectId(gateId) };
    const today = { $gte: start, $lt: end };
    const now = new Date();
    const [byStatus, pendingApprovals, approvedReady, visitorsInside, completedVisits, deliveries, staffPresent, staffToday, pendingParcels, vehiclesInside, attendance] = await Promise.all([
      Visitor.aggregate<{ _id: string; count: number }>([{ $match: { ...gate, createdAt: today } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Visitor.countDocuments({ ...gate, status: 'PENDING', approvalExpiresAt: { $gt: now } }),
      Visitor.countDocuments({ ...gate, status: 'APPROVED', approvalExpiresAt: { $gt: now } }),
      Visitor.countDocuments({ societyId, status: 'CHECKED_IN' }),
      Visitor.countDocuments({ societyId, checkOutGateId: gateId, status: 'CHECKED_OUT', checkedOutAt: today }),
      Visitor.countDocuments({ ...gate, category: categoryFilter('Delivery'), createdAt: today }),
      StaffAttendance.countDocuments({ societyId, open: true }),
      StaffAttendance.countDocuments({ societyId, inAt: today }),
      Parcel.countDocuments({ societyId, status: 'PENDING' }),
      VehicleVisit.countDocuments({ societyId, status: 'INSIDE' }),
      this.shifts.current(ctx),
    ]);
    const status = Object.fromEntries(byStatus.map(row => [row._id, row.count]));
    const total = byStatus.reduce((sum, row) => sum + row.count, 0);
    const [totalStaff, cabEntries, expectedVisitors] = await Promise.all([
      DomesticStaff.countDocuments({ societyId, ...admittedStaff } as never),
      Visitor.countDocuments({ ...gate, category: categoryFilter('Cab'), createdAt: today }),
      VisitorInvitation.countDocuments({ societyId, $or: [{ status: 'PENDING' }, { status: 'ACCEPTED', maxUses: { $gt: 1 } }], validFrom: { $lt: end }, expiresAt: { $gt: now } } as never),
    ]);
    return {
      date: start.toISOString(), timezone,
      todaysVisitors: total,
      pendingApprovals,
      approvedVisitors: (status.APPROVED ?? 0) + (status.CHECKED_IN ?? 0) + (status.CHECKED_OUT ?? 0),
      readyForCheckIn: approvedReady,
      rejectedVisitors: status.REJECTED ?? 0,
      visitorsInside,
      completedVisits,
      deliveries,
      deliveryEntries: deliveries,
      cabEntries,
      dailyHelpEntries: staffToday,
      expectedVisitors,
      cancelledVisitors: status.CANCELLED ?? 0,
      staffAttendance: { present: staffPresent, checkedInToday: staffToday, totalActive: totalStaff },
      vehiclesInside,
      pendingParcelCollections: pendingParcels,
      currentShift: { shiftId: ctx.assignment.shiftId, startsAt: ctx.assignment.startsAt, endsAt: ctx.assignment.endsAt,
        ...attendanceView(attendance) },
    };
  }

  async recentActivity(ctx: GuardContext, limit = 20) {
    const { societyId, gateId } = ctx.assignment;
    const [visitors, parcels, staff] = await Promise.all([
      Visitor.find({ societyId, $or: [{ gateId }, { checkOutGateId: gateId }] }).sort({ updatedAt: -1 }).limit(limit).lean<(VisitorDoc & { _id: Types.ObjectId })[]>(),
      Parcel.find({ societyId, gateId }).sort({ updatedAt: -1 }).limit(limit).lean(),
      StaffAttendance.find({ societyId, $or: [{ gateId }, { checkOutGateId: gateId }] }).sort({ updatedAt: -1 }).limit(limit).lean(),
    ]);
    const staffNames = new Map((await DomesticStaff.find({ _id: { $in: staff.map(row => row.staffId) } }).select('name').lean()).map(row => [String(row._id), row.name]));
    const visitorViews = await views(visitors);
    const items = [
      ...visitorViews.map(visitor => ({ type: 'VISITOR', id: visitor.id, title: visitor.name, subtitle: `${visitor.category} · ${visitor.flat.label}`,
        status: visitor.visitStatus, at: visitor.updatedAt })),
      ...parcels.map(row => ({ type: 'PARCEL', id: String(row._id), title: row.carrier ?? 'Parcel', subtitle: `${row.packageCount ?? 1} package(s)`,
        status: row.status, at: row.updatedAt })),
      ...staff.map(row => ({ type: 'STAFF', id: String(row._id), title: staffNames.get(String(row.staffId)) ?? 'Staff', subtitle: row.outAt ? 'Checked out' : 'Checked in',
        status: row.outAt ? 'CHECKED_OUT' : 'CHECKED_IN', at: row.updatedAt })),
    ];
    return items.sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime()).slice(0, limit);
  }

  /** Today's visitors at the guard's gate (society timezone), newest first. */
  async today(ctx: GuardContext, query: PageInput) {
    const { start, end } = dayRange(new Date(), ctx.assignment.timezone);
    const filter = { societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, createdAt: { $gte: start, $lt: end } };
    const [rows, total] = await Promise.all([
      Visitor.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<(VisitorDoc & { _id: Types.ObjectId })[]>(),
      Visitor.countDocuments(filter),
    ]);
    return { date: start.toISOString(), timezone: ctx.assignment.timezone, ...pageResult(await views(rows), total, query) };
  }
}
