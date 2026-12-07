import { model, Schema } from 'mongoose';

const oid = Schema.Types.ObjectId;
export const relationships = ['SPOUSE', 'SON', 'DAUGHTER', 'FATHER', 'MOTHER', 'BROTHER', 'SISTER', 'OTHER'] as const;
/** People living in a flat, as recorded by its primary member. A record is not an account and gives nobody app access. */
export const FamilyMember = model('FamilyMember', new Schema({
  societyId: { type: oid, ref: 'Society', required: true }, blockId: { type: oid, ref: 'Block', required: true }, flatId: { type: oid, ref: 'Flat', required: true },
  primaryMemberId: { type: oid, ref: 'User', required: true }, fullName: { type: String, required: true, trim: true, maxlength: 100 },
  relationship: { type: String, enum: relationships, required: true }, mobileNumber: String, email: String, dateOfBirth: Date, gender: { type: String, enum: ['MALE', 'FEMALE', 'OTHER'] },
  isEmergencyContact: { type: Boolean, required: true, default: false }, status: { type: String, enum: ['ACTIVE', 'INACTIVE'], required: true, default: 'ACTIVE' },
  createdBy: { type: oid, ref: 'User', required: true }, removedAt: Date, removedBy: { type: oid, ref: 'User' },
}, { collection: 'flatfamilymembers', timestamps: true, strict: 'throw' }).index({ societyId: 1, flatId: 1, status: 1 }));
