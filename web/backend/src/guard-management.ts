import type { Request } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../../../backend/src/auth/models';
import { normalizeMobile, objectId, schemas } from '../../../backend/src/auth/schemas';
import { normalizeUsername, usernameProblem } from '../../../backend/src/credentials/core';
import { HttpError } from '../../../backend/src/http';
import { forbidden, requireActiveSociety, type Permission } from './access';
import { zonedInstant } from './admin-actions';
import { SecurityGuard } from './dashboard.models';
import { ASSIGNMENT_TYPES, GuardAssignment, GuardAttendance, GuardShift, SHIFT_TYPES, ShiftHandover } from './guard-management.models';
import { AuditLog, Gate, SocietySettings } from './setup/models';

/*
 * Society Admin guard management. Every operation:
 * - takes the society from the caller's portal session (never from the request),
 * - needs security:read (views) or security:manage (changes) in that society,
 * - checks that every referenced guard, gate, assignment or shift belongs to the same society,
 * - computes times in the society timezone and stores UTC instants, and
 * - writes an audit entry.
 * The Guard API enforces the resulting authorization (assignment, shift window, attendance policy) on the server.
 */

type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
type Context = Awaited<ReturnType<typeof requireActiveSociety>>;
type Actor = { userId: string; context: Context };

const DAY = 86_400_000;
const phrase = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]+$/u, 'Remove control characters');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const day = z.iso.date();
const oidList = z.array(objectId).min(1).max(20);

/** Default local times per shift type. NIGHT and OVERNIGHT cross midnight. CUSTOM needs explicit times. */
export const SHIFT_TEMPLATES: Record<typeof SHIFT_TYPES[number], [string, string] | null> = {
  MORNING: ['06:00', '14:00'], AFTERNOON: ['14:00', '22:00'], NIGHT: ['22:00', '06:00'], OVERNIGHT: ['20:00', '08:00'], CUSTOM: null,
};

const inputs = {
  guard: z.strictObject({
    fullName: phrase(100), countryCode: schemas.send.shape.countryCode, mobileNumber: schemas.send.shape.mobileNumber,
    employeeCode: phrase(40).optional(), agencyName: phrase(80).optional(),
    authorizedGateIds: oidList.optional(), primaryGateId: objectId.optional(),
    /** Optional sign-in username (never a password: the guard activates the account and sets their own). */
    username: z.string().trim().min(1).max(64).optional(),
  }),
  guardChanges: z.strictObject({ fullName: phrase(100).optional(), employeeCode: phrase(40).optional(), agencyName: phrase(80).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  assignment: z.strictObject({
    authorizedGateIds: oidList, primaryGateId: objectId, assignmentType: z.enum(ASSIGNMENT_TYPES).default('PERMANENT'),
    effectiveFrom: day.optional(), effectiveUntil: day.optional(), replacesGuardId: objectId.optional(), notes: phrase(300).optional(),
  }),
  assignmentChanges: z.strictObject({
    authorizedGateIds: oidList.optional(), primaryGateId: objectId.optional(), effectiveUntil: day.nullable().optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'ENDED']).optional(),
  }).refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  shift: z.strictObject({
    guardId: objectId, gateId: objectId, shiftType: z.enum(SHIFT_TYPES), date: day,
    startTime: clock.optional(), endTime: clock.optional(), name: phrase(40).optional(), replacesShiftId: objectId.optional(),
  }),
  weekly: z.strictObject({
    guardId: objectId, gateId: objectId, shiftType: z.enum(SHIFT_TYPES), startTime: clock.optional(), endTime: clock.optional(),
    /** Working days, 0 = Sunday … 6 = Saturday. The other days are the guard's weekly off. */
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7), fromDate: day, weeks: z.number().int().min(1).max(8), name: phrase(40).optional(),
  }),
  shiftChanges: z.strictObject({
    guardId: objectId.optional(), gateId: objectId.optional(), shiftType: z.enum(SHIFT_TYPES).optional(), date: day.optional(),
    startTime: clock.optional(), endTime: clock.optional(), name: phrase(40).optional(),
  }).refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  cancel: z.strictObject({ reason: phrase(200) }),
  policy: z.strictObject({ attendanceRequired: z.boolean() }),
  range: z.strictObject({ from: day.optional(), to: day.optional(), guardId: objectId.optional(), gateId: objectId.optional(),
    status: z.enum(['SCHEDULED', 'CANCELLED', 'COMPLETED']).optional() }),
};

const conflict = (code: string, message: string) => new HttpError(409, code, message);
const notFound = (what: string) => new HttpError(404, what.toUpperCase().replace(/ /g, '_') + '_NOT_FOUND', what + ' unavailable in this society');

async function record(actor: Actor, action: string, resourceType: string, resourceId: Types.ObjectId | string, changedFields?: string[]) {
  await AuditLog.create({ actorId: actor.userId, actorRole: actor.context.role, societyId: actor.context.id, action, resourceType, resourceId,
    ...(changedFields && { changedFields }) });
}

async function societyGuard(actor: Actor, id: string) {
  const guard = await SecurityGuard.findOne({ _id: objectId.parse(id), societyId: actor.context.id }).lean();
  if (!guard) throw notFound('Guard');
  return guard;
}

/** Every id must be an ACTIVE gate of the caller's society. */
async function societyGates(actor: Actor, ids: string[]) {
  const unique = [...new Set(ids)];
  const count = await Gate.countDocuments({ _id: { $in: unique }, societyId: actor.context.id, status: 'ACTIVE' });
  if (count !== unique.length) throw notFound('Gate');
  return unique.map(id => new Types.ObjectId(id));
}

/** Local date + times (society timezone) → UTC window. An end at or before the start is the next day (overnight). */
export function shiftWindow(date: string, shiftType: typeof SHIFT_TYPES[number], timezone: string, startTime?: string, endTime?: string) {
  const template = SHIFT_TEMPLATES[shiftType];
  const start = startTime ?? template?.[0], end = endTime ?? template?.[1];
  if (!start || !end) throw new HttpError(400, 'SHIFT_TIMES_REQUIRED', 'Custom shifts need a start and an end time');
  const startsAt = zonedInstant(date, start, timezone);
  const endDate = end <= start ? new Date(Date.parse(date + 'T00:00:00Z') + DAY).toISOString().slice(0, 10) : date;
  const endsAt = zonedInstant(endDate, end, timezone);
  const hours = (endsAt.getTime() - startsAt.getTime()) / 3_600_000;
  if (hours <= 0 || hours > 24) throw new HttpError(400, 'INVALID_SHIFT', 'A shift lasts more than 0 and at most 24 hours');
  if ((shiftType === 'MORNING' || shiftType === 'AFTERNOON') && end <= start) {
    throw new HttpError(400, 'INVALID_SHIFT', 'Morning and afternoon shifts cannot cross midnight. Use a night, overnight or custom shift.');
  }
  return { startsAt, endsAt, overnight: end <= start };
}

/** The guard's ACTIVE assignment that authorizes the gate for the whole shift window. */
async function authorizingAssignment(actor: Actor, guardId: Types.ObjectId, gateId: Types.ObjectId, startsAt: Date, endsAt: Date) {
  const assignment = await GuardAssignment.findOne({ societyId: actor.context.id, guardId, status: 'ACTIVE', authorizedGateIds: gateId,
    effectiveFrom: { $lte: startsAt }, $or: [{ effectiveUntil: null }, { effectiveUntil: { $exists: false } }, { effectiveUntil: { $gte: endsAt } }] })
    .sort({ effectiveFrom: -1 }).select('_id').lean();
  if (!assignment) throw conflict('GATE_NOT_AUTHORIZED', 'This guard is not assigned to that gate for the whole shift. Update the guard assignment first.');
  return assignment._id;
}

async function assertNoOverlap(guardId: Types.ObjectId, startsAt: Date, endsAt: Date, except?: Types.ObjectId) {
  if (await GuardShift.exists({ guardId, status: 'SCHEDULED', startsAt: { $lt: endsAt }, endsAt: { $gt: startsAt }, ...(except && { _id: { $ne: except } }) })) {
    throw conflict('SHIFT_OVERLAP', 'This guard already has a shift in that period');
  }
}

/** Validates and builds one shift (guard ACTIVE, gate authorized, no overlap, not in the past). */
async function prepareShift(actor: Actor, input: { guardId: string; gateId: string; shiftType: typeof SHIFT_TYPES[number]; date: string; startTime?: string; endTime?: string },
  except?: Types.ObjectId) {
  const guard = await societyGuard(actor, input.guardId);
  if (guard.status !== 'ACTIVE') throw conflict('GUARD_INACTIVE', 'Activate the guard first');
  const [gateId] = await societyGates(actor, [input.gateId]);
  const { startsAt, endsAt } = shiftWindow(input.date, input.shiftType, actor.context.timezone, input.startTime, input.endTime);
  if (endsAt.getTime() <= Date.now()) throw new HttpError(400, 'SHIFT_IN_PAST', 'A shift must end in the future');
  const assignmentId = await authorizingAssignment(actor, guard._id, gateId!, startsAt, endsAt);
  await assertNoOverlap(guard._id, startsAt, endsAt, except);
  return { guard, gateId: gateId!, startsAt, endsAt, assignmentId };
}

const iso = (value?: Date | null) => value ? value.toISOString() : null;
const shiftView = (row: { _id: Types.ObjectId; guardId: Types.ObjectId; gateId: Types.ObjectId; startsAt: Date; endsAt: Date; status: string; name?: string | null;
  shiftType?: string | null; assignmentId?: Types.ObjectId | null; replacementForGuardId?: Types.ObjectId | null; cancelReason?: string | null; cancelledAt?: Date | null }) => ({
  id: String(row._id), guardId: String(row.guardId), gateId: String(row.gateId), startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
  status: row.status, name: row.name ?? null, shiftType: row.shiftType ?? 'CUSTOM', assignmentId: row.assignmentId ? String(row.assignmentId) : null,
  replacementForGuardId: row.replacementForGuardId ? String(row.replacementForGuardId) : null, cancelReason: row.cancelReason ?? null, cancelledAt: iso(row.cancelledAt),
});
const assignmentView = (row: { _id: Types.ObjectId; guardId: Types.ObjectId; authorizedGateIds: Types.ObjectId[]; primaryGateId?: Types.ObjectId | null;
  assignmentType: string; effectiveFrom: Date; effectiveUntil?: Date | null; status: string; source?: string | null; replacesGuardId?: Types.ObjectId | null }) => ({
  id: String(row._id), guardId: String(row.guardId), authorizedGateIds: row.authorizedGateIds.map(String), primaryGateId: row.primaryGateId ? String(row.primaryGateId) : null,
  assignmentType: row.assignmentType, effectiveFrom: row.effectiveFrom.toISOString(), effectiveUntil: iso(row.effectiveUntil), status: row.status,
  source: row.source ?? 'ADMIN', replacesGuardId: row.replacesGuardId ? String(row.replacesGuardId) : null,
});

/** [from, to) in the society timezone; defaults to today … +7 days. */
function range(actor: Actor, query: z.infer<typeof inputs.range>, defaultDays = 7) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: actor.context.timezone }).format(new Date());
  const from = zonedInstant(query.from ?? today, '00:00', actor.context.timezone);
  const to = query.to ? zonedInstant(query.to, '00:00', actor.context.timezone) : new Date(from.getTime() + defaultDays * DAY);
  if (to <= from || to.getTime() - from.getTime() > 62 * DAY) throw new HttpError(400, 'INVALID_RANGE', 'Choose a range of at most 62 days');
  return { from, to: query.to ? new Date(to.getTime() + DAY) : to };
}

type Route = { method: 'get' | 'post' | 'patch'; path: string; permission: Permission; body?: z.ZodType; output: z.ZodType; id?: boolean;
  query?: z.ZodType; run: (actor: Actor, req: Request) => Promise<unknown> };
const anything = z.any();
const rangeParameters = ['from', 'to', 'guardId', 'gateId', 'status'].map(name => ({ name, in: 'query', required: false, schema: { type: 'string' } }));

export function guardManagementRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    // Guards
    { method: 'get', path: '/admin/security/guards', permission: 'security:read', output: anything, async run(actor) {
      const now = new Date();
      const guards = await SecurityGuard.find({ societyId: actor.context.id }).sort({ _id: -1 }).limit(500).lean();
      const ids = guards.map(row => row._id);
      const [users, assignments, shifts, open] = await Promise.all([
        User.find({ _id: { $in: guards.map(row => row.userId) } }).select('fullName mobileNumber mobileVerifiedAt username').lean(),
        GuardAssignment.find({ societyId: actor.context.id, guardId: { $in: ids }, status: 'ACTIVE' }).sort({ effectiveFrom: -1 }).lean(),
        GuardShift.find({ societyId: actor.context.id, guardId: { $in: ids }, status: 'SCHEDULED', endsAt: { $gt: now } }).sort({ startsAt: 1 }).lean(),
        GuardAttendance.find({ societyId: actor.context.id, guardId: { $in: ids }, open: true }).select('guardId inAt').lean(),
      ]);
      return { items: guards.map(row => {
        const user = users.find(item => item._id.equals(row.userId));
        const next = shifts.find(item => item.guardId.equals(row._id));
        return { id: String(row._id), userId: String(row.userId), fullName: user?.fullName ?? null, mobileNumber: user?.mobileNumber ?? null, username: user?.username ?? null,
          verified: Boolean(user?.mobileVerifiedAt), status: row.status, employeeCode: row.employeeCode ?? null, agencyName: row.agencyName ?? null,
          assignments: assignments.filter(item => item.guardId.equals(row._id)).map(assignmentView),
          nextShift: next ? { ...shiftView(next), current: next.startsAt <= now } : null,
          checkedIn: open.some(item => item.guardId.equals(row._id)) };
      }) };
    } },
    { method: 'post', path: '/admin/security/guards', permission: 'security:manage', body: inputs.guard, output: anything, async run(actor, req) {
      const input = inputs.guard.parse(req.body);
      const mobileNumber = normalizeMobile({ countryCode: input.countryCode, mobileNumber: input.mobileNumber });
      const usernameIssue = input.username ? usernameProblem(input.username) : undefined;
      if (usernameIssue) throw new HttpError(400, 'INVALID_USERNAME', usernameIssue);
      // Only an unverified account record is created; the guard signs in with their own OTP.
      const user = await User.findOneAndUpdate({ mobileNumber }, { $setOnInsert: { mobileNumber, countryCode: input.countryCode, fullName: input.fullName,
        profileCompleted: true } }, { upsert: true, returnDocument: 'after', runValidators: true }).select('_id status').lean();
      if (!user) throw new HttpError(503, 'NOT_READY', 'The guard account could not be prepared');
      if (String(user._id) === actor.userId) throw forbidden();
      if (user.status !== 'active') throw conflict('ACCOUNT_SUSPENDED', 'This account is suspended');
      const gateIds = input.authorizedGateIds ? await societyGates(actor, input.authorizedGateIds) : [];
      if (input.primaryGateId && !gateIds.some(id => id.equals(input.primaryGateId!))) throw new HttpError(400, 'INVALID_PRIMARY_GATE', 'The primary gate must be one of the authorized gates');
      if (await SecurityGuard.exists({ societyId: actor.context.id, userId: user._id, status: 'ACTIVE' })) throw conflict('GUARD_EXISTS', 'This guard is already registered');
      if (input.username) {
        // Only an account without a username gets one here; an existing sign-in name is never changed silently.
        try {
          await User.updateOne({ _id: user._id, normalizedUsername: { $exists: false } },
            { $set: { username: input.username, normalizedUsername: normalizeUsername(input.username) } });
        } catch (error) {
          if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw conflict('USERNAME_TAKEN', 'This username is taken');
          throw error;
        }
      }
      const guard = (await SecurityGuard.findOneAndUpdate({ societyId: actor.context.id, userId: user._id }, { $set: { status: 'ACTIVE',
        ...(input.employeeCode && { employeeCode: input.employeeCode }), ...(input.agencyName && { agencyName: input.agencyName }) } },
      { upsert: true, returnDocument: 'after', runValidators: true }).lean())!;
      await record(actor, 'guard.registered', 'SecurityGuard', guard._id);
      let assignment = null;
      if (gateIds.length) {
        assignment = await GuardAssignment.create({ societyId: actor.context.id, guardId: guard._id, userId: user._id, authorizedGateIds: gateIds,
          primaryGateId: input.primaryGateId ?? gateIds[0], assignmentType: 'PERMANENT', effectiveFrom: new Date(), status: 'ACTIVE', assignedBy: actor.userId });
        await record(actor, 'guard.assignment.created', 'GuardAssignment', assignment._id);
      }
      return { id: String(guard._id), userId: String(user._id), status: guard.status, assignment: assignment ? assignmentView(assignment) : null };
    } },
    { method: 'patch', path: '/admin/security/guards/:id', id: true, permission: 'security:manage', body: inputs.guardChanges, output: anything, async run(actor, req) {
      const input = inputs.guardChanges.parse(req.body);
      const guard = await societyGuard(actor, req.params.id as string);
      if (String(guard.userId) === actor.userId) throw forbidden();
      const { fullName, ...changes } = input;
      const updated = (await SecurityGuard.findOneAndUpdate({ _id: guard._id, societyId: actor.context.id }, { $set: changes }, { returnDocument: 'after', runValidators: true }).lean())!;
      // The name belongs to the person's account; it is only filled in when the account has none yet.
      if (fullName) await User.updateOne({ _id: guard.userId, $or: [{ fullName: null }, { fullName: { $exists: false } }, { fullName: '' }] }, { $set: { fullName } });
      let cancelled = 0;
      if (input.status === 'INACTIVE') {
        const now = new Date();
        cancelled = (await GuardShift.updateMany({ societyId: actor.context.id, guardId: guard._id, status: 'SCHEDULED', endsAt: { $gt: now } },
          { $set: { status: 'CANCELLED', cancelledAt: now, cancelledBy: actor.userId, cancelReason: 'Guard deactivated' } })).modifiedCount;
        await GuardAssignment.updateMany({ societyId: actor.context.id, guardId: guard._id, status: 'ACTIVE' }, { $set: { status: 'SUSPENDED' } });
      }
      if (input.status === 'ACTIVE' && guard.status !== 'ACTIVE') {
        await GuardAssignment.updateMany({ societyId: actor.context.id, guardId: guard._id, status: 'SUSPENDED' }, { $set: { status: 'ACTIVE' } });
      }
      await record(actor, 'guard.updated', 'SecurityGuard', guard._id, Object.keys(input));
      return { id: String(updated._id), status: updated.status, employeeCode: updated.employeeCode ?? null, agencyName: updated.agencyName ?? null, cancelledShifts: cancelled };
    } },

    // Assignments
    { method: 'post', path: '/admin/security/guards/:id/assignments', id: true, permission: 'security:manage', body: inputs.assignment, output: anything, async run(actor, req) {
      const input = inputs.assignment.parse(req.body);
      const guard = await societyGuard(actor, req.params.id as string);
      if (guard.status !== 'ACTIVE') throw conflict('GUARD_INACTIVE', 'Activate the guard first');
      const gateIds = await societyGates(actor, input.authorizedGateIds);
      if (!gateIds.some(id => id.equals(input.primaryGateId))) throw new HttpError(400, 'INVALID_PRIMARY_GATE', 'The primary gate must be one of the authorized gates');
      const effectiveFrom = input.effectiveFrom ? zonedInstant(input.effectiveFrom, '00:00', actor.context.timezone) : new Date();
      const effectiveUntil = input.effectiveUntil ? new Date(zonedInstant(input.effectiveUntil, '00:00', actor.context.timezone).getTime() + DAY) : undefined;
      if (effectiveUntil && effectiveUntil <= effectiveFrom) throw new HttpError(400, 'INVALID_PERIOD', 'The assignment must end after it starts');
      if (input.assignmentType !== 'PERMANENT' && !effectiveUntil) throw new HttpError(400, 'END_DATE_REQUIRED', 'Temporary and replacement assignments need an end date');
      if (input.replacesGuardId) {
        const covered = await societyGuard(actor, input.replacesGuardId);
        if (covered._id.equals(guard._id)) throw new HttpError(400, 'INVALID_REPLACEMENT', 'A guard cannot replace themselves');
      }
      // A new PERMANENT assignment supersedes the previous permanent one.
      if (input.assignmentType === 'PERMANENT') {
        await GuardAssignment.updateMany({ societyId: actor.context.id, guardId: guard._id, status: 'ACTIVE', assignmentType: 'PERMANENT' },
          { $set: { status: 'ENDED', effectiveUntil: effectiveFrom } });
      }
      const row = await GuardAssignment.create({ societyId: actor.context.id, guardId: guard._id, userId: guard.userId, authorizedGateIds: gateIds,
        primaryGateId: input.primaryGateId, assignmentType: input.assignmentType, effectiveFrom, effectiveUntil, status: 'ACTIVE', assignedBy: actor.userId,
        ...(input.replacesGuardId && { replacesGuardId: input.replacesGuardId }), ...(input.notes && { notes: input.notes }) });
      await record(actor, 'guard.assignment.created', 'GuardAssignment', row._id);
      return assignmentView(row);
    } },
    { method: 'patch', path: '/admin/security/assignments/:id', id: true, permission: 'security:manage', body: inputs.assignmentChanges, output: anything, async run(actor, req) {
      const input = inputs.assignmentChanges.parse(req.body);
      const row = await GuardAssignment.findOne({ _id: objectId.parse(req.params.id), societyId: actor.context.id }).lean();
      if (!row) throw notFound('Assignment');
      const gateIds = input.authorizedGateIds ? await societyGates(actor, input.authorizedGateIds) : row.authorizedGateIds;
      const primary = input.primaryGateId ? new Types.ObjectId(input.primaryGateId) : row.primaryGateId;
      if (primary && !gateIds.some(id => id.equals(primary))) throw new HttpError(400, 'INVALID_PRIMARY_GATE', 'The primary gate must be one of the authorized gates');
      const set: Record<string, unknown> = { authorizedGateIds: gateIds, ...(primary && { primaryGateId: primary }), ...(input.status && { status: input.status }) };
      const unset: Record<string, 1> = {};
      if (input.effectiveUntil === null) unset.effectiveUntil = 1;
      else if (input.effectiveUntil) set.effectiveUntil = new Date(zonedInstant(input.effectiveUntil, '00:00', actor.context.timezone).getTime() + DAY);
      if (input.status === 'ENDED' && !set.effectiveUntil) set.effectiveUntil = new Date();
      const updated = (await GuardAssignment.findOneAndUpdate({ _id: row._id, societyId: actor.context.id }, { $set: set, ...(Object.keys(unset).length && { $unset: unset }) },
        { returnDocument: 'after', runValidators: true }).lean())!;
      await record(actor, 'guard.assignment.updated', 'GuardAssignment', row._id, Object.keys(input));
      // Future shifts that the assignment no longer authorizes are reported so the admin can reassign or cancel them.
      const unauthorized = await GuardShift.find({ societyId: actor.context.id, assignmentId: row._id, status: 'SCHEDULED', endsAt: { $gt: new Date() },
        ...(updated.status !== 'ACTIVE' ? {} : { gateId: { $nin: updated.authorizedGateIds } }) }).select('_id').lean();
      return { ...assignmentView(updated), shiftsNeedingAttention: unauthorized.map(item => String(item._id)) };
    } },

    // Shifts
    // Choices for the guard screens: the society's ACTIVE gates (a Security Supervisor has no setup access).
    { method: 'get', path: '/admin/security/gates', permission: 'security:read', output: anything, async run(actor) {
      const gates = await Gate.find({ societyId: actor.context.id, status: 'ACTIVE' }).select('name direction').sort({ name: 1 }).limit(200).lean();
      return { items: gates.map(row => ({ id: String(row._id), name: row.name, direction: row.direction })) };
    } },
    { method: 'get', path: '/admin/security/shifts', permission: 'security:read', output: anything, async run(actor, req) {
      const query = inputs.range.parse(req.query);
      const { from, to } = range(actor, query);
      const filter = { societyId: actor.context.id, startsAt: { $lt: to }, endsAt: { $gt: from }, ...(query.guardId && { guardId: query.guardId }),
        ...(query.gateId && { gateId: query.gateId }), ...(query.status && { status: query.status }) };
      const rows = await GuardShift.find(filter).sort({ startsAt: 1 }).limit(1000).lean();
      const attendance = await GuardAttendance.find({ societyId: actor.context.id, shiftId: { $in: rows.map(row => row._id) } }).select('shiftId inAt outAt state').lean();
      return { from: from.toISOString(), to: to.toISOString(), items: rows.map(row => {
        const entry = attendance.find(item => item.shiftId.equals(row._id));
        return { ...shiftView(row), attendance: entry ? { checkedInAt: iso(entry.inAt), checkedOutAt: iso(entry.outAt), state: entry.outAt ? 'COMPLETED' : entry.state ?? 'ON_DUTY' } : null };
      }) };
    } },
    { method: 'post', path: '/admin/security/shifts', permission: 'security:manage', body: inputs.shift, output: anything, async run(actor, req) {
      const input = inputs.shift.parse(req.body);
      // Temporary replacement: the covered shift is cancelled and the replacement guard takes the same gate and times.
      let replaced = null;
      if (input.replacesShiftId) {
        replaced = await GuardShift.findOne({ _id: input.replacesShiftId, societyId: actor.context.id, status: 'SCHEDULED', endsAt: { $gt: new Date() } }).lean();
        if (!replaced) throw notFound('Shift');
        if (replaced.guardId.equals(input.guardId)) throw new HttpError(400, 'INVALID_REPLACEMENT', 'Choose a different guard as the replacement');
      }
      const prepared = await prepareShift(actor, input);
      const row = await GuardShift.create({ societyId: actor.context.id, guardId: prepared.guard._id, gateId: prepared.gateId, startsAt: prepared.startsAt, endsAt: prepared.endsAt,
        status: 'SCHEDULED', name: input.name, shiftType: input.shiftType, assignmentId: prepared.assignmentId, createdBy: actor.userId,
        ...(replaced && { replacementForGuardId: replaced.guardId, replacesShiftId: replaced._id }) });
      if (replaced) {
        await GuardShift.updateOne({ _id: replaced._id, societyId: actor.context.id, status: 'SCHEDULED' },
          { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: 'Replaced by another guard' } });
        await record(actor, 'guard.shift.replaced', 'GuardShift', replaced._id);
      }
      await record(actor, 'guard.shift.created', 'GuardShift', row._id);
      return shiftView(row);
    } },
    { method: 'post', path: '/admin/security/shifts/weekly', permission: 'security:manage', body: inputs.weekly, output: anything, async run(actor, req) {
      const input = inputs.weekly.parse(req.body);
      const scheduleId = new Types.ObjectId();
      const created: ReturnType<typeof shiftView>[] = [];
      const skipped: { date: string; code: string; message: string }[] = [];
      const start = Date.parse(input.fromDate + 'T00:00:00Z');
      for (let offset = 0; offset < input.weeks * 7; offset++) {
        const date = new Date(start + offset * DAY);
        const local = date.toISOString().slice(0, 10);
        if (!input.weekdays.includes(date.getUTCDay())) continue; // weekly off
        try {
          const prepared = await prepareShift(actor, { ...input, date: local });
          const row = await GuardShift.create({ societyId: actor.context.id, guardId: prepared.guard._id, gateId: prepared.gateId, startsAt: prepared.startsAt,
            endsAt: prepared.endsAt, status: 'SCHEDULED', name: input.name, shiftType: input.shiftType, assignmentId: prepared.assignmentId, createdBy: actor.userId, scheduleId });
          created.push(shiftView(row));
        } catch (error) {
          if (!(error instanceof HttpError) || ['GUARD_NOT_FOUND', 'GATE_NOT_FOUND', 'GUARD_INACTIVE', 'SHIFT_TIMES_REQUIRED', 'INVALID_SHIFT'].includes(error.code)) throw error;
          skipped.push({ date: local, code: error.code, message: error.message });
        }
      }
      await record(actor, 'guard.schedule.created', 'GuardShift', scheduleId);
      return { scheduleId: String(scheduleId), created, skipped, weeklyOff: [0, 1, 2, 3, 4, 5, 6].filter(day => !input.weekdays.includes(day)) };
    } },
    { method: 'patch', path: '/admin/security/shifts/:id', id: true, permission: 'security:manage', body: inputs.shiftChanges, output: anything, async run(actor, req) {
      const input = inputs.shiftChanges.parse(req.body);
      const row = await GuardShift.findOne({ _id: objectId.parse(req.params.id), societyId: actor.context.id }).lean();
      if (!row) throw notFound('Shift');
      if (row.status !== 'SCHEDULED' || row.startsAt <= new Date()) throw conflict('SHIFT_LOCKED', 'Only shifts that have not started can be edited. Cancel it and create a new one instead.');
      if (await GuardAttendance.exists({ shiftId: row._id })) throw conflict('SHIFT_LOCKED', 'The guard has already checked in to this shift');
      const date = input.date ?? new Intl.DateTimeFormat('en-CA', { timeZone: actor.context.timezone }).format(row.startsAt);
      const clockOf = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: actor.context.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
      const shiftType = input.shiftType ?? (row.shiftType as typeof SHIFT_TYPES[number] | undefined) ?? 'CUSTOM';
      const keepTimes = !input.shiftType || shiftType === 'CUSTOM';
      const prepared = await prepareShift(actor, { guardId: input.guardId ?? String(row.guardId), gateId: input.gateId ?? String(row.gateId), shiftType, date,
        startTime: input.startTime ?? (keepTimes ? clockOf(row.startsAt) : undefined), endTime: input.endTime ?? (keepTimes ? clockOf(row.endsAt) : undefined) }, row._id);
      const reassigned = !prepared.guard._id.equals(row.guardId);
      const updated = (await GuardShift.findOneAndUpdate({ _id: row._id, societyId: actor.context.id, status: 'SCHEDULED' }, { $set: {
        guardId: prepared.guard._id, gateId: prepared.gateId, startsAt: prepared.startsAt, endsAt: prepared.endsAt, assignmentId: prepared.assignmentId, shiftType,
        ...(input.name && { name: input.name }), ...(reassigned && { replacementForGuardId: row.guardId }) } }, { returnDocument: 'after', runValidators: true }).lean());
      if (!updated) throw conflict('SHIFT_CHANGED', 'The shift changed meanwhile. Reload and try again.');
      await record(actor, reassigned ? 'guard.shift.reassigned' : 'guard.shift.updated', 'GuardShift', row._id, Object.keys(input));
      return shiftView(updated);
    } },
    { method: 'post', path: '/admin/security/shifts/:id/cancel', id: true, permission: 'security:manage', body: inputs.cancel, output: anything, async run(actor, req) {
      const input = inputs.cancel.parse(req.body);
      const updated = await GuardShift.findOneAndUpdate({ _id: objectId.parse(req.params.id), societyId: actor.context.id, status: 'SCHEDULED', endsAt: { $gt: new Date() } },
        { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: input.reason } }, { returnDocument: 'after' }).lean();
      if (!updated) {
        if (!await GuardShift.exists({ _id: req.params.id, societyId: actor.context.id })) throw notFound('Shift');
        throw conflict('SHIFT_NOT_CANCELLABLE', 'Only scheduled shifts that have not ended can be cancelled');
      }
      await record(actor, 'guard.shift.cancelled', 'GuardShift', updated._id);
      return shiftView(updated);
    } },

    // Attendance, history and handover
    { method: 'get', path: '/admin/security/attendance', permission: 'security:read', output: anything, async run(actor, req) {
      const query = inputs.range.parse(req.query);
      const { from, to } = range(actor, { ...query, from: query.from ?? new Intl.DateTimeFormat('en-CA', { timeZone: actor.context.timezone }).format(new Date(Date.now() - 6 * DAY)) });
      const rows = await GuardAttendance.find({ societyId: actor.context.id, inAt: { $gte: from, $lt: to }, ...(query.guardId && { guardId: query.guardId }) })
        .sort({ inAt: -1 }).limit(1000).lean();
      const shifts = await GuardShift.find({ societyId: actor.context.id, _id: { $in: rows.map(row => row.shiftId) } }).select('startsAt endsAt gateId').lean();
      return { items: rows.map(row => {
        const shift = shifts.find(item => item._id.equals(row.shiftId));
        return { id: String(row._id), guardId: String(row.guardId), shiftId: String(row.shiftId), gateId: row.gateId ? String(row.gateId) : shift ? String(shift.gateId) : null,
          checkedInAt: iso(row.inAt), checkedOutAt: iso(row.outAt), state: row.outAt ? 'COMPLETED' : row.state ?? 'ON_DUTY',
          scheduledStart: iso(shift?.startsAt), scheduledEnd: iso(shift?.endsAt),
          lateMinutes: shift ? Math.max(0, Math.round((row.inAt.getTime() - shift.startsAt.getTime()) / 60000)) : 0 };
      }) };
    } },
    { method: 'get', path: '/admin/security/handovers', permission: 'security:read', output: anything, async run(actor, req) {
      const query = inputs.range.parse(req.query);
      const { from, to } = range(actor, { ...query, from: query.from ?? new Intl.DateTimeFormat('en-CA', { timeZone: actor.context.timezone }).format(new Date(Date.now() - 6 * DAY)) });
      const rows = await ShiftHandover.find({ societyId: actor.context.id, createdAt: { $gte: from, $lt: to }, ...(query.gateId && { gateId: query.gateId }) })
        .sort({ createdAt: -1 }).limit(200).lean<{ _id: Types.ObjectId; gateId: Types.ObjectId; shiftId: Types.ObjectId; fromGuardId: Types.ObjectId; notes?: string; status?: string;
          keysHandedOver?: boolean; snapshot?: Record<string, number>; toGuardId?: Types.ObjectId; acknowledgedAt?: Date; createdAt: Date }[]>();
      return { items: rows.map(row => ({ id: String(row._id), gateId: String(row.gateId), shiftId: String(row.shiftId), fromGuardId: String(row.fromGuardId),
        toGuardId: row.toGuardId ? String(row.toGuardId) : null, notes: row.notes ?? '', keysHandedOver: Boolean(row.keysHandedOver), snapshot: row.snapshot ?? null,
        status: row.status ?? 'SUBMITTED', acknowledgedAt: iso(row.acknowledgedAt), createdAt: row.createdAt.toISOString() })) };
    } },

    // Policy
    { method: 'get', path: '/admin/security/policy', permission: 'security:read', output: anything, async run(actor) {
      const settings = await SocietySettings.findOne({ societyId: actor.context.id }).select('guardAttendanceRequired').lean();
      return { attendanceRequired: settings?.guardAttendanceRequired === true, timezone: actor.context.timezone };
    } },
    { method: 'patch', path: '/admin/security/policy', permission: 'security:manage', body: inputs.policy, output: anything, async run(actor, req) {
      const input = inputs.policy.parse(req.body);
      await SocietySettings.updateOne({ societyId: actor.context.id }, { $set: { guardAttendanceRequired: input.attendanceRequired } }, { upsert: true, runValidators: true });
      await record(actor, 'guard.policy.updated', 'SocietySettings', actor.context.id, ['guardAttendanceRequired']);
      return { attendanceRequired: input.attendanceRequired, timezone: actor.context.timezone };
    } },
  ];

  return entries.map(entry => ({
    method: entry.method, path: entry.path, body: entry.body, output: entry.output, id: entry.id, authenticated: true, permission: entry.permission,
    queryParameters: entry.method === 'get' && ['/admin/security/shifts', '/admin/security/attendance', '/admin/security/handovers'].includes(entry.path) ? rangeParameters : [],
    async run(req: Request) {
      const { claims, adminActiveSocietyId } = await identity(req);
      const context = await requireActiveSociety(claims.sub, adminActiveSocietyId, entry.permission);
      return entry.run({ userId: claims.sub, context }, req);
    },
  }));
}
