import mongoose, { Types } from 'mongoose';
import { Session } from '../auth/models.js';
import { liveSession } from '../auth/repository.js';
import type { Claims } from '../auth/tokens.js';
import { HttpError, unauthorized } from '../http.js';

type GuardRow = { _id: Types.ObjectId; societyId: Types.ObjectId; userId: Types.ObjectId; status: string };
type ShiftRow = { _id: Types.ObjectId; societyId: Types.ObjectId; guardId: Types.ObjectId; gateId: Types.ObjectId; startsAt: Date; endsAt: Date; status: string };
type GateRow = { _id: Types.ObjectId; societyId: Types.ObjectId; name: string; status: string };
type SocietyRow = { _id: Types.ObjectId; name: string; timezone?: string; status: string; moduleConfig?: Record<string, boolean> };
export const guardUnavailable = () => new HttpError(403, 'GUARD_ASSIGNMENT_REQUIRED', 'An eligible guard assignment is required');

function database() {
  const db = mongoose.connection.db;
  if (!db) throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
  return db;
}

export function resolveAssignments(guards: GuardRow[], shifts: ShiftRow[], gates: GateRow[], societies: SocietyRow[], now: Date) {
  return shifts.flatMap(shift => {
    if (shift.status !== 'SCHEDULED' || !(shift.startsAt <= now && now < shift.endsAt)) return [];
    const guard = guards.find(row => row.status === 'ACTIVE' && row._id.equals(shift.guardId) && row.societyId.equals(shift.societyId));
    const gate = gates.find(row => row.status === 'ACTIVE' && row._id.equals(shift.gateId) && row.societyId.equals(shift.societyId));
    const society = societies.find(row => row.status === 'ACTIVE' && row._id.equals(shift.societyId));
    if (!guard || !gate || !society) return [];
    return [{
      id: shift._id.toHexString(), guardId: guard._id.toHexString(),
      societyId: society._id.toHexString(), societyName: society.name, timezone: society.timezone ?? null,
      gateId: gate._id.toHexString(), gateName: gate.name, startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(),
      permissions: ['guard:assignment:read', 'guard:dashboard:read'],
      enabledModules: Object.entries(society.moduleConfig ?? {}).filter(([, value]) => value === true).map(([key]) => key),
    }];
  });
}

export async function guardContext(userId: string, selectedId?: string) {
  const db = database();
  const guards = await db.collection<GuardRow>('securityguards').find({ userId: new Types.ObjectId(userId) }).toArray();
  const active = guards.filter(row => row.status === 'ACTIVE');
  const now = new Date();
  const shifts = active.length ? await db.collection<ShiftRow>('guardshifts').find({
    $or: active.map(row => ({ guardId: row._id, societyId: row.societyId })),
    startsAt: { $lte: now }, endsAt: { $gt: now }, status: 'SCHEDULED',
  }).toArray() : [];
  const [gates, societies] = shifts.length ? await Promise.all([
    db.collection<GateRow>('gates').find({ $or: shifts.map(row => ({ _id: row.gateId, societyId: row.societyId })), status: 'ACTIVE' }).toArray(),
    db.collection<SocietyRow>('societies').find({ _id: { $in: shifts.map(row => row.societyId) }, status: 'ACTIVE' },
      { projection: { name: 1, timezone: 1, status: 1, moduleConfig: 1 } }).toArray(),
  ]) : [[], []];
  const assignments = resolveAssignments(active, shifts, gates, societies, now);
  const assignment = selectedId ? assignments.find(row => row.id === selectedId) : assignments.length === 1 ? assignments[0] : undefined;
  return { recognized: guards.length > 0, assignments, assignment };
}

export async function selectGuardAssignment(claims: Claims, id: string, context: Awaited<ReturnType<typeof guardContext>>) {
  const assignment = context.assignments.find(row => row.id === id);
  if (!assignment) throw guardUnavailable();
  const updated = await Session.updateOne({ ...liveSession(claims), channel: 'mobile' }, { $set: { activeGuardShiftId: id } });
  if (!updated.matchedCount) throw unauthorized();
  return assignment;
}
