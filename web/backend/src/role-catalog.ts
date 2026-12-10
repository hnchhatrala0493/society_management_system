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
  { code: 'notices:create', module: 'Society notices', category: 'Community management', action: 'Create', description: 'Write notices and save them as drafts. Publishing needs the publish permission too.' },
  { code: 'notices:update', module: 'Society notices', category: 'Community management', action: 'Edit', description: 'Edit, pin and attach files to notices.' },
  { code: 'notices:publish', module: 'Society notices', category: 'Community management', action: 'Approve', description: 'Publish, schedule and unpublish notices.' },
  { code: 'notices:archive', module: 'Society notices', category: 'Community management', action: 'Archive', description: 'Archive notices.' },
  { code: 'parking:approve', module: 'Vehicles and parking', category: 'Community management', action: 'Approve', description: 'Approve, reject, block and unblock resident vehicles.' },
  { code: 'parking:manage', module: 'Vehicles and parking', category: 'Community management', action: 'Manage', description: 'Manage parking slots, allocation, vehicle tags, violations, EV charging and the vehicle policy.' },
  { code: 'amenities:book', module: 'Amenities', category: 'Community management', action: 'Book', description: 'Book an amenity on behalf of an approved resident.' },
  { code: 'services:read', module: 'Service directory', category: 'Society administration', action: 'View', description: 'View the society service directory (plumbers, electricians and other providers).' },
  { code: 'services:manage', module: 'Service directory', category: 'Society administration', action: 'Manage', description: 'Add, edit, activate and archive service providers. This requires Society Admin access.' },
  { code: 'billing:read', module: 'Maintenance billing', category: 'Community management', action: 'View', description: 'View maintenance billing settings, invoices and payments.' },
  { code: 'billing:manage', module: 'Maintenance billing', category: 'Community management', action: 'Manage', description: 'Change billing settings, issue and cancel invoices and record received payments.' },
  { code: 'events:manage', module: 'Events', category: 'Community management', action: 'Manage', description: 'Create, publish and cancel events, and manage RSVPs and attendance.' },
  { code: 'amenities:manage', module: 'Amenities', category: 'Community management', action: 'Manage', description: 'Configure amenities and approve, reject and cancel bookings.' },
  { code: 'dailyHelp:read', module: 'Daily help', category: 'Security management', action: 'View', description: 'View daily help registrations, attendance and reports.' },
  { code: 'dailyHelp:approve', module: 'Daily help', category: 'Security management', action: 'Approve', description: 'Approve and reject daily help registered by residents.' },
  { code: 'dailyHelp:manage', module: 'Daily help', category: 'Security management', action: 'Manage', description: 'Suspend and reactivate daily help.' },
  { code: 'maintenance:manage', module: 'Maintenance requests', category: 'Community management', action: 'Manage', description: 'Progress repair requests and helpdesk complaints: assign, resolve, close and reply to residents.' },
  { code: 'deliveries:manage', module: 'Deliveries', category: 'Visitor management', action: 'Manage', description: 'Hand parcels over: mark them collected or returned.' },
] as const;
/** Permissions added after the first registry release. The registry seed grants them once to unchanged role baselines. */
export const addedPermissions = ['residents:create', 'visitors:create', 'deliveries:create', 'maintenance:create', 'notices:create', 'amenities:book', 'security:manage', 'services:read', 'services:manage',
  'notices:update', 'notices:publish', 'notices:archive', 'parking:approve', 'parking:manage', 'billing:read', 'billing:manage', 'events:manage', 'amenities:manage', 'dailyHelp:read', 'dailyHelp:approve', 'dailyHelp:manage', 'maintenance:manage', 'deliveries:manage'] as const;
export type Permission = typeof permissionCatalog[number]['code'];
export const permissions = permissionCatalog.map(item => item.code);
export const societyRoles = ['SOCIETY_ADMIN', 'SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'ACCOUNTANT', 'SECURITY_SUPERVISOR', 'MAINTENANCE_MANAGER'] as const;
export type SocietyRole = typeof societyRoles[number];
export const roles = ['SUPER_ADMIN', ...societyRoles] as const;
/** Daily help is the Society Admin's unless it is given to a manager or security supervisor on purpose. */
const dailyHelpPermissions: readonly Permission[] = ['dailyHelp:read', 'dailyHelp:approve', 'dailyHelp:manage'];
export const rolePermissions: Record<typeof roles[number], readonly Permission[]> = {
  SUPER_ADMIN: permissions, SOCIETY_ADMIN: permissions,
  SOCIETY_MANAGER: permissions.filter(permission => !['residents:approve', 'residents:reject', 'services:manage', 'billing:manage', ...dailyHelpPermissions].includes(permission)),
  // Managing notices is granted to committee members one role at a time (Roles and Permissions), never to all of them.
  COMMITTEE_MEMBER: ['dashboard:read', 'notices:read', 'events:read'], ACCOUNTANT: ['dashboard:read'],
  SECURITY_SUPERVISOR: ['dashboard:read', 'visitors:read', 'deliveries:read', 'parking:read', 'security:read', 'security:manage', 'visitors:create', 'deliveries:create', 'deliveries:manage'],
  MAINTENANCE_MANAGER: ['dashboard:read', 'maintenance:read', 'maintenance:create', 'maintenance:manage'],
};
/** Permissions a role does not have by default but may be given: to the whole role, or only to a custom role based on it (for example Secretary). */
export const grantablePermissions: Partial<Record<SocietyRole, readonly Permission[]>> = {
  COMMITTEE_MEMBER: ['notices:create', 'notices:update', 'notices:publish', 'notices:archive', 'events:manage'],
  // Billing is the Society Admin's unless it is given to an accountant or manager on purpose.
  SOCIETY_MANAGER: ['billing:manage', ...dailyHelpPermissions], SECURITY_SUPERVISOR: dailyHelpPermissions, ACCOUNTANT: ['billing:read', 'billing:manage'],
};
/** The most a role can ever hold. */
export const roleCeiling = (base: SocietyRole): readonly Permission[] => [...rolePermissions[base], ...grantablePermissions[base] ?? []];
export const templateNames: Record<SocietyRole, string> = {
  SOCIETY_ADMIN: 'Society Admin', SOCIETY_MANAGER: 'Society Manager', COMMITTEE_MEMBER: 'Committee Member',
  ACCOUNTANT: 'Accountant', SECURITY_SUPERVISOR: 'Security Supervisor', MAINTENANCE_MANAGER: 'Facility Manager',
};
export const customTemplates = [
  { name: 'Chairman', base: 'COMMITTEE_MEMBER' }, { name: 'Secretary', base: 'COMMITTEE_MEMBER' },
  { name: 'Treasurer', base: 'ACCOUNTANT' }, { name: 'Helpdesk Executive', base: 'MAINTENANCE_MANAGER' },
] as const;
