import { parsePhoneNumber } from 'libphonenumber-js/max';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { allows, authorityFor, forbidden, requirePermission } from '../access/authority.js';
import { conflict, cursorQuery, define, isDuplicate, notFound, page } from '../core/routes.js';
import { guardContext, guardUnavailable, selectGuardAssignment } from '../guard/service.js';
import { HttpError } from '../http.js';
import { audit, Gate, GuardAssignment, GuardShift, SecurityGuard, VisitorInvitation } from '../platform/models.js';
import { Delivery, Society, Visitor } from '../resident/models.js';
import type { Identity } from '../resident/service.js';
import { maskMobile } from '../residents/views.js';
import { flatLabels, invitationView, mobile, phrase, visitorView } from '../visitors/common.js';

const DAY = 86_400_000;
const gateInput = z.strictObject({ societyId: objectId, name: phrase(60), direction: z.enum(['ENTRY', 'EXIT', 'BOTH']).default('BOTH') });
const gateChanges = z.strictObject({ name: phrase(60).optional(), direction: z.enum(['ENTRY', 'EXIT', 'BOTH']).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const guardInput = z.strictObject({ societyId: objectId, mobileNumber: mobile, fullName: phrase(100).optional(), agencyName: phrase(80).optional(), employeeCode: phrase(40).optional() });
const guardChanges = z.strictObject({ status: z.enum(['ACTIVE', 'INACTIVE']).optional(), agencyName: phrase(80).optional(), employeeCode: phrase(40).optional() })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const shiftInput = z.strictObject({ gateId: objectId, startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }), name: phrase(40).optional() });
const scopeQuery = z.strictObject({ societyId: objectId.optional() });
const logQuery = z.strictObject({ ...cursorQuery, societyId: objectId.optional(), gateId: objectId.optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(), inside: z.enum(['true', 'false']).optional() });

/** Guards on shift see their society (and gate); supervisors and admins pass societyId and need security:dashboard. */
async function securityScope(identity: Identity, societyId?: string) {
  if (societyId) {
    await requirePermission(identity.claims.sub, societyId, 'security:dashboard');
    return { societyId, gateId: undefined as string | undefined };
  }
  const context = await guardContext(identity.claims.sub, identity.activeGuardShiftId);
  if (!context.assignments.length) throw guardUnavailable();
  if (!context.assignment) throw new HttpError(409, 'SELECT_GUARD_ASSIGNMENT', 'Select your current gate assignment first');
  await requirePermission(identity.claims.sub, context.assignment.societyId, 'security:dashboard');
  return { societyId: context.assignment.societyId, gateId: context.assignment.gateId as string | undefined };
}

/** The society's current local day. */
export async function dayBounds(societyId: string) {
  const timezone = (await Society.findById(societyId).select('timezone').lean())?.timezone ?? 'Asia/Kolkata';
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(part => [part.type, part.value]));
  const local = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const start = new Date(now.getTime() - (local - Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!)));
  return { start, end: new Date(start.getTime() + DAY), now };
}

const gateView = (row: { _id: unknown; societyId: unknown; name: string; direction: string; status: string }) =>
  ({ id: String(row._id), societyId: String(row.societyId), name: row.name, direction: row.direction, status: row.status });

async function loadGuard(id: string) {
  const row = await SecurityGuard.findById(objectId.parse(id)).lean();
  if (!row) throw notFound('Guard');
  return row;
}

export function securityRoutes() {
  return [
    define({ method: 'post', path: '/gates', tag: 'Security', summary: 'Create a gate', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER, SECURITY_SUPERVISOR',
      body: gateInput, status: 201, run: async ({ identity, body }) => {
        await requirePermission(identity.claims.sub, body.societyId, 'gates:manage');
        try {
          const row = await Gate.create({ ...body, status: 'ACTIVE' });
          await audit({ societyId: body.societyId, actorId: identity.claims.sub, action: 'gate.created', resourceType: 'Gate', resourceId: String(row._id) });
          return gateView(row);
        } catch (error) {
          if (isDuplicate(error)) throw conflict('GATE_EXISTS', 'A gate with this name already exists');
          throw error;
        }
      } }),
    define({ method: 'get', path: '/gates', tag: 'Security', summary: 'Gates of a society', roles: 'Society staff and guards', query: z.strictObject({ societyId: objectId }),
      run: async ({ identity, query }) => {
        await requirePermission(identity.claims.sub, query.societyId, 'security:dashboard');
        return { items: (await Gate.find({ societyId: query.societyId }).sort({ name: 1 }).lean()).map(gateView) };
      } }),
    define({ method: 'patch', path: '/gates/:id', tag: 'Security', summary: 'Edit or deactivate a gate', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER, SECURITY_SUPERVISOR',
      body: gateChanges, run: async ({ identity, params, body }) => {
        const row = await Gate.findById(objectId.parse(params.id)).lean();
        if (!row) throw notFound('Gate');
        await requirePermission(identity.claims.sub, String(row.societyId), 'gates:manage');
        try {
          const updated = (await Gate.findOneAndUpdate({ _id: row._id, societyId: row.societyId }, { $set: body }, { returnDocument: 'after', runValidators: true }).lean())!;
          if (body.status === 'INACTIVE') await GuardShift.updateMany({ gateId: row._id, status: 'SCHEDULED', endsAt: { $gt: new Date() } }, { $set: { status: 'CANCELLED' } });
          await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'gate.updated', resourceType: 'Gate', resourceId: String(row._id), changedFields: Object.keys(body) });
          return gateView(updated);
        } catch (error) {
          if (isDuplicate(error)) throw conflict('GATE_EXISTS', 'A gate with this name already exists');
          throw error;
        }
      } }),

    define({ method: 'post', path: '/guards', tag: 'Security', summary: 'Enrol a guard by mobile number. The guard signs in with their own OTP',
      roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER, SECURITY_SUPERVISOR', body: guardInput, status: 201, run: async ({ identity, body }) => {
        await requirePermission(identity.claims.sub, body.societyId, 'guards:manage');
        // Provisioning creates only an unverified account record; access still requires the guard's own OTP verification.
        await User.updateOne({ mobileNumber: body.mobileNumber }, { $setOnInsert: { mobileNumber: body.mobileNumber,
          countryCode: '+' + parsePhoneNumber(body.mobileNumber).countryCallingCode, fullName: body.fullName, profileCompleted: Boolean(body.fullName) } },
        { upsert: true, runValidators: true });
        const user = (await User.findOne({ mobileNumber: body.mobileNumber }).select('status').lean())!;
        if (String(user._id) === identity.claims.sub) throw forbidden('You cannot enrol yourself');
        if (user.status !== 'active') throw conflict('ACCOUNT_SUSPENDED', 'This account is suspended');
        if (await SecurityGuard.exists({ societyId: body.societyId, userId: user._id, status: 'ACTIVE' })) throw conflict('GUARD_EXISTS', 'This guard is already enrolled');
        const row = (await SecurityGuard.findOneAndUpdate({ societyId: body.societyId, userId: user._id }, { $set: { status: 'ACTIVE',
          ...(body.agencyName && { agencyName: body.agencyName }), ...(body.employeeCode && { employeeCode: body.employeeCode }) } },
        { upsert: true, returnDocument: 'after', runValidators: true }).lean())!;
        await audit({ societyId: body.societyId, actorId: identity.claims.sub, action: 'guard.enrolled', resourceType: 'SecurityGuard', resourceId: String(row._id) });
        return { id: String(row._id), userId: String(user._id), societyId: body.societyId, status: row.status };
      } }),
    define({ method: 'get', path: '/guards', tag: 'Security', summary: 'Guards of a society with their current shift', roles: 'Society security managers',
      query: z.strictObject({ societyId: objectId, status: z.enum(['ACTIVE', 'INACTIVE']).optional() }), run: async ({ identity, query }) => {
        await requirePermission(identity.claims.sub, query.societyId, 'guards:manage');
        const guards = await SecurityGuard.find({ societyId: query.societyId, ...(query.status && { status: query.status }) }).sort({ _id: -1 }).limit(200).lean();
        const now = new Date();
        const [users, shifts, gates] = await Promise.all([
          User.find({ _id: { $in: guards.map(row => row.userId) } }).select('fullName mobileNumber mobileVerifiedAt').lean(),
          GuardShift.find({ societyId: query.societyId, guardId: { $in: guards.map(row => row._id) }, status: 'SCHEDULED', endsAt: { $gt: now } }).sort({ startsAt: 1 }).lean(),
          Gate.find({ societyId: query.societyId }).select('name').lean(),
        ]);
        const userById = new Map(users.map(row => [String(row._id), row]));
        const gateName = new Map(gates.map(row => [String(row._id), row.name]));
        return { items: guards.map(row => {
          const user = userById.get(String(row.userId));
          const next = shifts.find(shift => String(shift.guardId) === String(row._id));
          return { id: String(row._id), userId: String(row.userId), fullName: user?.fullName ?? null, mobileNumber: user?.mobileNumber ?? null,
            verified: Boolean(user?.mobileVerifiedAt), status: row.status, agencyName: row.agencyName ?? null, employeeCode: row.employeeCode ?? null,
            shift: next ? { id: String(next._id), gateId: String(next.gateId), gate: gateName.get(String(next.gateId)) ?? null,
              startsAt: next.startsAt.toISOString(), endsAt: next.endsAt.toISOString(), onDuty: next.startsAt <= now } : null };
        }) };
      } }),
    define({ method: 'patch', path: '/guards/:id', tag: 'Security', summary: 'Deactivate, reactivate or edit a guard', roles: 'Society security managers', body: guardChanges,
      run: async ({ identity, params, body }) => {
        const row = await loadGuard(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'guards:manage');
        if (String(row.userId) === identity.claims.sub) throw forbidden('You cannot change your own enrolment');
        const updated = (await SecurityGuard.findOneAndUpdate({ _id: row._id, societyId: row.societyId }, { $set: body }, { returnDocument: 'after', runValidators: true }).lean())!;
        if (body.status === 'INACTIVE') await GuardShift.updateMany({ guardId: row._id, status: 'SCHEDULED', endsAt: { $gt: new Date() } }, { $set: { status: 'CANCELLED' } });
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'guard.updated', resourceType: 'SecurityGuard', resourceId: String(row._id), changedFields: Object.keys(body) });
        return { id: String(updated._id), status: updated.status, agencyName: updated.agencyName ?? null, employeeCode: updated.employeeCode ?? null };
      } }),
    define({ method: 'post', path: '/guards/:id/assign-gate', tag: 'Security', summary: 'Schedule a guard at a gate (up to 24 hours, no overlaps)',
      roles: 'Society security managers', body: shiftInput, status: 201, run: async ({ identity, params, body }) => {
        const guard = await loadGuard(params.id!);
        const societyId = String(guard.societyId);
        await requirePermission(identity.claims.sub, societyId, 'guards:manage');
        if (guard.status !== 'ACTIVE') throw conflict('GUARD_INACTIVE', 'Reactivate the guard first');
        if (!await Gate.exists({ _id: body.gateId, societyId, status: 'ACTIVE' })) throw notFound('Gate');
        const startsAt = new Date(body.startsAt), endsAt = new Date(body.endsAt);
        if (endsAt <= startsAt || endsAt.getTime() - startsAt.getTime() > DAY || endsAt <= new Date()) {
          throw conflict('INVALID_SHIFT', 'A shift must end in the future, after it starts, and last at most 24 hours');
        }
        if (await GuardShift.exists({ guardId: guard._id, status: 'SCHEDULED', startsAt: { $lt: endsAt }, endsAt: { $gt: startsAt } })) {
          throw conflict('SHIFT_OVERLAP', 'This guard already has a shift in that period');
        }
        // Shifts must reference an assignment that authorizes the gate. A guard without any assignment yet
        // (enrolled through this API) gets one for this gate, so existing clients keep working.
        let assignmentId = (await GuardAssignment.findOne({ guardId: guard._id, societyId, status: 'ACTIVE', authorizedGateIds: body.gateId,
          effectiveFrom: { $lte: startsAt }, $or: [{ effectiveUntil: null }, { effectiveUntil: { $exists: false } }, { effectiveUntil: { $gte: endsAt } }] }).select('_id').lean())?._id;
        if (!assignmentId) {
          if (await GuardAssignment.exists({ guardId: guard._id })) throw conflict('GATE_NOT_AUTHORIZED', 'This guard is not assigned to that gate for this period');
          const created = await GuardAssignment.create({ societyId, guardId: guard._id, userId: guard.userId, authorizedGateIds: [body.gateId], primaryGateId: body.gateId,
            assignmentType: 'PERMANENT', effectiveFrom: new Date(Math.min(startsAt.getTime(), Date.now())), status: 'ACTIVE', assignedBy: identity.claims.sub, source: 'LEGACY_API' });
          assignmentId = created._id;
        }
        const row = await GuardShift.create({ societyId, guardId: guard._id, gateId: body.gateId, startsAt, endsAt, name: body.name, status: 'SCHEDULED',
          assignmentId, shiftType: 'CUSTOM', createdBy: identity.claims.sub });
        await audit({ societyId, actorId: identity.claims.sub, action: 'guard.gate_assigned', resourceType: 'GuardShift', resourceId: String(row._id) });
        return { id: String(row._id), guardId: String(guard._id), gateId: body.gateId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), status: row.status };
      } }),

    define({ method: 'post', path: '/security/select-assignment', tag: 'Security', summary: 'Choose which current gate shift this session works on',
      roles: 'SECURITY_GUARD', body: z.strictObject({ shiftId: objectId }), run: async ({ identity, body }) => {
        const context = await guardContext(identity.claims.sub, identity.activeGuardShiftId);
        if (!context.assignments.length) throw guardUnavailable();
        return selectGuardAssignment(identity.claims, body.shiftId, context);
      } }),

    define({ method: 'get', path: '/security/dashboard', tag: 'Security', summary: 'Gate counters for today. Guards on shift omit societyId',
      roles: 'SECURITY_GUARD on shift, SECURITY_SUPERVISOR, society admins', query: scopeQuery, run: async ({ identity, query }) => {
        const scope = await securityScope(identity, query.societyId);
        const { start, end, now } = await dayBounds(scope.societyId);
        const base = { societyId: scope.societyId };
        const [pendingApprovals, readyForEntry, inside, enteredToday, expectedToday, pendingDeliveries] = await Promise.all([
          Visitor.countDocuments({ ...base, status: 'PENDING', approvalExpiresAt: { $gt: now } }),
          Visitor.countDocuments({ ...base, status: 'APPROVED', approvalExpiresAt: { $gt: now } }),
          Visitor.countDocuments({ ...base, status: 'CHECKED_IN' }),
          Visitor.countDocuments({ ...base, checkedInAt: { $gte: start, $lt: end } }),
          VisitorInvitation.countDocuments({ ...base, status: { $in: ['PENDING', 'ACCEPTED'] }, validFrom: { $lt: end }, expiresAt: { $gt: now } }),
          Delivery.countDocuments({ ...base, status: 'PENDING' }),
        ]);
        const guard = scope.gateId ? (await guardContext(identity.claims.sub, identity.activeGuardShiftId)).assignment ?? null : null;
        return { societyId: scope.societyId, assignment: guard, counts: { pendingApprovals, readyForEntry, inside, enteredToday, expectedToday, pendingDeliveries } };
      } }),
    define({ method: 'get', path: '/security/expected-visitors', tag: 'Security', summary: 'Pre-invited visitors valid today',
      roles: 'SECURITY_GUARD on shift, SECURITY_SUPERVISOR, society admins', query: scopeQuery, run: async ({ identity, query }) => {
        const scope = await securityScope(identity, query.societyId);
        const { end, now } = await dayBounds(scope.societyId);
        const rows = await VisitorInvitation.find({ societyId: scope.societyId, status: { $in: ['PENDING', 'ACCEPTED'] }, validFrom: { $lt: end }, expiresAt: { $gt: now } })
          .sort({ validFrom: 1 }).limit(200).lean();
        const labels = await flatLabels(rows.map(row => row.flatId));
        // Guests' numbers are masked at the gate; the pass or the flat confirms identity.
        return { items: rows.map(row => ({ ...invitationView(row, labels), guestMobile: row.guestMobile ? maskMobile(row.guestMobile) : null })) };
      } }),
    define({ method: 'get', path: '/security/pending-approvals', tag: 'Security', summary: 'Gate entries still waiting for a resident decision',
      roles: 'SECURITY_GUARD on shift, SECURITY_SUPERVISOR, society admins', query: scopeQuery, run: async ({ identity, query }) => {
        const scope = await securityScope(identity, query.societyId);
        const rows = await Visitor.find({ societyId: scope.societyId, status: 'PENDING', approvalExpiresAt: { $gt: new Date() } }).sort({ createdAt: 1 }).limit(200).lean();
        const labels = await flatLabels(rows.map(row => row.flatId));
        return { items: rows.map(row => visitorView(row, labels)) };
      } }),
    define({ method: 'get', path: '/security/entry-logs', tag: 'Security', summary: 'Entry and exit log, newest first',
      roles: 'SECURITY_GUARD on shift, SECURITY_SUPERVISOR, society admins', query: logQuery, run: async ({ identity, query }) => {
        const scope = await securityScope(identity, query.societyId);
        const authority = await authorityFor(identity.claims.sub, scope.societyId);
        if (!allows(authority, 'visitors:read')) throw forbidden();
        const filter: Record<string, unknown> = { societyId: scope.societyId, checkedInAt: { $exists: true,
          ...(query.from && { $gte: new Date(query.from) }), ...(query.to && { $lt: new Date(query.to) }) } };
        if (query.gateId) filter.$or = [{ checkInGateId: query.gateId }, { checkOutGateId: query.gateId }];
        if (query.inside) filter.status = query.inside === 'true' ? 'CHECKED_IN' : 'CHECKED_OUT';
        if (query.before) filter._id = { $lt: query.before };
        const rows = await Visitor.find(filter as never).sort({ _id: -1 }).limit(query.limit + 1).lean();
        const labels = await flatLabels(rows.map(row => row.flatId));
        return page(rows.map(row => visitorView(row, labels)), query.limit);
      } }),
  ];
}
