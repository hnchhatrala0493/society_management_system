/**
 * Collections owned by the guard API. Each one covers a concern that has no
 * existing MyEgate collection; indexes are created at startup.
 */
import { model, Schema } from 'mongoose';
import { VEHICLE_TYPES } from '../constants';

const oid = Schema.Types.ObjectId;
const ref = (name: string, required = false) => ({ type: oid, ref: name, required });
const options = (collection: string) => ({ collection, timestamps: true, strict: 'throw', autoIndex: false } as const);

/** OTP challenges. Only an HMAC of the code is stored; documents expire via TTL. */
export const OtpChallenge = model('GuardOtpChallenge', new Schema({
  mobileNumber: { type: String, required: true },
  codeHash: { type: String, required: true, select: false },
  attempts: { type: Number, required: true, default: 0 },
  sendCount: { type: Number, required: true, default: 1 },
  lastSentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  consumedAt: Date,
}, options('guardotpchallenges'))
  .index({ expiresAt: 1 }, { expireAfterSeconds: 3600 })
  .index({ mobileNumber: 1, createdAt: -1 }));

/** Fixed-window rate limit counters, shared across instances. */
export const RateLimitCounter = model('GuardRateLimit', new Schema({
  key: { type: String, required: true },
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
}, { ...options('guardratelimits'), timestamps: false })
  .index({ key: 1 }, { unique: true })
  .index({ expiresAt: 1 }, { expireAfterSeconds: 0 }));

/** Expo push tokens. `app` allows the Resident App to share this collection. */
export const DeviceToken = model('DeviceToken', new Schema({
  userId: ref('User', true),
  app: { type: String, enum: ['guard', 'resident'], required: true },
  token: { type: String, required: true },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
  deviceId: { type: String, required: true },
  societyId: ref('Society'),
  /** The session that registered the token. Push stops when it ends. */
  sessionId: ref('Session'),
  lastSeenAt: { type: Date, required: true },
  revokedAt: Date,
}, options('devicetokens'))
  .index({ token: 1 }, { unique: true })
  .index({ userId: 1, app: 1, revokedAt: 1 }));

export const GuardPreference = model('GuardPreference', new Schema({
  userId: ref('User', true),
  language: { type: String, enum: ['en', 'hi', 'gu'], default: 'en', required: true },
  theme: { type: String, enum: ['system', 'light', 'dark'], default: 'system', required: true },
  notifications: {
    visitorUpdates: { type: Boolean, default: true },
    deliveries: { type: Boolean, default: true },
    shiftReminders: { type: Boolean, default: true },
    announcements: { type: Boolean, default: true },
  },
  sound: { type: Boolean, default: true },
  vibration: { type: Boolean, default: true },
}, options('guardpreferences'))
  .index({ userId: 1 }, { unique: true }));

export const ShiftHandover = model('ShiftHandover', new Schema({
  societyId: ref('Society', true), gateId: ref('Gate', true), shiftId: ref('GuardShift', true),
  fromGuardId: ref('SecurityGuard', true), fromUserId: ref('User', true),
  notes: { type: String, required: true, maxlength: 2000 },
  keysHandedOver: { type: Boolean, default: false },
  equipmentNotes: { type: String, maxlength: 500 },
  snapshot: {
    pendingApprovals: { type: Number, required: true },
    visitorsInside: { type: Number, required: true },
    pendingParcels: { type: Number, required: true },
    vehiclesInside: { type: Number, required: true },
  },
  status: { type: String, enum: ['SUBMITTED', 'ACKNOWLEDGED'], default: 'SUBMITTED', required: true },
  acknowledgedBy: ref('User'), acknowledgedAt: Date,
}, options('shifthandovers'))
  .index({ societyId: 1, shiftId: 1 }, { unique: true })
  .index({ societyId: 1, gateId: 1, createdAt: -1 }));

/** Per-record offline synchronisation ledger (idempotency + results). */
export const SyncRecord = model('SyncRecord', new Schema({
  userId: ref('User', true), societyId: ref('Society', true), gateId: ref('Gate', true),
  clientRecordId: { type: String, required: true },
  operation: { type: String, required: true },
  payloadHash: { type: String, required: true },
  status: { type: String, enum: ['APPLIED', 'CONFLICT', 'REJECTED', 'FAILED'], required: true },
  resourceId: String,
  result: Schema.Types.Mixed,
  error: { code: String, message: String },
  attempts: { type: Number, required: true, default: 1 },
  clientTimestamp: Date,
  processedAt: { type: Date, required: true },
}, options('syncrecords'))
  .index({ userId: 1, clientRecordId: 1 }, { unique: true })
  .index({ userId: 1, processedAt: -1 }));

export const VehicleVisit = model('VehicleVisit', new Schema({
  societyId: ref('Society', true), gateId: ref('Gate', true), guardId: ref('SecurityGuard', true), createdBy: ref('User', true),
  vehicleNumber: { type: String, required: true, uppercase: true, trim: true },
  vehicleType: { type: String, enum: VEHICLE_TYPES, required: true },
  flatId: ref('Flat'), residentVehicleId: ref('Vehicle'), visitorId: ref('Visitor'), driverName: String,
  authorization: { type: String, enum: ['RESIDENT_VEHICLE', 'APPROVED_VISITOR', 'OVERRIDE'], required: true },
  approvalStatus: { type: String, enum: ['APPROVED', 'OVERRIDDEN'], required: true },
  entryMethod: { type: String, enum: ['MANUAL', 'QR', 'RFID'] }, overrideReason: String,
  status: { type: String, enum: ['INSIDE', 'EXITED'], required: true },
  entryAt: { type: Date, required: true }, exitAt: Date, exitGateId: ref('Gate'), exitBy: ref('User'),
  clientRequestId: { type: String, required: true },
}, options('vehiclevisits'))
  .index({ societyId: 1, clientRequestId: 1 }, { unique: true })
  .index({ societyId: 1, vehicleNumber: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'INSIDE' } })
  .index({ societyId: 1, entryAt: -1 })
  .index({ societyId: 1, residentVehicleId: 1, entryAt: -1 }));

export const Upload = model('GuardUpload', new Schema({
  societyId: ref('Society', true), uploadedBy: ref('User', true),
  purpose: { type: String, enum: ['visitor-photo', 'incident-attachment', 'profile-photo', 'parcel-photo'], required: true },
  provider: { type: String, enum: ['local', 's3'], required: true },
  storageKey: { type: String, required: true },
  mime: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], required: true },
  bytes: { type: Number, required: true },
  sha256: { type: String, required: true },
}, options('guarduploads'))
  .index({ storageKey: 1 }, { unique: true })
  .index({ societyId: 1, uploadedBy: 1, createdAt: -1 }));

/**
 * Guard device registry. The central `devices` collection only records resident
 * installations (no status, no society, no revocation), so gate devices are
 * tracked here. A device is bound to the guard on first sign-in; a revoked
 * device can no longer sign in or call the API, and the app wipes its cache.
 */
export const GuardDevice = model('GuardDevice', new Schema({
  userId: ref('User', true),
  deviceId: { type: String, required: true },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
  appVersion: { type: String, required: true },
  model: { type: String, maxlength: 80 },
  societyId: ref('Society'),
  gateId: ref('Gate'),
  status: { type: String, enum: ['ACTIVE', 'REVOKED'], default: 'ACTIVE', required: true },
  firstSeenAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },
  lastHeartbeatAt: Date,
  revokedAt: Date, revokedBy: String, revokeReason: { type: String, maxlength: 200 },
}, options('guarddevices'))
  .index({ userId: 1, deviceId: 1 }, { unique: true })
  .index({ societyId: 1, status: 1, lastSeenAt: -1 }));

export const guardModels = [OtpChallenge, RateLimitCounter, DeviceToken, GuardPreference, ShiftHandover, SyncRecord, VehicleVisit, Upload, GuardDevice];
