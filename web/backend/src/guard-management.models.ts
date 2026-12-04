import { model, Schema } from 'mongoose';

/*
 * Guard scheduling collections shared with the Guard API (guard-app/backend/src/models/shared.ts) and the
 * Resident API (backend/src/platform/models.ts). Field names and enums must stay in step with those services.
 * The portal writes assignments and shifts; it only reads attendance and handovers (the Guard App writes them).
 */
const oid = Schema.Types.ObjectId;
const ref = (name: string, required = false) => ({ type: oid, ref: name, required });
const options = (collection: string) => ({ collection, timestamps: true, strict: 'throw', autoIndex: false } as const);

export const SHIFT_TYPES = ['MORNING', 'AFTERNOON', 'NIGHT', 'CUSTOM', 'OVERNIGHT'] as const;
export const ASSIGNMENT_TYPES = ['PERMANENT', 'TEMPORARY', 'REPLACEMENT'] as const;

export const GuardAssignment = model('GuardAssignment', new Schema({
  societyId: ref('Society', true), guardId: ref('SecurityGuard', true), userId: ref('User'),
  authorizedGateIds: { type: [{ type: oid, ref: 'Gate' }], required: true }, primaryGateId: ref('Gate'),
  assignmentType: { type: String, enum: ASSIGNMENT_TYPES, required: true, default: 'PERMANENT' },
  effectiveFrom: { type: Date, required: true }, effectiveUntil: Date,
  status: { type: String, enum: ['ACTIVE', 'SUSPENDED', 'ENDED'], required: true, default: 'ACTIVE' },
  assignedBy: ref('User'), replacesGuardId: ref('SecurityGuard'),
  source: { type: String, enum: ['ADMIN', 'MIGRATION', 'LEGACY_API'], default: 'ADMIN' }, notes: String,
}, options('guardassignments')).index({ guardId: 1, status: 1, effectiveFrom: 1 }).index({ societyId: 1, status: 1 }));

export const GuardShift = model('GuardShift', new Schema({
  societyId: ref('Society', true), guardId: ref('SecurityGuard', true), gateId: ref('Gate', true),
  startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true },
  status: { type: String, enum: ['SCHEDULED', 'CANCELLED', 'COMPLETED'], default: 'SCHEDULED', required: true },
  name: String, assignmentId: ref('GuardAssignment'), shiftType: { type: String, enum: SHIFT_TYPES },
  replacementForGuardId: ref('SecurityGuard'), replacesShiftId: ref('GuardShift'), scheduleId: oid,
  createdBy: ref('User'), cancelledAt: Date, cancelledBy: ref('User'), cancelReason: String,
}, options('guardshifts')).index({ societyId: 1, guardId: 1, startsAt: -1 }).index({ guardId: 1, status: 1, startsAt: 1, endsAt: 1 }));

/** Read-only here. */
export const GuardAttendance = model('GuardAttendance', new Schema({
  societyId: ref('Society', true), shiftId: ref('GuardShift', true), guardId: ref('SecurityGuard', true),
  inAt: { type: Date, required: true }, outAt: Date, gateId: ref('Gate'), userId: ref('User'), state: String, open: Boolean,
  breaks: { type: [new Schema({ startedAt: Date, endedAt: Date }, { _id: false })], default: undefined },
}, options('guardattendances')));

/** Read-only here. */
export const ShiftHandover = model('ShiftHandover', new Schema({
  societyId: ref('Society', true), gateId: ref('Gate', true), shiftId: ref('GuardShift', true),
  fromGuardId: ref('SecurityGuard', true), fromUserId: ref('User', true), notes: String, keysHandedOver: Boolean, equipmentNotes: String,
  snapshot: { pendingApprovals: Number, visitorsInside: Number, pendingParcels: Number, vehiclesInside: Number },
  status: String, toGuardId: ref('SecurityGuard'), toUserId: ref('User'), acknowledgedAt: Date,
}, { ...options('shifthandovers'), strict: false }));

export const guardManagementModels = [GuardAssignment, GuardShift];
