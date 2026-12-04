import { Types } from 'mongoose';
import { REALTIME_EVENTS } from '../constants';
import { ShiftHandover, VehicleVisit } from '../models/guard';
import { GuardAttendance, GuardShift, Parcel, Visitor } from '../models/shared';
import { guardRepository } from '../repositories/guard.repository';
import { publish, rooms } from '../sockets/publisher';
import { AppError, errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { dayRange, minutesBetween } from '../utils/time';
import type { AssignmentService } from './assignment.service';
import { audit } from './audit.service';
import { views, type GuardContext } from './visitor.service';
import { filter as q } from '../utils/query';

type Attendance = { _id: Types.ObjectId; shiftId: Types.ObjectId; inAt: Date; outAt?: Date | null; state?: string | null; breaks?: { startedAt: Date; endedAt?: Date | null }[] | null };
const breakMinutes = (row: Attendance, now = new Date()) => (row.breaks ?? []).reduce((sum, item) => sum + minutesBetween(item.startedAt, item.endedAt ?? now), 0);
export function attendanceView(row: Attendance | null | undefined) {
  if (!row) return { state: 'NOT_STARTED', attendanceId: null, startedAt: null, endedAt: null, breakMinutes: 0, workedMinutes: 0, onBreakSince: null };
  const end = row.outAt ?? new Date();
  const open = (row.breaks ?? []).find(item => !item.endedAt);
  return { state: row.outAt ? 'COMPLETED' : row.state ?? 'ON_DUTY', attendanceId: String(row._id), startedAt: row.inAt, endedAt: row.outAt ?? null,
    breakMinutes: breakMinutes(row, end), workedMinutes: Math.max(0, minutesBetween(row.inAt, end) - breakMinutes(row, end)), onBreakSince: open?.startedAt ?? null };
}

export class ShiftService {
  constructor(private assignments: AssignmentService) {}

  private emit(ctx: GuardContext, payload: object) {
    publish([rooms.gate(ctx.assignment.societyId, ctx.assignment.gateId), rooms.user(ctx.userId)], REALTIME_EVENTS.shiftUpdated, payload);
  }

  private async shiftsWithAttendance(userId: string, from: Date, to: Date) {
    const { shifts, assignments } = await this.assignments.inRange(userId, from, to);
    const attendance = shifts.length ? await GuardAttendance.find({ shiftId: { $in: shifts.map(row => row._id) } }).lean<Attendance[]>() : [];
    return shifts.map(shift => {
      const assignment = assignments.find(row => row.id === String(shift._id));
      return { shiftId: String(shift._id), name: shift.name ?? null, status: shift.status, startsAt: shift.startsAt, endsAt: shift.endsAt,
        societyId: String(shift.societyId), societyName: assignment?.societyName ?? null, gateId: String(shift.gateId), gateName: assignment?.gateName ?? null,
        attendance: attendanceView(attendance.find(row => row.shiftId.equals(shift._id))) };
    });
  }

  async today(userId: string, timezone = 'Asia/Kolkata') {
    const { start, end } = dayRange(new Date(), timezone);
    return { date: start, shifts: await this.shiftsWithAttendance(userId, start, end) };
  }

  async upcoming(userId: string, days: number) {
    const now = new Date();
    return { shifts: (await this.shiftsWithAttendance(userId, now, new Date(now.getTime() + days * 86_400_000))).filter(row => new Date(row.startsAt) > now) };
  }

  /** Upcoming schedule including today's shifts (society timezone). */
  async schedule(userId: string, days: number, timezone = 'Asia/Kolkata') {
    const { start } = dayRange(new Date(), timezone);
    return { from: start, shifts: await this.shiftsWithAttendance(userId, start, new Date(start.getTime() + (days + 1) * 86_400_000)) };
  }

  /** The current assignment and its attendance state. */
  async currentView(ctx: GuardContext) {
    const open = await this.current(ctx);
    const attendance = open ?? await GuardAttendance.findOne({ shiftId: ctx.assignment.shiftId, guardId: ctx.assignment.guardId }).lean<Attendance>();
    return { shiftId: ctx.assignment.shiftId, name: ctx.assignment.shiftName, startsAt: ctx.assignment.startsAt, endsAt: ctx.assignment.endsAt,
      societyId: ctx.assignment.societyId, societyName: ctx.assignment.societyName, gateId: ctx.assignment.gateId, gateName: ctx.assignment.gateName,
      attendance: attendanceView(attendance), activeShiftElsewhere: Boolean(open && String(open.shiftId) !== ctx.assignment.shiftId) };
  }

  /** The guard's open attendance, if any. */
  async current(ctx: GuardContext) {
    return GuardAttendance.findOne({ guardId: ctx.assignment.guardId, open: true }).lean<Attendance>();
  }

  async start(ctx: GuardContext, shiftId?: string) {
    const targetId = shiftId ?? ctx.assignment.shiftId;
    const { assignments } = await this.assignments.current(ctx.userId, new Date(), { grace: true });
    const assignment = assignments.find(row => row.id === targetId);
    if (!assignment) throw new AppError(409, 'SHIFT_NOT_ACTIVE', 'This shift cannot be started now');
    if (await GuardAttendance.exists({ guardId: assignment.guardId, open: true })) throw errors.conflict('SHIFT_ALREADY_ACTIVE', 'Another shift is already in progress');
    if (await GuardAttendance.exists({ societyId: assignment.societyId, shiftId: assignment.shiftId })) throw errors.conflict('SHIFT_ALREADY_STARTED', 'This shift was already started');
    try {
      const row = await GuardAttendance.create({ societyId: assignment.societyId, shiftId: assignment.shiftId, guardId: assignment.guardId,
        gateId: assignment.gateId, userId: ctx.userId, inAt: new Date(), state: 'ON_DUTY', open: true });
      await audit({ actorId: ctx.userId, societyId: assignment.societyId, action: 'guard.shift.started', resourceType: 'guard_attendance', resourceId: row._id });
      const result = { shiftId: assignment.shiftId, ...attendanceView(row.toObject() as Attendance) };
      this.emit(ctx, result);
      return result;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw errors.conflict('SHIFT_ALREADY_ACTIVE', 'A shift is already in progress');
      throw error;
    }
  }

  private async transition(ctx: GuardContext, from: string[], update: Record<string, unknown>, extra: Record<string, unknown> = {}, action: string) {
    const row = await GuardAttendance.findOneAndUpdate(q({ guardId: ctx.assignment.guardId, open: true, state: { $in: from }, ...extra }), update, { returnDocument: 'after' }).lean<Attendance>();
    if (!row) {
      const open = await this.current(ctx);
      if (!open) throw errors.conflict('NO_ACTIVE_SHIFT', 'No shift is in progress');
      throw errors.conflict('INVALID_ATTENDANCE_TRANSITION', `Cannot ${action.replace('guard.shift.', '').replace('_', ' ')} while ${open.state ?? 'ON_DUTY'}`);
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action, resourceType: 'guard_attendance', resourceId: row._id });
    const result = { shiftId: String(row.shiftId), ...attendanceView(row) };
    this.emit(ctx, result);
    return result;
  }

  startBreak(ctx: GuardContext) {
    return this.transition(ctx, ['ON_DUTY'], { $set: { state: 'ON_BREAK' }, $push: { breaks: { startedAt: new Date() } } }, {}, 'guard.shift.break_started');
  }

  endBreak(ctx: GuardContext) {
    return this.transition(ctx, ['ON_BREAK'], { $set: { state: 'ON_DUTY', 'breaks.$.endedAt': new Date() } },
      { breaks: { $elemMatch: { endedAt: { $exists: false } } } }, 'guard.shift.break_ended');
  }

  async end(ctx: GuardContext) {
    const open = await this.current(ctx);
    if (!open) throw errors.conflict('NO_ACTIVE_SHIFT', 'No shift is in progress');
    const now = new Date();
    const breaks = (open.breaks ?? []).map(item => ({ startedAt: item.startedAt, endedAt: item.endedAt ?? now }));
    const result = await this.transition(ctx, ['ON_DUTY', 'ON_BREAK'], { $set: { state: 'COMPLETED', outAt: now, breaks }, $unset: { open: 1 } },
      { _id: open._id }, 'guard.shift.ended');
    await GuardShift.updateOne({ _id: open.shiftId, status: 'SCHEDULED' }, { $set: { status: 'COMPLETED' } });
    return result;
  }

  async attendance(ctx: { userId: string }, query: PageInput & { from?: Date; to?: Date }) {
    const { guards } = await guardRepository.activeGuardRecords(ctx.userId);
    const filter = { guardId: { $in: guards.map(row => row._id) },
      ...(query.from || query.to ? { inAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}) };
    const [rows, total] = await Promise.all([
      GuardAttendance.find(filter).sort({ inAt: -1 }).skip(skip(query)).limit(query.limit).lean<(Attendance & { gateId?: Types.ObjectId; societyId: Types.ObjectId })[]>(),
      GuardAttendance.countDocuments(filter),
    ]);
    const shifts = await GuardShift.find({ _id: { $in: rows.map(row => row.shiftId) } }).select('startsAt endsAt gateId').lean();
    return pageResult(rows.map(row => {
      const shift = shifts.find(item => item._id.equals(row.shiftId));
      return { ...attendanceView(row), shiftId: String(row.shiftId), societyId: String(row.societyId), gateId: row.gateId ? String(row.gateId) : null,
        scheduledStart: shift?.startsAt ?? null, scheduledEnd: shift?.endsAt ?? null,
        lateMinutes: shift ? Math.max(0, minutesBetween(shift.startsAt, row.inAt)) : 0 };
    }), total, query);
  }

  async summary(ctx: { userId: string }, from?: Date, to?: Date) {
    const end = to ?? new Date();
    const start = from ?? new Date(end.getFullYear(), end.getMonth(), 1);
    const { guards } = await guardRepository.activeGuardRecords(ctx.userId);
    const guardIds = guards.map(row => row._id);
    const [rows, scheduled] = await Promise.all([
      GuardAttendance.find({ guardId: { $in: guardIds }, inAt: { $gte: start, $lt: end } }).lean<Attendance[]>(),
      GuardShift.find({ guardId: { $in: guardIds }, startsAt: { $gte: start, $lt: end }, status: { $ne: 'CANCELLED' } }).select('startsAt endsAt').lean(),
    ]);
    const views = rows.map(row => ({ row, view: attendanceView(row), shift: scheduled.find(item => item._id.equals(row.shiftId)) }));
    return {
      from: start, to: end, scheduledShifts: scheduled.length, attendedShifts: rows.length,
      missedShifts: scheduled.filter(shift => shift.endsAt < new Date() && !rows.some(row => row.shiftId.equals(shift._id))).length,
      completedShifts: views.filter(item => item.view.state === 'COMPLETED').length,
      totalWorkedMinutes: views.reduce((sum, item) => sum + item.view.workedMinutes, 0),
      totalBreakMinutes: views.reduce((sum, item) => sum + item.view.breakMinutes, 0),
      lateStarts: views.filter(item => item.shift && item.row.inAt.getTime() - item.shift.startsAt.getTime() > 10 * 60_000).length,
    };
  }

  async handover(ctx: GuardContext, input: { notes: string; keysHandedOver: boolean; equipmentNotes?: string }) {
    const { societyId, gateId } = ctx.assignment;
    const now = new Date();
    const [pendingApprovals, visitorsInside, pendingParcels, vehiclesInside] = await Promise.all([
      Visitor.countDocuments({ societyId, gateId, status: 'PENDING', approvalExpiresAt: { $gt: now } }),
      Visitor.countDocuments({ societyId, status: 'CHECKED_IN' }),
      Parcel.countDocuments({ societyId, status: 'PENDING' }),
      VehicleVisit.countDocuments({ societyId, status: 'INSIDE' }),
    ]);
    try {
      const row = await ShiftHandover.create({ societyId, gateId, shiftId: ctx.assignment.shiftId, fromGuardId: ctx.assignment.guardId, fromUserId: ctx.userId,
        notes: input.notes, keysHandedOver: input.keysHandedOver, equipmentNotes: input.equipmentNotes,
        snapshot: { pendingApprovals, visitorsInside, pendingParcels, vehiclesInside } });
      await audit({ actorId: ctx.userId, societyId, action: 'guard.shift.handover', resourceType: 'shift_handover', resourceId: row._id });
      publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.shiftUpdated, { handoverId: String(row._id), shiftId: ctx.assignment.shiftId });
      // Pending requests belong to the gate, not the guard, so the next guard sees exactly these.
      const pending = await Visitor.find({ societyId, gateId, status: 'PENDING', approvalExpiresAt: { $gt: now } }).sort({ createdAt: 1 }).limit(50)
        .lean<Parameters<typeof views>[0]>();
      return { ...handoverView(row.toObject()), pendingVisitors: (await views(pending)).map(item => ({ id: item.id, name: item.name, flat: item.flat.label,
        category: item.category, approvalExpiresAt: item.approvalExpiresAt })) };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw errors.conflict('HANDOVER_EXISTS', 'A handover was already submitted for this shift');
      throw error;
    }
  }

  /** The incoming guard at the same gate acknowledges a handover. */
  async acknowledge(ctx: GuardContext, id: string) {
    const row = await ShiftHandover.findOneAndUpdate({ _id: id, societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, status: 'SUBMITTED',
      fromUserId: { $ne: ctx.userId } }, { $set: { status: 'ACKNOWLEDGED', acknowledgedBy: ctx.userId, acknowledgedAt: new Date() } }, { returnDocument: 'after' }).lean();
    if (!row) {
      const existing = await ShiftHandover.findOne({ _id: id, societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId }).lean();
      if (!existing) throw errors.notFound('Handover');
      if (String(existing.fromUserId) === ctx.userId) throw errors.forbidden('OWN_HANDOVER', 'The incoming guard must acknowledge the handover');
      throw errors.conflict('HANDOVER_ACKNOWLEDGED', 'Handover was already acknowledged');
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.shift.handover_acknowledged', resourceType: 'shift_handover', resourceId: id });
    this.emit(ctx, { handoverId: id, status: 'ACKNOWLEDGED' });
    return handoverView(row);
  }

  async handovers(ctx: GuardContext, query: PageInput) {
    const filter = { societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId };
    const [rows, total] = await Promise.all([
      ShiftHandover.find(filter).sort({ createdAt: -1 }).skip(skip(query)).limit(query.limit).lean(),
      ShiftHandover.countDocuments(filter),
    ]);
    return pageResult(rows.map(handoverView), total, query);
  }
}

function handoverView(row: { _id: Types.ObjectId; shiftId: Types.ObjectId; gateId: Types.ObjectId; fromUserId: Types.ObjectId; notes: string; keysHandedOver?: boolean | null;
  equipmentNotes?: string | null; snapshot?: unknown; status: string; createdAt?: Date }) {
  return { id: String(row._id), shiftId: String(row.shiftId), gateId: String(row.gateId), fromUserId: String(row.fromUserId), notes: row.notes,
    keysHandedOver: Boolean(row.keysHandedOver), equipmentNotes: row.equipmentNotes ?? null, snapshot: row.snapshot, status: row.status, createdAt: row.createdAt };
}
