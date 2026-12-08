/**
 * Models bound to collections OWNED BY OTHER MyEgate services (Resident API in
 * /backend and Admin Portal API in /web/backend). They are declared here as
 * compatible supersets so the guard API reads and writes the single shared
 * source of truth instead of duplicating Resident, Society, Flat, Visitor or
 * Approval records. Field names, enums and collection names must stay in step
 * with those services. Guard-only additions are optional fields.
 *
 * autoIndex is disabled: indexes on these collections are owned by their
 * services. Additive guard indexes are created explicitly in config/database.ts.
 */
import { model, Schema, type InferSchemaType } from 'mongoose';
import { DELIVERY_CATEGORIES, INCIDENT_PRIORITIES, PRE_CHECKOUT_STATUS, VISITOR_STATUS } from '../constants';
import { LOGIN_METHODS } from '../credentials/core';

const oid = Schema.Types.ObjectId;
const ref = (name: string, required = false) => ({ type: oid, ref: name, required });
const options = (collection: string) => ({ collection, timestamps: true, strict: 'throw', autoIndex: false, autoCreate: false } as const);
export const SHIFT_TYPES = ['MORNING', 'AFTERNOON', 'NIGHT', 'CUSTOM', 'OVERNIGHT'] as const;
export const ASSIGNMENT_TYPES = ['PERMANENT', 'TEMPORARY', 'REPLACEMENT'] as const;
const activeStatus = { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true };

export const User = model('User', new Schema({
  mobileNumber: { type: String, required: true, match: /^\+[1-9]\d{1,14}$/ },
  fullName: { type: String, trim: true, maxlength: 100 },
  countryCode: { type: String, required: true },
  mobileVerifiedAt: Date, email: String, avatar: String,
  platformRoles: { type: [String], default: [] },
  profileCompleted: { type: Boolean, required: true, default: false },
  lastLoginAt: Date,
  authVersion: { type: Number, required: true, default: 0 },
  status: { type: String, enum: ['active', 'suspended'], required: true, default: 'active' },
  // Credential sign-in (owned by the Resident API: backend/src/auth/models.ts). No defaults, as there.
  username: { type: String, trim: true, maxlength: 30 },
  normalizedUsername: { type: String, lowercase: true, trim: true },
  passwordHash: { type: String, select: false },
  passwordConfigured: Boolean,
  passwordChangedAt: Date,
  enabledLoginMethods: { type: [{ type: String, enum: LOGIN_METHODS }], default: undefined },
  failedLoginAttempts: { type: Number, min: 0 },
  lockedUntil: Date,
  credentialSetupRequired: Boolean,
}, options('users')));

/** Shared refresh-token store. Guard sessions use channel "guard". */
export const Session = model('Session', new Schema({
  userId: ref('User', true),
  authVersion: { type: Number, required: true },
  channel: { type: String, enum: ['mobile', 'web-admin', 'guard'], default: 'mobile' },
  refreshHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  device: { type: new Schema({
    deviceId: { type: String, required: true },
    platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
    appVersion: { type: String, required: true },
  }, { _id: false, strict: 'throw' }), required: true },
  adminActiveSocietyId: ref('Society'),
  activeGuardShiftId: ref('GuardShift'),
  activeMembershipId: ref('SocietyMembership'),
  authMethod: { type: String, enum: ['OTP', 'PASSWORD', 'MPIN', 'ACTIVATION', 'RECOVERY'] },
  authenticatedAt: Date,
  revokedAt: Date,
}, options('sessions')));

export const Society = model('Society', new Schema({
  name: { type: String, required: true, trim: true },
  societyCode: { type: String, required: true, uppercase: true },
  city: String, state: String, country: { type: String, default: 'IN' }, logo: String,
  moduleConfig: Schema.Types.Mixed,
  timezone: { type: String, default: 'Asia/Kolkata' },
  status: { type: String, enum: ['DRAFT', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED'], default: 'ACTIVE', required: true },
}, { ...options('societies'), strict: false }));

export const SocietySettings = model('SocietySettings', new Schema({
  societyId: ref('Society', true),
  visitorApprovalRequired: Boolean, deliveryApprovalRequired: Boolean, qrVisitorPassEnabled: Boolean,
  dailyHelpEnabled: Boolean, parkingEnabled: Boolean, notificationsEnabled: Boolean,
  defaultLanguage: String, timezone: String,
  /** Gate operations need an attendance check-in (written by the Admin Portal guard management). */
  guardAttendanceRequired: Boolean,
}, { ...options('societysettings'), strict: false }));

export const Block = model('Block', new Schema({
  societyId: ref('Society', true), blockName: { type: String, required: true }, blockCode: { type: String, required: true, uppercase: true },
  totalFloors: { type: Number, required: true, min: 0 }, status: activeStatus,
}, options('blocks')));

export const Floor = model('Floor', new Schema({
  societyId: ref('Society', true), blockId: ref('Block', true), floorNumber: { type: Number, required: true }, label: String, status: activeStatus,
}, options('floors')));

export const Wing = model('Wing', new Schema({
  societyId: ref('Society', true), blockId: ref('Block', true), code: { type: String, required: true }, name: { type: String, required: true },
  status: activeStatus,
}, options('wings')));

export const WingFloorPlacement = model('WingFloorPlacement', new Schema({
  societyId: ref('Society', true), wingId: ref('Wing', true), floorId: ref('Floor', true),
}, options('wingfloorplacements')));

export const Flat = model('Flat', new Schema({
  societyId: ref('Society', true), blockId: ref('Block', true),
  flatNumber: { type: String, required: true, trim: true, uppercase: true },
  floorNumber: { type: Number, required: true }, flatType: String, status: activeStatus,
}, options('flats')));

export const SocietyMembership = model('SocietyMembership', new Schema({
  userId: ref('User', true), societyId: ref('Society', true), flatId: ref('Flat', true),
  residentType: { type: String, enum: ['OWNER', 'TENANT', 'FAMILY_MEMBER'], required: true },
  role: { type: String, required: true },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE'], default: 'PENDING', required: true },
  approvedBy: ref('User'), approvedAt: Date, moveInDate: Date, moveOutDate: Date,
}, options('societymemberships')));

/** Role overrides written by the platform (backend/src/access). The gate reads them to know which residents may approve visitors. */
export const RoleOverride = model('RoleOverride', new Schema({ code: String, permissions: [new Schema({ code: String, scope: String }, { _id: false })] }, { ...options('roles'), strict: false }));

/** Shared in-app notification inbox (resident and guard users). */
export const Notification = model('Notification', new Schema({
  userId: ref('User', true), societyId: ref('Society', true),
  title: { type: String, required: true }, message: { type: String, required: true }, type: { type: String, required: true },
  isRead: { type: Boolean, default: false, required: true }, readAt: Date,
  data: { type: new Schema({ resourceType: String, resourceId: String, app: String }, { _id: false, strict: 'throw' }), default: undefined },
}, options('notifications')));

/**
 * The shared visitor record. `status` is the canonical state that the Resident
 * API approves/rejects; approval and visit statuses are derived from it.
 */
export const Visitor = model('Visitor', new Schema({
  societyId: ref('Society', true), flatId: ref('Flat', true),
  status: { type: String, enum: VISITOR_STATUS, required: true },
  fullName: String, purpose: String, expectedAt: Date, category: String, vehicleNumber: String,
  gateId: ref('Gate'), guardId: ref('SecurityGuard'),
  approvalExpiresAt: Date, decisionBy: ref('User'), decidedAt: Date, lastGateActorId: ref('User'),
  checkedInAt: Date, checkedOutAt: Date,
  // Guard-side additions (optional; ignored by the Resident API)
  mobileNumber: String, visitorCount: Number, vehicleType: String, photoKey: String, notes: String,
  company: String, deliveryCategory: { type: String, enum: DELIVERY_CATEGORIES }, serviceType: String,
  source: { type: String, enum: ['GATE', 'PASS', 'SYNC'] },
  passId: ref('VisitorPass'), invitationId: ref('VisitorInvitation'),
  createdBy: ref('User'), approvalRequestedAt: Date, approvalRequestCount: Number,
  cancelledAt: Date, cancelReason: String, rejectionReason: String, checkInGateId: ref('Gate'), checkOutGateId: ref('Gate'),
  guardDecisionNotifiedAt: Date,
  // Escalation and expiry bookkeeping (status is never changed by either).
  escalatedAt: Date, escalationCount: Number, expiryNotifiedAt: Date,
  // Shared with the Resident API (backend/src/resident/models.ts): pass policy, who recorded entry and exit, and the pre check-out.
  visitorType: String, checkedInBy: ref('User'), checkedOutBy: ref('User'), checkInNote: String, checkOutNote: String,
  expectedDepartureAt: Date, preCheckoutStatus: { type: String, enum: PRE_CHECKOUT_STATUS }, preCheckoutNote: String,
  preCheckoutRequestedAt: Date, preCheckoutRequestedBy: ref('User'), preCheckoutConfirmedAt: Date, preCheckoutConfirmedBy: ref('User'),
}, options('visitors')));

/** Parcels left at the gate. Status PENDING feeds the resident dashboard. */
export const Parcel = model('Parcel', new Schema({
  societyId: ref('Society', true), flatId: ref('Flat', true),
  status: { type: String, enum: ['PENDING', 'COLLECTED', 'RETURNED'], required: true },
  carrier: String,
  gateId: ref('Gate'), guardId: ref('SecurityGuard'), receivedBy: ref('User'), deliveryCategory: { type: String, enum: DELIVERY_CATEGORIES },
  description: String, packageCount: Number, trackingRef: String, photoKey: String, notes: String,
  deliveryVisitorId: ref('Visitor'), collectedAt: Date, collectedByName: String, collectionHandledBy: ref('User'),
}, options('deliveries')));

export const Vehicle = model('Vehicle', new Schema({
  societyId: ref('Society', true), flatId: ref('Flat', true),
  registrationNumber: { type: String, required: true, uppercase: true, trim: true }, status: activeStatus,
  /** Society decision; absent on older records, which count as approved. Written by the Resident and Admin APIs (backend/src/vehicles). */
  approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'BLOCKED'] }, deletedAt: Date,
  vehicleType: String, isElectric: Boolean, brand: String, model: String, colour: String,
}, { ...options('vehicles'), strict: false }));

/* Vehicle and parking records owned by the Resident and Admin APIs; the gate only reads them, except for violations it reports. */
export const ParkingSlot = model('ParkingSlot', new Schema({ societyId: ref('Society', true), name: String, location: String }, { ...options('parkingslots'), strict: false }));
export const ParkingAssignment = model('ParkingAssignment', new Schema({ societyId: ref('Society', true), slotId: ref('ParkingSlot', true), vehicleId: ref('Vehicle', true), status: String },
  { ...options('vehicleparkingassignments'), strict: false }));
export const VehicleTag = model('VehicleTag', new Schema({ societyId: ref('Society', true), vehicleId: ref('Vehicle', true), type: { type: String, enum: ['QR', 'RFID'], required: true },
  code: { type: String, required: true }, status: { type: String, required: true } }, { ...options('vehicletags'), strict: false }));
export const VehiclePolicy = model('VehiclePolicy', new Schema({ societyId: ref('Society', true), guardOverrideAllowed: Boolean }, { ...options('vehiclepolicies'), strict: false }));
export const ParkingViolation = model('ParkingViolation', new Schema({
  societyId: ref('Society', true), vehicleNumber: String, vehicleId: ref('Vehicle'), location: { type: String, required: true }, description: { type: String, required: true },
  reportedBy: ref('User', true), reporterType: { type: String, required: true }, gateId: ref('Gate'), status: { type: String, required: true },
  history: { type: [new Schema({ action: String, at: Date, by: ref('User'), reason: String }, { _id: false })], default: [] }, clientRequestId: String,
}, { ...options('parkingviolations'), strict: false }));
/* Events and RSVPs owned by the Resident and Admin APIs; the gate only adds check-ins. */
export const CommunityEvent = model('CommunityEvent', new Schema({ societyId: ref('Society', true), title: String, venue: String, startsAt: Date, endsAt: Date, status: String, singleEntry: Boolean }, { ...options('communityevents'), strict: false }));
export const EventRsvp = model('EventRsvp', new Schema({ societyId: ref('Society', true), eventId: ref('CommunityEvent', true), flatId: ref('Flat', true), token: String, status: String, tokenStatus: String, total: Number, checkedIn: Number,
  checkIns: { type: [new Schema({ at: Date, by: ref('User'), gateId: ref('Gate'), persons: Number, requestId: String }, { _id: false })], default: [] } }, { ...options('eventrsvps'), strict: false }));
export const ResidentMedia = model('ResidentMedia', new Schema({ societyId: ref('Society', true), kind: String, ownerId: { type: oid, required: true }, mime: String, bytes: Number, content: Buffer,
  uploadedBy: ref('User', true) }, options('residentmedia')));

export const SecurityGuard = model('SecurityGuard', new Schema({
  societyId: ref('Society', true), userId: ref('User', true),
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], required: true },
  agencyName: String, supervisorUserId: ref('User'), employeeCode: String, photo: String,
}, options('securityguards')));

export const Gate = model('Gate', new Schema({
  societyId: ref('Society', true), name: { type: String, required: true, trim: true },
  direction: { type: String, enum: ['ENTRY', 'EXIT', 'BOTH'], required: true }, status: activeStatus,
  /** Optional; inferred from the name when absent (see society.service gateType). */
  gateType: String,
}, options('gates')));

/** Admin-scheduled guard shifts. A current SCHEDULED shift is the gate assignment. */
export const GuardShift = model('GuardShift', new Schema({
  societyId: ref('Society', true), guardId: ref('SecurityGuard', true), gateId: ref('Gate', true),
  startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true },
  status: { type: String, enum: ['SCHEDULED', 'CANCELLED', 'COMPLETED'], default: 'SCHEDULED', required: true },
  name: String,
  /** Optional (added with independent assignments). Legacy shifts without these fields stay valid; see AssignmentService. */
  assignmentId: ref('GuardAssignment'),
  shiftType: { type: String, enum: SHIFT_TYPES },
  replacementForGuardId: ref('SecurityGuard'), replacesShiftId: ref('GuardShift'), scheduleId: oid,
  createdBy: ref('User'), cancelledAt: Date, cancelledBy: ref('User'), cancelReason: String,
}, options('guardshifts')));

/**
 * Who may work where, independent of when (shifts). Written by the Society Admin (Admin Portal);
 * the Guard API reads it. A guard signs in only with an ACTIVE assignment that is in effect now and
 * authorizes at least one ACTIVE gate of the same society.
 */
export const GuardAssignment = model('GuardAssignment', new Schema({
  societyId: ref('Society', true), guardId: ref('SecurityGuard', true), userId: ref('User'),
  authorizedGateIds: { type: [{ type: oid, ref: 'Gate' }], required: true },
  primaryGateId: ref('Gate'),
  assignmentType: { type: String, enum: ASSIGNMENT_TYPES, required: true, default: 'PERMANENT' },
  effectiveFrom: { type: Date, required: true }, effectiveUntil: Date,
  status: { type: String, enum: ['ACTIVE', 'SUSPENDED', 'ENDED'], required: true, default: 'ACTIVE' },
  assignedBy: ref('User'),
  /** For TEMPORARY/REPLACEMENT assignments: the guard being covered. */
  replacesGuardId: ref('SecurityGuard'),
  /** MIGRATION when created by scripts/migrate-guard-assignments from existing shifts. */
  source: { type: String, enum: ['ADMIN', 'MIGRATION', 'LEGACY_API'], default: 'ADMIN' },
  notes: String,
}, options('guardassignments')));

const breakSchema = new Schema({ startedAt: { type: Date, required: true }, endedAt: Date }, { _id: false, strict: 'throw' });
export const GuardAttendance = model('GuardAttendance', new Schema({
  societyId: ref('Society', true), shiftId: ref('GuardShift', true), guardId: ref('SecurityGuard', true),
  inAt: { type: Date, required: true }, outAt: Date,
  gateId: ref('Gate'), userId: ref('User'),
  state: { type: String, enum: ['ON_DUTY', 'ON_BREAK', 'COMPLETED'] },
  /** Set while the attendance is open; unset on close. Backs a unique partial index. */
  open: Boolean,
  breaks: { type: [breakSchema], default: undefined },
}, options('guardattendances')));

export const DomesticStaff = model('DomesticStaff', new Schema({
  societyId: ref('Society', true), name: { type: String, required: true, trim: true }, category: { type: String, required: true },
  status: activeStatus,
  flatIds: { type: [{ type: oid, ref: 'Flat' }], default: undefined }, mobileNumber: String, photo: String,
  // Written by the Resident and Admin APIs (backend/src/daily-help/models.ts); read-only here.
  flatId: ref('Flat'), helperType: String, otherWorkType: String, approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] },
  workingDays: { type: [String], default: undefined }, preferredArrivalTime: String, preferredDepartureTime: String,
  qrKey: { type: String, select: false }, qrExpiresAt: Date,
}, options('domesticstaff')));

export const StaffAttendance = model('StaffAttendance', new Schema({
  societyId: ref('Society', true), staffId: ref('DomesticStaff', true), gateId: ref('Gate'),
  inAt: { type: Date, required: true }, outAt: Date,
  guardId: ref('SecurityGuard'), checkedInBy: ref('User'), checkedOutBy: ref('User'), checkOutGateId: ref('Gate'),
  open: Boolean, clientRequestId: String,
  /** Every registration of the same person at check-in, and their flats; personKey backs "one open visit per person". */
  flatId: ref('Flat'), flatIds: { type: [oid], default: undefined }, linkedStaffIds: { type: [oid], default: undefined }, personKey: String,
  entryMethod: { type: String, enum: ['QR', 'MANUAL'] }, exitMethod: { type: String, enum: ['QR', 'MANUAL'] }, exitRequestId: String,
}, options('staffattendances')));

export const VisitorInvitation = model('VisitorInvitation', new Schema({
  societyId: ref('Society', true), identityId: ref('VisitorIdentity'), flatId: ref('Flat', true), invitedBy: ref('User', true),
  validFrom: { type: Date, required: true }, expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'], default: 'PENDING', required: true },
  guestName: String, guestCount: Number, purpose: String, category: String, vehicleNumber: String,
  guestMobile: String, visitorType: String, maxUses: Number, revokedAt: Date, revokedBy: ref('User'),
  company: String, instructions: String, expectedArrivalAt: Date, expectedDepartureAt: Date, expiryNotifiedAt: Date,
}, options('visitorinvitations')));

export const VisitorPass = model('VisitorPass', new Schema({
  societyId: ref('Society', true), invitationId: ref('VisitorInvitation', true),
  tokenDigest: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true }, consumedAt: Date, revokedAt: Date,
  maxUses: Number, useCount: Number, lastUsedAt: Date, issuedBy: ref('User'),
  validatedBy: ref('User'), validatedGateId: ref('Gate'), validatedAt: Date,
}, options('visitorpasses')));

/** Guest photo added by the resident. Written and expired by the Resident API; read-only here. */
export const VisitorInvitationPhoto = model('VisitorInvitationPhoto', new Schema({
  societyId: ref('Society', true), invitationId: ref('VisitorInvitation', true), mime: String, bytes: Number, content: { type: Buffer, select: false },
  uploadedBy: ref('User'), deleteAfter: Date,
}, options('visitorinvitationphotos')));

const commentSchema = new Schema({
  authorId: ref('User', true), authorRole: String, body: { type: String, required: true, maxlength: 2000 }, createdAt: { type: Date, required: true },
}, { _id: true, strict: 'throw' });
export const SecurityIncident = model('SecurityIncident', new Schema({
  societyId: ref('Society', true), reportedBy: ref('User', true), gateId: ref('Gate'),
  title: { type: String, required: true, trim: true, maxlength: 160 }, incidentAt: { type: Date, required: true },
  severity: { type: String, enum: INCIDENT_PRIORITIES, required: true }, status: { type: String, enum: ['OPEN', 'RESOLVED'], default: 'OPEN', required: true },
  details: { type: String, maxlength: 4000 },
  category: String, location: String, guardId: ref('SecurityGuard'), attachmentKeys: { type: [String], default: undefined },
  comments: { type: [commentSchema], default: undefined }, clientRequestId: String,
}, options('securityincidents')));

export const AdminGrant = model('AdminGrant', new Schema({
  userId: ref('User', true), societyId: ref('Society', true), role: { type: String, required: true },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REVOKED'], default: 'APPROVED', required: true }, revokedAt: Date,
}, { ...options('admingrants'), strict: false }));

export const AuditLog = model('AuditLog', new Schema({
  societyId: ref('Society'), actorId: ref('User', true), action: { type: String, required: true },
  actorRole: String, resourceType: String, resourceId: { type: oid }, changedFields: { type: [String], default: undefined },
}, options('auditlogs')));

export const BackgroundJob = model('BackgroundJob', new Schema({
  societyId: ref('Society'), kind: { type: String, required: true }, referenceId: { type: oid, required: true },
  idempotencyKey: { type: String, required: true }, attempts: { type: Number, required: true }, nextRunAt: { type: Date, required: true },
  lockedUntil: Date, status: { type: String, enum: ['QUEUED', 'RUNNING', 'COMPLETE', 'FAILED'], required: true },
}, options('backgroundjobs')));

export type VisitorDoc = InferSchemaType<typeof Visitor.schema> & { _id: import('mongoose').Types.ObjectId; createdAt: Date; updatedAt: Date };
export type ParcelDoc = InferSchemaType<typeof Parcel.schema> & { _id: import('mongoose').Types.ObjectId; createdAt: Date; updatedAt: Date };

export const sharedModels = [User, Session, Society, SocietySettings, Block, Floor, Wing, WingFloorPlacement, Flat, SocietyMembership,
  Notification, Visitor, Parcel, Vehicle, SecurityGuard, Gate, GuardShift, GuardAssignment, GuardAttendance, DomesticStaff, StaffAttendance,
  VisitorInvitation, VisitorPass, SecurityIncident, AdminGrant, AuditLog, BackgroundJob,
  ParkingSlot, ParkingAssignment, VehicleTag, VehiclePolicy, ParkingViolation, CommunityEvent, EventRsvp, ResidentMedia];
