/**
 * Models for collections the Resident API shares with the Admin Portal (web/backend) and the Guard API
 * (guard-app/backend). Field names, enums and index specs match web/backend/src/setup/models.ts,
 * web/backend/src/access.ts and guard-app/backend/src/models/shared.ts.
 *
 * The Admin Portal imports backend/src/auth and backend/src/resident at build time, so these models must stay in
 * this module, which only the Resident API imports. Registering the same model name twice in one process throws.
 */
import { model, Schema } from 'mongoose';
import { settingsSchemaFields } from '../society-settings/config.js';

const oid = Schema.Types.ObjectId;
const opts = { timestamps: true, strict: 'throw' } as const;
const societyId = { type: oid, ref: 'Society', required: true };
const status = { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true };

/** Society administration roles held by a user (owned by the Admin Portal; read and written here for mobile admins). */
export const adminGrantRoles = ['SUPER_ADMIN', 'SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'ACCOUNTANT',
  'SECURITY_SUPERVISOR', 'MAINTENANCE_MANAGER', 'MAINTENANCE_STAFF'] as const;
export const AdminGrant = model('AdminGrant', new Schema({
  userId: { type: oid, required: true, ref: 'User' }, societyId,
  role: { type: String, enum: adminGrantRoles, required: true },
  assignedBy: { type: oid, ref: 'User' }, designation: String, approvedAt: Date, revokedAt: Date,
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REVOKED'], default: 'APPROVED', required: true },
}, opts).index({ userId: 1, societyId: 1 }, { unique: true }));

export const settingDefaults = {
  visitorApprovalRequired: true, deliveryApprovalRequired: true, qrVisitorPassEnabled: true,
  residentRegistrationEnabled: true, maintenanceEnabled: true, amenitiesEnabled: true,
  billingEnabled: true, parkingEnabled: true, dailyHelpEnabled: true, notificationsEnabled: true,
} as const;
export const SocietySettings = model('SocietySettings', new Schema({
  societyId, ...Object.fromEntries(Object.entries(settingDefaults).map(([key, value]) => [key, { type: Boolean, default: value }])),
  defaultLanguage: { type: String, default: 'en' }, timezone: { type: String, default: 'Asia/Kolkata' },
  ...settingsSchemaFields(oid),
}, opts).index({ societyId: 1 }, { unique: true }));

export const Floor = model('Floor', new Schema({
  societyId, blockId: { type: oid, ref: 'Block', required: true },
  floorNumber: { type: Number, required: true, validate: Number.isInteger }, label: String, status,
}, opts).index({ societyId: 1, blockId: 1, floorNumber: 1 }, { unique: true }));

export const Gate = model('Gate', new Schema({
  societyId, name: { type: String, required: true, trim: true },
  direction: { type: String, enum: ['ENTRY', 'EXIT', 'BOTH'], required: true }, status,
}, opts).index({ societyId: 1, name: 1 }, { unique: true }));

export const SecurityGuard = model('SecurityGuard', new Schema({
  societyId, userId: { type: oid, ref: 'User', required: true },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], required: true },
  agencyName: String, supervisorUserId: { type: oid, ref: 'User' }, employeeCode: String, photo: String,
}, opts).index({ societyId: 1, userId: 1 }, { unique: true }).index({ societyId: 1, status: 1 }));

/** A scheduled guard shift at a gate. A current SCHEDULED shift is the guard's gate assignment (Guard API contract). */
export const GuardShift = model('GuardShift', new Schema({
  societyId, guardId: { type: oid, ref: 'SecurityGuard', required: true }, gateId: { type: oid, ref: 'Gate', required: true },
  startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true },
  status: { type: String, enum: ['SCHEDULED', 'CANCELLED', 'COMPLETED'], default: 'SCHEDULED', required: true },
  name: String,
  // Added with independent guard assignments (all optional; older shifts stay valid).
  assignmentId: { type: oid, ref: 'GuardAssignment' },
  shiftType: { type: String, enum: ['MORNING', 'AFTERNOON', 'NIGHT', 'CUSTOM', 'OVERNIGHT'] },
  replacementForGuardId: { type: oid, ref: 'SecurityGuard' }, replacesShiftId: { type: oid, ref: 'GuardShift' }, scheduleId: oid,
  createdBy: { type: oid, ref: 'User' }, cancelledAt: Date, cancelledBy: { type: oid, ref: 'User' }, cancelReason: String,
}, opts).index({ societyId: 1, guardId: 1, startsAt: -1 }).index({ societyId: 1, gateId: 1, endsAt: 1 }));

/** Where a guard may work, independent of when (GuardShift). See guard-app/backend/src/models/shared.ts. */
export const GuardAssignment = model('GuardAssignment', new Schema({
  societyId, guardId: { type: oid, ref: 'SecurityGuard', required: true }, userId: { type: oid, ref: 'User' },
  authorizedGateIds: { type: [{ type: oid, ref: 'Gate' }], required: true }, primaryGateId: { type: oid, ref: 'Gate' },
  assignmentType: { type: String, enum: ['PERMANENT', 'TEMPORARY', 'REPLACEMENT'], required: true, default: 'PERMANENT' },
  effectiveFrom: { type: Date, required: true }, effectiveUntil: Date,
  status: { type: String, enum: ['ACTIVE', 'SUSPENDED', 'ENDED'], required: true, default: 'ACTIVE' },
  assignedBy: { type: oid, ref: 'User' }, replacesGuardId: { type: oid, ref: 'SecurityGuard' },
  source: { type: String, enum: ['ADMIN', 'MIGRATION', 'LEGACY_API'], default: 'ADMIN' }, notes: String,
}, opts).index({ guardId: 1, status: 1, effectiveFrom: 1 }).index({ societyId: 1, status: 1 }));

export const AuditLog = model('AuditLog', new Schema({
  societyId: { type: oid, ref: 'Society' }, actorId: { type: oid, ref: 'User', required: true },
  action: { type: String, required: true, trim: true }, actorRole: String, resourceType: String, resourceId: { type: oid },
  changedFields: { type: [String], default: undefined },
}, opts).index({ societyId: 1, createdAt: -1 }));

/** Platform-level role definitions. A stored document overrides the catalog defaults for that role. */
export const Role = model('Role', new Schema({
  code: { type: String, required: true, unique: true },
  permissions: { type: [new Schema({ code: { type: String, required: true }, scope: { type: String, enum: ['OWN', 'FLAT', 'SOCIETY', 'PLATFORM'], required: true } }, { _id: false, strict: 'throw' })], default: [] },
  updatedBy: { type: oid, ref: 'User' },
}, opts));

/** Avatar images: small, validated, served only to authenticated callers. */
export const Avatar = model('Avatar', new Schema({
  userId: { type: oid, ref: 'User', required: true, unique: true },
  mime: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
  bytes: { type: Number, required: true }, content: { type: Buffer, required: true, select: false },
}, opts));

/** A resident's invitation for a guest. Statuses match the Guard API: PENDING (invited), ACCEPTED (used), REVOKED, EXPIRED. */
export const VisitorInvitation = model('VisitorInvitation', new Schema({
  societyId, flatId: { type: oid, ref: 'Flat', required: true }, invitedBy: { type: oid, ref: 'User', required: true },
  validFrom: { type: Date, required: true }, expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'], default: 'PENDING', required: true },
  guestName: String, guestCount: Number, purpose: String, category: String, vehicleNumber: String,
  guestMobile: String, visitorType: { type: String, enum: ['ONE_TIME', 'FREQUENT', 'PRE_APPROVED', 'SERVICE_PROVIDER'] },
  maxUses: Number, revokedAt: Date, revokedBy: { type: oid, ref: 'User' },
  company: String, instructions: String, expectedArrivalAt: Date, expectedDepartureAt: Date, expiryNotifiedAt: Date,
}, opts).index({ societyId: 1, flatId: 1, createdAt: -1 }).index({ societyId: 1, status: 1, validFrom: 1 }));

/**
 * A QR gate pass. The QR carries only a random token; the database keeps sha256(token) for lookup (Guard API contract)
 * and an AES-GCM copy so the inviting flat can display the same QR again. No personal data is in the token.
 */
export const VisitorPass = model('VisitorPass', new Schema({
  societyId, invitationId: { type: oid, ref: 'VisitorInvitation', required: true },
  tokenDigest: { type: String, required: true, select: false }, tokenCipher: { type: String, select: false },
  expiresAt: { type: Date, required: true }, consumedAt: Date, revokedAt: Date,
  maxUses: Number, useCount: Number, lastUsedAt: Date, issuedBy: { type: oid, ref: 'User' },
  // Guard API: who validated the QR last (a check-in by invitation id needs a fresh validation).
  validatedBy: { type: oid, ref: 'User' }, validatedGateId: { type: oid, ref: 'Gate' }, validatedAt: Date,
}, opts).index({ tokenDigest: 1 }, { unique: true }).index({ societyId: 1, invitationId: 1 }));

/**
 * Optional guest face photo for an invitation, taken by the inviting resident so the gate can recognise the guest.
 * Private: visible to the inviting flat and to guards checking that pass. No face recognition is done. Deleted when the
 * invitation is cancelled, and automatically (TTL) 7 days after the invitation ends.
 */
export const VisitorInvitationPhoto = model('VisitorInvitationPhoto', new Schema({
  societyId, invitationId: { type: oid, ref: 'VisitorInvitation', required: true, unique: true },
  mime: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
  bytes: { type: Number, required: true }, content: { type: Buffer, required: true, select: false },
  uploadedBy: { type: oid, ref: 'User', required: true }, deleteAfter: { type: Date, required: true },
}, opts).index({ deleteAfter: 1 }, { expireAfterSeconds: 0 }));

export const platformModels = [AdminGrant, SocietySettings, Floor, Gate, SecurityGuard, GuardShift, GuardAssignment, AuditLog, Role, Avatar, VisitorInvitation, VisitorPass, VisitorInvitationPhoto];

export async function audit(entry: { societyId?: string | null; actorId: string; action: string; actorRole?: string;
  resourceType?: string; resourceId?: string; changedFields?: string[] }) {
  await AuditLog.create({ ...entry, societyId: entry.societyId ?? undefined });
}
