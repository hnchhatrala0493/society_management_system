import type { z } from 'zod';
import type { Services } from '../services';
import type { UploadPurpose } from '../services/storage.service';
import type { HandlerInput } from '../types';
import { DeviceToken } from '../models/guard';
import { errors } from '../utils/http';
import type { idParams } from '../validators/common';
import type * as v from '../validators/operations.validators';
import type { syncBatchBody, syncChangesQuery } from '../validators/sync.validators';

type P = typeof idParams;
type Q<T> = HandlerInput<undefined, T, undefined>;
type B<T, Params = undefined> = HandlerInput<T, undefined, Params>;

export const passController = (s: Services) => ({
  verify: async ({ ctx, body }: B<typeof v.passTokenBody>) => ({ data: await s.passes.verify(ctx, body.token), message: 'Pass is valid' }),
  checkIn: async ({ ctx, body }: B<typeof v.passCheckInBody>) => {
    const result = await s.passes.checkIn(ctx, body);
    return { data: result.visitor, status: result.duplicate ? 200 : 201, message: result.duplicate ? 'Pass check-in already recorded' : 'Guest checked in with pass' };
  },
  expected: async ({ ctx, query }: Q<typeof v.expectedVisitorsQuery>) => ({ data: await s.passes.expected(ctx, query) }),
});

export const parcelController = (s: Services) => ({
  create: async ({ ctx, body }: B<typeof v.createParcelBody>) => {
    const result = await s.parcels.create(ctx, body as z.output<typeof v.createParcelBody>);
    return { data: result.parcel, status: result.duplicate ? 200 : 201, message: result.duplicate ? 'Parcel already recorded' : 'Parcel recorded and resident notified' };
  },
  pending: async ({ ctx, query }: Q<typeof v.parcelListQuery>) => ({ data: await s.parcels.list(ctx, 'PENDING', query) }),
  history: async ({ ctx, query }: Q<typeof v.parcelListQuery>) => ({ data: await s.parcels.list(ctx, 'HISTORY', query) }),
  collect: async ({ ctx, params, body }: B<typeof v.collectParcelBody, P>) => ({ data: await s.parcels.collect(ctx, params.id, body), message: 'Parcel collection confirmed' }),
});

export const vehicleController = (s: Services) => ({
  checkIn: async ({ ctx, body }: B<typeof v.vehicleCheckInBody>) => {
    const result = await s.vehicles.checkIn(ctx, body);
    return { data: result.vehicle, status: result.duplicate ? 200 : 201, message: result.duplicate ? 'Vehicle entry already recorded' : 'Vehicle checked in' };
  },
  checkOut: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.vehicles.checkOut(ctx, params.id), message: 'Vehicle checked out' }),
  inside: async ({ ctx, query }: Q<typeof v.vehicleListQuery>) => ({ data: await s.vehicles.list(ctx, true, query) }),
  history: async ({ ctx, query }: Q<typeof v.vehicleListQuery>) => ({ data: await s.vehicles.list(ctx, false, query) }),
});

export const staffController = (s: Services) => ({
  list: async ({ ctx, query }: Q<typeof v.staffListQuery>) => ({ data: await s.staff.list(ctx, query) }),
  get: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.staff.get(ctx, params.id) }),
  checkIn: async ({ ctx, params, body }: HandlerInput<typeof v.staffMovementBody, undefined, P>) => ({ data: await s.staff.checkIn(ctx, params.id, body), status: 201, message: 'Staff checked in' }),
  checkOut: async ({ ctx, params, body }: HandlerInput<typeof v.staffMovementBody, undefined, P>) => ({ data: await s.staff.checkOut(ctx, params.id, body), message: 'Staff checked out' }),
  scan: async ({ ctx, body }: HandlerInput<typeof v.staffScanBody, undefined, undefined>) => ({ data: await s.staff.scan(ctx, body.token) }),
  photo: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.staff.photo(ctx, params.id) }),
  attendance: async ({ ctx, query }: Q<typeof v.staffAttendanceQuery>) => ({ data: await s.staff.attendance(ctx, query) }),
  history: async ({ ctx, query }: Q<typeof v.staffHistoryQuery>) => ({ data: await s.staff.history(ctx, query) }),
});

export const shiftController = (s: Services) => ({
  today: async ({ identity }: HandlerInput<undefined, undefined, undefined>) => {
    const { assignment } = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    return { data: await s.shifts.today(identity.userId, assignment?.timezone) };
  },
  upcoming: async ({ identity, query }: Q<typeof v.upcomingQuery>) => ({ data: await s.shifts.upcoming(identity.userId, query.days) }),
  start: async ({ ctx, body }: B<typeof v.startShiftBody>) => ({ data: await s.shifts.start(ctx, body.shiftId), status: 201, message: 'Shift started' }),
  end: async ({ ctx }: B<typeof v.endShiftBody>) => ({ data: await s.shifts.end(ctx), message: 'Shift ended' }),
  breakStart: async ({ ctx }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.shifts.startBreak(ctx), message: 'Break started' }),
  breakEnd: async ({ ctx }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.shifts.endBreak(ctx), message: 'Break ended' }),
  attendance: async ({ identity, query }: Q<typeof v.attendanceQuery>) => ({ data: await s.shifts.attendance(identity, query) }),
  summary: async ({ identity, query }: Q<typeof v.summaryQuery>) => ({ data: await s.shifts.summary(identity, query.from, query.to) }),
  handover: async ({ ctx, body }: B<typeof v.handoverBody>) => ({ data: await s.shifts.handover(ctx, body), status: 201, message: 'Handover submitted' }),
  handovers: async ({ ctx, query }: Q<typeof v.attendanceQuery>) => ({ data: await s.shifts.handovers(ctx, query) }),
});

export const incidentController = (s: Services) => ({
  create: async ({ ctx, body }: B<typeof v.createIncidentBody>) => {
    const result = await s.incidents.create(ctx, body);
    return { data: result.incident, status: result.duplicate ? 200 : 201, message: result.duplicate ? 'Incident already reported' : 'Incident reported' };
  },
  list: async ({ ctx, query }: Q<typeof v.incidentListQuery>) => ({ data: await s.incidents.list(ctx, query) }),
  get: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.incidents.get(ctx, params.id) }),
  comment: async ({ ctx, params, body }: B<typeof v.commentBody, P>) => ({ data: await s.incidents.comment(ctx, params.id, body.body), status: 201, message: 'Comment added' }),
});

export const notificationController = (s: Services) => ({
  list: async ({ identity, query }: Q<typeof v.notificationListQuery>) => ({ data: await s.notifications.list(identity.userId, query) }),
  unread: async ({ identity }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.notifications.unreadCount(identity.userId) }),
  read: async ({ identity, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.notifications.markRead(identity.userId, params.id), message: 'Notification marked as read' }),
  readAll: async ({ identity }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.notifications.markAllRead(identity.userId), message: 'All notifications marked as read' }),
});

export const deviceController = (s: Services) => ({
  register: async ({ identity, body }: B<typeof v.registerDeviceBody>) => {
    const { assignment } = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    const row = await DeviceToken.findOneAndUpdate({ token: body.token }, {
      $set: { userId: identity.userId, sessionId: identity.sessionId, app: 'guard', platform: body.platform, deviceId: body.deviceId, lastSeenAt: new Date(), ...(assignment ? { societyId: assignment.societyId } : {}) },
      $unset: { revokedAt: 1 },
    }, { upsert: true, returnDocument: 'after' }).lean();
    return { data: { id: String(row!._id), platform: row!.platform, deviceId: row!.deviceId }, status: 201, message: 'Device registered for notifications' };
  },
  remove: async ({ identity, params }: HandlerInput<undefined, undefined, P>) => {
    const result = await DeviceToken.updateOne({ _id: params.id, userId: identity.userId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    if (!result.matchedCount) throw errors.notFound('Device');
    return { data: { removed: true }, message: 'Device unregistered' };
  },
});

export const directoryController = (s: Services) => ({
  wings: async ({ ctx }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.directory.wings(ctx) }),
  flats: async ({ ctx, query }: Q<typeof v.flatListQuery>) => ({ data: await s.directory.flats(ctx, query) }),
  flat: async ({ ctx, params }: HandlerInput<undefined, undefined, P>) => ({ data: await s.directory.flat(ctx, params.id) }),
  search: async ({ ctx, query }: Q<typeof v.residentSearchQuery>) => ({ data: await s.directory.searchResidents(ctx, query) }),
});

export const dashboardController = (s: Services) => ({
  dashboard: async ({ ctx, identity }: HandlerInput<undefined, undefined, undefined>) => {
    const [statistics, pendingApprovals, recentActivity, profile] = await Promise.all([
      s.dashboard.statistics(ctx), s.visitors.pending(ctx, { page: 1, limit: 5 }), s.dashboard.recentActivity(ctx, 10), s.profile.profile(identity, ctx.assignment),
    ]);
    return { data: { profile, assignment: ctx.assignment, statistics, pendingApprovals: pendingApprovals.items, recentActivity } };
  },
  statistics: async ({ ctx }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.dashboard.statistics(ctx) }),
  recent: async ({ ctx }: HandlerInput<undefined, undefined, undefined>) => ({ data: { items: await s.dashboard.recentActivity(ctx, 20) } }),
  pending: async ({ ctx, query }: Q<typeof v.reportRangeQuery>) => ({ data: await s.visitors.pending(ctx, query) }),
});

export const reportController = (s: Services) => ({
  daily: async ({ ctx, query }: Q<typeof v.dailyReportQuery>) => ({ data: await s.reports.daily(ctx, query.date) }),
  visitors: async ({ ctx, query }: Q<typeof v.reportRangeQuery>) => ({ data: await s.reports.visitors(ctx, query) }),
  deliveries: async ({ ctx, query }: Q<typeof v.reportRangeQuery>) => ({ data: await s.reports.deliveries(ctx, query) }),
  staff: async ({ ctx, query }: Q<typeof v.reportRangeQuery>) => ({ data: await s.reports.staffAttendance(ctx, query) }),
  shifts: async ({ ctx, query }: Q<typeof v.reportRangeQuery>) => ({ data: await s.reports.shiftSummary(ctx, query) }),
});

export const uploadController = (s: Services) => ({
  create: async ({ ctx, req, body }: B<z.ZodObject<{ purpose: z.ZodEnum<{ [K in UploadPurpose]: K }> }>>) => {
    if (!req.file) throw errors.invalid('FILE_REQUIRED', 'Attach a file in the "file" field');
    return { data: await s.storage.upload(ctx, body.purpose, req.file.buffer), status: 201, message: 'File uploaded' };
  },
  read: async ({ ctx, params, res }: HandlerInput<undefined, undefined, P>) => {
    const file = await s.storage.read(ctx, params.id);
    res.set({ 'Content-Type': file.mime, 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' }).send(file.body);
    return { raw: true as const };
  },
});

export const syncController = (s: Services) => ({
  batch: async ({ ctx, body }: B<typeof syncBatchBody>) => ({ data: await s.sync.batch(ctx, body), message: 'Sync batch processed' }),
  status: async ({ ctx }: HandlerInput<undefined, undefined, undefined>) => ({ data: await s.sync.status(ctx) }),
  changes: async ({ ctx, query }: Q<typeof syncChangesQuery>) => ({ data: await s.sync.changes(ctx, query.since, query.limit) }),
});
