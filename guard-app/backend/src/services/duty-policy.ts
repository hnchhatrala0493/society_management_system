/**
 * Duty authorization policy (server-side, enforced in routes/builder.ts).
 *
 * 1. Ordinary gate operations (visitor entry/exit, approvals, QR passes, deliveries, parcels, vehicles,
 *    daily help, service providers, cabs, reports, sync, uploads of visitor photos…) need a SCHEDULED shift
 *    whose window [startsAt, endsAt) contains the server time, at a gate the guard's assignment authorizes.
 *    There is NO grace period for them.
 * 2. When the society requires attendance (SocietySettings.guardAttendanceRequired === true), ordinary gate
 *    operations additionally need an open attendance (check-in) for that shift: 403 ATTENDANCE_REQUIRED.
 * 3. Grace operations — shift attendance (check-in/out, breaks, current shift), shift handover and
 *    escalation (incidents, emergency contacts, approval escalation) — are allowed from
 *    startsAt − SHIFT_GRACE_MINUTES until endsAt + SHIFT_GRACE_MINUTES, and do not need a check-in.
 */
export const GRACE_ROUTE_PATTERNS: RegExp[] = [
  /^\/shifts\/(start|end|current|break\/start|break\/end|handover)$/,
  /^\/shifts\/handover\/:id\/acknowledge$/,
  /^\/incidents(\/:id(\/(comments|updates))?)?$/,
  /^\/emergency\/contacts$/,
  /^\/approvals\/:id\/escalate$/,
  /^\/uploads\/incident-attachment$/,
];

export const isGraceRoute = (path: string) => GRACE_ROUTE_PATTERNS.some(pattern => pattern.test(path));

export const DUTY_STATUSES = ['ON_DUTY', 'OFF_DUTY', 'SHIFT_NOT_STARTED', 'SHIFT_ENDED', 'NO_SHIFT_SCHEDULED', 'ATTENDANCE_REQUIRED', 'ASSIGNMENT_REQUIRED'] as const;
export type DutyStatusCode = typeof DUTY_STATUSES[number];

/** Operation keys reported in duty-status allowedOperations. */
export const GRACE_OPERATIONS = ['ATTENDANCE', 'HANDOVER', 'ESCALATION'] as const;
const MODULE_OPERATIONS: [string, string[]][] = [
  ['visitors', ['VISITOR_ENTRY', 'VISITOR_EXIT', 'RESIDENT_APPROVAL', 'QR_PASS', 'CAB', 'SERVICE_PROVIDER']],
  ['deliveries', ['DELIVERY', 'PARCEL']],
  ['parking', ['VEHICLE']],
  ['dailyHelp', ['DAILY_HELP']],
];

export function gateOperations(enabledModules: string[], settings: { qrVisitorPassEnabled?: boolean } = {}) {
  return MODULE_OPERATIONS.filter(([module]) => enabledModules.includes(module)).flatMap(([, operations]) => operations)
    .filter(operation => operation !== 'QR_PASS' || settings.qrVisitorPassEnabled !== false);
}

export const DUTY_MESSAGES: Record<DutyStatusCode, string | null> = {
  ON_DUTY: null,
  OFF_DUTY: 'You are currently off duty. Gate operations will be available during your authorized shift.',
  SHIFT_NOT_STARTED: 'Your shift has not started yet. Gate operations will be available when it starts.',
  SHIFT_ENDED: 'Your shift has ended. Only shift handover and escalation are available.',
  NO_SHIFT_SCHEDULED: 'No shift is scheduled for you. Your society office schedules shifts.',
  ATTENDANCE_REQUIRED: 'Check in to your shift before using gate operations.',
  ASSIGNMENT_REQUIRED: 'You do not have an active gate assignment. Contact your society admin.',
};
