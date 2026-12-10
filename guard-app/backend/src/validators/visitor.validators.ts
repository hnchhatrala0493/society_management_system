import { z } from 'zod';
import { APPROVAL_STATUS, DELIVERY_CATEGORIES, LIFECYCLE_STATUS, SERVICE_TYPES, VEHICLE_TYPES, VISIT_STATUS, VISITOR_STATUS } from '../constants';
import { categoryCsv, categoryInput, clientRequestId, countryCode, dateRange, looseEnum, mobileNumber, multiline, objectId, page, storageKey, text, vehicleNumber } from './common';

const base = {
  /** Idempotency key. `submissionId` is accepted for older app builds. */
  clientRequestId: clientRequestId.optional(), submissionId: clientRequestId.optional(),
  flatId: objectId, name: text(80), purpose: text(120),
  mobileNumber: mobileNumber.optional(), countryCode,
  visitorCount: z.number().int().min(1).max(50).optional(),
  vehicleNumber: vehicleNumber.optional(), vehicleType: looseEnum(VEHICLE_TYPES).optional(),
  photoKey: storageKey.optional(), notes: multiline(500).optional(), company: text(80).optional(),
  requestApproval: z.boolean().optional(),
};
const withKey = <T extends { clientRequestId?: string; submissionId?: string }>(value: T, ctx: z.RefinementCtx) => {
  const key = value.clientRequestId ?? value.submissionId;
  if (!key) ctx.addIssue({ code: 'custom', path: ['clientRequestId'], message: 'clientRequestId is required' });
  const { submissionId: _ignored, ...rest } = value;
  return { ...rest, clientRequestId: key! };
};

export const createVisitorBody = z.strictObject({
  ...base, category: categoryInput,
  deliveryCategory: looseEnum(DELIVERY_CATEGORIES).optional(), serviceType: looseEnum(SERVICE_TYPES).optional(),
}).superRefine((value, ctx) => {
  if (value.category === 'Cab' && !value.vehicleNumber) ctx.addIssue({ code: 'custom', path: ['vehicleNumber'], message: 'Vehicle number is required for cabs' });
  if (['Service Provider', 'Contractor'].includes(value.category) && !value.mobileNumber) {
    ctx.addIssue({ code: 'custom', path: ['mobileNumber'], message: 'Mobile number is required for service providers and contractors' });
  }
  if (value.category === 'Delivery' && !value.deliveryCategory) ctx.addIssue({ code: 'custom', path: ['deliveryCategory'], message: 'Delivery category is required' });
}).transform(withKey);

export const createDeliveryBody = z.strictObject({ ...base, deliveryCategory: looseEnum(DELIVERY_CATEGORIES), company: text(80) })
  .transform(withKey).transform(value => ({ ...value, category: 'Delivery' as const }));
export const createCabBody = z.strictObject({ ...base, vehicleNumber, company: text(80).optional() })
  .transform(withKey).transform(value => ({ ...value, category: 'Cab' as const }));
export const createServiceVisitBody = z.strictObject({ ...base, mobileNumber, serviceType: looseEnum(SERVICE_TYPES), contractor: z.boolean().optional() })
  .transform(withKey).transform(({ contractor, ...value }) => ({ ...value, category: contractor ? 'Contractor' as const : 'Service Provider' as const }));

export const updateVisitorBody = z.strictObject({
  // No default here: an injected countryCode would count as a change, so a notes-only edit after the resident decision was refused
  // (VISITOR_LOCKED) and an empty body passed the "at least one field" check. The service still assumes +91 for a bare number.
  name: text(80).optional(), purpose: text(120).optional(), mobileNumber: mobileNumber.optional(), countryCode: countryCode.unwrap().optional(),
  visitorCount: z.number().int().min(1).max(50).optional(), vehicleNumber: vehicleNumber.optional(),
  vehicleType: looseEnum(VEHICLE_TYPES).optional(), photoKey: storageKey.optional(), notes: multiline(500).optional(), company: text(80).optional(),
}).refine(value => Object.keys(value).length > 0, 'Provide at least one field');

export const cancelBody = z.strictObject({ reason: text(200).optional() }).default({});
export const visitorListQuery = z.strictObject({
  ...page, ...dateRange,
  status: looseEnum(VISITOR_STATUS).optional(), approvalStatus: looseEnum(APPROVAL_STATUS).optional(), visitStatus: looseEnum(VISIT_STATUS).optional(),
  category: categoryCsv.optional(), flatId: objectId.optional(), search: text(60).optional(),
  lifecycleStatus: looseEnum(LIFECYCLE_STATUS).optional(),
  scope: z.enum(['gate', 'society']).default('gate'),
});
export const categoryPageQuery = z.strictObject({ ...page, category: categoryCsv.optional() });
export const historyQuery = z.strictObject({ ...page, ...dateRange, category: categoryCsv.optional(), flatId: objectId.optional() });

// API v1 additions
export const visitorSearchQuery = z.strictObject({ ...page, q: text(60, 2), status: looseEnum(VISITOR_STATUS).optional() });
export const checkedOutQuery = z.strictObject({ ...page, ...dateRange });
export const overstayQuery = z.strictObject({ ...page, minutes: z.coerce.number().int().min(15).max(24 * 60).optional() });
export const approvalListQuery = z.strictObject({ ...page, ...dateRange, category: categoryCsv.optional() });

// Visitor management: QR validation, check-in, walk-ins and check-out. `gateId` may only confirm the guard's own gate.
const verificationNote = multiline(300).optional();
export const qrValidateBody = z.strictObject({ qrToken: z.string().trim().min(16).max(512).optional(), entryCode: z.string().trim().min(10).max(14).optional(),
  intent: z.enum(['CHECK_IN', 'CHECK_OUT']).default('CHECK_IN') })
  .refine(value => Boolean(value.qrToken) !== Boolean(value.entryCode), 'Send qrToken or entryCode');
export const invitationCheckInBody = z.strictObject({ invitationId: objectId, gateId: objectId, verificationNote,
  visitorCount: z.number().int().min(1).max(50).optional(), vehicleNumber: vehicleNumber.optional() });
/** Turning away a guest whose QR this guard has just validated; the reason is sent to the household. */
export const qrRefuseBody = z.strictObject({ invitationId: objectId, gateId: objectId, reason: text(200, 3) });
const { requestApproval: _derived, ...manual } = base;
export const manualCheckInBody = z.strictObject({ ...manual, mobileNumber, category: categoryInput, gateId: objectId.optional(), verificationNote,
  deliveryCategory: looseEnum(DELIVERY_CATEGORIES).optional(), serviceType: looseEnum(SERVICE_TYPES).optional() }).transform(withKey);
export const checkOutBody = z.strictObject({ gateId: objectId.optional(), verificationNote }).default({});
export const insideQuery = z.strictObject({ ...page, category: categoryCsv.optional(), search: text(60).optional(), blockId: objectId.optional(), flatId: objectId.optional() });
export const escalateBody = z.strictObject({ reason: text(200).optional() }).default({});
