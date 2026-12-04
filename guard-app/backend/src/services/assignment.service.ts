import { Types } from 'mongoose';
import type { Env } from '../config/env';
import { Session, SocietySettings } from '../models/shared';
import { guardRepository, type GuardRecord, type SocietyRecord } from '../repositories/guard.repository';
import { errors } from '../utils/http';

export type Assignment = {
  id: string; shiftId: string; guardId: string; societyId: string; societyName: string; timezone: string;
  gateId: string; gateName: string; startsAt: string; endsAt: string; shiftName: string | null;
  enabledModules: string[]; settings: { qrVisitorPassEnabled: boolean; dailyHelpEnabled: boolean; parkingEnabled: boolean };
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

  private window(now: Date) {
    const grace = this.env.SHIFT_GRACE_MINUTES * 60_000;
    return { startsAt: { $lte: new Date(now.getTime() + grace) }, endsAt: { $gt: new Date(now.getTime() - grace) }, status: 'SCHEDULED' };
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
        },
      };
      return [assignment];
    });
  }

  /** Assignments the guard may operate right now (current shift ± grace at an active gate). */
  async current(userId: string, now = new Date()) {
    const { guards, societies } = await guardRepository.activeGuardRecords(userId);
    const shifts = await guardRepository.shiftsFor(guards, this.window(now));
    return { guards, societies, assignments: await this.build(guards, societies, shifts) };
  }

  /** Shifts in a time range regardless of current eligibility (today / upcoming views). */
  async inRange(userId: string, from: Date, to: Date, statuses = ['SCHEDULED', 'COMPLETED']) {
    const { guards, societies } = await guardRepository.activeGuardRecords(userId);
    const shifts = await guardRepository.shiftsFor(guards, { startsAt: { $lt: to }, endsAt: { $gt: from }, status: { $in: statuses } });
    return { shifts, assignments: await this.build(guards, societies, shifts.filter(row => row.status === 'SCHEDULED')) };
  }

  /** Resolves the session's selected assignment, auto-selecting when exactly one exists. */
  async resolve(userId: string, sessionId: string, selectedShiftId?: string | null) {
    const { assignments, guards } = await this.current(userId);
    let assignment = selectedShiftId ? assignments.find(row => row.id === selectedShiftId) : undefined;
    if (!assignment && assignments.length === 1) {
      assignment = assignments[0]!;
      await Session.updateOne({ _id: sessionId, revokedAt: { $exists: false } }, { $set: { activeGuardShiftId: new Types.ObjectId(assignment.id) } });
    }
    return { assignments, assignment, recognized: guards.length > 0 };
  }

  async select(userId: string, sessionId: string, shiftId: string) {
    const { assignments } = await this.current(userId);
    const assignment = assignments.find(row => row.id === shiftId);
    if (!assignment) throw errors.assignmentRequired();
    const updated = await Session.updateOne({ _id: sessionId, userId, channel: 'guard', revokedAt: { $exists: false } },
      { $set: { activeGuardShiftId: new Types.ObjectId(shiftId) } });
    if (!updated.matchedCount) throw errors.unauthorized();
    return assignment;
  }
}
