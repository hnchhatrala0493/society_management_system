export const scopes = ['OWN', 'FLAT', 'SOCIETY', 'PLATFORM'] as const;
export type Scope = typeof scopes[number];
export const scopeRank: Record<Scope, number> = { OWN: 0, FLAT: 1, SOCIETY: 2, PLATFORM: 3 };

export const permissionCatalog = {
  'societies:create': 'Create a society on the platform',
  'societies:read': 'View society details and summary',
  'societies:update': 'Edit society profile',
  'settings:read': 'View society settings',
  'settings:update': 'Change society settings',
  'structure:read': 'View blocks, floors and flats',
  'structure:manage': 'Create and edit blocks, floors and flats',
  'flat-members:read': 'View the members of a flat',
  'residents:read': 'View residents and join requests',
  'residents:approve': 'Approve or reject join requests',
  'residents:manage': 'Suspend, reactivate or move out residents',
  'roles:read': 'View roles and permissions',
  'roles:assign': 'Assign society roles to users',
  'roles:manage': 'Change the permissions of a role',
  'visitors:invite': 'Invite visitors and issue passes',
  'visitors:approve': 'Approve or reject visitor entry',
  'visitors:read': 'View visitors and visit history',
  'visitors:gate': 'Record visitor entry and exit at a gate',
  'gates:manage': 'Create and edit gates',
  'guards:manage': 'Enrol guards and assign gates',
  'security:dashboard': 'View the security dashboard',
  'deliveries:read': 'View deliveries',
  'deliveries:approve': 'Approve, reject or collect deliveries',
  'deliveries:gate': 'Log deliveries at the gate',
  'family:manage': 'Manage family members of a flat',
  'vehicles:manage': 'Manage the vehicles of a flat',
  'daily-help:manage': 'Manage the daily help of a flat',
  'notices:read': 'Read society notices',
  'notices:manage': 'Create and publish notices',
  'maintenance:create': 'Raise maintenance requests',
  'maintenance:read': 'View maintenance requests',
  'maintenance:manage': 'Assign and progress maintenance requests',
} as const;
export type Permission = keyof typeof permissionCatalog;
export const permissionCodes = Object.keys(permissionCatalog) as Permission[];

export const roleCodes = ['SUPER_ADMIN', 'SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'SECURITY_SUPERVISOR',
  'SECURITY_GUARD', 'RESIDENT_OWNER', 'RESIDENT_TENANT', 'FAMILY_MEMBER', 'MAINTENANCE_STAFF'] as const;
export type RoleCode = typeof roleCodes[number];
export type Grant = { code: Permission; scope: Scope };

const at = (scope: Scope, ...codes: Permission[]): Grant[] => codes.map(code => ({ code, scope }));
const residentGrants = [
  ...at('FLAT', 'visitors:invite', 'visitors:approve', 'visitors:read', 'deliveries:read', 'deliveries:approve',
    'maintenance:create', 'maintenance:read', 'flat-members:read'),
  ...at('SOCIETY', 'notices:read', 'societies:read'),
];
const adminCore: Permission[] = ['societies:read', 'societies:update', 'settings:read', 'structure:read', 'structure:manage', 'flat-members:read',
  'residents:read', 'residents:manage', 'roles:read', 'roles:assign', 'visitors:read', 'gates:manage', 'guards:manage', 'security:dashboard',
  'deliveries:read', 'notices:read', 'notices:manage', 'maintenance:read', 'maintenance:manage'];

/** Default permissions. A Role document may narrow or extend a role, but never above `maxScope`. */
export const roleCatalog: Record<RoleCode, { name: string; maxScope: Scope; rank: number; grants: Grant[] }> = {
  SUPER_ADMIN: { name: 'Super Admin', maxScope: 'PLATFORM', rank: 100, grants: at('PLATFORM', ...permissionCodes) },
  SOCIETY_ADMIN: { name: 'Society Admin', maxScope: 'SOCIETY', rank: 80,
    grants: at('SOCIETY', ...adminCore, 'settings:update', 'residents:approve') },
  SOCIETY_MANAGER: { name: 'Society Manager', maxScope: 'SOCIETY', rank: 60, grants: at('SOCIETY', ...adminCore) },
  COMMITTEE_MEMBER: { name: 'Committee Member', maxScope: 'SOCIETY', rank: 50,
    grants: at('SOCIETY', 'societies:read', 'settings:read', 'structure:read', 'residents:read', 'roles:read', 'notices:read', 'notices:manage', 'maintenance:read') },
  SECURITY_SUPERVISOR: { name: 'Security Supervisor', maxScope: 'SOCIETY', rank: 40,
    grants: at('SOCIETY', 'societies:read', 'structure:read', 'visitors:read', 'visitors:gate', 'gates:manage', 'guards:manage', 'security:dashboard',
      'deliveries:read', 'deliveries:gate', 'roles:assign', 'notices:read') },
  SECURITY_GUARD: { name: 'Security Guard', maxScope: 'SOCIETY', rank: 20,
    grants: at('SOCIETY', 'structure:read', 'visitors:read', 'visitors:gate', 'security:dashboard', 'deliveries:gate', 'notices:read') },
  RESIDENT_OWNER: { name: 'Resident Owner', maxScope: 'SOCIETY', rank: 10, grants: [...residentGrants, ...at('FLAT', 'family:manage', 'vehicles:manage', 'daily-help:manage')] },
  RESIDENT_TENANT: { name: 'Resident Tenant', maxScope: 'SOCIETY', rank: 10, grants: [...residentGrants, ...at('FLAT', 'family:manage', 'vehicles:manage', 'daily-help:manage')] },
  FAMILY_MEMBER: { name: 'Family Member', maxScope: 'SOCIETY', rank: 5, grants: residentGrants },
  MAINTENANCE_STAFF: { name: 'Maintenance Staff', maxScope: 'SOCIETY', rank: 15,
    grants: at('SOCIETY', 'societies:read', 'structure:read', 'maintenance:read', 'maintenance:manage', 'notices:read') },
};

/**
 * Who may assign which role. Resident roles come only from join-request approval and SUPER_ADMIN only from the
 * platform operator CLI, so neither is assignable through the API. Nobody can assign a role at or above their own rank.
 */
export const assignable: Partial<Record<RoleCode, RoleCode[]>> = {
  SUPER_ADMIN: ['SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'SECURITY_SUPERVISOR', 'SECURITY_GUARD', 'MAINTENANCE_STAFF'],
  SOCIETY_ADMIN: ['SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'SECURITY_SUPERVISOR', 'SECURITY_GUARD', 'MAINTENANCE_STAFF'],
  SOCIETY_MANAGER: ['COMMITTEE_MEMBER', 'SECURITY_GUARD', 'MAINTENANCE_STAFF'],
  SECURITY_SUPERVISOR: ['SECURITY_GUARD'],
};

/** Admin Portal grant roles that are not part of the mobile catalog map to their nearest equivalent. */
export const grantRoleMap: Record<string, RoleCode | undefined> = {
  SOCIETY_ADMIN: 'SOCIETY_ADMIN', SOCIETY_MANAGER: 'SOCIETY_MANAGER', COMMITTEE_MEMBER: 'COMMITTEE_MEMBER',
  SECURITY_SUPERVISOR: 'SECURITY_SUPERVISOR', MAINTENANCE_STAFF: 'MAINTENANCE_STAFF', MAINTENANCE_MANAGER: 'MAINTENANCE_STAFF',
  ACCOUNTANT: undefined, SUPER_ADMIN: undefined,
};
