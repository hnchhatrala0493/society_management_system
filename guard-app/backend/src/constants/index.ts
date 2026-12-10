export const GUARD_ROLE = 'SECURITY_GUARD';
export const SESSION_CHANNEL = 'guard';

/**
 * Stored visitor categories. These display values are what the shared `visitors`
 * collection already holds and what the Resident API shows, so they stay the
 * persisted form. API clients may send either these or the codes below.
 */
export const VISITOR_CATEGORIES = ['Guest', 'Delivery', 'Cab', 'Domestic Staff', 'Service Provider', 'Contractor', 'Staff', 'Event Guest', 'Family', 'Friend', 'Maintenance', 'Other'] as const;
export type VisitorCategory = (typeof VISITOR_CATEGORIES)[number];
/** Machine codes (API v1). Each maps onto exactly one stored category. */
export const VISITOR_CATEGORY_CODES = {
  GUEST: 'Guest', DELIVERY: 'Delivery', CAB: 'Cab', SERVICE_PROVIDER: 'Service Provider', DAILY_HELP: 'Domestic Staff',
  CONTRACTOR: 'Contractor', STAFF: 'Staff', EVENT_GUEST: 'Event Guest', FAMILY: 'Family', FRIEND: 'Friend', MAINTENANCE: 'Maintenance', OTHER: 'Other',
} as const satisfies Record<string, VisitorCategory>;
export type VisitorCategoryCode = keyof typeof VISITOR_CATEGORY_CODES;
export const categoryCode = (stored?: string | null): VisitorCategoryCode => {
  const key = (stored ?? '').toLowerCase();
  return (Object.entries(VISITOR_CATEGORY_CODES).find(([, value]) => value.toLowerCase() === key)?.[0] ?? 'OTHER') as VisitorCategoryCode;
};
export const DELIVERY_CATEGORIES = ['Food', 'Grocery', 'Courier', 'E-commerce', 'Other'] as const;
export const SERVICE_TYPES = ['Electrician', 'Plumber', 'Technician', 'Carpenter', 'Maintenance Contractor', 'Other'] as const;
export const STAFF_CATEGORIES = ['Maid', 'Cook', 'Driver', 'Cleaner', 'Gardener', 'Housekeeping', 'Maintenance Staff', 'Vendor', 'Babysitter', 'Laundry', 'Caretaker', 'Other'] as const;
export const GATE_TYPES = ['MAIN', 'SERVICE', 'ENTRY', 'EXIT', 'PARKING', 'COMMERCIAL'] as const;
export type GateType = (typeof GATE_TYPES)[number];
export const LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી' },
] as const;
/** Default delivery companies, used when a society has not configured its own list. */
export const DEFAULT_DELIVERY_COMPANIES = [
  { name: 'Swiggy', category: 'Food' }, { name: 'Zomato', category: 'Food' },
  { name: 'Amazon', category: 'E-commerce' }, { name: 'Flipkart', category: 'E-commerce' }, { name: 'Myntra', category: 'E-commerce' },
  { name: 'Blinkit', category: 'Grocery' }, { name: 'Zepto', category: 'Grocery' }, { name: 'BigBasket', category: 'Grocery' },
  { name: 'Blue Dart', category: 'Courier' }, { name: 'Delhivery', category: 'Courier' }, { name: 'DTDC', category: 'Courier' }, { name: 'India Post', category: 'Courier' },
  { name: 'Other', category: 'Other' },
] as const;
/** National emergency numbers (India). These supplement, never replace, the society's own procedures. */
export const NATIONAL_EMERGENCY_CONTACTS = [
  { name: 'National emergency', phone: '112', type: 'EMERGENCY' }, { name: 'Police', phone: '100', type: 'POLICE' },
  { name: 'Fire', phone: '101', type: 'FIRE' }, { name: 'Ambulance', phone: '108', type: 'AMBULANCE' },
  { name: 'Women helpline', phone: '1091', type: 'HELPLINE' },
] as const;
export const VEHICLE_TYPES = ['Car', 'Bike', 'Scooter', 'Auto', 'Truck', 'Van', 'Other'] as const;
export const INCIDENT_CATEGORIES = ['Safety', 'Access', 'Property', 'Medical', 'Fire', 'Theft', 'Dispute', 'Other'] as const;
export const INCIDENT_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;

/**
 * Canonical persisted visitor status on the shared `visitors` collection.
 * The Resident API reads and writes these exact values, so they are the single
 * source of truth. Approval and visit statuses are derived from them.
 */
export const VISITOR_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED'] as const;
export type VisitorStatus = (typeof VISITOR_STATUS)[number];
export const APPROVAL_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUS)[number];
export const VISIT_STATUS = ['AWAITING_APPROVAL', 'READY_FOR_CHECK_IN', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'DENIED'] as const;
export type VisitStatus = (typeof VISIT_STATUS)[number];

/** Lifecycle status exposed by API v1: the canonical status with time-based expiry applied. */
export const LIFECYCLE_STATUS = ['PENDING', 'APPROVED', 'CHECKED_IN', 'CHECKED_OUT', 'REJECTED', 'CANCELLED', 'EXPIRED'] as const;
export type LifecycleStatus = (typeof LIFECYCLE_STATUS)[number];

/** Pre check-out: the household announces an expected departure and a guard acknowledges it. It never completes the visit. */
export const PRE_CHECKOUT_STATUS = ['NOT_REQUESTED', 'REQUESTED', 'CONFIRMED_BY_GUARD', 'CANCELLED'] as const;

export const NOTIFICATION_TYPES = {
  visitorApproved: 'VISITOR_APPROVED',
  visitorRejected: 'VISITOR_REJECTED',
  visitorExpired: 'VISITOR_REQUEST_EXPIRED',
  visitorEscalated: 'VISITOR_APPROVAL_ESCALATED',
  /** Same type the Resident API uses for gate entry requests, so resident inboxes treat both alike. */
  visitorApprovalRequest: 'VISITOR_REQUESTED',
  /** Resident notifications; the Resident API uses the same types. */
  visitorArrived: 'VISITOR_ARRIVED',
  visitorCheckedIn: 'VISITOR_CHECKED_IN',
  visitorCheckedOut: 'VISITOR_CHECKED_OUT',
  visitorCancelled: 'VISITOR_CANCELLED',
  preCheckoutConfirmed: 'VISITOR_PRE_CHECKOUT_CONFIRMED',
  invitationExpiring: 'VISITOR_INVITATION_EXPIRING',
  /** The guard turned an invited guest away at the gate. */
  visitorEntryRefused: 'VISITOR_ENTRY_REFUSED',
  staffEntry: 'DAILY_HELP_ENTRY',
  staffExit: 'DAILY_HELP_EXIT',
  guestInvitation: 'GUEST_INVITATION',
  deliveryRequest: 'DELIVERY_REQUEST',
  parcelArrived: 'PARCEL_ARRIVED',
  shiftReminder: 'SHIFT_REMINDER',
  societyAnnouncement: 'SOCIETY_ANNOUNCEMENT',
  vehicleEntry: 'VEHICLE_ENTRY',
  vehicleExit: 'VEHICLE_EXIT',
  vehicleUnauthorized: 'VEHICLE_UNAUTHORIZED',
  parkingViolation: 'PARKING_VIOLATION',
  supervisorMessage: 'SUPERVISOR_MESSAGE',
  incidentReported: 'SECURITY_INCIDENT',
} as const;

/** Admin roles that receive security incident notifications. */
export const INCIDENT_NOTIFY_ROLES = ['SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'SECURITY_SUPERVISOR'] as const;

export const REALTIME_EVENTS = {
  visitorCreated: 'visitor:created',
  visitorApprovalUpdated: 'visitor:approval-updated',
  visitorCheckedIn: 'visitor:checked-in',
  visitorCheckedOut: 'visitor:checked-out',
  deliveryUpdated: 'delivery:updated',
  parcelCollected: 'parcel:collected',
  shiftUpdated: 'shift:updated',
  notificationNew: 'notification:new',
  dashboardUpdated: 'dashboard:updated',
  visitorExpired: 'visitor:expired',
  passRedeemed: 'pass:redeemed',
  /** A guard turned away a guest after validating their QR; the invitation stays open. */
  passRefused: 'pass:refused',
  assignmentUpdated: 'assignment:updated',
  incidentUpdated: 'incident:updated',
} as const;

/**
 * API v1 event names. Every event is published under its original name (used
 * by existing app builds) and under this alias, from the same persisted state.
 */
export const REALTIME_EVENT_ALIASES: Record<string, string> = {
  [REALTIME_EVENTS.visitorCreated]: 'visitor.request.created',
  [REALTIME_EVENTS.visitorApprovalUpdated]: 'visitor.approval.updated',
  [REALTIME_EVENTS.visitorExpired]: 'visitor.request.expired',
  [REALTIME_EVENTS.visitorCheckedIn]: 'visitor.checked_in',
  [REALTIME_EVENTS.visitorCheckedOut]: 'visitor.checked_out',
  [REALTIME_EVENTS.passRedeemed]: 'visitor.pass.redeemed',
  [REALTIME_EVENTS.passRefused]: 'visitor.pass.refused',
  [REALTIME_EVENTS.assignmentUpdated]: 'guard.assignment.updated',
  [REALTIME_EVENTS.shiftUpdated]: 'guard.shift.updated',
  [REALTIME_EVENTS.notificationNew]: 'notification.created',
  [REALTIME_EVENTS.incidentUpdated]: 'incident.updated',
};
