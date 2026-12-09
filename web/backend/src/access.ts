import { model, Schema } from 'mongoose';
import { Society } from '../../../backend/src/resident/models';
import { SocietySettings } from './setup/models';
import { HttpError } from '../../../backend/src/http';
import { platformSettings } from './settings-service';
import { rolePermissions, roles, type Permission } from './role-catalog';
import { assignedCustomRole, effectiveRolePermissions, rolePolicies } from './society-role-policy';
import { permissionRegistry, portalModules } from './role-registry';
export { permissions, roles, rolePermissions, type Permission } from './role-catalog';
const grants = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  societyId: { type: Schema.Types.ObjectId, required: true, ref: 'Society' },
  role: { type: String, enum: roles, required: true },
  assignedBy: { type: Schema.Types.ObjectId, ref: 'User' }, designation: String, approvedAt: Date, revokedAt: Date,
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REVOKED'], default: 'APPROVED', required: true },
}, { strict: 'throw', timestamps: true });
grants.index({ userId: 1, societyId: 1 }, { unique: true });
// Platform statistics count administrators by role (statistics.ts).
grants.index({ role: 1, status: 1, societyId: 1 });
export const AdminGrant = model('AdminGrant', grants);

export const forbidden = () => new HttpError(403, 'ADMIN_ACCESS_REQUIRED', 'Administrator access is required for this society');

export async function assignedSocieties(userId: string) {
  const grants = await AdminGrant.find({ userId, status: 'APPROVED' }).select('societyId role').lean();
  const societies = await Society.find({ _id: { $in: grants.map(grant => grant.societyId) }, status: 'ACTIVE' }).select('name logo timezone moduleConfig').sort({ name: 1 }).lean();
  if (!societies.length) return [];
  const [preferences, platformFeatures, policies, registry, navigation] = await Promise.all([
    SocietySettings.find({ societyId: { $in: societies.map(society => society._id) } }).lean(),
    platformSettings.get('features'),
    rolePolicies(societies.map(society => society._id)),
    permissionRegistry(),
    portalModules(),
  ]);
  const enabledPermissions = new Set(registry.map(item => item.code));
  const modulesForNavigation = navigation.flatMap(({ route, label, icon, group, navigationPermission }) =>
    route && label && icon && group && navigationPermission ? [{ path: route, label, icon, group, permission: navigationPermission }] : []);
  const settingsBySociety = new Map(preferences.map(item => [String(item.societyId), item as Record<string, unknown>]));
  const grantBySociety = new Map(grants.map(grant => [grant.societyId.toString(), grant.role]));
  return societies.flatMap(society => {
    const role = grantBySociety.get(society._id.toString());
    const settings = settingsBySociety.get(String(society._id));
    // Module switches apply to every permission of the module, so disabling a module also removes its write actions.
    const modules = society.moduleConfig as Record<string, boolean> | undefined;
    const area = (permission: Permission) => permission.split(':')[0]!;
    const flagNames: Record<string, string> = { maintenance: 'maintenanceEnabled', amenities: 'amenitiesEnabled', parking: 'parkingEnabled', billing: 'billingEnabled', dailyHelp: 'dailyHelpEnabled' };
    const societyModules = new Set(['visitors', 'deliveries', 'maintenance', 'notices', 'amenities', 'parking', 'events', 'reports', 'billing', 'dailyHelp']);
    const platformModules = new Set([...societyModules, 'residents', 'security']);
    const flags = (permission: Permission) => flagNames[area(permission)];
    const keys = (permission: Permission) => societyModules.has(area(permission)) ? area(permission) : undefined;
    const platformKeys = (permission: Permission) => platformModules.has(area(permission)) ? area(permission) : undefined;
    const policy = policies.get(society._id.toString());
    return role && role !== 'SUPER_ADMIN' && Object.hasOwn(rolePermissions, role) ? [{ id: society._id.toString(), name: society.name, logo: society.logo ?? null,
      timezone: typeof settings?.timezone === 'string' ? settings.timezone : society.timezone ?? 'UTC', role,
      permissionVersion: policy?.version ?? 0,
      customRole: assignedCustomRole(policy, role, userId)?.id ?? null,
      navigation: modulesForNavigation,
      permissions: effectiveRolePermissions(policy, role, userId).filter(permission => enabledPermissions.has(permission) && (!platformKeys(permission) || platformFeatures.values[platformKeys(permission)!] !== false) &&
        (!keys(permission) || modules?.[keys(permission)!] !== false) &&
        (!flags(permission) || settings?.[flags(permission)!] !== false)) }] : [];
  });
}

async function unavailableSociety(userId: string) {
  const ids = await AdminGrant.distinct('societyId', { userId, status: 'APPROVED', role: { $ne: 'SUPER_ADMIN' } });
  const statuses = await Society.distinct('status', { _id: { $in: ids } });
  if (statuses.length === 1 && ['SUSPENDED', 'INACTIVE', 'ARCHIVED'].includes(statuses[0]!)) {
    const status = statuses[0]!;
    return new HttpError(403, 'SOCIETY_' + status, 'Your society is ' + status.toLowerCase() + '. Contact platform support for access.');
  }
  return forbidden();
}

export async function requirePortal(userId: string) {
  if (!(await assignedSocieties(userId)).length) throw await unavailableSociety(userId);
}

export async function requireSociety(userId: string, societyId: string, permission: Permission = 'dashboard:read') {
  const society = (await assignedSocieties(userId)).find(item => item.id === societyId);
  if (!society?.permissions.includes(permission)) throw forbidden();
  return society;
}

export function selectedSociety<T extends { id: string }>(societies: T[], id?: string) {
  return id ? societies.find(society => society.id === id) : societies.length === 1 ? societies[0] : undefined;
}

export async function requireActiveSociety(userId: string, selectedId: string | undefined, permission: Permission = 'dashboard:read') {
  const societies = await assignedSocieties(userId);
  if (!societies.length) throw await unavailableSociety(userId);
  const society = selectedSociety(societies, selectedId);
  if (!society) throw new HttpError(409, 'SOCIETY_SELECTION_REQUIRED', 'Select an authorized society to continue');
  if (!society.permissions.includes(permission)) throw forbidden();
  return society;
}
