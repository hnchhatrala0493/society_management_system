import { Types } from 'mongoose';
import type { Env } from '../config/env';
import { Gate, GuardAssignment, GuardAttendance, GuardShift, Session, SocietySettings, User } from '../models/shared';
import { DUTY_MESSAGES, GRACE_OPERATIONS, gateOperations, type DutyStatusCode } from './duty-policy';
import { dayRange } from '../utils/time';
import { guardRepository, type GuardRecord, type SocietyRecord } from '../repositories/guard.repository';
import { errors } from '../utils/http';

export type Assignment = {
  id: string; shiftId: string; guardId: string; societyId: string; societyName: string; timezone: string;
  gateId: string; gateName: string; startsAt: string; endsAt: string; shiftName: string | null;
  enabledModules: string[]; settings: { qrVisitorPassEnabled: boolean; dailyHelpEnabled: boolean; parkingEnabled: boolean; attendanceRequired: boolean };
  /** The GuardAssignment that authorizes this gate (null for legacy shift-derived authorization). */
  assignmentId: string | null; shiftType: string | null;
};

/** What one guard record is authorized for right now. */
export type GuardScope = {
  guard: GuardRecord; gateIds: Set<string>; primaryGateId: string | null; legacy: boolean;
  assignments: { id: string; assignmentType: string; effectiveFrom: Date; effectiveUntil: Date | null; gateIds: string[]; primaryGateId: string | null }[];
};

const MODULES = ['visitors', 'deliveries', 'parking', 'dailyHelp', 'security', 'notices'] as const;

/**
 * A module is enabled unless the society explicitly sets it to false. This is
 * the rule of the canonical resident decision endpoint
 * (backend/src/visitors/common.ts requireVisitorsModule) and of the Admin
 * Portal, so a society created in the portal works at the gate and for
 * resident approval alike. (The older backend/src/guard/visitors.ts
 * residentScope requires visitors === true; it is a superseded path that
 * the Resident App does not call.)
 */
export function enabledModules(moduleConfig: Record<string, unknown> | null | undefined) {
  const config = moduleConfig ?? {};
  return MODULES.filter(key => config[key] !== false);
}

export class AssignmentService {
  constructor(private env: Env) {}

  private get grace() { return this.env.SHIFT_GRACE_MINUTES * 60_000; }

  /** Strict window for gate operations; with `grace`, the handover/escalation window (see duty-policy.ts). */
  private window(now: Date, grace = false) {
    const pad = grace ? this.grace : 0;
    return { startsAt: { $lte: new Date(now.getTime() + pad) }, endsAt: { $gt: new Date(now.getTime() - pad) }, status: 'SCHEDULED' };
  }

  /**
   * Authorization per guard record: ACTIVE GuardAssignments in effect now, restricted to ACTIVE gates of the
   * same society. A guard record with no assignment documents at all falls back (LEGACY_SHIFT_ASSIGNMENTS)
   * to the gates of its own non-cancelled, admin-created shifts.
   */
  async scopes(guards: GuardRecord[], now = new Date()): Promise<GuardScope[]> {
    if (!guards.length) return [];
    const ids = guards.map(row => row._id);
    const [rows, everAssigned] = await Promise.all([
      GuardAssignment.find({ guardId: { $in: ids }, status: 'ACTIVE', effectiveFrom: { $lte: now },
        $or: [{ effectiveUntil: null }, { effectiveUntil: { $exists: false } }, { effectiveUntil: { $gt: now } }] }).sort({ effectiveFrom: 1 }).lean(),
      GuardAssignment.distinct('guardId', { guardId: { $in: ids } }),
    ]);
    const assigned = new Set(everAssigned.map(String));
    const legacy = this.env.LEGACY_SHIFT_ASSIGNMENTS ? guards.filter(row => !assigned.has(String(row._id))) : [];
    const legacyGates = legacy.length ? await GuardShift.aggregate<{ _id: Types.ObjectId; gates: Types.ObjectId[] }>([
      { $match: { $or: legacy.map(row => ({ guardId: row._id, societyId: row.societyId })), status: { $in: ['SCHEDULED', 'COMPLETED'] } } },
      { $group: { _id: '$guardId', gates: { $addToSet: '$gateId' } } },
    ]) : [];
    const candidateGates = [...rows.flatMap(row => row.authorizedGateIds), ...legacyGates.flatMap(row => row.gates)];
    const activeGates = candidateGates.length ? await Gate.find({ _id: { $in: candidateGates }, status: 'ACTIVE' }).select('societyId').lean() : [];
    const gateSociety = new Map(activeGates.map(row => [String(row._id), String(row.societyId)]));
    return guards.map(guard => {
      const society = String(guard.societyId);
      const valid = (gates: Types.ObjectId[]) => gates.map(String).filter(id => gateSociety.get(id) === society);
      const own = rows.filter(row => row.guardId.equals(guard._id) && row.societyId.equals(guard.societyId));
      const fallback = legacyGates.find(row => row._id.equals(guard._id));
      const assignments = own.map(row => ({ id: String(row._id), assignmentType: row.assignmentType, effectiveFrom: row.effectiveFrom,
        effectiveUntil: row.effectiveUntil ?? null, gateIds: valid(row.authorizedGateIds),
        primaryGateId: row.primaryGateId && gateSociety.get(String(row.primaryGateId)) === society ? String(row.primaryGateId) : null }));
      const gateIds = new Set([...assignments.flatMap(row => row.gateIds), ...(fallback ? valid(fallback.gates) : [])]);
      const primaryGateId = (assignments.find(row => row.assignmentType === 'PERMANENT' && row.primaryGateId) ?? assignments.find(row => row.primaryGateId))?.primaryGateId
        ?? null;
      return { guard, gateIds, primaryGateId, legacy: Boolean(fallback) && !own.length, assignments };
    });
  }

  /** Keeps only shifts at a gate the guard is authorized for (and, when linked, under a valid assignment). */
  private authorizedShifts<T extends { guardId: Types.ObjectId; gateId: Types.ObjectId; assignmentId?: Types.ObjectId | null }>(shifts: T[], scopes: GuardScope[]) {
    return shifts.filter(shift => {
      const scope = scopes.find(row => row.guard._id.equals(shift.guardId));
      if (!scope || !scope.gateIds.has(String(shift.gateId))) return false;
      return !shift.assignmentId || scope.legacy || scope.assignments.some(row => row.id === String(shift.assignmentId));
    });
  }

  async build(guards: GuardRecord[], societies: SocietyRecord[], shifts: Awaited<ReturnType<typeof guardRepository.shiftsFor>>) {
    const gates = await guardRepository.gates(shifts.map(row => ({ _id: row.gateId, societyId: row.societyId })));
    const settings = shifts.length ? await SocietySettings.find({ societyId: { $in: [...new Set(shifts.map(row => String(row.societyId)))] } }).lean() : [];
    return shifts.flatMap(shift => {
      const guard = guards.find(row => row._id.equals(shift.guardId) && row.societyId.equals(shift.societyId));
      const society = societies.find(row => row._id.equals(shift.societyId));
      const gate = gates.find(row => row._id.equals(shift.gateId) && row.societyId.equals(shift.societyId));
      if (!guard || !society || !gate) return [];
      const setting = settings.find(row => row.societyId.equals(shift.societyId));
      const assignment: Assignment = {
        id: String(shift._id), shiftId: String(shift._id), guardId: String(guard._id),
        societyId: String(society._id), societyName: society.name, timezone: society.timezone || 'Asia/Kolkata',
        gateId: String(gate._id), gateName: gate.name, startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(),
        shiftName: shift.name ?? null, enabledModules: enabledModules(society.moduleConfig),
        settings: {
          qrVisitorPassEnabled: setting?.qrVisitorPassEnabled !== false,
          dailyHelpEnabled: setting?.dailyHelpEnabled !== false,
          parkingEnabled: setting?.parkingEnabled !== false,
          attendanceRequired: setting?.guardAttendanceRequired === true,
        },
        assignmentId: shift.assignmentId ? String(shift.assignmentId) : null, shiftType: shift.shiftType ?? null,
      };
      return [assignment];
    });
  }

  /**
   * Shifts the guard may work right now at authorized gates. Without `grace`: the strict shift window (ordinary
   * gate operations). With `grace`: ± SHIFT_GRACE_MINUTES (attendance, handover, escalation only).
   */
  async current(userId: string, now = new Date(), options: { grace?: boolean } = {}) {
    const { guards: records, societies } = await guardRepository.activeGuardRecords(userId);
    const scopes = await this.scopes(records, now);
    const guards = scopes.filter(row => row.gateIds.size).map(row => row.guard);
    const shifts = this.authorizedShifts(await guardRepository.shiftsFor(guards, this.window(now, options.grace)), scopes);
    return { guards, societies, scopes, assigned: guards.length > 0, assignments: await this.build(guards, societies, shifts) };
  }

  /**
   * Sign-in eligibility, independent of shifts: an ACTIVE guard record in an ACTIVE society with a valid
   * assignment (ACTIVE, in effect, authorizing at least one ACTIVE gate of that society). A society merely
   * having a gate is not enough. Gate operations additionally need a current shift (see current()).
   */
  async signInScope(userId: string, now = new Date()) {
    const { guards, societies } = await guardRepository.activeGuardRecords(userId);
    const scopes = (await this.scopes(guards, now)).filter(row => row.gateIds.size);
    return { guards: scopes.map(row => row.guard), societies, scopes, valid: scopes.length > 0, recognized: guards.length > 0 };
  }

  /**
   * Server-authoritative duty status (GET /duty-status). The client never decides from its own clock:
   * `secondsUntilChange` / `nextStatusChangeAt` say when to ask again.
   */
  async dutyStatus(userId: string, now = new Date()) {
    const grace = this.grace;
    const { guards: records, societies } = await guardRepository.activeGuardRecords(userId);
    const allScopes = await this.scopes(records, now);
    const scopes = allScopes.filter(row => row.gateIds.size);
    const guards = scopes.map(row => row.guard);
    const authorized = <T extends { guardId: Types.ObjectId; gateId: Types.ObjectId; assignmentId?: Types.ObjectId | null }>(rows: T[]) => this.authorizedShifts(rows, scopes);
    const [strict, inGrace, upcoming, past] = await Promise.all([
      guardRepository.shiftsFor(guards, this.window(now)).then(authorized),
      guardRepository.shiftsFor(guards, this.window(now, true)).then(authorized),
      guardRepository.shiftsFor(guards, { status: 'SCHEDULED', startsAt: { $gt: now } }, 10).then(authorized),
      recentShifts(guards, now).then(authorized),
    ]);
    const [current, graceShifts, next, last] = await Promise.all([this.build(guards, societies, strict), this.build(guards, societies, inGrace),
      this.build(guards, societies, upcoming), this.build(guards, societies, past)]);
    const active = current[0] ?? null;
    const around = active ?? graceShifts[0] ?? null;
    const nextShift = next.find(row => row.id !== around?.id) ?? null;
    const reference = around ?? nextShift ?? last[0] ?? null;
    const societyRow = reference ? societies.find(row => String(row._id) === reference.societyId)
      : societies.find(item => (guards.length ? guards : records).some(guard => guard.societyId.equals(item._id)));
    const society = societyRow ? { id: String(societyRow._id), name: societyRow.name, timezone: societyRow.timezone || 'Asia/Kolkata' } : null;
    const scope = scopes.find(row => !society || String(row.guard.societyId) === society.id) ?? scopes[0];

    const openAttendance = around ? await GuardAttendance.findOne({ shiftId: around.shiftId, guardId: around.guardId }).lean() : null;
    const attendanceRequired = around?.settings.attendanceRequired ?? next[0]?.settings.attendanceRequired
      ?? (society ? (await SocietySettings.findOne({ societyId: society.id }).lean())?.guardAttendanceRequired === true : false);
    const checkedIn = Boolean(openAttendance && !openAttendance.outAt);

    const today = dayRange(now, society?.timezone);
    let dutyStatus: DutyStatusCode;
    if (!scopes.length) dutyStatus = 'ASSIGNMENT_REQUIRED';
    else if (active) dutyStatus = active.settings.attendanceRequired && !checkedIn ? 'ATTENDANCE_REQUIRED' : 'ON_DUTY';
    else if (around) dutyStatus = Date.parse(around.endsAt) <= now.getTime() ? 'SHIFT_ENDED' : 'SHIFT_NOT_STARTED';
    else if (nextShift && Date.parse(nextShift.startsAt) < today.end.getTime()) dutyStatus = 'SHIFT_NOT_STARTED';
    else if (last[0] && Date.parse(last[0].endsAt) >= today.start.getTime()) dutyStatus = 'SHIFT_ENDED';
    else if (nextShift) dutyStatus = 'OFF_DUTY';
    else dutyStatus = 'NO_SHIFT_SCHEDULED';

    const onDuty = dutyStatus === 'ON_DUTY';
    const allowedOperations = onDuty ? [...gateOperations(active!.enabledModules, active!.settings), ...GRACE_OPERATIONS]
      : around ? [...GRACE_OPERATIONS] : [];
    // Every boundary at which the status or the allowed operations change.
    const boundaries = [...graceShifts, ...(nextShift ? [nextShift] : [])].flatMap(row => {
      const start = Date.parse(row.startsAt), end = Date.parse(row.endsAt);
      return [start - grace, start, end, end + grace];
    }).filter(time => time > now.getTime());
    if (!around && !active && dutyStatus !== 'ASSIGNMENT_REQUIRED' && nextShift && Date.parse(nextShift.startsAt) >= today.end.getTime()) boundaries.push(today.end.getTime());
    const changeAt = boundaries.length ? Math.min(...boundaries) : null;
    const gateName = new Map<string, string>();
    if (scope) for (const row of await Gate.find({ _id: { $in: [...scope.gateIds] } }).select('name').lean()) gateName.set(String(row._id), row.name);
    const user = await User.findById(userId).select('fullName mobileNumber').lean();
    const guard = scope?.guard ?? records[0];
    const offDuty = 'You are currently off duty. Gate operations will be available during your authorized shift.';
    return {
      // Fields since the first release (unchanged meaning, except onDuty no longer includes the grace period).
      onDuty,
      serverTime: now.toISOString(),
      society: society ? { id: society.id, name: society.name } : null,
      gate: reference ? { id: reference.gateId, name: reference.gateName } : scope?.primaryGateId ? { id: scope.primaryGateId, name: gateName.get(scope.primaryGateId) ?? '' } : null,
      currentShift: around,
      currentShifts: graceShifts,
      nextShift,
      secondsUntilChange: changeAt === null ? null : Math.max(0, Math.ceil((changeAt - now.getTime()) / 1000)),
      message: onDuty ? null : offDuty,
      // Added with independent assignments.
      dutyStatus,
      offDutyMessage: DUTY_MESSAGES[dutyStatus],
      nextStatusChangeAt: changeAt === null ? null : new Date(changeAt).toISOString(),
      timezone: society?.timezone ?? 'Asia/Kolkata',
      profile: guard ? { guardId: String(guard._id), fullName: user?.fullName ?? null, employeeCode: guard.employeeCode ?? null,
        agencyName: guard.agencyName ?? null, mobileNumber: user?.mobileNumber ? user.mobileNumber.slice(0, 3) + '******' + user.mobileNumber.slice(-4) : null } : null,
      authorizedGates: scope ? [...scope.gateIds].map(id => ({ id, name: gateName.get(id) ?? '', primary: id === scope.primaryGateId })) : [],
      primaryGate: scope?.primaryGateId ? { id: scope.primaryGateId, name: gateName.get(scope.primaryGateId) ?? '' } : null,
      assignment: scope ? { legacy: scope.legacy, items: scope.assignments.map(row => ({ id: row.id, assignmentType: row.assignmentType,
        effectiveFrom: row.effectiveFrom.toISOString(), effectiveUntil: row.effectiveUntil?.toISOString() ?? null })) } : null,
      attendance: { required: attendanceRequired, checkedIn, state: openAttendance ? (openAttendance.outAt ? 'COMPLETED' : openAttendance.state ?? 'ON_DUTY') : 'NOT_STARTED',
        checkedInAt: openAttendance?.inAt?.toISOString() ?? null, checkedOutAt: openAttendance?.outAt?.toISOString() ?? null },
      allowedOperations,
      graceMinutes: this.env.SHIFT_GRACE_MINUTES,
    };
  }

  /** Shifts in a time range regardless of current eligibility (today / upcoming views). */
  async inRange(userId: string, from: Date, to: Date, statuses = ['SCHEDULED', 'COMPLETED']) {
    const { guards, societies } = await guardRepository.activeGuardRecords(userId);
    const shifts = await guardRepository.shiftsFor(guards, { startsAt: { $lt: to }, endsAt: { $gt: from }, status: { $in: statuses } });
    return { shifts, assignments: await this.build(guards, societies, shifts.filter(row => row.status === 'SCHEDULED')) };
  }

  /** Resolves the session's selected assignment, auto-selecting when exactly one exists. */
  async resolve(userId: string, sessionId: string, selectedShiftId?: string | null, options: { grace?: boolean } = {}) {
    const { assignments, guards, assigned } = await this.current(userId, new Date(), options);
    let assignment = selectedShiftId ? assignments.find(row => row.id === selectedShiftId) : undefined;
    if (!assignment && assignments.length === 1) {
      assignment = assignments[0]!;
      await Session.updateOne({ _id: sessionId, revokedAt: { $exists: false } }, { $set: { activeGuardShiftId: new Types.ObjectId(assignment.id) } });
    }
    return { assignments, assignment, recognized: guards.length > 0, assigned };
  }

  /** True when the society requires a check-in and this shift has no open attendance. */
  async needsCheckIn(assignment: Assignment) {
    if (!assignment.settings.attendanceRequired) return false;
    return !await GuardAttendance.exists({ shiftId: assignment.shiftId, guardId: assignment.guardId, open: true });
  }

  async select(userId: string, sessionId: string, shiftId: string) {
    const { assignments } = await this.current(userId, new Date(), { grace: true });
    const assignment = assignments.find(row => row.id === shiftId);
    if (!assignment) throw errors.assignmentRequired();
    const updated = await Session.updateOne({ _id: sessionId, userId, channel: 'guard', revokedAt: { $exists: false } },
      { $set: { activeGuardShiftId: new Types.ObjectId(shiftId) } });
    if (!updated.matchedCount) throw errors.unauthorized();
    return assignment;
  }
}

/** Most recent finished or past shifts (newest first), for showing the guard's usual gate while off duty. */
function recentShifts(guards: GuardRecord[], now: Date) {
  if (!guards.length) return Promise.resolve([]);
  return GuardShift.find({ $or: guards.map(row => ({ guardId: row._id, societyId: row.societyId })), status: { $in: ['SCHEDULED', 'COMPLETED'] },
    endsAt: { $lte: now } }).sort({ endsAt: -1 }).limit(3).lean();
}
