export const permissionCatalog = [
  { code: 'dashboard:read', module: 'Dashboard overview', category: 'Dashboard', action: 'View', description: 'View the society dashboard and restore the society workspace.' },
  { code: 'reports:read', module: 'Reports and analytics', category: 'Dashboard', action: 'View', description: 'Open the society reports workspace, subject to the underlying module permissions.' },
  { code: 'residents:read', module: 'Residents', category: 'Society administration', action: 'View', description: 'Read the resident directory and pending approvals.' },
  { code: 'residents:approve', module: 'Residents', category: 'Society administration', action: 'Approve', description: 'Approve a pending resident application. This requires Society Admin access.' },
  { code: 'residents:reject', module: 'Residents', category: 'Society administration', action: 'Reject', description: 'Reject a pending resident application. This requires Society Admin access.' },
  { code: 'residents:export', module: 'Residents', category: 'Society administration', action: 'Export', description: 'Export the resident directory. Resident view access is also required.' },
  { code: 'visitors:read', module: 'Visitor records', category: 'Visitor management', action: 'View', description: 'Read visitors and check-in activity within the active society.' },
  { code: 'deliveries:read', module: 'Deliveries', category: 'Visitor management', action: 'View', description: 'View the delivery register and delivery summaries.' },
  { code: 'security:read', module: 'Security guards', category: 'Security management', action: 'View', description: 'View security guard assignments.' },
  { code: 'maintenance:read', module: 'Maintenance requests', category: 'Community management', action: 'View', description: 'Read maintenance and complaint records.' },
  { code: 'notices:read', module: 'Society notices', category: 'Community management', action: 'View', description: 'Read published society notices.' },
  { code: 'amenities:read', module: 'Amenities', category: 'Community management', action: 'View', description: 'View amenity booking summaries.' },
  { code: 'parking:read', module: 'Vehicles and parking', category: 'Community management', action: 'View', description: 'View vehicle and parking summaries.' },
  { code: 'events:read', module: 'Events', category: 'Community management', action: 'View', description: 'View published society events.' },
] as const;
export type Permission = typeof permissionCatalog[number]['code'];
export const permissions = permissionCatalog.map(item => item.code);
export const societyRoles = ['SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'ACCOUNTANT', 'SECURITY_SUPERVISOR', 'MAINTENANCE_MANAGER'] as const;
export type SocietyRole = typeof societyRoles[number];
export const roles = ['SUPER_ADMIN', ...societyRoles] as const;
export const rolePermissions: Record<typeof roles[number], readonly Permission[]> = {
  SUPER_ADMIN: permissions, SOCIETY_ADMIN: permissions,
  SOCIETY_MANAGER: permissions.filter(permission => permission !== 'residents:approve' && permission !== 'residents:reject'),
  COMMITTEE_MEMBER: ['dashboard:read', 'notices:read', 'events:read'], ACCOUNTANT: ['dashboard:read'],
  SECURITY_SUPERVISOR: ['dashboard:read', 'visitors:read', 'deliveries:read', 'parking:read', 'security:read'],
  MAINTENANCE_MANAGER: ['dashboard:read', 'maintenance:read'],
};
export const templateNames: Record<SocietyRole, string> = {
  SOCIETY_ADMIN: 'Society Admin', SOCIETY_MANAGER: 'Society Manager', COMMITTEE_MEMBER: 'Committee Member',
  ACCOUNTANT: 'Accountant', SECURITY_SUPERVISOR: 'Security Supervisor', MAINTENANCE_MANAGER: 'Facility Manager',
};
export const customTemplates = [
  { name: 'Chairman', base: 'COMMITTEE_MEMBER' }, { name: 'Secretary', base: 'COMMITTEE_MEMBER' },
  { name: 'Treasurer', base: 'ACCOUNTANT' }, { name: 'Helpdesk Executive', base: 'MAINTENANCE_MANAGER' },
] as const;
