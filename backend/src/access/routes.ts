import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { conflict, define, notFound } from '../core/routes.js';
import { AdminGrant, adminGrantRoles, audit, Role, SecurityGuard } from '../platform/models.js';
import { allows, authorityFor, effectiveRoleGrants, forbidden, isPlatformAdmin } from './authority.js';
import { assignable, permissionCatalog, permissionCodes, roleCatalog, roleCodes, scopeRank, scopes, type RoleCode } from './catalog.js';

const roleCode = z.enum(roleCodes);
const grants = z.strictObject({ permissions: z.array(z.strictObject({ code: z.enum(permissionCodes as [string, ...string[]]), scope: z.enum(scopes) })).max(100) });
const assignment = z.strictObject({ role: roleCode, societyId: objectId });
const adminRoles: RoleCode[] = ['SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'SECURITY_SUPERVISOR', 'MAINTENANCE_STAFF'];

/** The roles the actor may grant or revoke in a society: the union over the roles they hold, gated by roles:assign. */
async function assignableBy(actorId: string, societyId: string) {
  const authority = await authorityFor(actorId, societyId);
  if (!allows(authority, 'roles:assign')) throw forbidden();
  return { authority, roles: new Set(authority.roles.flatMap(role => assignable[role] ?? [])) };
}

export function accessRoutes() {
  return [
    define({ method: 'get', path: '/roles', tag: 'Roles', summary: 'Role catalog with rank and maximum scope', run: () => ({
      items: roleCodes.map(code => ({ id: code, name: roleCatalog[code].name, rank: roleCatalog[code].rank, maxScope: roleCatalog[code].maxScope,
        assignable: !['SUPER_ADMIN', 'RESIDENT_OWNER', 'RESIDENT_TENANT', 'FAMILY_MEMBER'].includes(code) })),
    }) }),
    define({ method: 'get', path: '/permissions', tag: 'Roles', summary: 'Permission catalog and scopes', run: () => ({
      scopes, items: permissionCodes.map(code => ({ code, description: permissionCatalog[code] })),
    }) }),
    define({ method: 'get', path: '/roles/:id/permissions', tag: 'Roles', summary: 'Effective permissions of a role', run: async ({ params }) => {
      const code = roleCode.parse(params.id);
      return { role: code, permissions: (await effectiveRoleGrants())[code] };
    } }),
    define({ method: 'patch', path: '/roles/:id/permissions', tag: 'Roles', summary: 'Replace the permissions of a role (platform-wide)',
      roles: 'SUPER_ADMIN', body: grants, run: async ({ identity, params, body }) => {
        const code = roleCode.parse(params.id);
        if (!await isPlatformAdmin(identity.claims.sub)) throw forbidden();
        if (code === 'SUPER_ADMIN') throw forbidden('The SUPER_ADMIN role cannot be edited');
        const ceiling = roleCatalog[code].maxScope;
        const above = body.permissions.find(grant => scopeRank[grant.scope] > scopeRank[ceiling]);
        if (above) throw conflict('SCOPE_TOO_WIDE', code + ' cannot hold ' + above.code + ' above ' + ceiling + ' scope');
        const unique = [...new Map(body.permissions.map(grant => [grant.code, grant])).values()];
        await Role.updateOne({ code }, { $set: { permissions: unique, updatedBy: identity.claims.sub } }, { upsert: true, runValidators: true });
        await audit({ actorId: identity.claims.sub, action: 'role.permissions_updated', actorRole: 'SUPER_ADMIN', resourceType: 'Role', changedFields: [code] });
        return { role: code, permissions: unique };
      } }),

    define({ method: 'post', path: '/users/:id/roles', tag: 'Roles', summary: 'Assign a society staff role to a user',
      roles: 'SUPER_ADMIN, SOCIETY_ADMIN, SOCIETY_MANAGER, SECURITY_SUPERVISOR (each limited to roles below their own)', body: assignment, status: 201,
      run: async ({ identity, params, body }) => {
        const userId = objectId.parse(params.id);
        const { roles } = await assignableBy(identity.claims.sub, body.societyId);
        if (userId === identity.claims.sub) throw forbidden('You cannot change your own roles');
        if (!roles.has(body.role)) throw forbidden('You cannot assign ' + body.role);
        if (!await User.exists({ _id: userId, status: 'active' })) throw notFound('User');
        if (body.role === 'SECURITY_GUARD') {
          await SecurityGuard.updateOne({ societyId: body.societyId, userId }, { $set: { status: 'ACTIVE' } }, { upsert: true, runValidators: true });
        } else {
          const existing = await AdminGrant.findOne({ userId, societyId: body.societyId }).lean();
          if (existing?.status === 'APPROVED' && existing.role !== body.role) {
            throw conflict('ROLE_CONFLICT', 'The user already holds ' + existing.role + ' in this society. Revoke it first');
          }
          await AdminGrant.updateOne({ userId, societyId: body.societyId }, {
            $set: { role: body.role, status: 'APPROVED', assignedBy: identity.claims.sub, approvedAt: new Date() }, $unset: { revokedAt: '' },
          }, { upsert: true, runValidators: true });
        }
        await audit({ societyId: body.societyId, actorId: identity.claims.sub, action: 'role.assigned', resourceType: 'User', resourceId: userId, changedFields: [body.role] });
        return { userId, societyId: body.societyId, role: body.role };
      } }),

    define({ method: 'delete', path: '/users/:id/roles/:roleId', tag: 'Roles', summary: 'Revoke a society staff role from a user',
      roles: 'Same rules as assignment', query: z.strictObject({ societyId: objectId }), run: async ({ identity, params, query }) => {
        const userId = objectId.parse(params.id);
        const role = roleCode.parse(params.roleId);
        const { roles } = await assignableBy(identity.claims.sub, query.societyId);
        if (userId === identity.claims.sub) throw forbidden('You cannot change your own roles');
        if (!roles.has(role)) throw forbidden('You cannot revoke ' + role);
        const changed = role === 'SECURITY_GUARD'
          ? await SecurityGuard.updateOne({ societyId: query.societyId, userId, status: 'ACTIVE' }, { $set: { status: 'INACTIVE' } })
          : adminRoles.includes(role)
            ? await AdminGrant.updateOne({ userId, societyId: query.societyId, role: role as typeof adminGrantRoles[number], status: 'APPROVED' }, { $set: { status: 'REVOKED', revokedAt: new Date() } })
            : { modifiedCount: 0 };
        if (!changed.modifiedCount) throw notFound('Role assignment');
        await audit({ societyId: query.societyId, actorId: identity.claims.sub, action: 'role.revoked', resourceType: 'User', resourceId: userId, changedFields: [role] });
        return { userId, societyId: query.societyId, role, revoked: true };
      } }),
  ];
}
