import { model, Schema, type Types } from 'mongoose';

const oid = Schema.Types.ObjectId;
const options = { timestamps: true, strict: 'throw' } as const;
const status = { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true };
const societyId = { type: oid, ref: 'Society', required: true };
const userId = { type: oid, ref: 'User', required: true };
const flatId = { type: oid, ref: 'Flat', required: true };

export function validTimezone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return /^[A-Za-z][\w+/-]*$/.test(value);
  } catch { return false; }
}

export const Society = model('Society', new Schema({
  name: { type: String, required: true, trim: true },
  societyCode: { type: String, required: true, uppercase: true, unique: true },
  slug: { type: String, unique: true, sparse: true },
  societyType: String, registrationNumber: String, registrationDate: Date, establishedYear: Number,
  description: String, coverImage: String,
  addressDetails: { addressLine1: String, addressLine2: String, area: String, landmark: String, city: String, district: String, state: String, country: String, postalCode: String },
  location: { latitude: Number, longitude: Number },
  contact: { officeMobile: String, officeEmail: String, emergencyMobile: String, securityMobile: String, website: String, officeOpeningTime: String, officeClosingTime: String },
  createdBy: { type: oid, ref: 'User' }, updatedBy: { type: oid, ref: 'User' },
  deletedAt: Date, deletedBy: { type: oid, ref: 'User' },
  address: String, city: String, state: String, postalCode: String,
  country: { type: String, default: 'IN', uppercase: true },
  logo: String,
  cover: String,
  setup: Schema.Types.Mixed,
  moduleConfig: Schema.Types.Mixed,
  setupVersion: { type: Number, default: 0 },
  setupLock: String,
  setupLockAt: Date,
  setupMaterialized: Boolean,
  timezone: { type: String, default: function (this: { country?: string }) { return this.country === 'IN' ? 'Asia/Kolkata' : undefined; }, validate: validTimezone },
  status: { type: String, enum: ['DRAFT', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED'], default: 'ACTIVE', required: true },
}, options).index({ status: 1, city: 1, state: 1 }).index({ city: 1, state: 1 }));

const block = new Schema({
  societyId, blockName: { type: String, required: true }, blockCode: { type: String, required: true, uppercase: true },
  totalFloors: { type: Number, required: true, min: 0, validate: Number.isInteger }, status,
}, options);
block.index({ societyId: 1, blockCode: 1 }, { unique: true });
export const Block = model('Block', block);

const flat = new Schema({
  societyId, blockId: { type: oid, ref: 'Block', required: true },
  flatNumber: { type: String, required: true, trim: true, uppercase: true },
  floorNumber: { type: Number, required: true, validate: Number.isInteger }, flatType: String, status,
}, options);
flat.index({ societyId: 1, blockId: 1, flatNumber: 1 }, { unique: true });
flat.pre('save', async function () {
  if (!await Block.exists({ _id: this.blockId, societyId: this.societyId })) throw new Error('Flat block must belong to its society');
});
export const Flat = model('Flat', flat);

export const residentTypes = ['OWNER', 'TENANT', 'FAMILY_MEMBER'] as const;
export const roles = { OWNER: 'RESIDENT_OWNER', TENANT: 'RESIDENT_TENANT', FAMILY_MEMBER: 'FAMILY_MEMBER' } as const;
const membership = new Schema({
  userId, societyId, flatId,
  residentType: { type: String, enum: residentTypes, required: true },
  role: { type: String, enum: Object.values(roles), required: true },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE'], default: 'PENDING', required: true },
  approvedBy: { type: oid, ref: 'User' }, approvedAt: Date, moveInDate: Date, moveOutDate: Date,
}, options);
membership.index({ userId: 1, societyId: 1, flatId: 1 }, { unique: true });
membership.index({ userId: 1, status: 1 });
membership.index({ societyId: 1, status: 1, flatId: 1 });
membership.index({ societyId: 1, approvedAt: 1 });
membership.pre('save', async function () {
  if (this.role !== roles[this.residentType] || !await Flat.exists({ _id: this.flatId, societyId: this.societyId })) {
    throw new Error('Membership role and flat must match its resident type and society');
  }
});
export const SocietyMembership = model('SocietyMembership', membership);

const notification = new Schema({
  userId, societyId, title: { type: String, required: true }, message: { type: String, required: true },
  type: { type: String, required: true }, isRead: { type: Boolean, default: false, required: true }, readAt: Date,
}, options);
notification.index({ userId: 1, societyId: 1, isRead: 1 });
notification.index({ userId: 1, societyId: 1, createdAt: -1 });
export const Notification = model('Notification', notification);

// These collections define the status and scope read by the dashboard.
const flatStatus = { societyId, flatId, status: { type: String, required: true } };
const scopedActivity = <T extends Pick<Schema, 'index'>>(schema: T): T => {
  schema.index({ societyId: 1, flatId: 1, status: 1 }).index({ societyId: 1, createdAt: -1 });
  return schema;
};
export type VisitorRecord = {
  societyId: Types.ObjectId; flatId: Types.ObjectId; status: string; createdAt: Date; updatedAt: Date;
  fullName?: string; purpose?: string; expectedAt?: Date; checkedInAt?: Date; checkedOutAt?: Date;
  gateId?: Types.ObjectId; guardId?: Types.ObjectId; category?: string; vehicleNumber?: string;
  approvalExpiresAt?: Date; decisionBy?: Types.ObjectId; decidedAt?: Date; lastGateActorId?: Types.ObjectId;
};
export const Visitor = model('Visitor', scopedActivity(new Schema<VisitorRecord>({
  ...flatStatus, fullName: String, purpose: String, expectedAt: Date, checkedInAt: Date,
  gateId: { type: oid, ref: 'Gate' }, guardId: { type: oid, ref: 'SecurityGuard' },
  category: String, vehicleNumber: String, approvalExpiresAt: Date, checkedOutAt: Date,
  decisionBy: { type: oid, ref: 'User' }, decidedAt: Date, lastGateActorId: { type: oid, ref: 'User' },
}, options)).index({ societyId: 1, checkedInAt: 1 }));
export const Delivery = model('Delivery', scopedActivity(new Schema({ ...flatStatus, carrier: String }, options)));
export const MaintenanceRequest = model('MaintenanceRequest', scopedActivity(new Schema({
  ...flatStatus, title: String, category: String, priority: String,
}, options)));
export const Notice = model('Notice', new Schema({
  societyId, blockId: { type: oid, ref: 'Block' }, title: String, category: String,
  publishedAt: { type: Date, required: true }, expiresAt: Date,
}, options).index({ societyId: 1, blockId: 1, publishedAt: 1 }).index({ societyId: 1, publishedAt: -1 }));
export const NoticeRead = model('NoticeRead', new Schema({
  userId, societyId, noticeId: { type: oid, ref: 'Notice', required: true },
}, options).index({ societyId: 1, userId: 1, noticeId: 1 }, { unique: true }));

export const residentModels = [Society, Block, Flat, SocietyMembership, Notification, Visitor, Delivery, MaintenanceRequest, Notice, NoticeRead];
