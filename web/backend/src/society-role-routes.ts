import { randomBytes } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { User } from '../../../backend/src/auth/models';
import { HttpError, respond } from '../../../backend/src/http';
import { Society } from '../../../backend/src/resident/models';
import { AdminGrant, assignedSocieties, requireActiveSociety, requireSociety } from './access';
import { permissions, rolePermissions, societyRoles, type Permission, type SocietyRole } from './role-catalog';
import { permissionRegistry, portalModules, roleCatalog } from './role-registry';
import { roleConflict, rolePolicy, saveRolePolicy, societyRoleDefaults, SocietyRoleRevision, type RolePolicy, type RoleProfile } from './society-role-policy';
import { listSocieties } from './setup/routes';
import { listQuery } from './setup/schemas';
import { Types } from 'mongoose';

const prefix = '/api/v1/societies/:societyId';
const name = z.string().trim().min(2).max(80);
const description = z.string().trim().max(500);
const edit = z.strictObject({ version: z.number().int().nonnegative(), reason: z.string().trim().min(5).max(500) });
const permissionInput = z.array(z.enum(permissions)).max(permissions.length);
const delegateBases = societyRoles.filter(role => role !== 'SOCIETY_ADMIN');
const invalidRole = () => new HttpError(404, 'ROLE_NOT_FOUND', 'Role unavailable in this society');
const normalizedName = (value: string) => value.normalize('NFKC').toLowerCase();
const pageInput = z.coerce.number().int().min(1).max(10000).default(1);

function selectRole(policy: RolePolicy, id: unknown) {
  const role = policy.roles.find(item => item.id === id);
  if (!role) throw invalidRole();
  return role;
}
function checkedPermissions(base: SocietyRole, requested: Permission[]) {
  const chosen = new Set(requested);
  const ceiling = rolePermissions[base];
  if ([...chosen].some(code => !ceiling.includes(code))) throw new HttpError(400, 'PERMISSION_OUTSIDE_TEMPLATE', 'Permissions must stay within the base role');
  if (!chosen.has('dashboard:read')) throw new HttpError(400, 'MANDATORY_PERMISSION', 'Dashboard access is required for portal roles');
  for (const code of chosen) {
    const view = code.split(':')[0] + ':read';
    if (code !== view && (permissions as readonly string[]).includes(view) && !chosen.has(view as Permission)) {
      throw new HttpError(400, 'PERMISSION_DEPENDENCY', code.startsWith('residents:') ? 'Resident actions require resident view access' : 'Module actions require view access to the same module');
    }
  }
  return ceiling.filter(code => chosen.has(code));
}
function uniqueRoleName(policy: RolePolicy, desired: string, exclude?: string) {
  if (policy.roles.some(role => role.id !== exclude && normalizedName(role.name) === normalizedName(desired))) {
    throw new HttpError(409, 'ROLE_NAME_CONFLICT', 'A role with this name already exists in this society');
  }
}
function permissionChanges(before: Permission[], after: Permission[]) {
  return permissions.filter(code => before.includes(code) !== after.includes(code))
    .map(code => ({ code, previousValue: before.includes(code), newValue: after.includes(code), scope: 'SOCIETY' }));
}

type Actor = { id: string; platform: boolean; activeId?: string };
type Context = { req: Request; res: Response; actor: Actor; societyId: string; policy: RolePolicy };

export function registerSocietyRoleRoutes(app: Express, actorFor: (req: Request) => Promise<Actor>, origins: string[]) {
  const platform = async (req: Request) => {
    const actor = await actorFor(req);
    if (!actor.platform) throw new HttpError(403, 'PLATFORM_ACCESS_REQUIRED', 'Super Admin access is required');
    return actor;
  };
  function route(method: 'get' | 'post' | 'patch' | 'put' | 'delete', suffix: string, run: (context: Context) => Promise<unknown>) {
    app[method](prefix + suffix, async (req, res) => {
      const actor = await platform(req);
      const societyId = objectId.parse(req.params.societyId);
      const society = await Society.findById(societyId).select('status').lean();
      if (!society) throw new HttpError(404, 'SOCIETY_NOT_FOUND', 'Society unavailable');
      if (method !== 'get') {
        if (!origins.includes(req.get('origin') ?? '') || req.get('X-MyEgate-Portal') !== '1') {
          throw new HttpError(403, 'INVALID_ORIGIN', 'Request origin could not be verified');
        }
        if (!req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
        if (society.status === 'ARCHIVED') throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Archived societies are read-only');
      }
      respond(res, await run({ req, res, actor, societyId, policy: await rolePolicy(societyId) }));
    });
  }
  const save = (context: Context, body: z.infer<typeof edit>, details: unknown) =>
    saveRolePolicy(context.societyId, body.version, context.policy, { actorId: context.actor.id, reason: body.reason,
      requestId: context.res.get('X-Request-Id') ?? '', details });
  const roleFrom = (context: Context) => selectRole(context.policy, context.req.params.roleId);
  async function defaultsFor(context: Context, role: RoleProfile) {
    const id = new Types.ObjectId(context.societyId);
    return (await societyRoleDefaults([id])).get(String(id))!.find(item => item.id === role.base)!.permissions;
  }

  app.get(['/api/v1/permissions/catalog', '/api/v1/permissions'], async (req, res) => {
    await platform(req);
    respond(res, await roleCatalog());
  });
  app.get('/api/v1/societies', async (req, res) => {
    const actor = await actorFor(req);
    const ids = actor.platform ? undefined : (await assignedSocieties(actor.id)).map(item => new Types.ObjectId(item.id));
    respond(res, await listSocieties(actor, listQuery.parse(req.query), ids));
  });
  app.get(['/api/v1/modules', prefix + '/modules'], async (req, res) => {
    const actor = await actorFor(req);
    const societyId = req.params.societyId;
    let allowed: Set<string> | undefined;
    if (societyId !== undefined) {
      const id = objectId.parse(societyId);
      if (actor.platform) {
        if (!await Society.exists({ _id: id })) throw new HttpError(404, 'SOCIETY_NOT_FOUND', 'Society unavailable');
      } else {
        allowed = new Set((await requireSociety(actor.id, id)).permissions);
      }
    } else if (!actor.platform) {
      allowed = new Set((await requireActiveSociety(actor.id, actor.activeId)).permissions);
    }
    const items = await portalModules();
    respond(res, { items: allowed ? items.filter(item => item.navigationPermission && allowed.has(item.navigationPermission)) : items });
  });
  app.get('/api/v1/auth/me/permissions', async (req, res) => {
    const actor = await actorFor(req);
    const active = await requireActiveSociety(actor.id, actor.activeId);
    respond(res, { societyId: active.id, role: active.role, permissions: active.permissions, scope: 'SOCIETY', version: active.permissionVersion });
  });
  route('get', '/roles', async ({ societyId, policy }) => {
    const grants = await AdminGrant.find({ societyId, status: 'APPROVED', role: { $in: societyRoles } }).select('userId role').lean();
    const counts = new Map<string, number>();
    for (const grant of grants) {
      const assigned = policy.roles.find(role => role.id === policy.assignments[grant.userId.toString()] && role.base === grant.role && role.active);
      const id = grant.role !== 'SOCIETY_ADMIN' && assigned ? assigned.id : grant.role;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return { version: policy.version, roles: policy.roles.map(role => ({ ...role, users: counts.get(role.id) ?? 0 })) };
  });
  route('post', '/roles', async context => {
    const body = edit.extend({ name, description: description.default(''), base: z.enum(delegateBases) }).parse(context.req.body);
    uniqueRoleName(context.policy, body.name);
    const role: RoleProfile = { id: 'CUSTOM_' + randomBytes(12).toString('hex'), name: body.name, description: body.description,
      base: body.base, active: true, isCustom: true, permissions: ['dashboard:read'] };
    context.policy.roles.push(role);
    const saved = await save(context, body, { action: 'role.created', roleId: role.id, base: role.base, name: role.name });
    return { role, version: saved.version };
  });
  route('get', '/roles/:roleId', async context => ({ role: roleFrom(context), version: context.policy.version }));
  route('get', '/roles/:roleId/permissions', async context => ({ role: roleFrom(context), version: context.policy.version, scope: 'SOCIETY' }));
  route('get', '/roles/:roleId/permission-matrix', async context => {
    const role = roleFrom(context);
    const [catalog, defaults] = await Promise.all([roleCatalog(), defaultsFor(context, role)]);
    return { ...catalog, role, defaults, version: context.policy.version, scope: 'SOCIETY' };
  });
  route('patch', '/roles/:roleId', async context => {
    const role = roleFrom(context);
    if (!role.isCustom) throw new HttpError(409, 'PROTECTED_ROLE', 'System role metadata is protected');
    const body = edit.extend({ name, description, active: z.boolean() }).parse(context.req.body);
    uniqueRoleName(context.policy, body.name, role.id);
    if (!body.active && Object.values(context.policy.assignments).includes(role.id)) {
      throw new HttpError(409, 'ROLE_IN_USE', 'Remove role assignments before deactivating this role');
    }
    const before = { name: role.name, description: role.description, active: role.active };
    const after = { name: body.name, description: body.description, active: body.active };
    Object.assign(role, after);
    const saved = await save(context, body, { action: 'role.updated', roleId: role.id, before, after });
    return { role, version: saved.version };
  });
  async function changePermissions(context: Context, body: z.infer<typeof edit>, role: RoleProfile, requested: Permission[], action: string) {
    if (context.policy.version !== body.version) throw roleConflict();
    const supported = new Set((await permissionRegistry()).map(item => item.code));
    if (requested.some(code => !supported.has(code) && !role.permissions.includes(code))) {
      throw new HttpError(400, 'INACTIVE_PERMISSION', 'The permission is unavailable');
    }
    const next = checkedPermissions(role.base, [...new Set([
      ...requested.filter(code => supported.has(code)), ...role.permissions.filter(code => !supported.has(code)),
    ])]);
    const changes = permissionChanges(role.permissions, next);
    if (!changes.length) return { role, version: context.policy.version, changes };
    role.permissions = next;
    const saved = await save(context, body, { action, roleId: role.id, changes });
    return { role, version: saved.version, changes };
  }
  route('put', '/roles/:roleId/permissions', async context => {
    const body = edit.extend({ scope: z.literal('SOCIETY'), permissions: permissionInput.optional(),
      changes: z.array(z.strictObject({ code: z.enum(permissions), isAllowed: z.boolean() })).min(1).max(permissions.length).optional(),
    }).refine(value => (value.permissions === undefined) !== (value.changes === undefined), 'Supply permissions or changes').parse(context.req.body);
    const role = roleFrom(context);
    if (!body.changes) return changePermissions(context, body, role, body.permissions!, 'permissions.updated');
    const registry = new Set((await permissionRegistry()).map(item => item.code));
    const codes = body.changes.map(item => item.code);
    if (new Set(codes).size !== codes.length || codes.some(code => !registry.has(code) || !rolePermissions[role.base].includes(code))) {
      throw new HttpError(400, 'INVALID_PERMISSION_CHANGE', 'Each change must target a unique supported permission within the base role');
    }
    const requested = new Set(role.permissions);
    for (const change of body.changes) {
      if (change.isAllowed) requested.add(change.code);
      else requested.delete(change.code);
    }
    return changePermissions(context, body, role, [...requested], 'permissions.updated');
  });
  route('post', '/roles/:roleId/reset-permissions', async context => {
    const body = edit.parse(context.req.body), role = roleFrom(context);
    const defaults = await defaultsFor(context, role);
    const registry = new Set((await permissionRegistry()).map(item => item.code));
    return changePermissions(context, body, role, defaults.filter(code => registry.has(code)), 'permissions.reset');
  });
  route('post', '/roles/:roleId/duplicate', async context => {
    const body = edit.extend({ name }).parse(context.req.body);
    const source = roleFrom(context);
    if (source.base === 'SOCIETY_ADMIN') throw new HttpError(400, 'PROTECTED_ROLE', 'The Society Admin role cannot be delegated');
    uniqueRoleName(context.policy, body.name);
    const role = { ...source, id: 'CUSTOM_' + randomBytes(12).toString('hex'), name: body.name, isCustom: true, active: true };
    context.policy.roles.push(role);
    const saved = await save(context, body, { action: 'role.duplicated', roleId: role.id, sourceId: source.id });
    return { role, version: saved.version };
  });
  route('delete', '/roles/:roleId', async context => {
    const body = edit.parse(context.req.body), role = roleFrom(context);
    if (!role.isCustom) throw new HttpError(409, 'PROTECTED_ROLE', 'System roles cannot be deleted');
    if (Object.values(context.policy.assignments).includes(role.id)) throw new HttpError(409, 'ROLE_IN_USE', 'Remove role assignments before deleting this role');
    context.policy.roles = context.policy.roles.filter(item => item.id !== role.id);
    const saved = await save(context, body, { action: 'role.deleted', roleId: role.id, name: role.name });
    return { version: saved.version };
  });
  route('get', '/roles/:roleId/users', async context => {
    const role = roleFrom(context);
    const page = pageInput.parse(context.req.query.page);
    const userIds = Object.entries(context.policy.assignments).filter(([, id]) => role.id === id).map(([user]) => user);
    const allAssigned = Object.keys(context.policy.assignments);
    const pageIds = userIds.slice((page - 1) * 25, page * 25);
    const filter = { societyId: context.societyId, role: role.base, status: 'APPROVED' as const,
      ...(role.isCustom ? { userId: { $in: pageIds } } : role.base === 'SOCIETY_ADMIN' ? {} : { userId: { $nin: allAssigned } }) };
    const [rows, total] = await Promise.all([
      AdminGrant.find(filter).sort({ _id: 1 }).skip(role.isCustom ? 0 : (page - 1) * 25).limit(25).select('userId').lean(),
      role.isCustom ? userIds.length : AdminGrant.countDocuments(filter),
    ]);
    const people = await User.find({ _id: { $in: rows.map(row => row.userId) } }).select('fullName').lean();
    const names = new Map(people.map(person => [person._id.toString(), person.fullName]));
    const users = role.isCustom ? pageIds : rows.map(row => row.userId.toString());
    return { items: users.map(userId => ({ userId, fullName: names.get(userId), stale: role.isCustom && !rows.some(row => row.userId.toString() === userId) })),
      page, total, limit: 25 };
  });
  route('post', '/users/:userId/roles', async context => {
    const body = edit.extend({ roleId: z.string().max(60) }).parse(context.req.body);
    const userId = objectId.parse(context.req.params.userId);
    const role = selectRole(context.policy, body.roleId);
    if (!role.isCustom || !role.active || role.base === 'SOCIETY_ADMIN' ||
        !await AdminGrant.exists({ societyId: context.societyId, userId, role: role.base, status: 'APPROVED' })) {
      throw new HttpError(403, 'ROLE_ASSIGNMENT_DENIED', 'An active custom role requires an approved grant of the same base role in this society');
    }
    const previousRoleId = context.policy.assignments[userId] ?? null;
    context.policy.assignments[userId] = role.id;
    const saved = await save(context, body, { action: 'role.assigned', roleId: role.id, userId, previousRoleId });
    return { version: saved.version };
  });
  route('delete', '/users/:userId/roles/:roleId', async context => {
    const body = edit.parse(context.req.body), role = roleFrom(context);
    const userId = objectId.parse(context.req.params.userId);
    if (context.policy.assignments[userId] !== role.id) throw invalidRole();
    delete context.policy.assignments[userId];
    const saved = await save(context, body, { action: 'role.assignment_removed', roleId: role.id, userId });
    return { version: saved.version };
  });
  route('get', '/permission-audit-logs', async context => {
    const page = pageInput.parse(context.req.query.page);
    const filter = { societyId: context.societyId };
    const [items, total] = await Promise.all([
      SocietyRoleRevision.find(filter).sort({ version: -1 }).skip((page - 1) * 25).limit(25)
        .select('version actorId reason requestId details changedAt').lean(),
      SocietyRoleRevision.countDocuments(filter),
    ]);
    return { items, total, page, limit: 25 };
  });
}
