import { z } from 'zod';

/** Quick actions on the dashboard. Each one is shown only when the session holds its write permission. */
export const quickActions = [
  { key: 'resident', label: 'Add Resident', permission: 'residents:create', tint: 'blue', path: '/admin/residents' },
  { key: 'visitor', label: 'Invite Visitor', permission: 'visitors:create', tint: 'violet', path: '/admin/visitors/invitations' },
  { key: 'delivery', label: 'Log Delivery', permission: 'deliveries:create', tint: 'amber', path: '/admin/deliveries' },
  { key: 'notice', label: 'Create Notice', permission: 'notices:publish', tint: 'cyan', path: '/admin/notices' },
  { key: 'maintenance', label: 'Raise Maintenance Request', permission: 'maintenance:create', tint: 'rose', path: '/admin/maintenance/requests' },
  { key: 'booking', label: 'Book Amenity', permission: 'amenities:book', tint: 'green', path: '/admin/bookings' },
] as const;
export type QuickAction = typeof quickActions[number];
export type QuickActionKey = QuickAction['key'];

export const availableActions = (permissions: readonly string[]) => quickActions.filter(action => permissions.includes(action.permission));

// Option lists match the API's validation in web/backend/src/admin-actions.ts.
export const visitorCategories = ['Guest', 'Delivery', 'Cab', 'Domestic staff', 'Service provider', 'Contractor', 'Vehicle', 'Other'] as const;
export const maintenanceCategories = ['Plumbing', 'Electrical', 'Carpentry', 'Cleaning', 'Lift', 'Security', 'Common area', 'Other'] as const;
export const maintenancePriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export const noticeCategories = ['General', 'Maintenance', 'Security', 'Event', 'Billing', 'Emergency'] as const;
export const countryCodes = ['+91', '+971', '+1', '+44', '+61', '+65'] as const;

const required = (label: string, max: number) => z.string().trim().min(1, label + ' is required').max(max, label + ' is too long');
const flatId = z.string().regex(/^[a-f0-9]{24}$/, 'Select a flat');
const pick = (label: string) => z.string().regex(/^[a-f0-9]{24}$/, 'Select ' + label);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a date');
const optionalDate = z.union([z.literal(''), date]);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Select a time');

export const forms = {
  resident: z.object({
    fullName: required('Full name', 100), countryCode: z.enum(countryCodes),
    mobileNumber: z.string().trim().regex(/^[\d ()-]{6,24}$/, 'Enter a valid mobile number'),
    email: z.union([z.literal(''), z.email('Enter a valid email address').max(254)]), flatId,
    residentType: z.enum(['OWNER', 'TENANT']), moveInDate: optionalDate,
  }),
  visitor: z.object({
    flatId, gateId: pick('an entry gate'), fullName: required('Visitor name', 80), purpose: required('Purpose', 120),
    category: z.enum(visitorCategories), vehicleNumber: z.string().trim().toUpperCase().regex(/^([A-Z0-9 -]{4,16})?$/, 'Use 4–16 letters or digits'),
    expectedDate: date,
  }).refine(row => !['Cab', 'Vehicle'].includes(row.category) || row.vehicleNumber.length > 0, { path: ['vehicleNumber'], message: 'Vehicle number is required' }),
  delivery: z.object({ flatId, carrier: required('Courier or sender', 60) }),
  notice: z.object({
    title: required('Title', 150), category: z.enum(noticeCategories), body: required('Message', 5000), expiresOn: optionalDate,
  }),
  maintenance: z.object({
    flatId, title: required('Title', 120), category: z.enum(maintenanceCategories), priority: z.enum(maintenancePriorities),
  }),
  booking: z.object({
    amenityId: pick('an amenity'), flatId, userId: pick('a resident'), date, startTime: time, endTime: time,
  }).refine(row => row.endTime > row.startTime, { path: ['endTime'], message: 'End time must be after the start time' }),
} satisfies Record<QuickActionKey, z.ZodType>;
export type FormValues = { [K in QuickActionKey]: z.input<typeof forms[K]> };

/** Converts form values into the API body: drops empty optional fields and attaches the idempotency key. */
export function payload(key: QuickActionKey, values: Record<string, unknown>, submissionId: string) {
  const body = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '' && value !== undefined));
  return key === 'resident' ? body : { ...body, submissionId };
}

export const successMessage: Record<QuickActionKey, (status: string) => string> = {
  resident: status => status === 'APPROVED' ? 'Resident added. They can sign in to the MyEgate app with their mobile OTP.'
    : 'Resident added and sent for Society Admin approval.',
  visitor: () => 'Visitor pass issued. The flat has been notified.',
  delivery: () => 'Delivery logged. The flat has been notified.',
  notice: () => 'Notice published to residents.',
  maintenance: () => 'Maintenance request raised.',
  booking: () => 'Amenity booked.',
};
