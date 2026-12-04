import { model, Schema } from 'mongoose';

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
}, { timestamps: true, strict: 'throw' });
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
  revokedAt: Date,
}, { timestamps: true, strict: 'throw' }));

const deviceSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  installationId: { type: String, required: true },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true },
}, { timestamps: true, strict: 'throw' });
deviceSchema.index({ userId: 1, installationId: 1 }, { unique: true });
export const Device = model('Device', deviceSchema);
