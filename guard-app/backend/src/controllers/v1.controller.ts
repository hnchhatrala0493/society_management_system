/**
 * Handlers for API v1 endpoints that have no equivalent in the original Guard
 * API. Endpoints that are only renamed reuse the original controllers (see
 * routes/v1.routes.ts). Scope always comes from the authenticated context.
 */
import { DeviceToken } from '../models/guard';
import { guardMaintenance, MAINTENANCE_ALLOWED_OPERATIONS } from '../services/maintenance.service';
import { Visitor, type VisitorDoc } from '../models/shared';
import type { Services } from '../services';
import { buildTimeline } from '../services/visitor.service';
import type { HandlerInput } from '../types';
import { AppError, errors } from '../utils/http';
import type { idParams } from '../validators/common';
import type * as op from '../validators/operations.validators';
import type * as v from '../validators/v1.validators';
import type * as vv from '../validators/visitor.validators';

type P = typeof idParams;
type In<B = undefined, Q = undefined, Pa = undefined> = HandlerInput<B, Q, Pa>;
const apiBase = (req: In['req']) => req.baseUrl;

export const v1Controller = (s: Services) => ({
  // Auth
  me: async ({ identity }: In) => {
    const resolved = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    return { data: { sessionId: identity.sessionId, device: identity.session.device, expiresAt: identity.session.expiresAt, roles: ['SECURITY_GUARD'],
      profile: await s.profile.profile(identity, resolved.assignment), assignment: resolved.assignment ?? null, assignments: resolved.assignments } };
  },
  sessions: async ({ identity }: In) => ({ data: await s.auth.sessions(identity.claims) }),
  /** On/off duty from server time; available without a shift so the off-duty dashboard can show the schedule. */
  dutyStatus: async ({ identity }: In) => {
    const status = await s.assignments.dutyStatus(identity.userId);
    // Maintenance mode of the duty society, so the app shows the notice without probing a gate route.
    return { data: { ...status, maintenance: status.society ? await guardMaintenance(status.society.id) : null } };
  },
  /** Guard App maintenance of the guard's current society (the one duty-status reports). */
  maintenance: async ({ identity }: In) => {
    const { society } = await s.assignments.dutyStatus(identity.userId);
    const status = society ? await guardMaintenance(society.id) : { enabled: false, title: null, message: null, expectedEndAt: null };
    return { data: { society: society ? { id: society.id, name: society.name } : null, ...status, ...(!status.enabled && { title: null, message: null, expectedEndAt: null }),
      allowedOperations: status.enabled ? [...MAINTENANCE_ALLOWED_OPERATIONS] : null, checkedAt: new Date().toISOString() } };
  },
  revokeSession: async ({ identity, params }: In<undefined, undefined, typeof v.sessionParams>) =>
    ({ data: await s.auth.revokeSession(identity.claims, params.id), message: 'Session revoked' }),

  // Profile
  assignment: async ({ identity }: In) => {
    const resolved = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    if (!resolved.assignment) throw resolved.assignments.length ? errors.selectAssignment() : errors.assignmentRequired();
    const gate = await s.society.currentGate({ userId: identity.userId, sessionId: identity.sessionId, assignment: resolved.assignment });
    return { data: { ...resolved.assignment, gate } };
  },
  permissions: async ({ ctx }: In) => ({ data: s.society.permissions(ctx) }),
  language: async ({ identity, body }: In<typeof v.languageBody>) => ({ data: await s.profile.updateSettings(identity.userId, body), message: 'Language updated' }),

  // Dashboard
  summary: async ({ ctx }: In) => ({ data: await s.dashboard.statistics(ctx) }),
  today: async ({ ctx, query }: In<undefined, typeof v.historyQuery>) => ({ data: await s.dashboard.today(ctx, query) }),
  inside: async ({ ctx, query }: In<undefined, typeof vv.categoryPageQuery>) => ({ data: await s.visitors.inside(ctx, query) }),

  // Society and gates
  society: async ({ ctx }: In) => ({ data: await s.society.society(ctx) }),
  gates: async ({ ctx }: In) => ({ data: await s.society.gates(ctx) }),
  currentGate: async ({ ctx }: In) => ({ data: await s.society.currentGate(ctx) }),
  societySettings: async ({ ctx }: In) => ({ data: await s.society.settings(ctx) }),
  categories: async ({ ctx }: In) => ({ data: s.society.visitorCategories(ctx) }),
  deliveryCompanies: async ({ ctx }: In) => ({ data: await s.society.deliveryCompanies(ctx) }),
  emergency: async ({ ctx }: In) => ({ data: await s.society.emergencyContacts(ctx) }),

  // Directory
  towers: async ({ ctx }: In) => ({ data: await s.directory.towers(ctx) }),
  floors: async ({ ctx, params }: In<undefined, undefined, P>) => ({ data: await s.directory.floors(ctx, params.id) }),
  floorUnits: async ({ ctx, params, query }: In<undefined, typeof v.historyQuery, P>) => ({ data: await s.directory.unitsOnFloor(ctx, params.id, query) }),
  searchUnits: async ({ ctx, query }: In<undefined, typeof v.unitSearchQuery>) => ({ data: await s.directory.searchUnits(ctx, query) }),
  unitResidents: async ({ ctx, params }: In<undefined, undefined, P>) => ({ data: await s.directory.unitResidents(ctx, params.id) }),

  // Visitors
  search: async ({ ctx, query }: In<undefined, typeof vv.visitorSearchQuery>) => ({ data: await s.visitors.search(ctx, query) }),
  checkedOut: async ({ ctx, query }: In<undefined, typeof vv.checkedOutQuery>) => ({ data: await s.visitors.checkedOut(ctx, query) }),
  overstay: async ({ ctx, query }: In<undefined, typeof vv.overstayQuery>) => ({ data: await s.visitors.overstay(ctx, query) }),
  timeline: async ({ ctx, params }: In<undefined, undefined, P>) => ({ data: await s.visitors.timeline(ctx, params.id) }),

  // Approvals
  approvalsApproved: async ({ ctx, query }: In<undefined, typeof vv.approvalListQuery>) => ({ data: await s.visitors.list(ctx, { ...query, approvalStatus: 'APPROVED' }) }),
  approvalsRejected: async ({ ctx, query }: In<undefined, typeof vv.approvalListQuery>) => ({ data: await s.visitors.list(ctx, { ...query, status: 'REJECTED' }) }),
  approvalsPending: async ({ ctx, query }: In<undefined, typeof vv.approvalListQuery>) => ({ data: await s.visitors.list(ctx, { ...query, approvalStatus: 'PENDING' }) }),
  approval: async ({ ctx, params }: In<undefined, undefined, P>) => {
    const [status, visitor] = await Promise.all([s.visitors.approvalStatus(ctx, params.id), s.visitors.get(ctx, params.id)]);
    return { data: { ...status, visitor } };
  },
  escalate: async ({ ctx, params, body }: In<typeof vv.escalateBody, undefined, P>) =>
    ({ data: await s.visitors.escalate(ctx, params.id, body.reason), message: 'Escalated to society admins and security supervisors' }),

  // Passes
  verifyCode: async ({ ctx, body }: In<typeof v.passCodeBody>) => ({ data: await s.passes.verifyCode(ctx, body.code), message: 'Pass is valid' }),
  passStatus: async ({ ctx, params }: In<undefined, undefined, P>) => ({ data: await s.passes.status(ctx, params.id) }),
  redeem: async ({ ctx, params, body }: In<typeof v.passRedeemBody, undefined, P>) => {
    const result = await s.passes.redeem(ctx, params.id, body);
    return { data: result.visitor, status: result.duplicate ? 200 : 201, message: result.duplicate ? 'Pass already redeemed by this request' : 'Pass redeemed and guest checked in' };
  },

  // Deliveries
  handover: async ({ ctx, params, body }: In<typeof v.deliveryHandoverBody, undefined, P>) => {
    const result = await s.parcels.handover(ctx, params.id, body, await s.society.parcelPolicy(ctx.assignment.societyId));
    return { data: result, status: result.duplicate ? 200 : 201, message: result.duplicate ? 'Handover already recorded' : 'Handover recorded' };
  },

  // Daily help
  staffSearch: async ({ ctx, query }: In<undefined, typeof v.searchQuery>) => ({ data: await s.staff.list(ctx, { ...query, search: query.q }) }),
  staffInside: async ({ ctx, query }: In<undefined, typeof v.historyQuery>) => ({ data: await s.staff.list(ctx, { ...query, inside: true }) }),

  // Vehicles
  vehicleSearch: async ({ ctx, query }: In<undefined, typeof v.vehicleSearchQuery>) => ({ data: await s.vehicles.search(ctx, query) }),
  vehicleTag: async ({ ctx, body }: In<typeof op.vehicleTagBody>) => ({ data: await s.vehicles.verifyTag(ctx, body.code) }),
  eventToken: async ({ ctx, body }: In<typeof op.eventTokenBody>) => ({ data: await s.events.verify(ctx, body.code) }),
  eventCheckIn: async ({ ctx, body }: In<typeof op.eventCheckInBody>) => ({ data: await s.events.checkIn(ctx, body), message: 'Entry recorded' }),
  vehicleViolation: async ({ ctx, body }: In<typeof op.vehicleViolationBody>) => {
    const photo = body.uploadId ? await s.storage.read(ctx, body.uploadId) : undefined;
    return { data: await s.vehicles.reportViolation(ctx, body, photo), status: 201, message: 'Violation reported' };
  },
  vehicle: async ({ ctx, params }: In<undefined, undefined, P>) => ({ data: await s.vehicles.get(ctx, params.id) }),
  vehicleExit: async ({ ctx, body }: In<typeof v.vehicleExitBody>) => ({ data: await s.vehicles.exit(ctx, body), message: 'Vehicle checked out' }),

  // Shifts
  currentShift: async ({ ctx }: In) => ({ data: await s.shifts.currentView(ctx) }),
  schedule: async ({ identity, query }: In<undefined, typeof v.scheduleQuery>) => {
    const { assignment } = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    return { data: await s.shifts.schedule(identity.userId, query.days, assignment?.timezone) };
  },
  acknowledge: async ({ ctx, params }: In<undefined, undefined, P>) => ({ data: await s.shifts.acknowledge(ctx, params.id), message: 'Handover acknowledged' }),

  // Notifications and devices
  registerPushToken: async ({ identity, body }: In<typeof v.pushTokenBody>) => {
    const { assignment } = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    const row = await DeviceToken.findOneAndUpdate({ token: body.token }, {
      $set: { userId: identity.userId, sessionId: identity.sessionId, app: 'guard', platform: body.platform, deviceId: body.deviceId, lastSeenAt: new Date(), ...(assignment ? { societyId: assignment.societyId } : {}) },
      $unset: { revokedAt: 1 },
    }, { upsert: true, returnDocument: 'after' }).lean();
    return { data: { id: String(row!._id), platform: row!.platform, deviceId: row!.deviceId }, status: 201, message: 'Device registered for notifications' };
  },
  removePushToken: async ({ identity, body }: In<typeof v.removeTokenBody>) => ({ data: await s.notifications.removeDeviceToken(identity.userId, body.token), message: 'Device token removed' }),
  registerDevice: async ({ identity, body }: In<typeof v.deviceRegisterBody>) => {
    const { assignment } = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    const scope = assignment ? { societyId: assignment.societyId, gateId: assignment.gateId } : undefined;
    // The authorized device is the one this session signed in on; the body cannot register another device.
    const sessionDevice = identity.session.device;
    const device = await s.devices.register(identity.userId, { deviceId: sessionDevice.deviceId, platform: sessionDevice.platform,
      appVersion: body.appVersion ?? sessionDevice.appVersion, model: body.model }, scope);
    if (body.token) {
      const token = await DeviceToken.findOneAndUpdate({ token: body.token }, {
        $set: { userId: identity.userId, sessionId: identity.sessionId, app: 'guard', platform: body.platform, deviceId: body.deviceId, lastSeenAt: new Date(), ...(scope ? { societyId: scope.societyId } : {}) },
        $unset: { revokedAt: 1 },
      }, { upsert: true, returnDocument: 'after' }).lean();
      // Original contract: `id` is the push registration, deletable with DELETE /devices/:id.
      return { data: { id: String(token!._id), platform: token!.platform, deviceId: token!.deviceId, pushRegistered: true, device }, status: 201, message: 'Device registered for notifications' };
    }
    return { data: { ...device, pushRegistered: false, device }, status: 201, message: 'Device registered' };
  },
  currentDevice: async ({ identity }: In) => ({ data: await s.devices.current(identity.userId, identity.session.device.deviceId) }),
  heartbeat: async ({ identity, body }: In<typeof v.heartbeatBody>) => {
    const { assignment } = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    return { data: await s.devices.heartbeat(identity.userId, identity.session.device.deviceId, body,
      assignment ? { societyId: assignment.societyId, gateId: assignment.gateId } : undefined) };
  },

  // Uploads
  upload: (purpose: 'visitor-photo' | 'incident-attachment') => async ({ ctx, req }: In<typeof v.emptyBody>) => {
    if (!req.file) throw errors.invalid('FILE_REQUIRED', 'Attach a file in the "file" field');
    return { data: await s.storage.upload(ctx, purpose, req.file.buffer), status: 201, message: 'File uploaded' };
  },
  signedUrl: async ({ ctx, params, req }: In<undefined, undefined, P>) => ({ data: await s.storage.signedUrl(ctx, params.id, apiBase(req)) }),
  signedFile: async ({ params, query, res }: In<undefined, typeof v.fileQuery, P>) => {
    const file = await s.storage.readSigned(params.id, query.expires, query.signature);
    res.set({ 'Content-Type': file.mime, 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' }).send(file.body);
    return { raw: true as const };
  },

  // Sync
  bootstrap: async ({ ctx }: In) => ({ data: await s.sync.bootstrap(ctx) }),

  // Settings and system
  languages: async () => ({ data: s.society.languages() }),
  appVersion: async ({ query }: In<undefined, typeof v.appVersionQuery>) => ({ data: s.society.appVersion(query.current) }),
  health: async () => ({ data: { status: 'ok', service: 'myegate-guard-api', apiVersion: 'v1', time: new Date().toISOString() }, message: 'Service is running' }),

  // Internal (Society Admin portal, server to server)
  internalDevices: async ({ params }: In<undefined, undefined, typeof v.internalSocietyParams>) => ({ data: { items: await s.devices.listForSociety(params.societyId) } }),
  internalRevoke: async ({ params, body }: In<typeof v.internalRevokeBody, undefined, typeof v.internalDeviceParams>) =>
    ({ data: await s.devices.revoke({ societyId: params.societyId, deviceRecordId: params.id, actorUserId: body.actorUserId, reason: body.reason }), message: 'Device revoked' }),
  internalTimeline: async ({ params }: In<undefined, undefined, typeof v.internalVisitorParams>) => {
    const row = await Visitor.findOne({ _id: params.id, societyId: params.societyId }).lean<VisitorDoc & { _id: import('mongoose').Types.ObjectId }>();
    if (!row) throw errors.notFound('Visitor');
    return { data: await buildTimeline(row) };
  },
});

export const maintenanceError = () => new AppError(503, 'MAINTENANCE_MODE', 'MyEgate Guard is under maintenance. Please try again shortly.');
