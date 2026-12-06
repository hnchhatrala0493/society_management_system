import { model, Schema } from 'mongoose';

/**
 * Trusted device registered for MPIN login. Shared collection: the Resident API writes app RESIDENT rows and the
 * Guard API writes app GUARD rows (guard-app/backend/src/credentials/models.ts mirrors this schema).
 */
const deviceCredential = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  app: { type: String, enum: ['RESIDENT', 'GUARD'], required: true },
  deviceId: { type: String, required: true, minlength: 8, maxlength: 128 },
  deviceName: { type: String, trim: true, maxlength: 80, default: 'Mobile device' },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
  /** SHA-256 digest of the device secret held in the device keystore. */
  secretDigest: { type: String, required: true, select: false },
  mpinHash: { type: String, select: false },
  mpinEnabled: { type: Boolean, default: false },
  failedAttempts: { type: Number, default: 0, min: 0 },
  lockedUntil: Date,
  /** Set after too many wrong MPINs: MPIN stays unusable on this device until a password sign-in or MPIN reset. */
  reauthRequired: { type: Boolean, default: false },
  registeredAt: { type: Date, required: true },
  lastUsedAt: Date,
  revokedAt: Date,
  status: { type: String, enum: ['ACTIVE', 'REVOKED'], default: 'ACTIVE', required: true },
}, { timestamps: true, strict: 'throw', collection: 'devicecredentials' });
deviceCredential.index({ userId: 1, app: 1, deviceId: 1 }, { unique: true });
deviceCredential.index({ userId: 1, status: 1 });
export const DeviceCredential = model('DeviceCredential', deviceCredential);

/**
 * One-time activation / reset codes issued by a Society Admin (handed over in person). Only a digest is stored;
 * each code is single use, expires, and is invalidated after a few wrong attempts.
 */
const credentialCode = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  purpose: { type: String, enum: ['ACTIVATION', 'RESET'], required: true },
  app: { type: String, enum: ['RESIDENT', 'GUARD', 'ANY'], default: 'ANY', required: true },
  codeDigest: { type: String, required: true, select: false },
  societyId: { type: Schema.Types.ObjectId, ref: 'Society' },
  issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  attempts: { type: Number, default: 0, min: 0 },
  expiresAt: { type: Date, required: true },
  usedAt: Date,
  revokedAt: Date,
}, { timestamps: true, strict: 'throw', collection: 'credentialcodes' });
credentialCode.index({ userId: 1, purpose: 1, usedAt: 1 });
credentialCode.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 86400 });
export const CredentialCode = model('CredentialCode', credentialCode);
