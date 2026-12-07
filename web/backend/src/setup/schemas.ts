import { z } from 'zod';
import { validTimezone } from '../../../../backend/src/resident/models';
import { objectId } from '../../../../backend/src/auth/schemas';

const line = z.string().trim().max(160);
const description = z.string().trim().max(2000);
const e164 = z.string().trim().regex(/^\+[1-9]\d{7,14}$/);
const https = z.url({ protocol: /^https$/ }).max(600);
const integer = (max: number) => z.number().int().min(0).max(max);
export const blockCode = line.regex(/^[A-Z0-9-]{1,12}$/);
export const moduleNames = ['visitors', 'deliveries', 'dailyHelp', 'parking', 'maintenance', 'notices', 'amenities', 'billing', 'events', 'helpdesk', 'emergency', 'reports'] as const;
export const moduleSettings = z.partialRecord(z.enum(moduleNames), z.boolean());
export const societyTypes = ['APARTMENT', 'RESIDENTIAL_COMPLEX', 'BUNGALOW_SOCIETY', 'VILLA_COMMUNITY', 'TOWNSHIP', 'ROW_HOUSE_SOCIETY', 'OTHER'] as const;
export const basic = z.strictObject({
  name: line.min(1), type: z.enum([...societyTypes, 'GATED_COMMUNITY', 'COOPERATIVE']).optional(),
  registrationNumber: line.optional(), registrationDate: z.iso.date().optional(), establishmentYear: integer(2200).min(1800).optional(),
  description: description.optional(), email: z.email().max(254).optional(), contact: e164.optional(), alternateContact: e164.optional(), website: https.optional(),
});
export const address = z.strictObject({
  line1: line.optional(), line2: line.optional(), landmark: line.optional(), area: line.optional(), district: line.optional(),
  city: line.optional(), state: line.optional(), country: z.string().regex(/^[A-Z]{2}$/).optional(), postalCode: line.optional(),
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(),
  timezone: z.string().max(100).refine(validTimezone, 'Enter an IANA timezone').optional(),
  // Location master references (see location.ts). When sent, they decide country, state, city and postal code.
  countryId: objectId.optional(), stateId: objectId.optional(), cityId: objectId.optional(), postalCodeId: objectId.optional(),
});
export const building = z.strictObject({
  code: blockCode, name: line.min(1), floors: integer(100).min(1), flatsPerFloor: integer(50).min(1),
  flatType: line.optional(), basementFloors: integer(10).optional(), lifts: integer(30).optional(),
  numbering: z.enum(['COMPACT', 'DASHED']).default('COMPACT'),
});
export const infrastructure = z.strictObject({
  blocks: z.array(building).max(20).optional(), entryGates: integer(30).optional(), exitGates: integer(30).optional(),
  parkingSlots: integer(1000).optional(), visitorParking: integer(300).optional(),
});
export const committeeEntry = z.strictObject({ phone: e164, position: z.enum(['ADMINISTRATOR', 'CHAIRMAN', 'SECRETARY', 'TREASURER', 'MANAGER', 'MEMBER']) });
export const management = z.strictObject({
  committee: z.array(committeeEntry).max(30).optional(), officeContact: e164.optional(), workingHours: line.optional(),
});
export const emergencyContact = z.strictObject({ name: line.min(1), phone: e164 });
export const security = z.strictObject({
  visitorApproval: z.boolean().optional(), qrPasses: z.boolean().optional(), deliveryApproval: z.boolean().optional(),
  dailyHelp: z.boolean().optional(), sos: z.boolean().optional(), securityContact: e164.optional(),
  amenities: z.array(line.min(1)).max(30).optional(), emergencyContacts: z.array(emergencyContact).max(20).optional(),
});
export const billing = z.strictObject({
  cycle: z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY']).optional(), calculation: z.enum(['FLAT_RATE', 'AREA_BASED']).optional(),
  chargeMinor: integer(100000000).optional(), dueDay: integer(28).min(1).optional(), lateFeeMinor: integer(100000000).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), financialYearStartMonth: integer(12).min(1).optional(),
  invoicePrefix: line.optional(), receiptPrefix: line.optional(), onlinePaymentsRequested: z.boolean().optional(),
});
export const branding = z.strictObject({ logo: https.optional(), cover: https.optional() });
const contact = z.strictObject({
  officeMobile: e164.optional(), officeEmail: z.email().max(254).optional(), emergencyMobile: e164.optional(),
  securityMobile: e164.optional(), website: https.optional(), officeOpeningTime: z.iso.time({ precision: -1 }).optional(),
  officeClosingTime: z.iso.time({ precision: -1 }).optional(),
});
export const setup = z.strictObject({
  contact: contact.optional(),
  wizardStep: integer(7).optional(),
  basic: basic.optional(), address: address.optional(), infrastructure: infrastructure.optional(), management: management.optional(),
  security: security.optional(), billing: billing.optional(), branding: branding.optional(), modules: moduleSettings.optional(),
});
export const documentKinds = ['LOGO', 'COVER', 'REGISTRATION', 'PAN', 'GST', 'BYLAWS', 'RULES', 'FIRE_SAFETY', 'OCCUPANCY', 'OTHER'] as const;
export const documentUpload = z.strictObject({
  kind: z.enum(documentKinds), name: z.string().trim().min(1).max(120).regex(/^[\w .()-]+$/),
  mime: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
  content: z.string().min(4).max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export const statusChange = z.strictObject({ status: z.enum(['INACTIVE', 'SUSPENDED', 'ARCHIVED']) });
export const listQuery = z.strictObject({
  city: line.optional(), state: line.optional(),
  q: z.string().trim().max(80).optional(), page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED']).optional(),
  sort: z.enum(['name', 'newest']).default('name'),
});
export const administratorInput = z.strictObject({
  fullName: line.min(1).max(100).optional(), mobileNumber: e164, email: z.email().max(254).optional(),
  designation: line.optional(), status: z.enum(['PENDING', 'APPROVED']).default('PENDING'),
});
export const registration = z.strictObject({
  basic: basic.extend({ type: z.enum(societyTypes) }),
  address: address.extend({ country: address.shape.country.unwrap().default('IN'), timezone: address.shape.timezone.unwrap().default('Asia/Kolkata') }),
  branding: branding.optional(),
  contact: contact.optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).default('ACTIVE'),
  administrator: administratorInput.optional(),
  /** Registers the society although one like it exists; set after the operator confirms. */
  allowDuplicate: z.boolean().optional(),
}).refine(data => data.address.country !== 'IN' || data.address.postalCode === undefined || /^\d{6}$/.test(data.address.postalCode),
  { path: ['address', 'postalCode'], message: 'Enter a six-digit Indian PIN code' });
export const recordStatus = z.enum(['ACTIVE', 'INACTIVE']);
export const unitInput = z.strictObject({
  blockId: objectId, floorNumber: z.number().int().min(-10).max(100), flatNumber: line.min(1).max(24),
  flatType: line.optional(), status: recordStatus.optional(),
});
export const floorInput = z.strictObject({
  blockId: objectId, floorNumber: z.number().int().min(-10).max(100), label: line.optional(),
});
export const named = z.strictObject({ name: line.min(1) });
export const gateInput = named.extend({ direction: z.enum(['ENTRY', 'EXIT', 'BOTH']) });
export const parkingInput = named.extend({ visitor: z.boolean().default(false) });
export type Setup = z.infer<typeof setup>;
