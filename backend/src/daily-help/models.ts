import { model, Schema } from 'mongoose';

/*
 * Daily help (domestic staff) and their gate attendance. Shared by the Resident and Admin APIs; the Guard API mirrors both
 * collections (guard-app/backend/src/models/shared.ts). This module imports no Admin Web or platform model.
 * `domesticstaff` and `staffattendances` existed before; every field added to them is optional.
 */
const oid = Schema.Types.ObjectId;
const societyId = { type: oid, ref: 'Society', required: true };
const user = { type: oid, ref: 'User' };
const opts = { timestamps: true, strict: 'throw' } as const;

export const helperTypes = ['HOUSE_MAID', 'COOK', 'DRIVER', 'CLEANER', 'BABYSITTER', 'LAUNDRY', 'GARDENER', 'CARETAKER', 'OTHER'] as const;
/** `category` is the wording the Guard API already stores and filters by. */
export const categoryOf: Record<typeof helperTypes[number], string> = {
  HOUSE_MAID: 'Maid', COOK: 'Cook', DRIVER: 'Driver', CLEANER: 'Cleaner', BABYSITTER: 'Babysitter', LAUNDRY: 'Laundry', GARDENER: 'Gardener', CARETAKER: 'Caretaker', OTHER: 'Other',
};
export const approvalStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] as const;
export const identityTypes = ['AADHAAR', 'PAN', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'OTHER'] as const;
export const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
const history = new Schema({ action: { type: String, required: true }, at: { type: Date, required: true }, by: user, reason: { type: String, maxlength: 500 } }, { _id: false, strict: 'throw' });

/**
 * One registration per flat and helper. `status` is the household's switch and `approvalStatus` the society's decision.
 * Records from before approvals have no approvalStatus and count as APPROVED; they have flatIds but no flatId.
 * An identity document's full number is never stored, only its last 4 characters.
 */
export const DomesticStaff = model('DomesticStaff', new Schema({
  societyId, name: { type: String, required: true, trim: true }, category: { type: String, required: true },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true },
  flatId: { type: oid, ref: 'Flat' }, flatIds: { type: [{ type: oid, ref: 'Flat' }], default: undefined }, mobileNumber: String, photo: String,
  helperType: { type: String, enum: helperTypes }, otherWorkType: String, address: String,
  identityType: { type: String, enum: identityTypes }, identityLast4: String,
  emergencyContact: { type: new Schema({ name: String, mobileNumber: String }, { _id: false, strict: 'throw' }), default: undefined },
  workingDays: { type: [{ type: String, enum: weekdays }], default: undefined }, preferredArrivalTime: String, preferredDepartureTime: String,
  approvalStatus: { type: String, enum: approvalStatuses }, verificationStatus: { type: String, enum: ['UNVERIFIED', 'VERIFIED'] },
  approvalHistory: { type: [history], default: undefined }, rejectionReason: String, createdBy: user, approvedBy: user, approvedAt: Date,
  suspensionRequest: { type: new Schema({ at: Date, by: user, reason: String }, { _id: false, strict: 'throw' }), default: undefined },
  // Entry QR. The key signs the token; removing it revokes every code issued with it.
  qrKey: { type: String, select: false }, qrExpiresAt: Date, qrIssuedAt: Date, qrIssuedBy: user,
}, { ...opts, collection: 'domesticstaff' })
  .index({ societyId: 1, flatId: 1, mobileNumber: 1 }, { unique: true, name: 'daily_help_active_mobile', partialFilterExpression: { status: 'ACTIVE', flatId: { $exists: true }, mobileNumber: { $exists: true } } })
  .index({ societyId: 1, approvalStatus: 1, status: 1 }, { name: 'daily_help_approval' })
  .index({ societyId: 1, flatIds: 1 }, { name: 'daily_help_flat' })
  .index({ societyId: 1, mobileNumber: 1 }, { name: 'daily_help_mobile' }));

/**
 * Gate visits, written only by the Guard API. `open` exists only while the person is inside.
 * `linkedStaffIds` are all registrations of the same person at that moment and `flatIds` their flats.
 */
export const StaffAttendance = model('StaffAttendance', new Schema({
  societyId, staffId: { type: oid, ref: 'DomesticStaff', required: true }, gateId: { type: oid, ref: 'Gate' }, inAt: { type: Date, required: true }, outAt: Date,
  guardId: oid, checkedInBy: user, checkedOutBy: user, checkOutGateId: { type: oid, ref: 'Gate' }, open: Boolean, clientRequestId: String,
  flatId: oid, flatIds: { type: [oid], default: undefined }, linkedStaffIds: { type: [oid], default: undefined }, personKey: String,
  entryMethod: String, exitMethod: String, exitRequestId: String,
}, { ...opts, collection: 'staffattendances' })
  .index({ societyId: 1, personKey: 1 }, { unique: true, name: 'daily_help_person_open', partialFilterExpression: { open: true, personKey: { $exists: true } } })
  .index({ societyId: 1, staffId: 1, inAt: -1 })
  .index({ societyId: 1, linkedStaffIds: 1, inAt: -1 }, { name: 'daily_help_linked_visits' }));

export const dailyHelpModels = [DomesticStaff, StaffAttendance];
