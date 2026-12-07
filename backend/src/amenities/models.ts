import { model, Schema } from 'mongoose';

/* Amenities and their bookings. Shared by the Resident and Admin APIs. Both collections existed before; every field added to them is optional. */
const oid = Schema.Types.ObjectId;
const societyId = { type: oid, ref: 'Society', required: true };
const user = { type: oid, ref: 'User' };
const clock = { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ };
const count = { type: Number, min: 0, validate: Number.isSafeInteger };
const opts = { timestamps: true, strict: 'throw' } as const;

/** Residents can book an amenity once its hours and slot length are set. */
export const Amenity = model('Amenity', new Schema({
  societyId, name: { type: String, required: true, trim: true }, status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true },
  description: String, location: String, /** 0 is Sunday. */ openDays: { type: [Number], default: undefined }, opensAt: clock, closesAt: clock, slotMinutes: count,
  maxPersons: count, bookingsPerSlot: count, maxActivePerFlat: count, feeMinor: count, depositMinor: count, advanceDays: count, /** Residents may cancel until this many hours before the start. */ cancelHours: count,
  cancellationPolicy: String, rules: String, approvalRequired: Boolean, blockedDates: { type: [String], default: undefined },
}, opts).index({ societyId: 1, name: 1 }, { unique: true }));

export const bookingStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED'] as const;
const history = new Schema({ action: { type: String, required: true }, at: { type: Date, required: true }, by: user, note: String }, { _id: false, strict: 'throw' });
/**
 * A pending or approved booking holds its time in `slotKeys` (one key for each quarter hour and space). The unique index
 * makes it impossible for two bookings to hold the same one, even when they arrive at the same moment.
 * An approved booking counts as COMPLETED once its time has passed.
 */
export const AmenityBooking = model('AmenityBooking', new Schema({
  societyId, userId: { ...user, required: true }, amenityId: { type: oid, ref: 'Amenity', required: true }, startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true },
  status: { type: String, enum: bookingStatuses, required: true },
  flatId: { type: oid, ref: 'Flat' }, persons: count, purpose: String, notes: String, feeMinor: count, depositMinor: count, slotKeys: { type: [String], default: undefined }, termsAcceptedAt: Date, /** The society's cancellation notice when it was booked. */ cancelHours: count,
  adminRemarks: String, rejectionReason: String, cancelReason: String, decidedBy: user, decidedAt: Date, history: { type: [history], default: undefined },
}, opts).index({ societyId: 1, status: 1, startsAt: 1 })
  .index({ amenityId: 1, slotKeys: 1 }, { unique: true, name: 'amenity_slot', partialFilterExpression: { slotKeys: { $exists: true } } })
  .index({ societyId: 1, flatId: 1, startsAt: -1 }));

export const amenityModels = [Amenity, AmenityBooking];
