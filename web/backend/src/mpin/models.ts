import { Schema } from 'mongoose';

// Definitions for review only. No models are registered and no indexes run on import.
export const mpinCredentialSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, unique: true },
  digest: { type: String, required: true, select: false },
  salt: { type: String, required: true, select: false },
  version: { type: String, enum: ['scrypt-v1'], required: true },
  pepperVersion: { type: Number, required: true, min: 1 },
  generation: { type: Number, required: true, min: 1 },
  enabled: { type: Boolean, default: false },
  lastChangedAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: null },
}, { timestamps: true, autoIndex: false, autoCreate: false });

export const mpinTrustedBrowserSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  tokenDigest: { type: String, required: true, unique: true, select: false },
  credentialGeneration: { type: Number, required: true, min: 1 },
  name: { type: String, maxlength: 80, default: 'Browser' },
  expiresAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
}, { timestamps: true, autoIndex: false, autoCreate: false });
mpinTrustedBrowserSchema.index({ userId: 1, credentialGeneration: 1, revokedAt: 1 });
mpinTrustedBrowserSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
