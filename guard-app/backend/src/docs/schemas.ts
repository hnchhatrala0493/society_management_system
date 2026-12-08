/** Response `data` schemas used for the OpenAPI document. */
import { z } from 'zod';
import { APPROVAL_STATUS, PRE_CHECKOUT_STATUS, VISIT_STATUS, VISITOR_STATUS } from '../constants';

const id = z.string().regex(/^[a-f0-9]{24}$/);
const date = z.iso.datetime();
const nullableString = z.string().nullable();
export const page = <T extends z.ZodType>(item: T) => z.object({
  items: z.array(item),
  pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), totalPages: z.number(), hasNextPage: z.boolean() }),
});

export const challenge = z.object({ challengeId: id, expiresIn: z.number(), resendAfter: z.number(), maskedMobileNumber: z.string() })
  .describe('Identical for every number (registered or not); the code itself is never returned');
export const tokens = z.object({ accessToken: z.string(), refreshToken: z.string(), accessExpiresIn: z.number(), refreshExpiresAt: date, sessionId: id });
export const assignment = z.object({
  id, shiftId: id, guardId: id, societyId: id, societyName: z.string(), timezone: z.string(), gateId: id, gateName: z.string(),
  startsAt: date, endsAt: date, shiftName: nullableString, enabledModules: z.array(z.string()),
  settings: z.object({ qrVisitorPassEnabled: z.boolean(), dailyHelpEnabled: z.boolean(), parkingEnabled: z.boolean() }),
});
export const login = tokens.extend({
  guard: z.object({
    id: id.describe('SecurityGuard record id'), userId: id, fullName: nullableString, mobileNumber: z.string().describe('Masked'),
    username: nullableString, employeeCode: nullableString, role: z.literal('SECURITY_GUARD'), roles: z.array(z.string()), status: z.enum(['ACTIVE', 'INACTIVE']),
    society: z.object({ id, name: z.string() }).nullable(), gate: z.object({ id, name: z.string() }).nullable().describe('Null until a shift is current'),
  }),
  assignment: assignment.nullable(), assignments: z.array(assignment), nextAction: z.enum(['DASHBOARD', 'SELECT_ASSIGNMENT', 'NO_ACTIVE_SHIFT']),
  credentials: z.object({ passwordConfigured: z.boolean(), username: nullableString, enabledLoginMethods: z.array(z.enum(['MOBILE_PASSWORD', 'USERNAME_PASSWORD', 'MPIN'])),
    setupRequired: z.boolean() }).describe('Sign-in methods set up on the account; never any secret'),
});
export const loginMethods = z.object({ mobilePassword: z.boolean(), usernamePassword: z.boolean(), mpin: z.boolean(), smsOtp: z.boolean(),
  passwordMinLength: z.number(), mpinLength: z.number() });
export const credentialStatus = z.object({ mobileNumber: z.string().describe('Number of the signed-in account itself'), passwordConfigured: z.boolean(), username: nullableString,
  enabledLoginMethods: z.array(z.enum(['MOBILE_PASSWORD', 'USERNAME_PASSWORD', 'MPIN'])), setupRequired: z.boolean(), methods: loginMethods,
  device: z.object({ trusted: z.boolean(), mpinEnabled: z.boolean(), mpinLocked: z.boolean() }) });
export const trustedDevice = z.object({ deviceId: z.string(), deviceSecret: z.string().describe('Returned once; store only in the device keystore') });
export const trustedDevices = z.object({ items: z.array(z.object({ id, deviceName: z.string(), platform: z.string(), mpinEnabled: z.boolean(), locked: z.boolean(),
  registeredAt: date, lastUsedAt: date.nullable(), current: z.boolean() })) });
export const recovery = z.union([z.object({ channel: z.literal('ADMIN_CODE'), message: z.string() }),
  challenge.extend({ channel: z.literal('SMS'), maskedMobileNumber: nullableString })]);
export const session = z.object({ sessionId: id, userId: id, device: z.object({ deviceId: z.string(), platform: z.string(), appVersion: z.string() }),
  expiresAt: date, assignment: assignment.nullable(), assignments: z.array(assignment), roles: z.array(z.string()) });

const flat = z.object({ id, label: z.string(), blockName: nullableString });
export const visitor = z.object({
  id, societyId: id, gateId: id.nullable(), flat, flatId: id, name: z.string(), category: z.string(), purpose: z.string(),
  mobileNumber: nullableString.describe('Masked in lists, full in detail'), visitorCount: z.number(), vehicleNumber: nullableString, vehicleType: nullableString,
  company: nullableString, deliveryCategory: nullableString, serviceType: nullableString, photoKey: nullableString, notes: nullableString,
  source: z.enum(['GATE', 'PASS', 'SYNC']), status: z.enum(VISITOR_STATUS), approvalStatus: z.enum(APPROVAL_STATUS), visitStatus: z.enum(VISIT_STATUS),
  approvalRequestedAt: date.nullable(), approvalExpiresAt: date.nullable(), approvalRequestCount: z.number(), decidedAt: date.nullable(),
  entryTime: date.nullable(), exitTime: date.nullable(), cancelReason: nullableString, rejectionReason: nullableString, hasPhoto: z.boolean(),
  residentName: nullableString.optional().describe('Detail only: first name and initial'), createdAt: date, updatedAt: date,
  durationMinutes: z.number().nullable(), entryType: z.enum(['INVITATION', 'WALK_IN']), invitationId: id.nullable(),
  preCheckout: z.object({ status: z.enum(PRE_CHECKOUT_STATUS), expectedDepartureAt: date.nullable(), note: nullableString, requestedAt: date.nullable(), confirmedAt: date.nullable() }),
});
export const approvalStatus = z.object({ visitorId: id, status: z.enum(VISITOR_STATUS), approvalStatus: z.enum(APPROVAL_STATUS), visitStatus: z.enum(VISIT_STATUS),
  requestedAt: date.nullable(), expiresAt: date.nullable(), decidedAt: date.nullable(), decidedBy: z.enum(['RESIDENT']).nullable(), requestCount: z.number(), canCheckIn: z.boolean() });
export const parcel = z.object({ id, flat, flatId: id, carrier: nullableString, deliveryCategory: nullableString, description: nullableString, packageCount: z.number(),
  trackingRef: nullableString, photoKey: nullableString, notes: nullableString, status: z.enum(['PENDING', 'COLLECTED', 'RETURNED']), gateId: id.nullable(),
  receivedAt: date, collectedAt: date.nullable(), collectedByName: nullableString });
export const pass = z.object({ valid: z.boolean(), passId: id, invitationId: id, guestName: z.string(), guestCount: z.number(), purpose: nullableString,
  vehicleNumber: nullableString, flat: flat.nullable(), invitedBy: z.string(), validFrom: date, expiresAt: date, usesRemaining: z.number() });
export const vehicleVisit = z.object({ id, vehicleNumber: z.string(), vehicleType: z.string(), flat: flat.nullable(), visitorId: id.nullable(), driverName: nullableString,
  authorization: z.enum(['RESIDENT_VEHICLE', 'APPROVED_VISITOR', 'OVERRIDE']), approvalStatus: z.enum(['APPROVED', 'OVERRIDDEN']), entryMethod: z.enum(['MANUAL', 'QR', 'RFID']), status: z.enum(['INSIDE', 'EXITED']), gateId: id,
  entryTime: date, exitTime: date.nullable() });
export const staff = z.object({ id, name: z.string(), category: z.string(), status: z.string(), photo: nullableString, mobileNumber: nullableString,
  flats: z.array(flat), inside: z.boolean(), checkedInAt: date.nullable(), attendanceId: id.nullable(),
  approvalStatus: z.string(), hasPhoto: z.boolean(), canEnter: z.boolean(), problem: nullableString });
export const staffAttendance = z.object({ id, staffId: id, name: z.string(), category: nullableString, gateId: id.nullable(), inAt: date, outAt: date.nullable(), durationMinutes: z.number().nullable() });
export const attendanceState = z.object({ state: z.enum(['NOT_STARTED', 'ON_DUTY', 'ON_BREAK', 'COMPLETED']), attendanceId: id.nullable(), startedAt: date.nullable(),
  endedAt: date.nullable(), breakMinutes: z.number(), workedMinutes: z.number(), onBreakSince: date.nullable() });
export const shift = z.object({ shiftId: id, name: nullableString, status: z.string(), startsAt: date, endsAt: date, societyId: id, societyName: nullableString,
  gateId: id, gateName: nullableString, attendance: attendanceState });
export const handover = z.object({ id, shiftId: id, gateId: id, fromUserId: id, notes: z.string(), keysHandedOver: z.boolean(), equipmentNotes: nullableString,
  snapshot: z.object({ pendingApprovals: z.number(), visitorsInside: z.number(), pendingParcels: z.number(), vehiclesInside: z.number() }), status: z.string(), createdAt: date });
export const incident = z.object({ id, title: z.string(), category: z.string(), description: z.string(), priority: z.enum(['LOW', 'MEDIUM', 'HIGH']), location: nullableString,
  attachmentKeys: z.array(z.string()), gateId: id.nullable(), reportedBy: z.object({ id, isMe: z.boolean() }), reportedAt: date, createdAt: date,
  resolutionStatus: z.enum(['OPEN', 'RESOLVED']), comments: z.array(z.object({ id, body: z.string(), authorRole: nullableString, isMine: z.boolean(), createdAt: date })) });
export const notification = z.object({ id, societyId: id, title: z.string(), message: z.string(), type: z.string(), isRead: z.boolean(), readAt: date.nullable(),
  createdAt: date, resourceType: nullableString, resourceId: nullableString });
export const statistics = z.object({
  date, timezone: z.string(), todaysVisitors: z.number(), pendingApprovals: z.number(), approvedVisitors: z.number(), readyForCheckIn: z.number(),
  rejectedVisitors: z.number(), visitorsInside: z.number(), completedVisits: z.number(), deliveries: z.number(),
  staffAttendance: z.object({ present: z.number(), checkedInToday: z.number(), totalActive: z.number() }), vehiclesInside: z.number(),
  pendingParcelCollections: z.number(), currentShift: attendanceState.extend({ shiftId: id, startsAt: date, endsAt: date }),
});
export const activity = z.object({ type: z.enum(['VISITOR', 'PARCEL', 'STAFF']), id, title: z.string(), subtitle: z.string(), status: z.string(), at: date });
export const profile = z.object({
  guardId: id, userId: id, fullName: nullableString, mobileNumber: nullableString, profilePhoto: nullableString, employeeCode: nullableString,
  securityAgency: nullableString, assignedSociety: z.object({ id, name: z.string() }).nullable(), assignedGate: z.object({ id, name: z.string() }).nullable(),
  assignedShift: z.object({ id, name: nullableString, startsAt: date, endsAt: date }).nullable(), supervisor: z.object({ id, name: z.string() }).nullable(),
  accountStatus: z.enum(['ACTIVE', 'INACTIVE']), languagePreference: z.enum(['en', 'hi', 'gu']), roles: z.array(z.string()),
});
export const settings = z.object({ language: z.enum(['en', 'hi', 'gu']), theme: z.enum(['system', 'light', 'dark']),
  notifications: z.object({ visitorUpdates: z.boolean(), deliveries: z.boolean(), shiftReminders: z.boolean(), announcements: z.boolean() }), sound: z.boolean(), vibration: z.boolean() });
export const flatSummary = z.object({ id, label: z.string(), flatNumber: z.string(), floorNumber: z.number(), building: z.object({ id, name: z.string(), code: z.string() }),
  occupied: z.boolean(), residentCount: z.number(), primaryResident: nullableString });
export const syncResult = z.object({ clientRecordId: z.string(), operation: z.string(), status: z.enum(['APPLIED', 'DUPLICATE', 'CONFLICT', 'REJECTED', 'FAILED']),
  retryable: z.boolean(), resourceId: nullableString, data: z.unknown(), error: z.object({ code: z.string(), message: z.string() }).nullable(), serverState: z.unknown().optional() });
export const upload = z.object({ id, storageKey: z.string(), mime: z.string(), bytes: z.number(), purpose: z.string() });
