import { model, Schema } from 'mongoose';
import { LOGIN_METHODS } from '../credentials/core.js';

const user = new Schema({
  mobileNumber: { type: String, required: true, unique: true, match: /^\+[1-9]\d{1,14}$/ },
  fullName: { type: String, trim: true, maxlength: 100 },
  countryCode: { type: String, required: true },
  mobileVerifiedAt: Date,
  email: String,
  avatar: String,
  platformRoles: { type: [String], enum: ['SUPER_ADMIN'], default: [] },
  profileCompleted: { type: Boolean, required: true, default: false },
  lastLoginAt: Date,
  authVersion: { type: Number, required: true, default: 0 },
  status: { type: String, enum: ['active', 'suspended'], required: true, default: 'active' },
  // Credentials (password / username / MPIN login). Hashes are never selected by default or returned by any API.
  username: { type: String, trim: true, maxlength: 30 },
  normalizedUsername: { type: String, lowercase: true, trim: true, maxlength: 30 },
  passwordHash: { type: String, select: false },
  // No defaults on credential fields: OTP-only accounts keep documents without any password-related keys.
  passwordConfigured: Boolean,
  passwordChangedAt: Date,
  enabledLoginMethods: { type: [String], enum: LOGIN_METHODS, default: undefined },
  failedLoginAttempts: { type: Number, min: 0 },
  lockedUntil: Date,
  /** Set by the credential migration for accounts that must activate password login before daily sign-in. */
  credentialSetupRequired: Boolean,
}, { timestamps: true, strict: 'throw' });
// Existing OTP-only accounts have no username: the partial filter keeps uniqueness only among accounts that set one.
user.index({ normalizedUsername: 1 }, { unique: true, partialFilterExpression: { normalizedUsername: { $type: 'string' } } });
user.pre('validate', function () {
  if (this.profileCompleted && !this.fullName) this.invalidate('fullName', 'A completed profile requires a name');
});
export const User = model('User', user);

const deviceMetadata = new Schema({
  deviceId: { type: String, required: true },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
  appVersion: { type: String, required: true },
}, { _id: false, strict: 'throw' });

export const Session = model('Session', new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User', index: true },
  authVersion: { type: Number, required: true },
  channel: { type: String, enum: ['mobile', 'web-admin', 'guard'], default: 'mobile' },
  refreshHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true, expires: 0 },
  device: { type: deviceMetadata, required: true },
  adminActiveSocietyId: { type: Schema.Types.ObjectId, ref: 'Society' },
  activeGuardShiftId: { type: Schema.Types.ObjectId, ref: 'GuardShift' },
  activeMembershipId: { type: Schema.Types.ObjectId, ref: 'SocietyMembership' },
  /** How the session was established, and when; sensitive changes require a recent strong method. */
  authMethod: { type: String, enum: ['OTP', 'PASSWORD', 'MPIN', 'ACTIVATION', 'RECOVERY'] },
  authenticatedAt: Date,
  revokedAt: Date,
}, { timestamps: true, strict: 'throw' }));

const deviceSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  installationId: { type: String, required: true },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
}, { timestamps: true, strict: 'throw' });
deviceSchema.index({ userId: 1, installationId: 1 }, { unique: true });
export const Device = model('Device', deviceSchema);
