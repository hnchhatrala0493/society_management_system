import { z } from 'zod';

/*
 * What a society can configure. This one list drives the validation, the stored schema, the Admin Web form and the Resident
 * App form. Pure data: no database access, so every API can import it.
 *
 * `store` says who owns a value:
 *  - (none)   SocietySettings.<category>.<key>
 *  - 'flag'   an older top-level switch of SocietySettings that the Guard API and the portal already read
 *  - 'policy' VehiclePolicy, shared with the Parking page
 * The general and maintenance categories are owned by Society and MaintenanceSetting (service.ts).
 * Every default is what the product did before the setting existed.
 */
export type FieldType = 'boolean' | 'integer' | 'money' | 'text' | 'multiline' | 'email' | 'phone' | 'url' | 'date' | 'datetime' | 'select' | 'choices' | 'list';
export type Field = {
  key: string; label: string; type: FieldType; help?: string; group?: string;
  min?: number; max?: number; options?: readonly (readonly [string, string])[];
  /** Integers become null when empty; texts may be empty. */
  optional?: boolean;
  default?: unknown; store?: 'flag' | 'policy'; flag?: string;
  /** Society.moduleConfig key: when the platform switched that module off, the field is locked at false. */
  module?: string;
  /** Asked before saving: on any change, or only when a switch is turned off or on. */
  confirm?: { text: string; when?: 'off' | 'on' };
  /** A date and time that must be in the future when it is saved. */
  future?: boolean;
};
export type Category = { key: string; path: string; title: string; description: string; icon: string; fields: Field[] };

const on = (key: string, label: string, help?: string, more: Partial<Field> = {}): Field => ({ key, label, type: 'boolean', default: true, ...(help && { help }), ...more });
const off = (key: string, label: string, help?: string, more: Partial<Field> = {}): Field => on(key, label, help, { default: false, ...more });
const whole = (key: string, label: string, min: number, max: number, more: Partial<Field> = {}): Field => ({ key, label, type: 'integer', min, max, ...more });
const cap = (key: string, label: string, min: number, max: number, help: string, more: Partial<Field> = {}) => whole(key, label, min, max, { optional: true, default: null, help, ...more });
const text = (key: string, label: string, max: number, more: Partial<Field> = {}): Field => ({ key, label, type: 'text', max, optional: true, ...more });

export const publishingRoles = [['SOCIETY_MANAGER', 'Society manager'], ['COMMITTEE_MEMBER', 'Committee member'], ['ACCOUNTANT', 'Accountant'], ['SECURITY_SUPERVISOR', 'Security supervisor'], ['MAINTENANCE_MANAGER', 'Maintenance manager']] as const;
export const committeePositions = [['CHAIRMAN', 'Chairman'], ['SECRETARY', 'Secretary'], ['TREASURER', 'Treasurer'], ['MANAGER', 'Manager'], ['MEMBER', 'Committee member']] as const;
const codes = (list: readonly (readonly [string, string])[]) => list.map(([code]) => code);

/** Maintenance mode of one app. Each app is its own category, so it is saved, dated and audited on its own. */
function maintenanceMode(key: string, path: string, title: string, app: string, heading: string, message: string, warning: string): Category {
  return { key, path, title, icon: 'construct', description: 'Show a maintenance screen in the ' + app, fields: [
    off('enabled', 'Maintenance mode', 'While on, the ' + app + ' of this society shows the maintenance screen. The server enforces it.', { confirm: { text: warning, when: 'on' } }),
    text('title', 'Maintenance title', 80, { optional: false, min: 3, default: heading, group: 'What people see' }),
    { key: 'message', label: 'Maintenance message', type: 'multiline', max: 500, default: message, group: 'What people see' },
    { key: 'expectedEndAt', label: 'Expected completion', type: 'datetime', optional: true, default: '', future: true, group: 'What people see',
      help: 'Optional. Shown to people as an estimate; maintenance stays on until you switch it off.' },
  ] };
}
export const maintenanceModeKeys = { residentApp: 'residentAppMaintenance', guardApp: 'guardAppMaintenance' } as const;

export const categories: Category[] = [
  { key: 'general', path: 'general', title: 'General', icon: 'business', description: 'Name, address and office contacts', fields: [
    text('name', 'Society name', 160, { optional: false, group: 'Identity', confirm: { text: 'Residents and guards will see the new society name.' } }),
    text('registrationNumber', 'Registration number', 160, { group: 'Identity' }),
    { key: 'logo', label: 'Logo link', type: 'url', optional: true, group: 'Identity', help: 'A public https:// link to the logo image.' },
    { key: 'description', label: 'Description', type: 'multiline', max: 2000, optional: true, group: 'Identity' },
    text('address', 'Address', 160, { group: 'Address' }),
    text('city', 'City', 160, { group: 'Address' }),
    text('state', 'State', 160, { group: 'Address' }),
    text('country', 'Country', 2, { optional: false, min: 2, group: 'Address', help: 'Two-letter code, for example IN.' }),
    text('postalCode', 'Pincode', 20, { group: 'Address' }),
    { key: 'contactEmail', label: 'Contact email', type: 'email', optional: true, group: 'Contact' },
    { key: 'contactMobile', label: 'Contact mobile', type: 'phone', optional: true, group: 'Contact' },
    { key: 'officePhone', label: 'Office contact number', type: 'phone', optional: true, group: 'Contact' },
  ] },
  { key: 'maintenance', path: 'maintenance', title: 'Maintenance', icon: 'receipt', description: 'Billing cycle, amount and late charges', fields: [
    { key: 'enabled', label: 'Maintenance billing', type: 'boolean', module: 'billing', help: 'When off, no new invoices are issued. Earlier invoices are kept.', confirm: { text: 'New maintenance invoices will stop. Invoices already issued are kept.', when: 'off' } },
    { key: 'frequency', label: 'Billing frequency', type: 'select', options: [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['YEARLY', 'Yearly']], group: 'Billing', confirm: { text: 'The new billing cycle applies to future invoices only.' } },
    { key: 'amountMinor', label: 'Default maintenance amount', type: 'money', min: 0, max: 100_000_000, group: 'Billing', help: 'Per flat and billing period. Extra charges and amounts for single flats stay in Billing.', confirm: { text: 'The new amount applies to future invoices only.' } },
    { key: 'billingStart', label: 'Billing start date', type: 'date', group: 'Billing', help: 'The day must be from 1 to 28.' },
    whole('dueDays', 'Due date, in days after the period starts', 0, 90, { group: 'Billing' }),
    { key: 'lateFeeEnabled', label: 'Late charges', type: 'boolean', group: 'Late charges' },
    { key: 'lateFeeMinor', label: 'Late fee', type: 'money', min: 0, max: 100_000_000, group: 'Late charges' },
    whole('graceDays', 'Grace days after the due date', 0, 90, { group: 'Late charges' }),
    { key: 'instructions', label: 'Payment instructions', type: 'multiline', max: 1000, optional: true, group: 'Payment', help: 'Shown on new invoices.' },
  ] },
  { key: 'visitors', path: 'visitors', title: 'Visitors', icon: 'people', description: 'Invitations, gate entry and QR passes', fields: [
    on('invitationsEnabled', 'Visitor invitations', 'Residents may invite guests. Open invitations keep working when this is off.', { group: 'Invitations', confirm: { text: 'Residents will not be able to send new invitations.', when: 'off' } }),
    cap('maxGuests', 'Most guests per invitation', 1, 20, 'Leave empty for up to 20.', { group: 'Invitations' }),
    off('guestPhotoRequired', 'Guest photo required', 'The QR pass of a new invitation is issued after the resident adds the guest’s photo.', { group: 'Invitations' }),
    on('walkInApprovalRequired', 'Walk-in approval required', 'A resident must approve before the gate admits a walk-in visitor.', { group: 'Gate', store: 'flag', flag: 'visitorApprovalRequired', confirm: { text: 'Guards will be able to admit walk-in visitors without asking the resident.', when: 'off' } }),
    off('walkInMobileRequired', 'Mobile number required at check-in', 'Guards must enter the mobile number of a walk-in guest.', { group: 'Gate' }),
    on('preCheckoutEnabled', 'Residents may announce a check-out', 'Tells the gate that a visitor is leaving. The guard still records the exit.', { group: 'Gate' }),
    on('qrPassesEnabled', 'QR passes', 'Guards scan QR passes at the gate.', { group: 'QR passes', store: 'flag', flag: 'qrVisitorPassEnabled', module: 'visitors', confirm: { text: 'QR passes, including ones already shared with guests, will stop working at the gate.', when: 'off' } }),
    cap('qrValidityHours', 'QR validity in hours', 1, 24, 'Shortens new one-time passes. Leave empty for the standard validity.', { group: 'QR passes' }),
    cap('frequentPassDays', 'Frequent pass validity in days', 1, 30, 'Shortens new frequent passes. Leave empty for up to 30 days.', { group: 'QR passes' }),
    on('entryExitNotifications', 'Tell residents about entry and exit', 'Approval requests are always sent.', { group: 'Notifications' }),
  ] },
  { key: 'vehicles', path: 'vehicles', title: 'Vehicles', icon: 'car', description: 'Registration, limits and verification', fields: [
    on('registrationEnabled', 'Vehicle registration', 'Residents may add vehicles. Registered vehicles are kept.', { confirm: { text: 'Residents will not be able to register new vehicles.', when: 'off' } }),
    on('approvalRequired', 'Vehicle and parking approval required', 'A new vehicle must be approved before it can use the gate or get a parking slot.', { store: 'policy' }),
    cap('maxTwoWheelersPerFlat', 'Most two-wheelers per flat', 0, 20, 'Leave empty for no limit. Vehicles already registered are kept.', { store: 'policy', group: 'Limits' }),
    cap('maxFourWheelersPerFlat', 'Most four-wheelers per flat', 0, 20, 'Leave empty for no limit. Vehicles already registered are kept.', { store: 'policy', group: 'Limits' }),
    { key: 'registrationFormat', label: 'Number plate check', type: 'select', options: [['IN', 'Indian number plates only'], ['ANY', 'Any number plate']], default: 'IN', store: 'policy', group: 'Verification' },
    off('guardOverrideAllowed', 'Guard may admit an unapproved vehicle', undefined, { store: 'policy', group: 'Verification', confirm: { text: 'This changes which vehicles guards can let in.' } }),
    off('showGuardToResident', 'Show the guard’s name in the vehicle history', undefined, { store: 'policy', group: 'Verification' }),
  ] },
  { key: 'parking', path: 'parking', title: 'Parking', icon: 'parking', description: 'Slots, basements and visitor parking', fields: [
    on('enabled', 'Parking module', 'Switching it off hides parking management from the society staff.', { store: 'flag', flag: 'parkingEnabled', module: 'parking', confirm: { text: 'Parking management will be hidden from the society staff.', when: 'off' } }),
    on('slotManagementEnabled', 'Slot allocation', 'Staff may add parking slots and allocate them.', { group: 'Slots' }),
    { key: 'areas', label: 'Basements and parking areas', type: 'list', max: 30, default: [], group: 'Slots', help: 'One per line, for example Basement 1. When set, a new slot must be in one of them.' },
    on('visitorParkingAvailable', 'Visitor parking', 'Slots may be marked for visitors.', { group: 'Slots' }),
  ] },
  { key: 'amenities', path: 'amenities', title: 'Amenities', icon: 'fitness', description: 'Rules for every amenity booking', fields: [
    on('bookingEnabled', 'Amenity booking', 'Bookings already made are kept.', { module: 'amenities', confirm: { text: 'Residents will not be able to make new bookings.', when: 'off' } }),
    off('approvalRequired', 'Approve every new booking', 'When off, each amenity decides.', { group: 'Booking rules' }),
    cap('maxAdvanceDays', 'Advance booking limit in days', 0, 365, 'Leave empty to use the limit of each amenity.', { group: 'Booking rules' }),
    cap('maxActivePerFlat', 'Most open bookings per flat and amenity', 1, 50, 'Leave empty to use the limit of each amenity.', { group: 'Booking rules' }),
    whole('minCancelHours', 'Cancellation notice in hours', 0, 720, { default: 0, group: 'Booking rules', help: 'The shortest notice for cancelling a new booking.' }),
  ] },
  { key: 'events', path: 'events', title: 'Events', icon: 'calendar', description: 'Rules for new society events', fields: [
    on('enabled', 'Society events', 'When off, events are hidden from residents and none can be published. Records are kept.', { module: 'events', confirm: { text: 'Events will be hidden from residents.', when: 'off' } }),
    on('rsvpRequired', 'New events take RSVPs', undefined, { group: 'RSVP' }),
    cap('maxPerFlat', 'Most attendees per flat', 1, 100, 'Leave empty to decide for each event.', { group: 'RSVP' }),
    on('guestsAllowed', 'Events may allow guests', undefined, { group: 'RSVP' }),
    on('tokensEnabled', 'Events may use entry tokens', undefined, { group: 'RSVP' }),
    whole('rsvpCancelHours', 'RSVP cancellation deadline in hours', 0, 720, { default: 0, group: 'RSVP', help: 'Before a new event starts. 0 means until RSVP closes.' }),
    { key: 'notify', label: 'Tell residents about', type: 'select', options: [['ALL', 'New events and changes'], ['CHANGES', 'Changes and cancellations only']], default: 'ALL', group: 'Notifications' },
  ] },
  { key: 'notifications', path: 'notifications', title: 'Notifications', icon: 'notifications', description: 'What residents are told about', fields: [
    on('push', 'Push notifications', 'Gate updates sent to phones. Approval requests are always sent.'),
    on('visitors', 'Visitor notifications', 'Approval requests are always sent.', { group: 'Categories' }),
    on('maintenance', 'Maintenance reminders', undefined, { group: 'Categories' }),
    on('events', 'Event notifications', undefined, { group: 'Categories' }),
    on('amenities', 'Amenity booking notifications', undefined, { group: 'Categories' }),
    on('noticeBoard', 'Notice board notifications', undefined, { group: 'Categories' }),
  ] },
  { key: 'noticeBoard', path: 'notice-board', title: 'Notice board', icon: 'megaphone', description: 'Publishing roles and expiry', fields: [
    on('enabled', 'Notice board', 'When off, notices are hidden from residents and none can be published. Notices are kept.', { module: 'notices', confirm: { text: 'Notices will be hidden from residents.', when: 'off' } }),
    { key: 'publishingRoles', label: 'Roles that may publish', type: 'choices', options: publishingRoles, default: codes(publishingRoles), group: 'Publishing', help: 'Society Admins can always publish. Other roles also need the publish permission under Roles.' },
    cap('defaultExpiryDays', 'Default expiry in days', 1, 365, 'For a notice without its own expiry. Leave empty for none.', { group: 'Publishing' }),
    { key: 'notify', label: 'Tell residents about', type: 'select', options: [['ALL', 'Every notice'], ['IMPORTANT', 'Important and urgent notices'], ['NONE', 'No notices']], default: 'ALL', group: 'Notifications' },
  ] },
  maintenanceMode('residentAppMaintenance', 'resident-app-maintenance', 'Resident App maintenance', 'Resident App', 'App Under Maintenance', 'We are improving your experience. Please check again later.',
    'Residents of this society will see the maintenance screen and cannot use the Resident App until you switch it off.'),
  maintenanceMode('guardAppMaintenance', 'guard-app-maintenance', 'Guard App maintenance', 'Guard App', 'Guard App Under Maintenance', 'Maintenance is in progress. Visitor check-out, incident reports and emergency contacts remain available.',
    'Guards of this society will only be able to check visitors out, report incidents and see emergency contacts until you switch it off.'),
  { key: 'security', path: 'security', title: 'Security & access', icon: 'shield', description: 'Roles, sign-up and change history', fields: [
    { key: 'committeeRoles', label: 'Approved society roles', type: 'choices', options: committeePositions, default: codes(committeePositions), group: 'Access', help: 'Roles that can be invited to your committee. People who already hold a role keep it.', confirm: { text: 'This changes which roles can be invited to your society.' } },
    on('residentRegistrationEnabled', 'Residents may ask to join', 'New people can request to join the society from the app.', { store: 'flag', flag: 'residentRegistrationEnabled', group: 'Access', confirm: { text: 'New residents will not be able to request to join.', when: 'off' } }),
    off('guardAttendanceRequired', 'Guards must check in for duty', 'Gate work needs an attendance check-in first.', { store: 'flag', flag: 'guardAttendanceRequired', group: 'Access', confirm: { text: 'This changes what guards must do before working at the gate.' } }),
    { key: 'historyDays', label: 'Change history shown', type: 'select', options: [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year'], ['ALL', 'Everything']], default: 'ALL', group: 'Audit', help: 'Only Society Admins see it. Nothing is deleted.' },
    on('adminActionNotifications', 'Tell the other Society Admins about changes', undefined, { group: 'Audit' }),
  ] },
];
export const categoryKeys = categories.map(item => item.key);
/** Categories kept (at least partly) in SocietySettings. */
export const storedCategories = categories.filter(item => !['general', 'maintenance'].includes(item.key));

/* ------------------------------------------------------------------ validation */

const oneLine = /^[^\p{Cc}<>]*$/u, manyLines = /^(?:[^\p{Cc}<>]|[\n\r\t])*$/u;
const phone = z.string().trim().max(24).transform(value => { const plain = value.replace(/[\s()-]/g, ''); return /^[6-9]\d{9}$/.test(plain) ? '+91' + plain : plain; })
  .pipe(z.string().regex(/^(?:\+[1-9]\d{7,14})?$/));
function rule(field: Field): z.ZodType {
  const blank = (type: z.ZodType) => field.optional ? z.union([z.literal(''), type]) : type;
  switch (field.type) {
    case 'boolean': return z.boolean();
    case 'integer': case 'money': { const type = z.number().int().min(field.min!).max(field.max!); return field.optional ? type.nullable() : type; }
    case 'text': return z.string().trim().min(field.optional ? 0 : field.min ?? 1).max(field.max!).regex(oneLine);
    case 'multiline': return z.string().trim().max(field.max!).regex(manyLines);
    case 'email': return blank(z.email().max(254));
    case 'url': return blank(z.url({ protocol: /^https$/ }).max(600));
    case 'phone': return phone;
    case 'date': return z.iso.date();
    // Any offset is accepted and stored in UTC, so every app reads the same moment.
    case 'datetime': return blank(z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString()));
    case 'select': return z.enum(codes(field.options!) as [string, ...string[]]);
    case 'choices': return z.array(z.enum(codes(field.options!) as [string, ...string[]])).refine(list => new Set(list).size === list.length)
      .transform(list => codes(field.options!).filter(code => list.includes(code))); // always in the listed order
    case 'list': return z.array(z.string().trim().min(1).max(100).regex(oneLine)).max(field.max!).refine(list => new Set(list.map(item => item.toLowerCase())).size === list.length);
  }
}
export type Values = Record<string, unknown>;
/** Every value of a category is sent together, with the revision that was read. Unknown keys, such as a societyId, are refused. */
export const categoryBody = (category: Category) => z.strictObject({ revision: z.string().min(8).max(64), values: z.strictObject(Object.fromEntries(category.fields.map(field => [field.key, rule(field)]))) });

/* ------------------------------------------------------------------ storage */

const mongoType = (field: Field) => ['choices', 'list'].includes(field.type) ? { type: [String], default: undefined } : field.type === 'boolean' ? Boolean : field.type === 'integer' ? Number : String;
/** Extra paths of the SocietySettings schema. Both the Resident and the Admin API declare that model and spread this in. */
export const settingsSchemaFields = (oid: unknown) => ({
  ...Object.fromEntries(storedCategories.map(category => [category.key, Object.fromEntries(category.fields.filter(field => !field.store).map(field => [field.key, mongoType(field)]))])),
  general: { contactMobile: String }, guardAttendanceRequired: Boolean, createdBy: { type: oid, ref: 'User' }, updatedBy: { type: oid, ref: 'User' },
});
