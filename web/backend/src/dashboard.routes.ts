import type { Request } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { HttpError } from '../../../backend/src/http';
import { forbidden, requireActiveSociety, type Permission } from './access';
import { audit } from './setup/service';
import * as data from './dashboard.service';
import { societyDashboardStatistics } from './statistics';

const scoped = z.strictObject({ societyId: objectId.optional() });
const periods = ['today', 'last7', 'last30', 'thisMonth', 'lastMonth', 'custom'] as const;
const reportDates = z.strictObject({ startDate: z.iso.date().optional(), endDate: z.iso.date().optional(), period: z.enum(periods).optional() });
const dates = scoped.extend({ ...reportDates.shape, from: z.iso.date().optional(), to: z.iso.date().optional() });
const dateParameters = ['startDate', 'endDate'].map(name => ({ name, in: 'query', schema: { type: 'string', format: 'date' } }));
const periodParameter = { name: 'period', in: 'query', schema: { enum: periods } };

function reportRange(input: z.infer<typeof dates>, timezone: string) {
  const today = data.localDay(timezone);
  const month = today.slice(0, 7) + '-01';
  const from = input.startDate ?? input.from;
  const to = input.endDate ?? input.to;
  if (from || to || input.period === 'custom') {
    if (!from || !to || to < from || to > data.shiftDay(from, 92) || (input.startDate && input.from) ||
      (input.endDate && input.to) || (input.period && input.period !== 'custom')) {
      throw new HttpError(400, 'INVALID_DATE_RANGE', 'Provide a start and end date within 93 days, or select a preset');
    }
    return { from, to };
  }
  switch (input.period) {
    case 'today': return { from: today, to: today };
    case 'last30': return { from: data.shiftDay(today, -29), to: today };
    case 'thisMonth': return { from: month, to: today };
    case 'lastMonth': {
      const end = data.shiftDay(month, -1);
      return { from: end.slice(0, 7) + '-01', to: end };
    }
    default: return data.defaultRange(timezone);
  }
}
const time = z.iso.datetime();
const text = z.string();
const nullable = text.nullable();
const counter = z.number().int().nonnegative();
const count = counter.nullable();
const metrics = z.object({ totalResidents: count, visitorsToday: count, visitorsYesterday: count, pendingDeliveries: count,
  activeMaintenanceRequests: count, amenityBookings: count, registeredVehicles: count });
const visitorDay = z.object({
  date: z.iso.date(), total: counter, approved: counter, checkedIn: counter, rejected: counter,
});
const visitorActivity = z.object({ from: z.iso.date(), to: z.iso.date(), items: z.array(visitorDay), series: z.array(visitorDay.extend({ visitors: counter })).optional() });
const occupancy = z.object({ total: counter, occupied: counter, vacant: counter });
const activity = z.object({ id: objectId, status: text, createdAt: time, flatNumber: nullable, title: nullable, category: nullable,
  priority: nullable, purpose: nullable, checkedInAt: time.nullable() });
const notice = z.object({ id: objectId, status: text, title: nullable, category: nullable, publishedAt: time });
const event = z.object({ id: objectId, title: text, startsAt: time, venue: nullable, image: nullable });
const approval = z.object({ id: objectId, fullName: nullable, flatNumber: nullable, residentType: text, createdAt: time });
const list = z.array(activity);
const notices = z.array(notice);
const events = z.array(event);
const approvals = z.array(approval);
const dashboard = z.object({ metrics, visitors: visitorActivity.nullable(), occupancy: occupancy.nullable(),
  notices: notices.nullable(), recentVisitors: list.nullable(), deliveries: list.nullable(), maintenance: list.nullable(),
  events: events.nullable(), approvals: approvals.nullable(), unreadNotifications: counter });
const notification = z.object({ id: objectId, title: text, message: text, type: text, isRead: z.boolean(), createdAt: time });
const empty = z.object({});
/** Sections the administrator's role may not read are null. */
const societyStatistics = z.object({
  flats: occupancy.nullable(),
  residents: z.object({ approvedMemberships: counter, members: counter, activeMembers: counter, inactiveMembers: counter, pendingMemberships: counter,
    owners: counter, tenants: counter, familyMembers: counter }).nullable(),
  guards: z.object({ guards: counter, activeGuards: counter, inactiveGuards: counter }).nullable(),
  visitors: z.object({ insideNow: counter, today: counter, day: z.iso.date() }).nullable(),
  generatedAt: time,
});

type Route = {
  method: 'get' | 'post' | 'patch' | 'delete'; path: string; permission: Permission;
  output: z.ZodType; dateRange?: boolean; id?: boolean;
  run: (context: data.Context, userId: string, req: Request, range?: data.Range) => unknown;
};
const overview = 'dashboard:read';

type Identity = { claims: { sub: string }; adminActiveSocietyId?: string; platform?: boolean; user: { fullName?: string | null; avatar?: string | null } };
const trend = z.object({ from: z.iso.date(), to: z.iso.date(), total: counter, previousTotal: counter, percentChange: z.number().nullable(),
  items: z.array(z.object({ date: z.iso.date(), count: counter })) });
const recordedActivity = z.object({ type: text, resourceId: objectId, timestamp: time, actorId: objectId.nullable() });
const overviewOutput = dashboard.extend({
  administrator: z.object({ id: objectId, fullName: nullable, avatar: nullable, role: text }),
  society: z.object({ id: objectId, name: text, timezone: text }),
  statistics: metrics.extend({ totalOwners: count, totalTenants: count, totalFlats: count, occupiedFlats: count, vacantFlats: count,
    pendingResidentApprovals: count, pendingVisitorApprovals: count, activeSecurityGuards: count,
    unreadNotifications: counter, visitorCheckInPercentChange: z.number().nullable() }),
  maintenanceRequests: list.nullable(), upcomingEvents: events.nullable(),
  recentActivities: z.array(recordedActivity),
});

export function dashboardRoutes(identity: (req: Request) => Promise<Identity>) {
  const entries: Route[] = [
    { method: 'get', path: '/admin/dashboard', dateRange: true, permission: overview, output: dashboard,
      run: (context, userId, _, range) => data.dashboard(context, userId, range) },
    { method: 'get', path: '/admin/dashboard/summary', permission: overview, output: metrics, run: context => data.summary(context) },
    { method: 'get', path: '/admin/dashboard/statistics', permission: overview, output: societyStatistics, run: context => societyDashboardStatistics(context) },
    { method: 'get', path: '/admin/dashboard/visitor-activity', dateRange: true, permission: 'visitors:read', output: visitorActivity,
      run: async (context, _, req, range) => {
        const result = await data.visitorActivity(context, range ?? data.defaultRange(context.timezone), !req.query.societyId);
        return req.query.societyId ? result : { ...result, series: result.items.map(row => ({ ...row, visitors: row.total })) };
      } },
    { method: 'get', path: '/admin/dashboard/resident-growth', dateRange: true, permission: 'residents:read', output: trend,
      run: (context, _, __, range) => data.periodTrend(context, range ?? data.defaultRange(context.timezone), 'residents') },
    { method: 'get', path: '/admin/dashboard/delivery-trends', dateRange: true, permission: 'deliveries:read', output: trend,
      run: (context, _, __, range) => data.periodTrend(context, range ?? data.defaultRange(context.timezone), 'deliveries') },
    { method: 'get', path: '/admin/dashboard/occupancy', permission: 'residents:read', output: occupancy, run: data.occupancy },
    { method: 'get', path: '/admin/dashboard/recent-visitors', permission: 'visitors:read', output: list, run: data.recentVisitors },
    { method: 'get', path: '/admin/dashboard/recent-notices', permission: 'notices:read', output: notices, run: data.recentNotices },
    { method: 'get', path: '/admin/dashboard/maintenance-summary', permission: 'maintenance:read',
      output: z.object({ statuses: z.array(z.object({ status: text, count: counter })) }), run: data.maintenanceSummary },
    { method: 'get', path: '/admin/dashboard/upcoming-events', permission: 'events:read', output: events, run: data.upcomingEvents },
    { method: 'get', path: '/admin/dashboard/pending-approvals', permission: 'residents:read', output: approvals, run: data.pendingApprovals },
    { method: 'get', path: '/admin/dashboard/recent-activity', permission: overview,
      output: z.array(z.object({ id: objectId, type: text, title: nullable, status: text, createdAt: time })), run: data.recentActivity },
    { method: 'get', path: '/admin/activities', permission: overview, output: z.array(recordedActivity),
      run: context => data.recordedActivities(context) },
    { method: 'get', path: '/admin/notifications', permission: overview, output: z.array(notification), run: data.notifications },
    { method: 'get', path: '/admin/notifications/unread-count', permission: overview, output: z.object({ count: counter }),
      run: async (context, userId) => ({ count: await data.unreadCount(context, userId) }) },
    { method: 'patch', path: '/admin/notifications/:id/read', id: true, permission: overview, output: empty,
      run: (context, userId, req) => data.markRead(context, userId, objectId.parse(req.params.id)) },
    { method: 'post', path: '/admin/notifications/read-all', permission: overview, output: empty,
      run: (context, userId) => data.markRead(context, userId) },
    { method: 'delete', path: '/admin/notifications/:id', id: true, permission: overview, output: empty,
      run: (context, userId, req) => data.deleteNotification(context, userId, objectId.parse(req.params.id)) },
  ];
  const routes = entries.map(entry => ({
    ...entry,
    authenticated: true,
    queryParameters: [
      { name: 'societyId', in: 'query', required: false, schema: z.toJSONSchema(objectId) },
      ...(entry.dateRange ? [...['from', 'to'].map(name => ({ name, in: 'query', schema: { type: 'string', format: 'date' } })),
        ...dateParameters, periodParameter] : []),
    ],
    async run(req: Request) {
      const actor = await identity(req);
      const input = (entry.dateRange ? dates : scoped).parse(req.query) as z.infer<typeof dates>;
      const userId = actor.claims.sub;
      const context = await requireActiveSociety(userId, actor.adminActiveSocietyId, entry.permission);
      if (input.societyId && context.id !== input.societyId) throw forbidden();
      if (actor.platform && (entry.permission === 'residents:read' || entry.permission === 'visitors:read' ||
        ['/admin/dashboard', '/admin/activities', '/admin/dashboard/recent-activity'].includes(entry.path))) {
        await audit({ id: userId, platform: true }, context.id, 'society.dashboard.viewed');
      }
      return entry.run(context, userId, req, entry.dateRange ? reportRange(input, context.timezone) : undefined);
    },
  }));
  return [...routes, {
    method: 'get' as const, path: '/admin/dashboard/overview', authenticated: true, permission: overview, output: overviewOutput,
    queryParameters: [...dateParameters, periodParameter],
    async run(req: Request) {
      const actor = await identity(req);
      const input = reportDates.parse(req.query);
      const context = await requireActiveSociety(actor.claims.sub, actor.adminActiveSocietyId, overview);
      if (actor.platform) await audit({ id: actor.claims.sub, platform: true }, context.id, 'society.dashboard.viewed');
      const report = await data.overview(context, actor.claims.sub, reportRange(input, context.timezone));
      return { ...report, administrator: { id: actor.claims.sub, fullName: actor.user.fullName ?? null,
        avatar: actor.user.avatar ?? null, role: context.role },
      society: { id: context.id, name: context.name, timezone: context.timezone } };
    },
  }];
}
