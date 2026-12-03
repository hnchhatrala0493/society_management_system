export const GUARD_ROLE = 'SECURITY_GUARD';
export const SESSION_CHANNEL = 'guard';

export const VISITOR_CATEGORIES = ['Guest', 'Delivery', 'Cab', 'Domestic Staff', 'Service Provider', 'Contractor', 'Other'] as const;
export type VisitorCategory = (typeof VISITOR_CATEGORIES)[number];
export const DELIVERY_CATEGORIES = ['Food', 'Grocery', 'Courier', 'E-commerce', 'Other'] as const;
export const SERVICE_TYPES = ['Electrician', 'Plumber', 'Technician', 'Carpenter', 'Maintenance Contractor', 'Other'] as const;
export const STAFF_CATEGORIES = ['Maid', 'Cook', 'Driver', 'Gardener', 'Housekeeping', 'Maintenance Staff'] as const;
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

export const NOTIFICATION_TYPES = {
  visitorApproved: 'VISITOR_APPROVED',
  visitorRejected: 'VISITOR_REJECTED',
  visitorApprovalRequest: 'VISITOR_APPROVAL_REQUEST',
  guestInvitation: 'GUEST_INVITATION',
  deliveryRequest: 'DELIVERY_REQUEST',
  parcelArrived: 'PARCEL_ARRIVED',
  shiftReminder: 'SHIFT_REMINDER',
  societyAnnouncement: 'SOCIETY_ANNOUNCEMENT',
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
} as const;
