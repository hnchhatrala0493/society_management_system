import { model, Schema } from 'mongoose';

/**
 * Admin Portal sign-in credential: one per person, separate from the Resident App password on the shared User.
 * Created and reset only by an administrator (Super Admin for Society Admins, a Society Admin for their own staff);
 * there is no self-service recovery. The hash is never selected by default and never returned by any API.
 */
const portalCredential = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  username: { type: String, required: true, trim: true, maxlength: 30 },
  normalizedUsername: { type: String, required: true, lowercase: true, trim: true, maxlength: 30 },
  passwordHash: { type: String, required: true, select: false },
  status: { type: String, enum: ['ACTIVE', 'DISABLED'], required: true, default: 'ACTIVE' },
  /** Set when an administrator issues or resets the password; sign-in then allows only a password change. */
  mustChangePassword: { type: Boolean, required: true, default: true },
  failedAttempts: { type: Number, min: 0, required: true, default: 0 },
  lockedUntil: Date,
  passwordChangedAt: Date,
  lastLoginAt: Date,
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  disabledAt: Date,
}, { timestamps: true, strict: 'throw' });
portalCredential.index({ userId: 1 }, { unique: true });
portalCredential.index({ normalizedUsername: 1 }, { unique: true });

export const PortalCredential = model('PortalCredential', portalCredential);
