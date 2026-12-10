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
  // Optional links to the location master (backend/src/locations). The text fields above stay the display copy that
  // existing readers use; linking a society through the Admin Portal fills both.
  countryId: { type: oid, ref: 'Country' }, stateId: { type: oid, ref: 'State' }, cityId: { type: oid, ref: 'City' },
  postalCodeId: { type: oid, ref: 'PostalCode' }, locality: String,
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
}, options).index({ status: 1, city: 1, state: 1 }).index({ city: 1, state: 1 }).index({ status: 1, name: 1 })
  .index({ cityId: 1, status: 1 }, { partialFilterExpression: { cityId: { $exists: true } } })
  // Society lists of the Super Admin dashboard, newest or oldest first.
  .index({ status: 1, createdAt: -1 }));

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
/** NEEDS_INFORMATION: a self-onboarding request the society office sent back to the resident; it is still open. */
export const membershipStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE', 'CANCELLED', 'NEEDS_INFORMATION'] as const;
/** Statuses of a request that is still waiting on the resident or the society office. */
export const openRequestStatuses = ['PENDING', 'NEEDS_INFORMATION'] as const;
const membership = new Schema({
  userId, societyId, flatId,
  residentType: { type: String, enum: residentTypes, required: true },
  role: { type: String, enum: Object.values(roles), required: true },
  status: { type: String, enum: membershipStatuses, default: 'PENDING', required: true },
  approvedBy: { type: oid, ref: 'User' }, approvedAt: Date, moveInDate: Date, moveOutDate: Date,
  // Join-request lifecycle. A join request is a PENDING membership, so the Admin Portal approval queue sees it too.
  requestedAt: Date, decisionReason: { type: String, maxlength: 500 },
  statusHistory: { type: [new Schema({
    status: { type: String, enum: membershipStatuses, required: true }, at: { type: Date, required: true },
    by: { type: oid, ref: 'User', required: true }, reason: { type: String, maxlength: 500 },
  }, { _id: false, strict: 'throw' })], default: undefined },
  // Self-onboarding (resident app registration). All optional: memberships created by other flows never carry them.
  source: { type: String, enum: ['SELF_ONBOARDING'] },
  /** The resident type the resident asked for; the society office confirms the type on approval and may change it. */
  requestedResidentType: { type: String, enum: residentTypes },
  /** Human-readable request number shown to the resident and the society office, e.g. MEG-7KQ4-X2PD. */
  requestReference: String,
  /** The resident's user id while a self-onboarding request is open; a unique index allows one open request per resident. */
  onboardingOpenKey: { type: String, select: false },
  requestedInformation: { type: String, maxlength: 1000 }, informationRequestedAt: Date,
  informationResponse: { type: String, maxlength: 1000 }, informationProvidedAt: Date,
  reviewedBy: { type: oid, ref: 'User' }, reviewedAt: Date,
  onboardingCompletedAt: Date,
}, options);
membership.index({ userId: 1, societyId: 1, flatId: 1 }, { unique: true });
membership.index({ requestReference: 1 }, { unique: true, partialFilterExpression: { requestReference: { $type: 'string' } } });
membership.index({ onboardingOpenKey: 1 }, { unique: true, partialFilterExpression: { onboardingOpenKey: { $type: 'string' } } });
membership.index({ societyId: 1, status: 1, requestedAt: -1 });
membership.index({ flatId: 1, status: 1 });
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
  data: { type: new Schema({ resourceType: String, resourceId: String, app: String }, { _id: false, strict: 'throw' }), default: undefined },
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
  mobileNumber?: string; visitorCount?: number; notes?: string; source?: 'GATE' | 'PASS' | 'SYNC'; visitorType?: string;
  passId?: Types.ObjectId; invitationId?: Types.ObjectId; createdBy?: Types.ObjectId; approvalRequestedAt?: Date;
  approvalRequestCount?: number; cancelledAt?: Date; cancelReason?: string; rejectionReason?: string; vehicleType?: string; photoKey?: string; checkInGateId?: Types.ObjectId; checkOutGateId?: Types.ObjectId;
  company?: string; checkedInBy?: Types.ObjectId; checkedOutBy?: Types.ObjectId; checkInNote?: string; checkOutNote?: string;
  expectedDepartureAt?: Date; preCheckoutStatus?: typeof preCheckoutStatuses[number]; preCheckoutNote?: string;
  preCheckoutRequestedAt?: Date; preCheckoutRequestedBy?: Types.ObjectId; preCheckoutConfirmedAt?: Date; preCheckoutConfirmedBy?: Types.ObjectId;
};
/** Pre check-out is only an expected departure announced by the household. It never changes the visit status: a guard records the exit. */
export const preCheckoutStatuses = ['NOT_REQUESTED', 'REQUESTED', 'CONFIRMED_BY_GUARD', 'CANCELLED'] as const;
export const visitorStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED'] as const;
export const visitorTypes = ['ONE_TIME', 'FREQUENT', 'PRE_APPROVED', 'WALK_IN', 'SERVICE_PROVIDER'] as const;
export const Visitor = model('Visitor', scopedActivity(new Schema<VisitorRecord>({
  ...flatStatus, fullName: String, purpose: String, expectedAt: Date, checkedInAt: Date,
  gateId: { type: oid, ref: 'Gate' }, guardId: { type: oid, ref: 'SecurityGuard' },
  category: String, vehicleNumber: String, approvalExpiresAt: Date, checkedOutAt: Date,
  decisionBy: { type: oid, ref: 'User' }, decidedAt: Date, lastGateActorId: { type: oid, ref: 'User' },
  // Fields shared with the Guard API (guard-app/backend/src/models/shared.ts). One Visitor document is one visit log entry.
  mobileNumber: String, visitorCount: Number, notes: String, source: { type: String, enum: ['GATE', 'PASS', 'SYNC'] },
  visitorType: { type: String, enum: visitorTypes }, passId: { type: oid, ref: 'VisitorPass' }, invitationId: { type: oid, ref: 'VisitorInvitation' },
  createdBy: { type: oid, ref: 'User' }, approvalRequestedAt: Date, approvalRequestCount: Number, cancelledAt: Date, cancelReason: String,
  rejectionReason: String, vehicleType: String, photoKey: String,
  checkInGateId: { type: oid, ref: 'Gate' }, checkOutGateId: { type: oid, ref: 'Gate' },
  company: String, checkedInBy: { type: oid, ref: 'User' }, checkedOutBy: { type: oid, ref: 'User' }, checkInNote: String, checkOutNote: String,
  expectedDepartureAt: Date, preCheckoutStatus: { type: String, enum: preCheckoutStatuses }, preCheckoutNote: String,
  preCheckoutRequestedAt: Date, preCheckoutRequestedBy: { type: oid, ref: 'User' },
  preCheckoutConfirmedAt: Date, preCheckoutConfirmedBy: { type: oid, ref: 'User' },
}, options)).index({ societyId: 1, checkedInAt: 1 }).index({ societyId: 1, status: 1, approvalExpiresAt: 1 })
  .index({ societyId: 1, flatId: 1, createdAt: -1 }).index({ invitationId: 1 }, { sparse: true }));
export const Delivery = model('Delivery', scopedActivity(new Schema({ ...flatStatus, carrier: String,
  // Written by the Guard API (Parcel, same collection) and by the office when it hands a parcel over (Admin Portal).
  collectedAt: Date, collectedByName: String, collectionHandledBy: { type: oid, ref: 'User' } }, options)));
export const MaintenanceRequest = model('MaintenanceRequest', scopedActivity(new Schema({
  ...flatStatus, title: String, category: String, priority: String,
  // Set when a resident raises the request from the Resident App (resident/maintenance-requests.ts).
  description: { type: String, maxlength: 1000 }, createdBy: { type: oid, ref: 'User' }, source: { type: String, enum: ['ADMIN', 'RESIDENT'] },
  // Set by the society office in the Admin Portal (web/backend/src/service-desk-admin.ts).
  assignedTo: { type: String, maxlength: 80 }, officeNote: { type: String, maxlength: 500 }, resolvedAt: Date,
}, options)));
export const Notice = model('Notice', new Schema({
  societyId, blockId: { type: oid, ref: 'Block' }, title: String, category: String,
  body: { type: String, maxlength: 5000 }, createdBy: { type: oid, ref: 'User' },
  /** When the notice becomes visible (its status must also allow it). A draft carries its planned time. */
  publishedAt: { type: Date, required: true }, expiresAt: Date,
  // Notice board fields; absent on older notices, which count as published to everybody. See notices/service.ts.
  status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'ARCHIVED'] },
  priority: { type: String, enum: ['NORMAL', 'IMPORTANT', 'URGENT'] }, isPinned: Boolean,
  targetAudience: { type: String, enum: ['ALL_RESIDENTS', 'OWNERS_ONLY', 'TENANTS_ONLY', 'SELECTED_BLOCKS'] },
  targetBlockIds: { type: [{ type: oid, ref: 'Block' }], default: undefined }, createdByRole: String, updatedBy: { type: oid, ref: 'User' },
  attachments: { type: [new Schema({ name: String, mime: String, bytes: Number }, { strict: 'throw' })], default: undefined },
}, options).index({ societyId: 1, blockId: 1, publishedAt: 1 }).index({ societyId: 1, publishedAt: -1 }));
export const NoticeRead = model('NoticeRead', new Schema({
  userId, societyId, noticeId: { type: oid, ref: 'Notice', required: true },
  membershipId: { type: oid, ref: 'SocietyMembership' }, readAt: Date,
}, options).index({ societyId: 1, userId: 1, noticeId: 1 }, { unique: true }));
/** Bytes of a notice attachment, kept apart so listing notices never loads files. `_id` equals the attachment's id on the notice. */
export const NoticeAttachment = model('NoticeAttachment', new Schema({
  societyId, noticeId: { type: oid, ref: 'Notice', required: true }, content: { type: Buffer, required: true },
}, options).index({ noticeId: 1 }));

export const residentModels = [Society, Block, Flat, SocietyMembership, Notification, Visitor, Delivery, MaintenanceRequest, Notice, NoticeRead, NoticeAttachment];
