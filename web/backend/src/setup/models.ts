import { model, Schema } from 'mongoose';

const opts = { timestamps: true, strict: 'throw' } as const;
const societyId = { type: Schema.Types.ObjectId, ref: 'Society', required: true };
const blockId = { type: Schema.Types.ObjectId, ref: 'Block', required: true };
const label = { type: String, required: true, trim: true };
const status = { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true };
export const Floor = model('Floor', new Schema({
  societyId, blockId, floorNumber: { type: Number, required: true, validate: Number.isInteger }, label: String, status,
}, opts).index({ societyId: 1, blockId: 1, floorNumber: 1 }, { unique: true }));
export const Gate = model('Gate', new Schema({
  societyId, name: label, direction: { type: String, enum: ['ENTRY', 'EXIT', 'BOTH'], required: true }, status,
}, opts).index({ societyId: 1, name: 1 }, { unique: true }));
export const ParkingSlot = model('ParkingSlot', new Schema({
  societyId, name: label, visitor: { type: Boolean, required: true, default: false }, status,
}, opts).index({ societyId: 1, name: 1 }, { unique: true }));
export const Amenity = model('Amenity', new Schema({ societyId, name: label, status }, opts).index({ societyId: 1, name: 1 }, { unique: true }));
export const EmergencyContact = model('EmergencyContact', new Schema({ societyId, name: label, phone: label, status }, opts)
  .index({ societyId: 1, phone: 1 }, { unique: true }));
export const SocietyCommittee = model('SocietyCommittee', new Schema({
  societyId, phone: label, position: label, userId: { type: Schema.Types.ObjectId, ref: 'User' },
  acceptedAt: Date,
}, opts).index({ societyId: 1, phone: 1, position: 1 }, { unique: true }).index({ phone: 1, acceptedAt: 1 }));
export const SocietyDocument = model('SocietyDocument', new Schema({
  societyId, name: label, kind: label, mime: label, bytes: { type: Number, required: true },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }, content: { type: Buffer, required: true, select: false },
}, opts).index({ societyId: 1, createdAt: -1 }));
export const AuditLog = model('AuditLog', new Schema({
  societyId: { type: Schema.Types.ObjectId, ref: 'Society' }, actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  action: label, actorRole: String, resourceType: String, resourceId: { type: Schema.Types.ObjectId },
  changedFields: { type: [String], default: undefined },
}, opts).index({ societyId: 1, createdAt: -1 }));
export const settingDefaults = {
  visitorApprovalRequired: true, deliveryApprovalRequired: true, qrVisitorPassEnabled: true,
  residentRegistrationEnabled: true, maintenanceEnabled: true, amenitiesEnabled: true,
  billingEnabled: true, parkingEnabled: true, dailyHelpEnabled: true, notificationsEnabled: true,
} as const;
export const SocietySettings = model('SocietySettings', new Schema({
  societyId, ...Object.fromEntries(Object.entries(settingDefaults).map(([key, value]) => [key, { type: Boolean, default: value }])),
  defaultLanguage: { type: String, default: 'en' }, timezone: { type: String, default: 'Asia/Kolkata' },
  /** Guard policy: gate operations need an attendance check-in (Guard API ATTENDANCE_REQUIRED). Set from guard management. */
  guardAttendanceRequired: Boolean,
}, opts).index({ societyId: 1 }, { unique: true }));
export const setupModels = [Floor, Gate, ParkingSlot, Amenity, EmergencyContact, SocietyCommittee, SocietyDocument, AuditLog, SocietySettings];
