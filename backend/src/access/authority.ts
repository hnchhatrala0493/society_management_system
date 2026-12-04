import { User } from '../auth/models.js';
import { HttpError } from '../http.js';
import { AdminGrant, Role, SecurityGuard } from '../platform/models.js';
import { Society, SocietyMembership } from '../resident/models.js';
import { grantRoleMap, roleCatalog, roleCodes, scopeRank, type Grant, type Permission, type RoleCode } from './catalog.js';

export const forbidden = (message = 'You do not have permission for this action') => new HttpError(403, 'FORBIDDEN', message);
type Entry = Grant & { role: RoleCode; flatId?: string };
export type Authority = {
  societyId: string; userId: string; roles: RoleCode[]; entries: Entry[]; flatIds: string[]; rank: number; platform: boolean;
};

/** Catalog defaults with stored Role overrides applied. Overrides are clamped to each role's maximum scope. */
export async function effectiveRoleGrants() {
  const result = Object.fromEntries(roleCodes.map(code => [code, roleCatalog[code].grants])) as Record<RoleCode, Grant[]>;
  for (const row of await Role.find().lean()) {
    const code = row.code as RoleCode;
    if (!(code in roleCatalog) || code === 'SUPER_ADMIN') continue;
    result[code] = row.permissions.filter(grant => scopeRank[grant.scope] <= scopeRank[roleCatalog[code].maxScope]) as Grant[];
  }
  return result;
}

export async function isPlatformAdmin(userId: string) {
  return Boolean(await User.exists({ _id: userId, status: 'active', platformRoles: 'SUPER_ADMIN' }));
}

/**
 * Resolves every role the user holds in one society from server records only: platform role, admin grant,
 * active guard enrolment and approved, current flat memberships. Client-supplied identifiers only select the society.
 */
export async function authorityFor(userId: string, societyId: string): Promise<Authority> {
  const [platform, society] = await Promise.all([isPlatformAdmin(userId), Society.findById(societyId).select('status').lean()]);
  const empty: Authority = { societyId, userId, roles: [], entries: [], flatIds: [], rank: 0, platform };
  if (!society) return empty;
  if (!platform && society.status !== 'ACTIVE') return empty;
  const [grant, guard, memberships, grants] = await Promise.all([
    AdminGrant.findOne({ userId, societyId, status: 'APPROVED' }).select('role').lean(),
    SecurityGuard.exists({ userId, societyId, status: 'ACTIVE' }),
    SocietyMembership.find({ userId, societyId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] })
      .select('flatId role').lean(),
    effectiveRoleGrants(),
  ]);
  const held: { role: RoleCode; flatId?: string }[] = [];
  if (platform) held.push({ role: 'SUPER_ADMIN' });
  const adminRole = grant ? grantRoleMap[grant.role] : undefined;
  if (adminRole) held.push({ role: adminRole });
  if (guard) held.push({ role: 'SECURITY_GUARD' });
  for (const row of memberships) held.push({ role: row.role as RoleCode, flatId: row.flatId.toString() });
  const entries = held.flatMap(({ role, flatId }) => grants[role].map(grant => ({ ...grant, role, ...(grant.scope === 'FLAT' && flatId ? { flatId } : {}) })));
  return {
    societyId, userId, platform, entries,
    roles: [...new Set(held.map(row => row.role))],
    flatIds: memberships.map(row => row.flatId.toString()),
    rank: Math.max(0, ...held.map(row => roleCatalog[row.role].rank)),
  };
}

export function allows(authority: Authority, code: Permission, flatId?: string) {
  return authority.entries.some(entry => entry.code === code &&
    (scopeRank[entry.scope] >= scopeRank.SOCIETY || (entry.scope === 'FLAT' && Boolean(entry.flatId) && (!flatId || entry.flatId === flatId))));
}

/** `null` means society-wide access; otherwise the flats on which the permission applies. */
export function flatsWith(authority: Authority, code: Permission): string[] | null {
  if (authority.entries.some(entry => entry.code === code && scopeRank[entry.scope] >= scopeRank.SOCIETY)) return null;
  return [...new Set(authority.entries.filter(entry => entry.code === code && entry.flatId).map(entry => entry.flatId!))];
}

export async function requirePermission(userId: string, societyId: string, code: Permission, flatId?: string) {
  const authority = await authorityFor(userId, societyId);
  if (!allows(authority, code, flatId)) throw forbidden();
  return authority;
}

/** Societies in which the user holds any non-resident authority (admin grant or guard), plus platform access. */
export async function administeredSocietyIds(userId: string) {
  const [grants, guards] = await Promise.all([
    AdminGrant.find({ userId, status: 'APPROVED' }).select('societyId role').lean(),
    SecurityGuard.find({ userId, status: 'ACTIVE' }).select('societyId').lean(),
  ]);
  return [...new Set([...grants.filter(row => grantRoleMap[row.role]).map(row => row.societyId.toString()),
    ...guards.map(row => row.societyId.toString())])];
}
