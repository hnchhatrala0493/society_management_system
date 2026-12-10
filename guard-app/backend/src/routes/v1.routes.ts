import { z } from 'zod';
import {
  dashboardController, directoryController, incidentController, passController, shiftController, staffController,
  syncController, vehicleController,
} from '../controllers/operations.controller';
import { authController } from '../controllers/auth.controller';
import { v1Controller } from '../controllers/v1.controller';
import { visitorController } from '../controllers/visitor.controller';
import * as doc from '../docs/schemas';
import type { Services } from '../services';
import { route, type AnyRoute } from '../types';
import { refreshBody } from '../validators/auth.validators';
import { idParams, pageQuery } from '../validators/common';
import * as op from '../validators/operations.validators';
import { syncBatchBody } from '../validators/sync.validators';
import * as v from '../validators/v1.validators';
import * as vv from '../validators/visitor.validators';

const P = idParams;

/**
 * Endpoints named as in the Guard App API v1 specification. Where an endpoint
 * is only a new name for an existing one it reuses the original handler, so
 * both names share one implementation. All routes are served under
 * /api/v1/guard and /api/guard.
 */
export function v1Routes(s: Services): AnyRoute[] {
  const x = v1Controller(s), auth = authController(s), dash = dashboardController(s), dir = directoryController(s), visitors = visitorController(s);
  const passes = passController(s), staff = staffController(s), vehicles = vehicleController(s), shifts = shiftController(s);
  const incidents = incidentController(s), sync = syncController(s);
  const visitorPage = doc.page(doc.visitor);
  const T = { auth: 'Authentication', profile: 'Profile', dash: 'Dashboard', society: 'Societies and gates', dir: 'Directory', visitors: 'Visitors',
    approvals: 'Resident approval', passes: 'QR passes', deliveries: 'Deliveries and parcels', staff: 'Domestic staff', vehicles: 'Cabs and vehicles',
    shifts: 'Shifts and attendance', notes: 'Notifications', incidents: 'Incidents', devices: 'Devices', uploads: 'Uploads', sync: 'Offline sync',
    system: 'Settings and system', internal: 'Internal (admin portal)' };

  return [
    // Authentication
    route({ method: 'post', path: '/auth/refresh', tag: T.auth, access: 'public', rateLimit: 'none', body: refreshBody, response: doc.tokens,
      summary: 'Rotate tokens', description: 'Alias of /auth/refresh-token. Reusing an old refresh token revokes the session.', handler: auth.refresh }),
    route({ method: 'get', path: '/auth/me', tag: T.auth, access: 'guard', summary: 'Current guard, session, profile and assignment', handler: x.me }),
    route({ method: 'get', path: '/auth/sessions', tag: T.auth, access: 'guard', summary: 'My active guard sessions', handler: x.sessions }),
    route({ method: 'delete', path: '/auth/sessions/:id', tag: T.auth, access: 'guard', params: v.sessionParams, summary: 'Revoke one of my sessions', handler: x.revokeSession }),

    // Profile
    route({ method: 'get', path: '/duty-status', tag: T.shifts, access: 'guard', summary: 'On duty / off duty (server time)',
      description: 'Available without a shift. onDuty is true during a current SCHEDULED shift (± SHIFT_GRACE_MINUTES) at an active gate; gate operations then work, otherwise they return 403 GUARD_SHIFT_REQUIRED. secondsUntilChange is when to ask again (shift start or end).',
      handler: x.dutyStatus }),
    route({ method: 'get', path: '/maintenance', tag: T.shifts, access: 'guard', summary: 'Guard App maintenance mode of my society',
      description: 'Set by the Society Admin. While enabled, gate operations other than allowedOperations return 503 SOCIETY_MAINTENANCE. Available during maintenance and without a shift.',
      handler: x.maintenance }),
    route({ method: 'get', path: '/profile/assignment', tag: T.profile, access: 'guard', summary: 'Current society, gate and shift assignment', handler: x.assignment }),
    route({ method: 'get', path: '/profile/permissions', tag: T.profile, access: 'assignment', summary: 'Operations allowed at the current gate',
      description: 'Derived from the society modules and settings. Approving visitors is never a guard permission.', handler: x.permissions }),
    route({ method: 'patch', path: '/profile/language', tag: T.profile, access: 'guard', body: v.languageBody, summary: 'Set app language (en, hi, gu)', handler: x.language }),

    // Dashboard
    route({ method: 'get', path: '/dashboard/summary', tag: T.dash, access: 'assignment', response: doc.statistics, summary: 'Live gate statistics (society timezone)', handler: x.summary }),
    route({ method: 'get', path: '/dashboard/today', tag: T.dash, access: 'assignment', module: 'visitors', query: pageQuery, summary: "Today's visitors at this gate", handler: x.today }),
    route({ method: 'get', path: '/dashboard/pending', tag: T.dash, access: 'assignment', module: 'visitors', query: pageQuery, response: visitorPage, summary: 'Pending approvals', handler: dash.pending }),
    route({ method: 'get', path: '/dashboard/inside', tag: T.dash, access: 'assignment', module: 'visitors', query: vv.categoryPageQuery, response: visitorPage, summary: 'Visitors inside (society-wide)', handler: x.inside }),
    route({ method: 'get', path: '/dashboard/recent', tag: T.dash, access: 'assignment', response: z.object({ items: z.array(doc.activity) }), summary: 'Recent gate activity', handler: dash.recent }),

    // Society and gates
    route({ method: 'get', path: '/society', tag: T.society, access: 'assignment', summary: 'Assigned society', handler: x.society }),
    route({ method: 'get', path: '/gates', tag: T.society, access: 'assignment', summary: 'Gates of the assigned society',
      description: 'Only the current gate allows entry operations; other gates are listed so a visitor can be checked out wherever they leave.', handler: x.gates }),
    route({ method: 'get', path: '/gates/current', tag: T.society, access: 'assignment', summary: 'Current gate and shift', handler: x.currentGate }),
    route({ method: 'get', path: '/society/settings', tag: T.society, access: 'assignment', summary: 'Visitor, delivery and daily-help policies', handler: x.societySettings }),
    route({ method: 'get', path: '/society/visitor-categories', tag: T.society, access: 'assignment', summary: 'Visitor categories and their required fields', handler: x.categories }),

    // Directory
    route({ method: 'get', path: '/towers', tag: T.dir, access: 'assignment', summary: 'Towers', handler: x.towers }),
    route({ method: 'get', path: '/towers/:id/floors', tag: T.dir, access: 'assignment', params: P, summary: 'Floors of a tower', handler: x.floors }),
    route({ method: 'get', path: '/floors/:id/units', tag: T.dir, access: 'assignment', params: P, query: pageQuery, response: doc.page(doc.flatSummary), summary: 'Units on a floor', handler: x.floorUnits }),
    route({ method: 'get', path: '/units/search', tag: T.dir, access: 'assignment', query: v.unitSearchQuery, response: doc.page(doc.flatSummary),
      summary: 'Search units by tower and flat number', description: 'tower=A&number=101, or q=A-101. Residents appear only as display names.', handler: x.searchUnits }),
    route({ method: 'get', path: '/units/:id', tag: T.dir, access: 'assignment', params: P, summary: 'Unit detail', handler: dir.flat }),
    route({ method: 'get', path: '/units/:id/residents', tag: T.dir, access: 'assignment', params: P, summary: 'Resident display names of a unit (no contact data)', handler: x.unitResidents }),

    // Visitors
    route({ method: 'get', path: '/visitors/search', tag: T.visitors, access: 'assignment', module: 'visitors', query: vv.visitorSearchQuery, response: visitorPage,
      summary: 'Search visitors society-wide by name, mobile, vehicle or company', handler: x.search }),
    // Visitor management (Resident App invitations)
    route({ method: 'post', path: '/visitors/qr/validate', tag: T.visitors, access: 'assignment', module: 'visitors', body: vv.qrValidateBody,
      summary: 'Validate a scanned QR code or entry code', description: 'Refuses invalid, expired, cancelled, used and other-society codes and residents who left. Never consumes the code. '
        + 'intent=CHECK_OUT finds the visitor who entered with it. 30 scans per minute per guard.', handler: visitors.validateQr }),
    route({ method: 'post', path: '/visitors/check-in', tag: T.visitors, access: 'assignment', module: 'visitors', body: vv.invitationCheckInBody, response: doc.visitor, successStatus: 201,
      summary: 'Check in an invited visitor', description: 'Only for a QR this guard validated at this gate within the last QR_VALIDATION_MINUTES. Entry time is the server time. Repeats return 409.', handler: visitors.admit }),
    route({ method: 'post', path: '/visitors/qr/reject', tag: T.visitors, access: 'assignment', module: 'visitors', body: vv.qrRefuseBody,
      summary: 'Refuse entry to an invited visitor', description: 'Only for a QR this guard validated at this gate within QR_VALIDATION_MINUTES. Uses up that validation; '
        + 'the invitation stays open and nothing is consumed. The household is notified with the reason. Audited.', handler: visitors.refuse }),
    route({ method: 'post', path: '/visitors/manual-check-in', tag: T.visitors, access: 'assignment', module: 'visitors', body: vv.manualCheckInBody, successStatus: 201,
      summary: 'Register a walk-in visitor', description: 'Asks the resident to approve when the society requires it (default); otherwise checks the visitor in at once. Idempotent on clientRequestId.', handler: visitors.manualCheckIn }),
    route({ method: 'get', path: '/visitors/invitations/:id/photo', tag: T.visitors, access: 'assignment', module: 'visitors', params: P,
      summary: 'Guest photo as a data URI', description: 'Only for the guard who validated the QR at this gate within QR_VALIDATION_MINUTES; otherwise 404.', handler: visitors.invitationPhoto }),
    route({ method: 'get', path: '/visitors/expected', tag: T.visitors, access: 'assignment', module: 'visitors', query: op.expectedVisitorsQuery, summary: 'Invited visitors expected today who have not entered', handler: visitors.expected }),
    route({ method: 'post', path: '/visitors/:id/pre-checkout/confirm', tag: T.visitors, access: 'assignment', module: 'visitors', params: P, response: doc.visitor,
      summary: "Acknowledge a resident's pre check-out", description: 'The visitor stays inside until check-out.', handler: visitors.confirmPreCheckout }),
    route({ method: 'post', path: '/visitors/:id/resend-request', tag: T.approvals, access: 'assignment', module: 'visitors', params: P, response: doc.visitor,
      summary: 'Resend the approval request', description: '30 s cooldown, max 5 requests per visitor. Also renews an expired request.', handler: visitors.resendApproval }),
    route({ method: 'get', path: '/visitors/:id/status', tag: T.approvals, access: 'assignment', module: 'visitors', params: P, response: doc.approvalStatus,
      summary: 'Approval and visit status (polling fallback)', handler: visitors.approvalStatus }),
    route({ method: 'get', path: '/visitors/checked-out', tag: T.visitors, access: 'assignment', module: 'visitors', query: vv.checkedOutQuery, response: visitorPage, summary: 'Completed visits', handler: x.checkedOut }),
    route({ method: 'get', path: '/visitors/overstay', tag: T.visitors, access: 'assignment', module: 'visitors', query: vv.overstayQuery, summary: 'Visitors inside longer than the overstay limit', handler: x.overstay }),
    route({ method: 'get', path: '/visitors/:id/photo', tag: T.visitors, access: 'assignment', module: 'visitors', params: P, summary: 'Visitor photo taken at the gate, as a data URI', handler: visitors.photo }),
    route({ method: 'get', path: '/visitors/:id/timeline', tag: T.visitors, access: 'assignment', module: 'visitors', params: P, summary: 'Complete visit timeline (guard and resident actions)', handler: x.timeline }),

    // Approvals
    route({ method: 'get', path: '/approvals/pending', tag: T.approvals, access: 'assignment', module: 'visitors', query: vv.approvalListQuery, response: visitorPage, summary: 'Waiting for a resident decision', handler: x.approvalsPending }),
    route({ method: 'get', path: '/approvals/approved', tag: T.approvals, access: 'assignment', module: 'visitors', query: vv.approvalListQuery, response: visitorPage, summary: 'Approved by a resident', handler: x.approvalsApproved }),
    route({ method: 'get', path: '/approvals/rejected', tag: T.approvals, access: 'assignment', module: 'visitors', query: vv.approvalListQuery, response: visitorPage, summary: 'Rejected by a resident', handler: x.approvalsRejected }),
    route({ method: 'get', path: '/approvals/:id', tag: T.approvals, access: 'assignment', module: 'visitors', params: P, summary: 'Approval detail', handler: x.approval }),
    route({ method: 'post', path: '/approvals/:id/escalate', tag: T.approvals, access: 'assignment', module: 'visitors', params: P, body: vv.escalateBody,
      summary: 'Escalate an unanswered request', description: 'Notifies society admins, managers and security supervisors and reminds the flat. Never approves; status is unchanged. Once per request, after ESCALATION_AFTER_SECONDS.', handler: x.escalate }),

    // QR passes
    route({ method: 'post', path: '/passes/verify-qr', tag: T.passes, access: 'assignment', module: 'visitors', body: op.passTokenBody, response: doc.pass,
      summary: 'Verify a scanned QR pass', description: 'Does not consume the pass.', handler: passes.verify }),
    route({ method: 'post', path: '/passes/verify-code', tag: T.passes, access: 'assignment', module: 'visitors', body: v.passCodeBody, response: doc.pass,
      summary: 'Verify a pass by its 10-character entry code', description: 'For guests who cannot show the QR. Does not consume the pass.', handler: x.verifyCode }),
    route({ method: 'get', path: '/passes/expected', tag: T.passes, access: 'assignment', module: 'visitors', query: op.expectedVisitorsQuery, summary: 'Expected pre-approved guests', handler: passes.expected }),
    route({ method: 'post', path: '/passes/:id/redeem', tag: T.passes, access: 'assignment', module: 'visitors', params: P, body: v.passRedeemBody, response: doc.visitor, successStatus: 201,
      summary: 'Redeem a pass and check the guest in', description: 'Requires the token or entry code of this pass. Atomic and idempotent per clientRequestId.', handler: x.redeem }),
    route({ method: 'get', path: '/passes/:id/status', tag: T.passes, access: 'assignment', module: 'visitors', params: P, summary: 'Pass status and remaining uses', handler: x.passStatus }),

    // Deliveries and cabs
    route({ method: 'post', path: '/deliveries/:id/handover', tag: T.deliveries, access: 'assignment', module: 'deliveries', params: P, body: v.deliveryHandoverBody, successStatus: 201,
      summary: 'Record parcel handover for a delivery visit', description: 'LEFT_AT_GATE, HANDED_TO_RESIDENT or DELIVERED_TO_DOOR, subject to the society parcel policy.', handler: x.handover }),
    route({ method: 'get', path: '/delivery-companies', tag: T.deliveries, access: 'assignment', summary: 'Delivery companies by category', handler: x.deliveryCompanies }),

    // Daily help
    route({ method: 'get', path: '/daily-help', tag: T.staff, access: 'assignment', module: 'dailyHelp', query: op.staffListQuery, response: doc.page(doc.staff), summary: 'Authorized daily help', handler: staff.list }),
    route({ method: 'get', path: '/daily-help/search', tag: T.staff, access: 'assignment', module: 'dailyHelp', query: v.searchQuery, response: doc.page(doc.staff), summary: 'Search daily help by name, or by at least 4 digits of the mobile number', description: 'People approved to enter, and anyone who is inside.', handler: x.staffSearch }),
    route({ method: 'get', path: '/daily-help/attendance', tag: T.staff, access: 'assignment', module: 'dailyHelp', query: op.staffAttendanceQuery, response: doc.page(doc.staffAttendance), summary: 'Attendance for a day', handler: staff.attendance }),
    route({ method: 'get', path: '/daily-help/inside', tag: T.staff, access: 'assignment', module: 'dailyHelp', query: pageQuery, response: doc.page(doc.staff), summary: 'Daily help currently inside', handler: x.staffInside }),
    route({ method: 'post', path: '/daily-help/scan', tag: T.staff, access: 'assignment', module: 'dailyHelp', body: op.staffScanBody,
      summary: 'Verify a daily help entry QR', description: 'Checks signature, expiry, revocation and society on the server, then returns the same detail as GET /daily-help/{id}. Records nothing: the guard confirms with check-in or check-out.', handler: staff.scan }),
    route({ method: 'get', path: '/daily-help/:id/photo', tag: T.staff, access: 'assignment', module: 'dailyHelp', params: P, summary: 'Daily help photo as a data URI', handler: staff.photo }),
    route({ method: 'get', path: '/daily-help/:id', tag: T.staff, access: 'assignment', module: 'dailyHelp', params: P, summary: 'Daily help detail', handler: staff.get }),
    route({ method: 'post', path: '/daily-help/:id/check-in', tag: T.staff, access: 'assignment', module: 'dailyHelp', params: P, body: op.staffMovementBody, successStatus: 201,
      summary: 'Daily help entry', description: 'Requires an approved, active registration with an active, occupied flat, and no suspension of the person. Retrying with the same clientRequestId returns the first result. Residents are notified unless the society disabled it.', handler: staff.checkIn }),
    route({ method: 'post', path: '/daily-help/:id/check-out', tag: T.staff, access: 'assignment', module: 'dailyHelp', params: P, body: op.staffMovementBody, summary: 'Daily help exit', handler: staff.checkOut }),

    // Events
    route({ method: 'post', path: '/events/verify-token', tag: T.passes, access: 'assignment', body: op.eventTokenBody, summary: 'Check an event token',
      description: 'Answers from the live event and RSVP of the guard’s society: valid, or the problem (EVENT_CANCELLED, RSVP_CANCELLED, TOKEN_ALREADY_USED, TOKEN_EXPIRED, TOKEN_INVALID, EVENT_NOT_OPEN). Visitor passes are refused with NOT_EVENT_TOKEN. Nothing is recorded.', handler: x.eventToken }),
    route({ method: 'post', path: '/events/check-in', tag: T.passes, access: 'assignment', body: op.eventCheckInBody, summary: 'Admit people with an event token',
      description: 'persons defaults to everybody not yet inside. A one-time token works once; otherwise until all registered people are inside. The same clientRequestId is recorded once.', handler: x.eventCheckIn }),

    // Vehicles
    route({ method: 'get', path: '/vehicles/search', tag: T.vehicles, access: 'assignment', query: v.vehicleSearchQuery, summary: 'Find registered and inside vehicles by number', handler: x.vehicleSearch }),
    route({ method: 'post', path: '/vehicles/verify-tag', tag: T.vehicles, access: 'assignment', body: op.vehicleTagBody, summary: 'Check a scanned vehicle QR code or RFID number',
      description: 'A code only identifies a vehicle. Every scan is answered from the live vehicle, approval and tag status; nothing is recorded until the guard confirms the entry.', handler: x.vehicleTag }),
    route({ method: 'post', path: '/vehicles/violations', tag: T.vehicles, access: 'assignment', body: op.vehicleViolationBody, successStatus: 201, summary: 'Report a parking violation',
      description: 'Optional photo evidence: upload it first (POST /uploads/incident-attachment) and pass its id as uploadId.', handler: x.vehicleViolation }),
    route({ method: 'get', path: '/vehicles/:id', tag: T.vehicles, access: 'assignment', params: P, summary: 'Vehicle visit or registered vehicle', handler: x.vehicle }),
    route({ method: 'post', path: '/vehicles/entry', tag: T.vehicles, access: 'assignment', body: op.vehicleCheckInBody, response: doc.vehicleVisit, successStatus: 201,
      summary: 'Vehicle entry', description: 'Approved resident vehicle, or linked to a resident-approved visitor (delivery, cab, contractor). tagCode records a QR/RFID entry. overrideReason admits another vehicle when the society allows guard overrides; blocked vehicles never enter.', handler: vehicles.checkIn }),
    route({ method: 'post', path: '/vehicles/exit', tag: T.vehicles, access: 'assignment', body: v.vehicleExitBody, response: doc.vehicleVisit, summary: 'Vehicle exit by visit id or number', handler: x.vehicleExit }),

    // Shifts
    route({ method: 'get', path: '/shifts/current', tag: T.shifts, access: 'assignment', summary: 'Current shift and attendance', handler: x.currentShift }),
    route({ method: 'get', path: '/shifts/schedule', tag: T.shifts, access: 'guard', query: v.scheduleQuery, summary: 'Shift schedule from today', handler: x.schedule }),
    route({ method: 'get', path: '/shifts/history', tag: T.shifts, access: 'guard', query: op.attendanceQuery, summary: 'My attendance history', handler: shifts.attendance }),
    route({ method: 'post', path: '/shifts/handover/:id/acknowledge', tag: T.shifts, access: 'assignment', params: P, response: doc.handover, summary: 'Acknowledge a handover (incoming guard)', handler: x.acknowledge }),

    // Notifications
    route({ method: 'post', path: '/notifications/register-device', tag: T.notes, access: 'guard', body: v.pushTokenBody, successStatus: 201, summary: 'Register an Expo push token', handler: x.registerPushToken }),
    route({ method: 'delete', path: '/notifications/device-token', tag: T.notes, access: 'guard', body: v.removeTokenBody, summary: 'Unregister an Expo push token', handler: x.removePushToken }),

    // Emergency and incidents
    route({ method: 'get', path: '/emergency/contacts', tag: T.incidents, access: 'assignment', summary: 'Emergency contacts',
      description: 'Supervisor, society-configured and national numbers. Supplements, never replaces, the society emergency procedure.', handler: x.emergency }),
    route({ method: 'post', path: '/incidents/:id/updates', tag: T.incidents, access: 'assignment', params: P, body: op.commentBody, response: doc.incident, successStatus: 201, summary: 'Add an incident update', handler: incidents.comment }),

    // Devices
    route({ method: 'post', path: '/devices/register', tag: T.devices, access: 'guard', body: v.deviceRegisterBody, successStatus: 201,
      summary: 'Register this device (and optionally its Expo push token)', description: 'The authorized device is the one the session signed in on. With `token`, the push token is registered too and `id` is the push registration (deletable via DELETE /devices/:id).', handler: x.registerDevice }),
    route({ method: 'get', path: '/devices/current', tag: T.devices, access: 'guard', summary: 'This device and its authorization status', handler: x.currentDevice }),
    route({ method: 'post', path: '/devices/heartbeat', tag: T.devices, access: 'guard', body: v.heartbeatBody, summary: 'Device heartbeat', handler: x.heartbeat }),

    // Uploads
    route({ method: 'post', path: '/uploads/visitor-photo', tag: T.uploads, access: 'assignment', upload: true, body: v.emptyBody, response: doc.upload, successStatus: 201,
      summary: 'Upload a visitor photo', description: 'multipart/form-data `file`: JPEG, PNG or WEBP up to 5 MB, type detected from content. Private storage; no face recognition.', handler: x.upload('visitor-photo') }),
    route({ method: 'post', path: '/uploads/incident-attachment', tag: T.uploads, access: 'assignment', upload: true, body: v.emptyBody, response: doc.upload, successStatus: 201,
      summary: 'Upload an incident attachment', description: 'JPEG, PNG, WEBP or PDF up to 5 MB.', handler: x.upload('incident-attachment') }),
    route({ method: 'get', path: '/uploads/:id/url', tag: T.uploads, access: 'assignment', params: P, summary: 'Short-lived signed URL (same society only)', handler: x.signedUrl }),
    route({ method: 'get', path: '/files/:id', tag: T.uploads, access: 'public', params: P, query: v.fileQuery, summary: 'Download through a signed URL (local storage only)', handler: x.signedFile }),

    // Offline sync
    route({ method: 'get', path: '/sync/bootstrap', tag: T.sync, access: 'assignment', summary: 'Reference data for offline use',
      description: 'Minimal, authorized data with the cache policy the app must enforce (encrypt at rest, wipe on revocation). Offline mode never approves visitors.', handler: x.bootstrap }),
    route({ method: 'post', path: '/sync/events', tag: T.sync, access: 'assignment', body: syncBatchBody,
      summary: 'Upload queued offline events', description: 'Alias of /sync/batch. Idempotent per clientRecordId; every event is re-validated and re-authorized.', handler: sync.batch }),

    // Settings and system
    route({ method: 'get', path: '/settings/languages', tag: T.system, access: 'public', summary: 'Supported languages', handler: x.languages }),
    route({ method: 'get', path: '/app/version', tag: T.system, access: 'public', query: v.appVersionQuery, summary: 'Minimum and latest app version, maintenance flag', handler: x.appVersion }),
    route({ method: 'get', path: '/health', tag: T.system, access: 'public', rateLimit: 'none', summary: 'Liveness (no database access)', handler: x.health }),

    // Internal: Society Admin portal backend only (INTERNAL_SERVICE_TOKEN)
    route({ method: 'get', path: '/internal/societies/:societyId/devices', tag: T.internal, access: 'internal', params: v.internalSocietyParams, summary: 'Guard devices of a society', handler: x.internalDevices }),
    route({ method: 'post', path: '/internal/societies/:societyId/devices/:id/revoke', tag: T.internal, access: 'internal', params: v.internalDeviceParams, body: v.internalRevokeBody,
      summary: 'Revoke a guard device', description: 'Ends its sessions, stops push and blocks future sign-in from it.', handler: x.internalRevoke }),
    route({ method: 'get', path: '/internal/societies/:societyId/visitors/:id/timeline', tag: T.internal, access: 'internal', params: v.internalVisitorParams, summary: 'Visit timeline for the admin portal', handler: x.internalTimeline }),
  ];
}

/**
 * Orders routes so that a literal segment always wins over a parameter at the
 * same position (e.g. GET /visitors/search before GET /visitors/:id), because
 * Express matches in registration order. A parameter sorts after any literal,
 * which makes this a total order.
 */
export function orderRoutes(routes: AnyRoute[]) {
  const key = (route: AnyRoute) => route.method + ' ' + route.path.split('/').map(segment => segment.startsWith(':') ? '￿' : segment).join('/');
  return [...routes].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
}
