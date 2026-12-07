import { z } from 'zod';
import { authController } from '../controllers/auth.controller';
import {
  dashboardController, deviceController, directoryController, incidentController, notificationController, parcelController, passController,
  reportController, shiftController, staffController, syncController, uploadController, vehicleController,
} from '../controllers/operations.controller';
import { profileController } from '../controllers/profile.controller';
import { visitorController } from '../controllers/visitor.controller';
import * as doc from '../docs/schemas';
import type { Services } from '../services';
import { UPLOAD_PURPOSES } from '../services/storage.service';
import { route, type AnyRoute } from '../types';
import { orderRoutes, v1Routes } from './v1.routes';
import { credentialRoutes } from './credential.routes';
import * as authV from '../validators/auth.validators';
import { idParams, pageQuery } from '../validators/common';
import * as op from '../validators/operations.validators';
import * as profileV from '../validators/profile.validators';
import { syncBatchBody, syncChangesQuery } from '../validators/sync.validators';
import * as visitorV from '../validators/visitor.validators';

const P = idParams;

/** Every Guard App endpoint, mounted under /api/v1/guard and (for existing app builds) /api/guard. */
export function guardRoutes(s: Services): AnyRoute[] {
  return orderRoutes([...originalRoutes(s), ...credentialRoutes(s), ...v1Routes(s)]);
}

function originalRoutes(s: Services): AnyRoute[] {
  const auth = authController(s), profile = profileController(s), dash = dashboardController(s), dir = directoryController(s);
  const visitors = visitorController(s), deliveries = visitorController(s, ['Delivery'], 'Delivery'), cabs = visitorController(s, ['Cab'], 'Cab');
  const services = visitorController(s, ['Service Provider', 'Contractor'], 'Service visit');
  const passes = passController(s), parcels = parcelController(s), vehicles = vehicleController(s), staff = staffController(s);
  const shifts = shiftController(s), incidents = incidentController(s), notifications = notificationController(s), devices = deviceController(s);
  const reports = reportController(s), uploads = uploadController(s), sync = syncController(s);
  const visitorPage = doc.page(doc.visitor);

  return [
    // 4. Authentication (OTP for activation/recovery; password and MPIN sign-in in credential.routes.ts)
    route({ method: 'post', path: '/auth/send-otp', tag: 'Authentication', access: 'public', rateLimit: 'none', body: authV.sendOtpBody, response: doc.challenge,
      summary: 'Send login OTP', description: 'Sends a 6-digit OTP to a mobile number registered as an active guard by a Society Admin. Rate limited per IP and per number.',
      handler: auth.sendOtp }),
    route({ method: 'post', path: '/auth/verify-otp', tag: 'Authentication', access: 'public', rateLimit: 'none', body: authV.verifyOtpBody, response: doc.login,
      summary: 'Verify OTP and sign in', description: 'Verifies the OTP (max attempts enforced), re-checks guard eligibility and issues access + refresh tokens on a guard-channel session.',
      handler: auth.verifyOtp }),
    route({ method: 'post', path: '/auth/resend-otp', tag: 'Authentication', access: 'public', rateLimit: 'none', body: authV.resendOtpBody, response: doc.challenge,
      summary: 'Resend OTP', description: 'Issues a fresh code for an open challenge after the cooldown.', handler: auth.resendOtp }),
    route({ method: 'post', path: '/auth/refresh-token', tag: 'Authentication', access: 'public', rateLimit: 'none', body: authV.refreshBody, response: doc.tokens,
      summary: 'Rotate tokens', description: 'Rotates the refresh token. Reusing an old refresh token revokes the session.', handler: auth.refresh }),
    route({ method: 'post', path: '/auth/logout', tag: 'Authentication', access: 'guard', summary: 'Sign out', description: 'Revokes the current session.', handler: auth.logout }),
    route({ method: 'get', path: '/auth/session', tag: 'Authentication', access: 'guard', response: doc.session, summary: 'Current session', handler: auth.session }),

    // 5. Profile
    route({ method: 'get', path: '/profile', tag: 'Profile', access: 'guard', response: doc.profile, summary: 'Guard profile', handler: profile.profile }),
    route({ method: 'patch', path: '/profile', tag: 'Profile', access: 'guard', body: profileV.updateProfileBody, response: doc.profile, summary: 'Update own name or photo',
      description: 'Roles, permissions, status and society/gate assignments cannot be changed by guards (unknown fields are rejected).', handler: profile.updateProfile }),
    route({ method: 'get', path: '/assignments', tag: 'Profile', access: 'guard', response: z.object({ assignment: doc.assignment.nullable(), assignments: z.array(doc.assignment) }),
      summary: 'Authorized assignments', description: 'Current eligible society/gate/shift assignments.', handler: profile.assignments }),
    route({ method: 'get', path: '/settings', tag: 'Profile', access: 'guard', response: doc.settings, summary: 'App settings', handler: profile.settings }),
    route({ method: 'patch', path: '/settings', tag: 'Profile', access: 'guard', body: profileV.updateSettingsBody, response: doc.settings, summary: 'Update app settings', handler: profile.updateSettings }),

    // 6. Society and gate
    route({ method: 'get', path: '/societies', tag: 'Societies and gates', access: 'guard', summary: 'Societies the guard is registered with', handler: profile.societies }),
    route({ method: 'get', path: '/societies/:id/gates', tag: 'Societies and gates', access: 'guard', params: P, summary: 'Assigned gates in a society', handler: profile.gates }),
    route({ method: 'post', path: '/select-assignment', tag: 'Societies and gates', access: 'guard', body: profileV.selectAssignmentBody, response: doc.assignment,
      summary: 'Select the active assignment', description: 'Accepts `{ shiftId }` or `{ societyId, gateId }`; only current authorized assignments can be selected.', handler: profile.select }),
    route({ method: 'get', path: '/current-assignment', tag: 'Societies and gates', access: 'guard', response: doc.assignment, summary: 'Selected assignment', handler: profile.currentAssignment }),

    // 7. Dashboard
    route({ method: 'get', path: '/dashboard', tag: 'Dashboard', access: 'assignment', summary: 'Dashboard (profile, statistics, pending, recent)', handler: dash.dashboard }),
    route({ method: 'get', path: '/dashboard/statistics', tag: 'Dashboard', access: 'assignment', response: doc.statistics, summary: 'Live gate statistics', handler: dash.statistics }),
    route({ method: 'get', path: '/dashboard/recent-activity', tag: 'Dashboard', access: 'assignment', response: z.object({ items: z.array(doc.activity) }), summary: 'Recent gate activity', handler: dash.recent }),
    route({ method: 'get', path: '/dashboard/pending-approvals', tag: 'Dashboard', access: 'assignment', module: 'visitors', query: pageQuery, response: visitorPage, summary: 'Pending approvals', handler: dash.pending }),

    // 8. Directory
    route({ method: 'get', path: '/wings', tag: 'Directory', access: 'assignment', summary: 'Buildings and wings', handler: dir.wings }),
    route({ method: 'get', path: '/flats', tag: 'Directory', access: 'assignment', query: op.flatListQuery, response: doc.page(doc.flatSummary), summary: 'Flats (filter by building, wing, number, occupancy)', handler: dir.flats }),
    route({ method: 'get', path: '/flats/:id', tag: 'Directory', access: 'assignment', params: P, summary: 'Flat detail with resident display names', handler: dir.flat }),
    route({ method: 'get', path: '/residents/search', tag: 'Directory', access: 'assignment', query: op.residentSearchQuery, summary: 'Search by flat number or resident name',
      description: 'Returns flat labels and resident display names only (first name + initial). No contact details.', handler: dir.search }),

    // 9. Visitors (static paths before :id)
    route({ method: 'post', path: '/visitors', tag: 'Visitors', access: 'assignment', module: 'visitors', body: visitorV.createVisitorBody, response: doc.visitor, successStatus: 201,
      summary: 'Register visitor and request approval', description: 'Idempotent on clientRequestId. The resident is notified; check-in is only possible after resident approval.', handler: visitors.create }),
    route({ method: 'get', path: '/visitors', tag: 'Visitors', access: 'assignment', module: 'visitors', query: visitorV.visitorListQuery, response: visitorPage, summary: 'List visitors', handler: visitors.list }),
    route({ method: 'get', path: '/visitors/pending', tag: 'Visitors', access: 'assignment', module: 'visitors', query: visitorV.categoryPageQuery, response: visitorPage, summary: 'Awaiting resident approval', handler: visitors.pending }),
    route({ method: 'get', path: '/visitors/approved', tag: 'Visitors', access: 'assignment', module: 'visitors', query: visitorV.categoryPageQuery, response: visitorPage, summary: 'Approved, ready for check-in', handler: visitors.approved }),
    route({ method: 'get', path: '/visitors/inside', tag: 'Visitors', access: 'assignment', module: 'visitors', query: visitorV.insideQuery, response: visitorPage, summary: 'Currently inside (society-wide)', handler: visitors.inside }),
    route({ method: 'get', path: '/visitors/history', tag: 'Visitors', access: 'assignment', module: 'visitors', query: visitorV.historyQuery, response: visitorPage, summary: 'Completed, denied, cancelled and expired', handler: visitors.history }),
    route({ method: 'get', path: '/visitors/:id', tag: 'Visitors', access: 'assignment', module: 'visitors', params: P, response: doc.visitor, summary: 'Visitor detail', handler: visitors.get }),
    route({ method: 'patch', path: '/visitors/:id', tag: 'Visitors', access: 'assignment', module: 'visitors', params: P, body: visitorV.updateVisitorBody, response: doc.visitor,
      summary: 'Update visitor details', description: 'All fields while pending; only notes after the resident decision.', handler: visitors.update }),
    route({ method: 'post', path: '/visitors/:id/check-in', tag: 'Visitors', access: 'assignment', module: 'visitors', params: P, response: doc.visitor,
      summary: 'Check in an approved visitor', description: 'Atomic: requires an unexpired resident approval at the guard\'s gate. Duplicate check-in returns 409.', handler: visitors.checkIn }),
    route({ method: 'post', path: '/visitors/:id/check-out', tag: 'Visitors', access: 'assignment', module: 'visitors', params: P, body: visitorV.checkOutBody, response: doc.visitor, summary: 'Check out', handler: visitors.checkOut }),
    route({ method: 'post', path: '/visitors/:id/cancel', tag: 'Visitors', access: 'assignment', module: 'visitors', params: P, body: visitorV.cancelBody, response: doc.visitor, summary: 'Cancel a visit before entry', handler: visitors.cancel }),

    // 10. Resident approval
    route({ method: 'post', path: '/visitors/:id/request-approval', tag: 'Resident approval', access: 'assignment', module: 'visitors', params: P, response: doc.visitor,
      summary: 'Request resident approval', description: 'For drafts (requestApproval=false) or expired approvals.', handler: visitors.requestApproval }),
    route({ method: 'get', path: '/visitors/:id/approval-status', tag: 'Resident approval', access: 'assignment', module: 'visitors', params: P, response: doc.approvalStatus, summary: 'Approval status', handler: visitors.approvalStatus }),
    route({ method: 'post', path: '/visitors/:id/resend-approval', tag: 'Resident approval', access: 'assignment', module: 'visitors', params: P, response: doc.visitor,
      summary: 'Resend approval request', description: '30 s cooldown, max 5 requests per visitor.', handler: visitors.resendApproval }),
    route({ method: 'post', path: '/visitors/:id/cancel-approval', tag: 'Resident approval', access: 'assignment', module: 'visitors', params: P, body: visitorV.cancelBody, response: doc.visitor, summary: 'Withdraw a pending approval request', handler: visitors.cancelApproval }),

    // 11. QR passes
    route({ method: 'post', path: '/passes/verify', tag: 'QR passes', access: 'assignment', module: 'visitors', body: op.passTokenBody, response: doc.pass,
      summary: 'Verify a guest pass', description: 'Checks authenticity, society, validity window, revocation, usage limit and that the inviting resident is still authorized. Does not consume the pass.', handler: passes.verify }),
    route({ method: 'post', path: '/passes/check-in', tag: 'QR passes', access: 'assignment', module: 'visitors', body: op.passCheckInBody, response: doc.visitor, successStatus: 201,
      summary: 'Check in with a guest pass', description: 'Atomically consumes one pass use (replay-safe). Retrying with the same clientRequestId returns the original check-in.', handler: passes.checkIn }),
    route({ method: 'get', path: '/passes/expected-visitors', tag: 'QR passes', access: 'assignment', module: 'visitors', query: op.expectedVisitorsQuery, summary: 'Expected pre-approved guests', handler: passes.expected }),

    // 12. Deliveries and parcels
    route({ method: 'post', path: '/deliveries', tag: 'Deliveries and parcels', access: 'assignment', module: 'visitors', body: visitorV.createDeliveryBody, response: doc.visitor, successStatus: 201,
      summary: 'Register delivery person (requests approval)', handler: deliveries.create }),
    route({ method: 'get', path: '/deliveries', tag: 'Deliveries and parcels', access: 'assignment', module: 'visitors', query: visitorV.visitorListQuery, response: visitorPage, summary: 'List deliveries', handler: deliveries.list }),
    route({ method: 'get', path: '/deliveries/:id', tag: 'Deliveries and parcels', access: 'assignment', module: 'visitors', params: P, response: doc.visitor, summary: 'Delivery detail', handler: deliveries.get }),
    route({ method: 'post', path: '/deliveries/:id/check-in', tag: 'Deliveries and parcels', access: 'assignment', module: 'visitors', params: P, response: doc.visitor, summary: 'Check in approved delivery', handler: deliveries.checkIn }),
    route({ method: 'post', path: '/deliveries/:id/check-out', tag: 'Deliveries and parcels', access: 'assignment', module: 'visitors', params: P, body: visitorV.checkOutBody, response: doc.visitor, summary: 'Check out delivery', handler: deliveries.checkOut }),
    route({ method: 'post', path: '/parcels', tag: 'Deliveries and parcels', access: 'assignment', module: 'deliveries', body: op.createParcelBody, response: doc.parcel, successStatus: 201,
      summary: 'Record parcel dropped at the gate', description: 'Residents of the flat are notified; appears in their pending deliveries.', handler: parcels.create }),
    route({ method: 'get', path: '/parcels/pending', tag: 'Deliveries and parcels', access: 'assignment', module: 'deliveries', query: op.parcelListQuery, response: doc.page(doc.parcel), summary: 'Parcels awaiting collection', handler: parcels.pending }),
    route({ method: 'get', path: '/parcels/history', tag: 'Deliveries and parcels', access: 'assignment', module: 'deliveries', query: op.parcelListQuery, response: doc.page(doc.parcel), summary: 'Collected parcels', handler: parcels.history }),
    route({ method: 'post', path: '/parcels/:id/collect', tag: 'Deliveries and parcels', access: 'assignment', module: 'deliveries', params: P, body: op.collectParcelBody, response: doc.parcel, summary: 'Confirm parcel collection', handler: parcels.collect }),

    // 13. Cabs and vehicles
    route({ method: 'post', path: '/cabs', tag: 'Cabs and vehicles', access: 'assignment', module: 'visitors', body: visitorV.createCabBody, response: doc.visitor, successStatus: 201, summary: 'Register cab (requests approval)', handler: cabs.create }),
    route({ method: 'get', path: '/cabs', tag: 'Cabs and vehicles', access: 'assignment', module: 'visitors', query: visitorV.visitorListQuery, response: visitorPage, summary: 'List cabs', handler: cabs.list }),
    route({ method: 'post', path: '/cabs/:id/check-out', tag: 'Cabs and vehicles', access: 'assignment', module: 'visitors', params: P, body: visitorV.checkOutBody, response: doc.visitor, summary: 'Check out cab', handler: cabs.checkOut }),
    route({ method: 'post', path: '/vehicles/check-in', tag: 'Cabs and vehicles', access: 'assignment', body: op.vehicleCheckInBody, response: doc.vehicleVisit, successStatus: 201,
      summary: 'Vehicle entry', description: 'Allowed for a registered resident vehicle, or a vehicle linked to an approved visitor.', handler: vehicles.checkIn }),
    route({ method: 'post', path: '/vehicles/:id/check-out', tag: 'Cabs and vehicles', access: 'assignment', params: P, response: doc.vehicleVisit, summary: 'Vehicle exit', handler: vehicles.checkOut }),
    route({ method: 'get', path: '/vehicles/inside', tag: 'Cabs and vehicles', access: 'assignment', query: op.vehicleListQuery, response: doc.page(doc.vehicleVisit), summary: 'Vehicles inside', handler: vehicles.inside }),
    route({ method: 'get', path: '/vehicles/history', tag: 'Cabs and vehicles', access: 'assignment', query: op.vehicleListQuery, response: doc.page(doc.vehicleVisit), summary: 'Vehicle log', handler: vehicles.history }),

    // 14. Domestic staff (static paths before :id)
    route({ method: 'get', path: '/staff', tag: 'Domestic staff', access: 'assignment', module: 'dailyHelp', query: op.staffListQuery, response: doc.page(doc.staff), summary: 'Authorized domestic staff', handler: staff.list }),
    route({ method: 'get', path: '/staff/attendance', tag: 'Domestic staff', access: 'assignment', module: 'dailyHelp', query: op.staffAttendanceQuery, response: doc.page(doc.staffAttendance), summary: 'Attendance for a day', handler: staff.attendance }),
    route({ method: 'get', path: '/staff/history', tag: 'Domestic staff', access: 'assignment', module: 'dailyHelp', query: op.staffHistoryQuery, response: doc.page(doc.staffAttendance), summary: 'Attendance history', handler: staff.history }),
    route({ method: 'get', path: '/staff/:id', tag: 'Domestic staff', access: 'assignment', module: 'dailyHelp', params: P, summary: 'Staff detail', handler: staff.get }),
    route({ method: 'post', path: '/staff/:id/check-in', tag: 'Domestic staff', access: 'assignment', module: 'dailyHelp', params: P, body: op.staffMovementBody, successStatus: 201,
      summary: 'Staff check-in', description: 'Requires an active staff record with at least one active, occupied flat assignment.', handler: staff.checkIn }),
    route({ method: 'post', path: '/staff/:id/check-out', tag: 'Domestic staff', access: 'assignment', module: 'dailyHelp', params: P, body: op.staffMovementBody, summary: 'Staff check-out', handler: staff.checkOut }),

    // 15. Service providers
    route({ method: 'post', path: '/service-providers/visits', tag: 'Service providers', access: 'assignment', module: 'visitors', body: visitorV.createServiceVisitBody, response: doc.visitor, successStatus: 201,
      summary: 'Register service provider / contractor', handler: services.create }),
    route({ method: 'get', path: '/service-providers/visits', tag: 'Service providers', access: 'assignment', module: 'visitors', query: visitorV.visitorListQuery, response: visitorPage, summary: 'List service visits', handler: services.list }),
    route({ method: 'post', path: '/service-providers/visits/:id/check-in', tag: 'Service providers', access: 'assignment', module: 'visitors', params: P, response: doc.visitor, summary: 'Check in', handler: services.checkIn }),
    route({ method: 'post', path: '/service-providers/visits/:id/check-out', tag: 'Service providers', access: 'assignment', module: 'visitors', params: P, body: visitorV.checkOutBody, response: doc.visitor, summary: 'Check out', handler: services.checkOut }),

    // 16. Shifts and attendance
    route({ method: 'get', path: '/shifts/today', tag: 'Shifts and attendance', access: 'guard', response: z.object({ date: z.iso.datetime(), shifts: z.array(doc.shift) }), summary: "Today's shifts", handler: shifts.today }),
    route({ method: 'get', path: '/shifts/upcoming', tag: 'Shifts and attendance', access: 'guard', query: op.upcomingQuery, response: z.object({ shifts: z.array(doc.shift) }), summary: 'Upcoming shifts', handler: shifts.upcoming }),
    route({ method: 'post', path: '/shifts/start', tag: 'Shifts and attendance', access: 'assignment', body: op.startShiftBody, response: doc.attendanceState, successStatus: 201,
      summary: 'Start shift', description: 'Rejects a second active shift and a repeated start of the same shift.', handler: shifts.start }),
    route({ method: 'post', path: '/shifts/end', tag: 'Shifts and attendance', access: 'assignment', body: op.endShiftBody, response: doc.attendanceState, summary: 'End shift', handler: shifts.end }),
    route({ method: 'post', path: '/shifts/break/start', tag: 'Shifts and attendance', access: 'assignment', response: doc.attendanceState, summary: 'Start break', handler: shifts.breakStart }),
    route({ method: 'post', path: '/shifts/break/end', tag: 'Shifts and attendance', access: 'assignment', response: doc.attendanceState, summary: 'End break', handler: shifts.breakEnd }),
    route({ method: 'post', path: '/shifts/handover', tag: 'Shifts and attendance', access: 'assignment', body: op.handoverBody, response: doc.handover, successStatus: 201, summary: 'Submit shift handover', handler: shifts.handover }),
    route({ method: 'get', path: '/shifts/handover', tag: 'Shifts and attendance', access: 'assignment', query: op.attendanceQuery, response: doc.page(doc.handover), summary: 'Recent handovers at this gate', handler: shifts.handovers }),
    route({ method: 'get', path: '/attendance', tag: 'Shifts and attendance', access: 'guard', query: op.attendanceQuery, summary: 'My attendance records', handler: shifts.attendance }),
    route({ method: 'get', path: '/attendance/summary', tag: 'Shifts and attendance', access: 'guard', query: op.summaryQuery, summary: 'Attendance summary (default: this month)', handler: shifts.summary }),

    // 17. Incidents
    route({ method: 'post', path: '/incidents', tag: 'Incidents', access: 'assignment', body: op.createIncidentBody, response: doc.incident, successStatus: 201,
      summary: 'Report an incident', description: 'Society Admin, Manager and Security Supervisor roles are notified.', handler: incidents.create }),
    route({ method: 'get', path: '/incidents', tag: 'Incidents', access: 'assignment', query: op.incidentListQuery, response: doc.page(doc.incident), summary: 'List incidents', handler: incidents.list }),
    route({ method: 'get', path: '/incidents/:id', tag: 'Incidents', access: 'assignment', params: P, response: doc.incident, summary: 'Incident detail', handler: incidents.get }),
    route({ method: 'post', path: '/incidents/:id/comments', tag: 'Incidents', access: 'assignment', params: P, body: op.commentBody, response: doc.incident, successStatus: 201, summary: 'Add a comment', handler: incidents.comment }),

    // 18. Notifications and devices
    route({ method: 'get', path: '/notifications', tag: 'Notifications', access: 'guard', query: op.notificationListQuery, response: doc.page(doc.notification), summary: 'Notification inbox', handler: notifications.list }),
    route({ method: 'get', path: '/notifications/unread-count', tag: 'Notifications', access: 'guard', response: z.object({ count: z.number() }), summary: 'Unread count', handler: notifications.unread }),
    route({ method: 'patch', path: '/notifications/read-all', tag: 'Notifications', access: 'guard', summary: 'Mark all as read', handler: notifications.readAll }),
    route({ method: 'patch', path: '/notifications/:id/read', tag: 'Notifications', access: 'guard', params: P, response: doc.notification, summary: 'Mark as read', handler: notifications.read }),
    route({ method: 'delete', path: '/devices/:id', tag: 'Notifications', access: 'guard', params: P, summary: 'Unregister device', handler: devices.remove }),

    // 20. Offline sync
    route({ method: 'post', path: '/sync/batch', tag: 'Offline sync', access: 'assignment', body: syncBatchBody, response: z.object({ serverTime: z.string(), summary: z.record(z.string(), z.number()), results: z.array(doc.syncResult) }),
      summary: 'Upload offline records', description: 'Up to 50 records. Idempotent per clientRecordId; each record is validated and authorized like an online request. Offline visitors always require resident approval.',
      handler: sync.batch }),
    route({ method: 'get', path: '/sync/status', tag: 'Offline sync', access: 'assignment', summary: 'Sync status and retryable records', handler: sync.status }),
    route({ method: 'get', path: '/sync/changes', tag: 'Offline sync', access: 'assignment', query: syncChangesQuery, summary: 'Server changes since a timestamp', handler: sync.changes }),

    // 21. Reports
    route({ method: 'get', path: '/reports/daily', tag: 'Reports', access: 'assignment', query: op.dailyReportQuery, summary: 'Daily gate report', handler: reports.daily }),
    route({ method: 'get', path: '/reports/visitors', tag: 'Reports', access: 'assignment', query: op.reportRangeQuery, summary: 'Visitor report (max 31 days)', handler: reports.visitors }),
    route({ method: 'get', path: '/reports/deliveries', tag: 'Reports', access: 'assignment', query: op.reportRangeQuery, summary: 'Delivery and parcel report', handler: reports.deliveries }),
    route({ method: 'get', path: '/reports/staff-attendance', tag: 'Reports', access: 'assignment', module: 'dailyHelp', query: op.reportRangeQuery, summary: 'Staff attendance report', handler: reports.staff }),
    route({ method: 'get', path: '/reports/shift-summary', tag: 'Reports', access: 'assignment', query: op.reportRangeQuery, summary: 'My shift summary at this society', handler: reports.shifts }),

    // Uploads (photos and attachments referenced by storageKey)
    route({ method: 'post', path: '/uploads', tag: 'Uploads', access: 'assignment', upload: true, body: z.strictObject({ purpose: z.enum(UPLOAD_PURPOSES) }), response: doc.upload, successStatus: 201,
      summary: 'Upload a photo or attachment', description: 'multipart/form-data with `file` (≤ 5 MB; JPEG/PNG/WEBP, PDF for incidents) and `purpose`. Type is detected from file content.', handler: uploads.create }),
    route({ method: 'get', path: '/uploads/:id', tag: 'Uploads', access: 'assignment', params: P, summary: 'Download an upload (same society only)', handler: uploads.read }),
  ];
}
