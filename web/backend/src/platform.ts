import { type Model } from 'mongoose';
import type { Request } from 'express';
import { assignAdministrator, sendInvitation, type InvitationProvider } from './setup/registration';
import { administratorInput } from './setup/schemas';
import { z } from 'zod';
import { User, Session } from '../../../backend/src/auth/models';
import { objectId } from '../../../backend/src/auth/schemas';
import { HttpError } from '../../../backend/src/http';
import { Block, Delivery, Flat, MaintenanceRequest, SocietyMembership, Visitor } from '../../../backend/src/resident/models';
import { AdminGrant, forbidden, requireActiveSociety, type Permission } from './access';
import { portalRoleTemplates } from './role-registry';
import { SecurityGuard } from './dashboard.models';
import { Floor, AuditLog, SocietyCommittee } from './setup/models';
import { activate, audit, changeStatus, type Actor } from './setup/service';
import { platformSocietyStatistics, platformStatistics, societyListQuery, societyStatisticsList } from './statistics';

export const pageQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const object = z.record(z.string(), z.unknown());
const response = z.object({ items: z.array(object), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number() }) });
const empty = z.object({});
const status = z.strictObject({ status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED']) });
const assignment = administratorInput;
const scope = '/super-admin/societies/:id';
type PlatformRoute = { method: 'get' | 'post' | 'patch' | 'delete'; path: string; body?: z.ZodType; output: z.ZodType; run: (req: Request, actor: Actor) => unknown };

async function admins(req: Request, societyId?: string) {
  const { page, limit } = pageQuery.parse(req.query);
  const filter = { role: 'SOCIETY_ADMIN' as const, ...(societyId ? { societyId } : {}) };
  const [items, total] = await Promise.all([
    AdminGrant.find(filter).select('userId societyId status createdAt').sort({ _id: -1 }).skip((page - 1) * limit).limit(limit)
      .populate('userId', 'fullName mobileNumber').populate('societyId', 'name societyCode').lean(),
    AdminGrant.countDocuments(filter),
  ]);
  return { items, pagination: { page, limit, total } };
}

export function platformRoutes(actorFor: (req: Request) => Promise<Actor>, recordFor: (actor: Actor, id: string) => Promise<{ status: string; name: string }>, provider?: InvitationProvider) {
  const entries: PlatformRoute[] = [
    { method: 'patch', path: scope + '/status', body: status, output: empty, run(req, actor) {
      const id = objectId.parse(req.params.id), next = status.parse(req.body).status;
      return next === 'ACTIVE' ? activate(actor, id) : changeStatus(actor, id, next);
    } },
    { method: 'delete', path: scope, output: empty, run: (req, actor) => changeStatus(actor, objectId.parse(req.params.id), 'ARCHIVED') },
    { method: 'get', path: scope + '/admins', output: response, async run(req, actor) {
      const id = objectId.parse(req.params.id);
      await recordFor(actor, id);
      return admins(req, id);
    } },
    { method: 'post', path: scope + '/admins', body: assignment, output: z.object({ userId: objectId, invitation: z.string().optional() }), async run(req, actor) {
      const id = objectId.parse(req.params.id), input = assignment.parse(req.body);
      const society = await recordFor(actor, id);
      if (society.status === 'ARCHIVED') throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Archived societies are read-only');
      const result = await assignAdministrator(actor, id, input);
      return { userId: result.userId, invitation: result.invited ? await sendInvitation(provider, input.mobileNumber, society.name) : undefined };
    } },
    { method: 'delete', path: scope + '/admins/:userId', output: empty, async run(req, actor) {
      const id = objectId.parse(req.params.id), userId = objectId.parse(req.params.userId);
      await recordFor(actor, id);
      const result = await AdminGrant.updateOne({ societyId: id, userId, role: 'SOCIETY_ADMIN', status: { $in: ['PENDING', 'APPROVED'] } },
        { $set: { status: 'REVOKED', revokedAt: new Date() } });
      if (!result.modifiedCount) throw new HttpError(404, 'ADMINISTRATOR_NOT_FOUND', 'Administrator assignment unavailable');
      const user = await User.findById(userId).select('mobileNumber').lean();
      if (user) await SocietyCommittee.updateMany({ societyId: id, phone: user.mobileNumber, position: 'ADMINISTRATOR', acceptedAt: { $exists: false } },
        { $set: { acceptedAt: new Date() } });
      await Session.updateMany({ userId, channel: 'web-admin', revokedAt: null }, { $set: { revokedAt: new Date() } });
      await audit(actor, id, 'administrator.revoked', userId);
    } },
    // Counts only, from the stored records (statistics.ts). No names or numbers of people.
    { method: 'get', path: '/super-admin/statistics', output: object, run: () => platformStatistics() },
    { method: 'get', path: '/super-admin/statistics/societies', output: object, run: req => societyStatisticsList(societyListQuery.parse(req.query)) },
    { method: 'get', path: '/super-admin/statistics/societies/:id', output: object, run: req => platformSocietyStatistics(String(req.params.id)) },
    { method: 'get', path: '/super-admin/admins', output: response, run: req => admins(req) },
    { method: 'get', path: '/super-admin/users', output: response, async run(req, actor) {
      const { page, limit } = pageQuery.parse(req.query);
      await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', action: 'platform.users.viewed', resourceType: 'user' });
      const [items, total] = await Promise.all([
        User.find().select('fullName mobileNumber platformRoles status').sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        User.countDocuments(),
      ]);
      return { items, pagination: { page, limit, total } };
    } },
    { method: 'get', path: '/super-admin/roles', output: object, run: async () => ({
      platform: { SUPER_ADMIN: ['societies:manage', 'administrators:manage', 'platform:report', 'audit:read', 'users:read'] },
      society: Object.fromEntries((await portalRoleTemplates()).map(role => [role.code, role.permissions])),
    }) },
    { method: 'get', path: '/super-admin/settings', output: z.object({ invitationDeliveryEnabled: z.boolean() }),
      run: () => ({ invitationDeliveryEnabled: Boolean(provider) }) },
    { method: 'get', path: '/super-admin/audit-logs', output: response, async run(req) {
      const { page, limit } = pageQuery.parse(req.query);
      const [items, total] = await Promise.all([
        AuditLog.find().select('societyId actorId actorRole action resourceType resourceId changedFields createdAt').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        AuditLog.countDocuments(),
      ]);
      return { items, pagination: { page, limit, total } };
    } },
  ];
  return entries.map(entry => ({
    ...entry, authenticated: true, id: entry.path.includes(':id'), permission: 'platform administrator',
    queryParameters: entry.path.includes(':userId') ? [{ name: 'userId', in: 'path', required: true, schema: z.toJSONSchema(objectId) }] : [],
    async run(req: Request) {
      const actor = await actorFor(req);
      if (!actor.platform) throw forbidden();
      try { return await entry.run(req, actor); }
      catch (error) {
        if (typeof error === 'object' && error && 'code' in error && error.code === 11000) {
          throw new HttpError(409, 'DUPLICATE_RECORD', 'An assignment with these details already exists');
        }
        throw error;
      }
    },
  }));
}

type Identity = { claims: { sub: string }; adminActiveSocietyId?: string; platform?: boolean };
export function operationalLists(identity: (req: Request) => Promise<Identity>) {
  const resources = [
    ['/admin/blocks', Block, '', 'dashboard:read'],
    ['/admin/floors', Floor, '', 'dashboard:read'],
    ['/admin/flats', Flat, '', 'dashboard:read'],
    ['/admin/visitors', Visitor, 'fullName purpose status expectedAt checkedInAt flatId', 'visitors:read'],
    ['/admin/deliveries', Delivery, 'carrier status flatId createdAt', 'deliveries:read'],
    ['/admin/maintenance/requests', MaintenanceRequest, 'title category status priority flatId createdAt', 'maintenance:read'],
    ['/admin/guards', SecurityGuard, 'userId status', 'security:read'],
  ] as const;
  const lists = resources.map(([path, resource, fields, permission]) => ({
    method: 'get' as const, path, authenticated: true, permission, output: response, queryParameters: [],
    async run(req: Request) {
      const { claims, adminActiveSocietyId, platform } = await identity(req);
      const active = await requireActiveSociety(claims.sub, adminActiveSocietyId, permission as Permission);
      const { page, limit } = pageQuery.parse(req.query);
      if (platform && permission === 'visitors:read') await audit({ id: claims.sub, platform }, active.id, 'visitors.list.viewed');
      const filter = { societyId: active.id };
      const model = resource as unknown as Model<Record<string, unknown>>;
      const [items, total] = await Promise.all([
        model.find(filter).select(fields).sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), model.countDocuments(filter),
      ]);
      if (path === '/admin/guards') {
        const ids = items.flatMap(item => item.userId ? [item.userId] : []);
        const profiles = await User.find({ _id: { $in: ids } }).select('fullName username').lean();
        const byId = new Map(profiles.map(profile => [String(profile._id), profile]));
        return { items: items.map(item => ({ ...item, fullName: byId.get(String(item.userId))?.fullName,
          username: byId.get(String(item.userId))?.username ?? null })), pagination: { page, limit, total } };
      }
      return { items, pagination: { page, limit, total } };
    },
  }));
  const decision = z.strictObject({ status: z.enum(['APPROVED', 'REJECTED']) });
  const approval = {
    method: 'patch' as const, path: '/admin/residents/:id/approval', id: true, authenticated: true,
    body: decision, output: empty, permission: 'society administrator', queryParameters: [],
    async run(req: Request) {
      const { claims, adminActiveSocietyId, platform } = await identity(req);
      const active = await requireActiveSociety(claims.sub, adminActiveSocietyId, 'residents:read');
      if (active.role !== 'SOCIETY_ADMIN') throw forbidden();
      z.strictObject({}).parse(req.query);
      const { status } = decision.parse(req.body);
      if (!active.permissions.includes(status === 'APPROVED' ? 'residents:approve' : 'residents:reject')) throw forbidden();
      const filter = { _id: objectId.parse(req.params.id), societyId: active.id, status: 'PENDING' as const };
      const member = await SocietyMembership.findOne(filter).select('flatId').lean();
      if (!member) throw new HttpError(404, 'RESIDENT_NOT_FOUND', 'Pending resident membership unavailable');
      if (status === 'APPROVED' && !await Flat.exists({ _id: member.flatId, societyId: active.id, status: 'ACTIVE' })) {
        throw new HttpError(409, 'INVALID_FLAT', 'The membership requires an active flat in this society');
      }
      const result = await SocietyMembership.updateOne(filter, { $set: { status,
        ...(status === 'APPROVED' ? { approvedAt: new Date(), approvedBy: claims.sub } : {}) } });
      if (!result.modifiedCount) throw new HttpError(409, 'MEMBERSHIP_CHANGED', 'The membership has already been reviewed');
      await audit({ id: claims.sub, platform: Boolean(platform) }, active.id, 'resident.' + status.toLowerCase(), String(member._id));
    },
  };
  return [...lists, approval];
}
