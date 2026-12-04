import { GuardPreference } from '../models/guard';
import { Gate, SecurityGuard, Society, User } from '../models/shared';
import { guardRepository } from '../repositories/guard.repository';
import { errors } from '../utils/http';
import type { Assignment, AssignmentService } from './assignment.service';
import { audit } from './audit.service';
import type { Identity } from './auth.service';
import { displayName } from './pass.service';
import type { VisitorService } from './visitor.service';

export class ProfileService {
  constructor(private assignments: AssignmentService, private visitors: VisitorService) {}

  async preferences(userId: string) {
    const row = await GuardPreference.findOneAndUpdate({ userId }, { $setOnInsert: { userId } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).lean();
    return { language: row!.language, theme: row!.theme, notifications: row!.notifications, sound: row!.sound, vibration: row!.vibration };
  }

  async profile(identity: Identity, assignment?: Assignment | null) {
    const { guards, societies } = await guardRepository.activeGuardRecords(identity.userId);
    if (!guards.length) throw errors.guardNotAuthorized();
    const guard = guards.find(row => String(row._id) === assignment?.guardId) ?? guards[0]!;
    const society = societies.find(row => row._id.equals(guard.societyId));
    const [supervisor, preferences, user] = await Promise.all([
      guard.supervisorUserId ? User.findById(guard.supervisorUserId).select('fullName').lean() : null,
      this.preferences(identity.userId),
      User.findById(identity.userId).select('fullName mobileNumber avatar status').lean(),
    ]);
    return {
      guardId: String(guard._id), userId: identity.userId, fullName: user?.fullName ?? null, mobileNumber: user?.mobileNumber ?? null,
      profilePhoto: user?.avatar ?? guard.photo ?? null, employeeCode: guard.employeeCode ?? null, securityAgency: guard.agencyName ?? null,
      assignedSociety: society ? { id: String(society._id), name: society.name } : null,
      assignedGate: assignment ? { id: assignment.gateId, name: assignment.gateName } : null,
      assignedShift: assignment ? { id: assignment.shiftId, name: assignment.shiftName, startsAt: assignment.startsAt, endsAt: assignment.endsAt } : null,
      supervisor: supervisor ? { id: String(supervisor._id), name: displayName(supervisor.fullName) } : null,
      accountStatus: user?.status === 'active' && guard.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
      languagePreference: preferences.language, roles: ['SECURITY_GUARD'],
    };
  }

  /** Only name and photo are self-editable. Roles, permissions and assignments are admin-managed. */
  async update(identity: Identity, assignment: Assignment | null | undefined, changes: { fullName?: string; profilePhotoKey?: string | null }) {
    if (changes.profilePhotoKey) {
      const societies = (await guardRepository.activeGuardRecords(identity.userId)).guards.map(row => String(row.societyId));
      const owned = await Promise.any(societies.map(id => this.visitors.verifyUpload(id, changes.profilePhotoKey!, ['profile-photo']))).then(() => true, () => false);
      if (!owned) throw errors.invalid('INVALID_UPLOAD', 'Profile photo upload not found');
    }
    const set: Record<string, unknown> = { ...(changes.fullName ? { fullName: changes.fullName, profileCompleted: true } : {}),
      ...(changes.profilePhotoKey ? { avatar: changes.profilePhotoKey } : {}) };
    const unset = changes.profilePhotoKey === null ? { avatar: 1 } : undefined;
    const updated = await User.updateOne({ _id: identity.userId, status: 'active', authVersion: identity.claims.v }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(unset ? { $unset: unset } : {}) });
    if (!updated.matchedCount) throw errors.unauthorized();
    await audit({ actorId: identity.userId, societyId: assignment?.societyId, action: 'guard.profile.updated', resourceType: 'user', resourceId: identity.userId, changedFields: Object.keys(changes) });
    return this.profile(identity, assignment);
  }

  async updateSettings(userId: string, changes: Record<string, unknown>) {
    const set: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(changes)) {
      if (key === 'notifications' && value && typeof value === 'object') for (const [inner, flag] of Object.entries(value)) set['notifications.' + inner] = flag;
      else set[key] = value;
    }
    await GuardPreference.updateOne({ userId }, { $set: set, $setOnInsert: { userId } }, { upsert: true, runValidators: true });
    return this.preferences(userId);
  }

  async societies(userId: string) {
    const { guards, societies } = await guardRepository.activeGuardRecords(userId);
    const { assignments } = await this.assignments.current(userId);
    return societies.map(society => ({ id: String(society._id), name: society.name, timezone: society.timezone ?? 'Asia/Kolkata',
      guardId: String(guards.find(row => row.societyId.equals(society._id))?._id ?? ''),
      activeAssignments: assignments.filter(row => row.societyId === String(society._id)).length }));
  }

  /** Gates in an authorized society where the guard has a shift in the coming two weeks. */
  async gates(userId: string, societyId: string) {
    const { guards } = await guardRepository.activeGuardRecords(userId);
    const guard = guards.find(row => String(row.societyId) === societyId);
    if (!guard || !await Society.exists({ _id: societyId, status: 'ACTIVE' })) throw errors.notFound('Society');
    const now = new Date();
    const shifts = await guardRepository.shiftsFor([guard], { endsAt: { $gt: new Date(now.getTime() - 86_400_000) }, startsAt: { $lt: new Date(now.getTime() + 14 * 86_400_000) }, status: 'SCHEDULED' });
    const { assignments } = await this.assignments.current(userId);
    const gates = await Gate.find({ _id: { $in: shifts.map(row => row.gateId) }, societyId, status: 'ACTIVE' }).sort({ name: 1 }).lean();
    return gates.map(gate => ({ id: String(gate._id), name: gate.name, direction: gate.direction,
      currentAssignment: assignments.find(row => row.gateId === String(gate._id)) ?? null,
      upcomingShifts: shifts.filter(row => row.gateId.equals(gate._id)).length }));
  }

  async assertGuardInSociety(userId: string, societyId: string) {
    if (!await SecurityGuard.exists({ userId, societyId, status: 'ACTIVE' })) throw errors.notFound('Society');
  }
}
