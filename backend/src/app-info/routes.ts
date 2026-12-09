import { Router } from 'express';
import { z } from 'zod';
import { administeredSocietyIds, authorityFor } from '../access/authority.js';
import type { Config } from '../config.js';
import { cursorQuery, define } from '../core/routes.js';
import { guardContext } from '../guard/service.js';
import { respond } from '../http.js';
import { VisitorInvitation } from '../platform/models.js';
import { Delivery, MaintenanceRequest, Notice, NoticeRead, Notification, Society, Visitor } from '../resident/models.js';
import { noticesFor } from '../notices/visibility.js';
import { membershipContext, profile, residentDashboard, type Identity } from '../resident/service.js';
import { flatLabels, invitationView, visitorView } from '../visitors/common.js';
import { maintenanceStatus } from '../society-settings/maintenance-mode.js';

const modules = ['visitors', 'deliveries', 'notices', 'maintenance', 'family', 'notifications'] as const;
const API_VERSION = '1.0.0';

export function appConfig(config: Config) {
  return {
    appName: 'MyEgate', slogan: 'Smart Living. Secure Community.',
    startup: { minimumDurationMs: 8000, maximumDurationMs: 10000 },
    auth: { method: 'MOBILE_OTP', otpLength: config.OTP_LENGTH, otpExpirySeconds: config.OTP_EXPIRY_SECONDS,
      resendCooldownSeconds: config.OTP_RESEND_COOLDOWN_SECONDS, maxAttempts: config.OTP_MAX_ATTEMPTS, defaultCountryCode: '+91' },
    tokens: { accessTokenSeconds: config.JWT_ACCESS_EXPIRES_IN, refreshRotates: true, storage: 'SECURE_STORE' },
    visitors: { approvalMinutes: config.VISITOR_APPROVAL_MINUTES },
    version: { minimum: config.APP_MINIMUM_VERSION, latest: config.APP_LATEST_VERSION },
  };
}

const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map(value => value.split('.').map(Number));
  for (let index = 0; index < 3; index++) if (x![index] !== y![index]) return x![index]! > y![index]!;
  return false;
};

/** Public startup endpoints, no session needed. */
export function publicAppRoutes(config: Config) {
  const router = Router();
  const definitions = [
    { method: 'get', path: '/app/config', summary: 'Branding, OTP and startup settings for the app', tag: 'App', run: () => appConfig(config) },
    { method: 'get', path: '/app/version', summary: 'Supported app versions. Pass ?current=1.2.3 to get an update decision', tag: 'App',
      query: z.strictObject({ current: z.string().regex(/^\d+\.\d+\.\d+$/).optional() }),
      run: (query: { current?: string }) => ({ apiVersion: API_VERSION, minimumVersion: config.APP_MINIMUM_VERSION, latestVersion: config.APP_LATEST_VERSION,
        ...(query.current && { updateRequired: newer(config.APP_MINIMUM_VERSION, query.current), updateAvailable: newer(config.APP_LATEST_VERSION, query.current) }) }) },
  ] as const;
  for (const route of definitions) {
    router.get(route.path, (req, res) => {
      res.set('Cache-Control', 'no-store');
      respond(res, route.path === '/app/version' ? definitions[1].run(definitions[1].query.parse(req.query)) : definitions[0].run());
    });
  }
  return { router, definitions };
}

async function activeContext(identity: Identity) {
  const context = await membershipContext(identity);
  const staff = await administeredSocietyIds(identity.claims.sub);
  return { context, staff };
}

async function recentActivity(scope: { societyId: string; flatId: string; blockId: string; residentType: string }, limit: number, before?: Date) {
  const time = before ? { $lt: before } : { $exists: true };
  const [visits, deliveries, notices] = await Promise.all([
    Visitor.find({ societyId: scope.societyId, flatId: scope.flatId, updatedAt: time }).sort({ updatedAt: -1 }).limit(limit).lean(),
    Delivery.find({ societyId: scope.societyId, flatId: scope.flatId, updatedAt: time }).sort({ updatedAt: -1 }).limit(limit).lean(),
    Notice.find({ $and: [noticesFor(scope), ...(before ? [{ publishedAt: { $lt: before } }] : [])] }).sort({ publishedAt: -1 }).limit(limit).lean(),
  ]);
  const labels = await flatLabels([scope.flatId]);
  const items = [
    ...visits.map(row => { const visitor = visitorView(row, labels); return { type: 'VISITOR', id: visitor.id, title: visitor.name, status: visitor.status, at: row.updatedAt.toISOString() }; }),
    ...deliveries.map(row => ({ type: 'DELIVERY', id: String(row._id), title: row.carrier ?? 'Delivery', status: row.status, at: (row.updatedAt as Date | undefined ?? row.createdAt as Date | undefined ?? new Date(0)).toISOString() })),
    ...notices.map(row => ({ type: 'NOTICE', id: String(row._id), title: row.title ?? 'Notice', status: 'PUBLISHED', at: row.publishedAt.toISOString() })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  return { items, nextCursor: items.length === limit ? items.at(-1)!.at : null };
}

export function appRoutes(config: Config) {
  return [
    define({ method: 'get', path: '/app/maintenance', tag: 'App', summary: 'Whether the Resident App of your active society is in maintenance, with the notice to show',
      // Answers during maintenance too (maintenance-mode.ts). Only the active society of the session is ever read.
      run: async ({ identity }) => {
        const { active } = await membershipContext(identity);
        if (!active) return { societyId: null, societyName: null, enabled: false, title: null, message: null, expectedEndAt: null, contact: null, checkedAt: new Date().toISOString() };
        const [status, society] = await Promise.all([maintenanceStatus(active.society.id, 'residentApp'), Society.findById(active.society.id).select('name contact').lean()]);
        // The society office's published contact details, never a person's own number.
        const contact = status.enabled && (society?.contact?.officeMobile || society?.contact?.officeEmail)
          ? { phone: society.contact.officeMobile || null, email: society.contact.officeEmail || null } : null;
        return { societyId: active.society.id, societyName: society?.name ?? active.society.name, ...status, ...(!status.enabled && { title: null, message: null, expectedEndAt: null }), contact, checkedAt: new Date().toISOString() };
      } }),
    define({ method: 'get', path: '/app/bootstrap', tag: 'App', summary: 'Everything the app needs after the splash screen, in one call',
      run: async ({ identity }) => {
        const { context, staff } = await activeContext(identity);
        const active = context.active;
        const societyId = active?.society.id ?? (staff.length === 1 ? staff[0] : undefined);
        const [authority, society, guard, unreadNotificationCount] = await Promise.all([
          societyId ? authorityFor(identity.claims.sub, societyId) : undefined,
          societyId ? Society.findById(societyId).select('name logo timezone moduleConfig').lean() : undefined,
          guardContext(identity.claims.sub, identity.activeGuardShiftId),
          societyId ? Notification.countDocuments({ userId: identity.claims.sub, societyId, isRead: false }) : 0,
        ]);
        const switches = society?.moduleConfig as Record<string, boolean> | undefined;
        return {
          user: profile(identity.user), profileCompleted: profile(identity.user).profileCompleted, nextAction: context.nextAction,
          membershipStatus: context.membershipStatus, activeMembershipId: active?.id ?? null,
          activeSociety: society ? { id: String(society._id), name: society.name, logo: society.logo ?? null, timezone: society.timezone ?? null } : null,
          flat: active ? { ...active.flat, block: active.block } : null, memberships: context.allowed,
          roles: authority?.roles ?? [], permissions: [...new Map((authority?.entries ?? []).map(entry => [entry.code + ':' + entry.scope, { code: entry.code, scope: entry.scope }])).values()],
          enabledModules: society ? modules.filter(name => switches?.[name] !== false) : [],
          staffSocietyIds: staff, guardAssignments: guard.assignments, activeGuardAssignment: guard.assignment ?? null,
          unreadNotificationCount, config: appConfig(config),
        };
      } }),

    define({ method: 'get', path: '/dashboard/resident', tag: 'Dashboard', summary: 'Resident home: header, counts, pending approvals, expected guests, notices and activity',
      run: async ({ identity }) => {
        const base = await residentDashboard(identity);
        if (base.nextAction !== 'DASHBOARD' || !base.flat || !base.society || !base.block) return base;
        const scope = { societyId: base.society.id, flatId: base.flat.id, blockId: base.block.id, residentType: base.resident.type };
        const now = new Date();
        const labels = new Map([[scope.flatId, base.flat.formattedNumber]]);
        const [pending, expected, notices, maintenance, deliveries, activity] = await Promise.all([
          Visitor.find({ societyId: scope.societyId, flatId: scope.flatId, status: 'PENDING', approvalExpiresAt: { $gt: now } }).sort({ createdAt: -1 }).limit(5).lean(),
          VisitorInvitation.find({ societyId: scope.societyId, flatId: scope.flatId, status: { $in: ['PENDING', 'ACCEPTED'] }, expiresAt: { $gt: now } })
            .sort({ validFrom: 1 }).limit(5).lean(),
          Notice.find(noticesFor(scope)).sort({ isPinned: -1, publishedAt: -1 }).limit(3).lean(),
          MaintenanceRequest.find({ societyId: scope.societyId, flatId: scope.flatId, status: { $in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED'] } })
            .sort({ updatedAt: -1 }).limit(3).lean(),
          Delivery.find({ societyId: scope.societyId, flatId: scope.flatId, status: 'PENDING' }).sort({ createdAt: -1 }).limit(3).lean(),
          recentActivity(scope, 5),
        ]);
        const read = new Set((await NoticeRead.find({ userId: identity.claims.sub, societyId: scope.societyId, noticeId: { $in: notices.map(row => row._id) } })
          .select('noticeId').lean()).map(row => String(row.noticeId)));
        return { ...base,
          pendingVisitors: pending.map(row => visitorView(row, labels)),
          expectedVisitors: expected.map(row => invitationView(row, labels)),
          latestNotices: notices.map(row => ({ id: String(row._id), title: row.title ?? '', category: row.category ?? null, publishedAt: row.publishedAt.toISOString(), read: read.has(String(row._id)) })),
          activeMaintenanceRequests: maintenance.map(row => ({ id: String(row._id), title: row.title ?? '', status: row.status, priority: row.priority ?? null })),
          pendingDeliveries: deliveries.map(row => ({ id: String(row._id), carrier: row.carrier ?? null, status: row.status, createdAt: (row.createdAt as Date | undefined)?.toISOString() ?? null })),
          recentActivity: activity.items,
        };
      } }),

    define({ method: 'get', path: '/dashboard/recent-activity', tag: 'Dashboard', summary: 'Visitors, deliveries and notices for your flat, newest first',
      query: z.strictObject({ limit: cursorQuery.limit, before: z.iso.datetime().optional() }), run: async ({ identity, query }) => {
        const { active } = await membershipContext(identity);
        if (!active) return { items: [], nextCursor: null };
        return recentActivity({ societyId: active.society.id, flatId: active.flat.id, blockId: active.block.id, residentType: active.residentType }, query.limit, query.before ? new Date(query.before) : undefined);
      } }),

    define({ method: 'get', path: '/dashboard/pending-actions', tag: 'Dashboard', summary: 'Things waiting for you: visitor approvals and deliveries to handle',
      run: async ({ identity }) => {
        const { active, nextAction } = await membershipContext(identity);
        if (!active) return { nextAction, items: [] };
        const now = new Date();
        const scope = { societyId: active.society.id, flatId: active.flat.id };
        const [visits, deliveries] = await Promise.all([
          Visitor.find({ ...scope, status: 'PENDING', approvalExpiresAt: { $gt: now } }).sort({ approvalExpiresAt: 1 }).limit(20).lean(),
          Delivery.find({ ...scope, status: 'PENDING' }).sort({ createdAt: 1 }).limit(20).lean(),
        ]);
        const labels = new Map([[scope.flatId, active.flat.formattedNumber]]);
        return { nextAction, items: [
          ...visits.map(row => ({ type: 'VISITOR_APPROVAL', id: String(row._id), title: row.fullName ?? 'Visitor', dueAt: row.approvalExpiresAt?.toISOString() ?? null,
            visitor: visitorView(row, labels) })),
          ...deliveries.map(row => ({ type: 'DELIVERY', id: String(row._id), title: row.carrier ?? 'Delivery', dueAt: null })),
        ] };
      } }),
  ];
}
