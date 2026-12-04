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
  { code: 'security:manage', module: 'Security guards', category: 'Security management', action: 'Manage', description: 'Register guards, assign gates, schedule and cancel shifts, and set the attendance policy.' },
  { code: 'maintenance:read', module: 'Maintenance requests', category: 'Community management', action: 'View', description: 'Read maintenance and complaint records.' },
  { code: 'notices:read', module: 'Society notices', category: 'Community management', action: 'View', description: 'Read published society notices.' },
  { code: 'amenities:read', module: 'Amenities', category: 'Community management', action: 'View', description: 'View amenity booking summaries.' },
  { code: 'parking:read', module: 'Vehicles and parking', category: 'Community management', action: 'View', description: 'View vehicle and parking summaries.' },
  { code: 'events:read', module: 'Events', category: 'Community management', action: 'View', description: 'View published society events.' },
  { code: 'residents:create', module: 'Residents', category: 'Society administration', action: 'Create', description: 'Add a resident to a flat. Residents still sign in with their own mobile OTP. Society Admins approve on creation; other roles create a pending record.' },
  { code: 'visitors:create', module: 'Visitor records', category: 'Visitor management', action: 'Create', description: 'Issue a pre-approved visitor pass for a flat at a selected gate.' },
  { code: 'deliveries:create', module: 'Deliveries', category: 'Visitor management', action: 'Create', description: 'Log a delivery awaiting collection and notify the flat.' },
  { code: 'maintenance:create', module: 'Maintenance requests', category: 'Community management', action: 'Create', description: 'Raise a maintenance request on behalf of a flat.' },
  { code: 'notices:create', module: 'Society notices', category: 'Community management', action: 'Publish', description: 'Publish a notice to residents of the society or of one block.' },
  { code: 'amenities:book', module: 'Amenities', category: 'Community management', action: 'Book', description: 'Book an amenity on behalf of an approved resident.' },
] as const;
/** Permissions added after the first registry release. The registry seed grants them once to unchanged role baselines. */
export const addedPermissions = ['residents:create', 'visitors:create', 'deliveries:create', 'maintenance:create', 'notices:create', 'amenities:book', 'security:manage'] as const;
export type Permission = typeof permissionCatalog[number]['code'];
export const permissions = permissionCatalog.map(item => item.code);
export const societyRoles = ['SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'ACCOUNTANT', 'SECURITY_SUPERVISOR', 'MAINTENANCE_MANAGER'] as const;
export type SocietyRole = typeof societyRoles[number];
export const roles = ['SUPER_ADMIN', ...societyRoles] as const;
export const rolePermissions: Record<typeof roles[number], readonly Permission[]> = {
  SUPER_ADMIN: permissions, SOCIETY_ADMIN: permissions,
  SOCIETY_MANAGER: permissions.filter(permission => permission !== 'residents:approve' && permission !== 'residents:reject'),
  COMMITTEE_MEMBER: ['dashboard:read', 'notices:read', 'events:read', 'notices:create'], ACCOUNTANT: ['dashboard:read'],
  SECURITY_SUPERVISOR: ['dashboard:read', 'visitors:read', 'deliveries:read', 'parking:read', 'security:read', 'security:manage', 'visitors:create', 'deliveries:create'],
  MAINTENANCE_MANAGER: ['dashboard:read', 'maintenance:read', 'maintenance:create'],
};
export const templateNames: Record<SocietyRole, string> = {
  SOCIETY_ADMIN: 'Society Admin', SOCIETY_MANAGER: 'Society Manager', COMMITTEE_MEMBER: 'Committee Member',
  ACCOUNTANT: 'Accountant', SECURITY_SUPERVISOR: 'Security Supervisor', MAINTENANCE_MANAGER: 'Facility Manager',
};
export const customTemplates = [
  { name: 'Chairman', base: 'COMMITTEE_MEMBER' }, { name: 'Secretary', base: 'COMMITTEE_MEMBER' },
  { name: 'Treasurer', base: 'ACCOUNTANT' }, { name: 'Helpdesk Executive', base: 'MAINTENANCE_MANAGER' },
] as const;
