import { model, Schema } from 'mongoose';

const oid = Schema.Types.ObjectId;
const change = new Schema({ field: { type: String, required: true }, from: Schema.Types.Mixed, to: Schema.Types.Mixed }, { _id: false, strict: 'throw' });
/** One saved change of a society's settings: what each value was and became. Never edited or deleted; only Society Admins read it. */
export const SocietySettingChange = model('SocietySettingChange', new Schema({
  societyId: { type: oid, ref: 'Society', required: true }, category: { type: String, required: true }, updatedBy: { type: oid, ref: 'User', required: true },
  source: { type: String, enum: ['ADMIN_WEB', 'RESIDENT_APP'], required: true }, changes: { type: [change], required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw', collection: 'societysettingchanges' }).index({ societyId: 1, createdAt: -1 }).index({ societyId: 1, category: 1, createdAt: -1 }));
export const societySettingModels = [SocietySettingChange];
