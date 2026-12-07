import { model, Schema } from 'mongoose';

/*
 * Vehicles, parking and EV charging. Shared by the Resident and Admin APIs; the Guard API mirrors the collections it uses
 * (guard-app/backend/src/models). This module imports no Admin Web or platform model.
 * `vehicles`, `parkingslots` and `vehiclevisits` existed before; every field added to them is optional.
 */
const oid = Schema.Types.ObjectId;
const societyId = { type: oid, ref: 'Society', required: true };
const user = { type: oid, ref: 'User' };
const opts = { timestamps: true, strict: 'throw' } as const;

export const vehicleTypes = ['TWO_WHEELER', 'FOUR_WHEELER', 'OTHER'] as const;
export const approvalStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'BLOCKED'] as const;
export const ownershipTypes = ['OWNED', 'FAMILY', 'OTHER'] as const;
const history = new Schema({ action: { type: String, required: true }, at: { type: Date, required: true }, by: user, reason: { type: String, maxlength: 500 } }, { _id: false, strict: 'throw' });

/**
 * `status` is the owner's switch and `approvalStatus` the society's decision. Records from before approvals have no
 * approvalStatus and count as APPROVED. A removed vehicle gets `deletedAt` and gives its number up (removedRegistration keeps it).
 */
export const Vehicle = model('Vehicle', new Schema({
  societyId, flatId: { type: oid, ref: 'Flat', required: true }, blockId: { type: oid, ref: 'Block' },
  registrationNumber: { type: String, required: true, uppercase: true, trim: true },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true },
  approvalStatus: { type: String, enum: approvalStatuses }, approvalHistory: { type: [history], default: undefined }, decisionReason: String,
  primaryMemberId: user, createdBy: user, familyMemberId: { type: oid, ref: 'FamilyMember' },
  vehicleType: { type: String, enum: vehicleTypes }, isElectric: Boolean, brand: String, model: String, colour: String,
  ownershipType: { type: String, enum: ownershipTypes }, parkingPreference: String, notes: String,
  deletedAt: Date, removedRegistration: String,
}, opts)
  // Older databases also hold a stricter index (societyId_1_registrationNumber_1, unique whatever the status); it is left alone.
  .index({ societyId: 1, registrationNumber: 1 }, { unique: true, name: 'vehicle_active_registration', partialFilterExpression: { status: 'ACTIVE' } })
  .index({ societyId: 1, status: 1 }).index({ societyId: 1, flatId: 1 }).index({ societyId: 1, approvalStatus: 1 }));

export const slotCategories = ['TWO_WHEELER', 'FOUR_WHEELER', 'ANY'] as const;
/** A parking location. `visitor` slots are never allocated to residents. `capacity` is the number of vehicles it holds. */
export const ParkingSlot = model('ParkingSlot', new Schema({
  societyId, name: { type: String, required: true, trim: true }, visitor: { type: Boolean, required: true, default: false },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true },
  location: String, blockId: { type: oid, ref: 'Block' }, flatId: { type: oid, ref: 'Flat' }, category: { type: String, enum: slotCategories },
  capacity: { type: Number, min: 1, max: 50 }, evCompatible: Boolean, remarks: String,
}, opts).index({ societyId: 1, name: 1 }, { unique: true }));

/** Unique indexes make double allocation impossible even for simultaneous requests: each space of a slot, and each vehicle, once. */
export const ParkingAssignment = model('ParkingAssignment', new Schema({
  societyId, slotId: { type: oid, ref: 'ParkingSlot', required: true }, space: { type: Number, required: true, min: 1 },
  vehicleId: { type: oid, ref: 'Vehicle', required: true }, flatId: { type: oid, ref: 'Flat', required: true },
  status: { type: String, enum: ['ACTIVE', 'RELEASED'], required: true }, startsAt: { type: Date, required: true }, endsAt: Date,
  assignedBy: user, releasedBy: user, remarks: String, releaseReason: String,
}, { ...opts, collection: 'vehicleparkingassignments' })
  .index({ slotId: 1, space: 1 }, { unique: true, name: 'parking_active_space', partialFilterExpression: { status: 'ACTIVE' } })
  .index({ vehicleId: 1 }, { unique: true, name: 'parking_active_vehicle', partialFilterExpression: { status: 'ACTIVE' } })
  .index({ societyId: 1, flatId: 1, status: 1 }));

export const tagTypes = ['QR', 'RFID'] as const;
export const tagStatuses = ['ACTIVE', 'INACTIVE', 'LOST', 'REPLACED'] as const;
/** A code identifies a vehicle and proves nothing by itself: every scan is checked against the live vehicle and society. */
export const VehicleTag = model('VehicleTag', new Schema({
  societyId, vehicleId: { type: oid, ref: 'Vehicle', required: true }, type: { type: String, enum: tagTypes, required: true }, code: { type: String, required: true },
  status: { type: String, enum: tagStatuses, required: true }, issuedBy: user, history: { type: [history], default: [] },
}, { ...opts, collection: 'vehicletags' })
  .index({ societyId: 1, code: 1 }, { unique: true })
  .index({ vehicleId: 1, type: 1 }, { unique: true, name: 'vehicle_active_tag', partialFilterExpression: { status: 'ACTIVE' } }));

/** Gate movements. Written only by the Guard API. */
export const VehicleVisit = model('VehicleVisit', new Schema({
  societyId, gateId: { type: oid, ref: 'Gate' }, guardId: oid, createdBy: user, vehicleNumber: String, vehicleType: String, flatId: oid, residentVehicleId: oid, visitorId: oid,
  driverName: String, authorization: String, approvalStatus: String, status: String, entryAt: Date, exitAt: Date, exitGateId: oid, exitBy: user, clientRequestId: String,
  entryMethod: String, exitMethod: String, overrideReason: String,
}, { ...opts, collection: 'vehiclevisits' }).index({ societyId: 1, residentVehicleId: 1, entryAt: -1 }));

export const violationStatuses = ['OPEN', 'ASSIGNED', 'RESOLVED', 'REJECTED'] as const;
export const ParkingViolation = model('ParkingViolation', new Schema({
  societyId, vehicleNumber: String, vehicleId: { type: oid, ref: 'Vehicle' }, location: { type: String, required: true }, description: { type: String, required: true, maxlength: 1000 },
  reportedBy: { ...user, required: true }, reporterType: { type: String, enum: ['RESIDENT', 'GUARD', 'ADMIN'], required: true }, gateId: oid,
  /** `flatId` is the reporter's own flat; `reportedFlatId` is the flat the report is about. */
  flatId: oid, reportedFlatId: { type: oid, ref: 'Flat' },
  status: { type: String, enum: violationStatuses, required: true }, assignedTo: user, resolution: String, history: { type: [history], default: [] }, clientRequestId: String,
}, { ...opts, collection: 'parkingviolations' }).index({ societyId: 1, status: 1, createdAt: -1 }).index({ societyId: 1, reportedBy: 1, createdAt: -1 }));

/** One per society; created when an administrator first saves it. */
export const policyDefaults = { approvalRequired: true, registrationFormat: 'IN' as 'IN' | 'ANY', maxTwoWheelersPerFlat: null as number | null, maxFourWheelersPerFlat: null as number | null,
  guardOverrideAllowed: false, showGuardToResident: false, evChargingEnabled: false };
export const VehiclePolicy = model('VehiclePolicy', new Schema({
  societyId: { ...societyId, unique: true }, approvalRequired: Boolean, registrationFormat: { type: String, enum: ['IN', 'ANY'] },
  maxTwoWheelersPerFlat: Number, maxFourWheelersPerFlat: Number, guardOverrideAllowed: Boolean, showGuardToResident: Boolean, evChargingEnabled: Boolean, updatedBy: user,
}, { ...opts, collection: 'vehiclepolicies' }));

export const EvStation = model('EvStation', new Schema({
  societyId, name: { type: String, required: true }, location: String, connectors: { type: Number, required: true, min: 1, max: 20 }, powerKw: Number,
  ratePerHour: { type: Number, required: true, min: 0 }, ratePerKwh: { type: Number, required: true, min: 0 }, status: { type: String, enum: ['ACTIVE', 'INACTIVE'], required: true },
}, { ...opts, collection: 'evstations' }).index({ societyId: 1, name: 1 }, { unique: true }));
export const evStatuses = ['BOOKED', 'CHARGING', 'COMPLETED', 'CANCELLED'] as const;
/** `slotKeys` holds one "connector@half-hour" per 30 minutes while the booking holds the charger; the unique index prevents overlaps. */
export const EvBooking = model('EvBooking', new Schema({
  societyId, stationId: { type: oid, ref: 'EvStation', required: true }, connector: { type: Number, required: true }, vehicleId: { type: oid, ref: 'Vehicle', required: true },
  flatId: { type: oid, ref: 'Flat', required: true }, userId: { ...user, required: true }, startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true },
  slotKeys: { type: [String], default: undefined }, status: { type: String, enum: evStatuses, required: true }, startedAt: Date, endedAt: Date, energyKwh: Number,
  ratePerHour: Number, ratePerKwh: Number, amount: Number,
}, { ...opts, collection: 'evbookings' })
  .index({ stationId: 1, slotKeys: 1 }, { unique: true, name: 'ev_slot', partialFilterExpression: { slotKeys: { $exists: true } } })
  .index({ societyId: 1, startsAt: -1 }).index({ societyId: 1, flatId: 1, startsAt: -1 }));

export const vehicleModels = [Vehicle, ParkingSlot, ParkingAssignment, VehicleTag, VehicleVisit, ParkingViolation, VehiclePolicy, EvStation, EvBooking];
