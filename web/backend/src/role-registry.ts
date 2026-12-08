import { model, Schema } from 'mongoose';
import { SocietyRoleBaseline } from './society-role-policy';
import { addedPermissions, customTemplates, permissionCatalog, roleCeiling, rolePermissions, societyRoles, templateNames, type Permission, type SocietyRole } from './role-catalog';

const navigation = [
  ['dashboard', '/overview', 'Overview', 'LayoutDashboard', 'Workspace'],
  ['residents', '/residents', 'Residents', 'UsersRound'],
  ['visitors', '/visitors', 'Visitors', 'Users'],
  ['deliveries', '/deliveries', 'Deliveries', 'PackageOpen'],
  ['maintenance', '/maintenance', 'Maintenance', 'Wrench'],
  ['notices', '/notices', 'Notices', 'BellRing'],
  ['events', '/events', 'Events', 'CalendarDays'],
  ['amenities', '/amenities', 'Amenities', 'ClipboardCheck'],
  ['parking', '/parking', 'Vehicles & Parking', 'CarFront'],
  ['security', '/guards', 'Security Guards', 'ShieldCheck'],
  ['reports', '/reports', 'Society Reports', 'ChartNoAxesColumn'],
  ['profile', '/profile', 'My profile', 'Building2', 'Account'],
  // Added later: shown between reports (10) and profile (11) without renumbering modules already stored.
  ['services', '/service-directory', 'Service Directory', 'BookUser', 'Society Management', 10.5],
  ['billing', '/billing', 'Maintenance Billing', 'ReceiptIndianRupee', 'Society operations', 4.5],
  ['dailyHelp', '/daily-help', 'Daily Help', 'HandHelping', 'Society operations', 2.5],
] as const;

export const PortalModule = model('PortalModule', new Schema({
  code: { type: String, required: true, unique: true }, name: { type: String, required: true },
  description: String, parentModuleId: { type: Schema.Types.ObjectId, default: null, ref: 'PortalModule' },
  icon: String, route: String, label: String, group: String, category: String, displayOrder: Number,
  supportedActions: [String], navigationPermission: String, isActive: Boolean,
}, { timestamps: true }));
export const PortalPermission = model('PortalPermission', new Schema({
  moduleId: { type: Schema.Types.ObjectId, required: true, ref: 'PortalModule', index: true },
  code: { type: String, required: true, unique: true }, action: String, description: String, displayOrder: Number, isActive: Boolean,
}, { timestamps: true }));
const PortalRoleTemplate = model('PortalRoleTemplate', new Schema({
  code: { type: String, required: true, unique: true }, name: { type: String, required: true },
  base: { type: String, required: true }, permissions: [String], custom: Boolean, displayOrder: Number,
}, { timestamps: true }));

export async function seedRoleRegistry(dryRun = false) {
  const modules = navigation.map(([code, route, label, icon, group, order], index) => {
    const cells = permissionCatalog.filter(item => item.code.startsWith(code + ':'));
    return { code, route, label, icon, group: group ?? 'Society operations', displayOrder: order ?? index,
      name: cells[0]?.module ?? label, category: cells[0]?.category ?? 'Account',
      description: cells[0]?.description ?? 'View your portal profile.', supportedActions: cells.map(cell => cell.action),
      navigationPermission: code === 'profile' ? 'dashboard:read' : code + ':read', isActive: true };
  });
  const templates = [
    ...societyRoles.map((base, displayOrder) => ({ code: base, name: templateNames[base], base, displayOrder, custom: false, permissions: rolePermissions[base] })),
    ...customTemplates.map(({ name, base }, displayOrder) => ({ code: name, name, base, displayOrder, custom: true, permissions: [] })),
  ];
  const counts = {
    modules: modules.length - await PortalModule.countDocuments({ code: { $in: modules.map(item => item.code) } }),
    permissions: permissionCatalog.length - await PortalPermission.countDocuments({ code: { $in: permissionCatalog.map(item => item.code) } }),
    templates: templates.length - await PortalRoleTemplate.countDocuments({ code: { $in: templates.map(item => item.code) } }),
  };
  if (dryRun) return counts;
  await Promise.all([PortalModule.createIndexes(), PortalPermission.createIndexes(), PortalRoleTemplate.createIndexes()]);
  const now = new Date();
  const insert = (record: object) => ({ $setOnInsert: { ...record, createdAt: now, updatedAt: now } });
  const options = { upsert: true, timestamps: false };
  const known = new Set((await PortalPermission.find({ code: { $in: [...addedPermissions] } }).select('code').lean()).map(item => item.code));
  const introduced = addedPermissions.filter(code => !known.has(code));
  await Promise.all(modules.map(item => PortalModule.updateOne({ code: item.code }, insert(item), options)));
  const ids = new Map((await PortalModule.find().select('code').lean()).map(item => [item.code, item._id]));
  await Promise.all([
    ...permissionCatalog.map(({ code, action, description }, displayOrder) => PortalPermission.updateOne({ code },
      insert({ code, action, description, displayOrder, isActive: true, moduleId: ids.get(code.split(':')[0]!) }), options)),
    ...templates.map(item => PortalRoleTemplate.updateOne({ code: item.code }, insert(item), options)),
  ]);
  await grantIntroduced(introduced);
  return counts;
}

/**
 * One-time grant of newly introduced permissions to the built-in templates and to each society's untouched baseline.
 * It runs only in the seed that first registers a permission, so a later removal by a Super Admin is never undone.
 * Societies with a saved role revision keep their saved permissions until a Super Admin enables the new ones.
 */
async function grantIntroduced(codes: readonly string[]) {
  for (const base of societyRoles) {
    const grant = codes.filter(code => (rolePermissions[base] as readonly string[]).includes(code));
    if (!grant.length) continue;
    await PortalRoleTemplate.updateOne({ code: base, custom: false }, { $addToSet: { permissions: { $each: grant } } });
    await SocietyRoleBaseline.updateMany({ 'roles.id': base }, { $addToSet: { 'roles.$[role].permissions': { $each: grant } } },
      { arrayFilters: [{ 'role.id': base }] });
  }
}

export const portalModules = () => PortalModule.find({ isActive: true }).sort({ displayOrder: 1, code: 1 }).lean();
export const portalRoleTemplates = () => PortalRoleTemplate.find({ custom: false }).sort({ displayOrder: 1 }).lean();

export async function permissionRegistry() {
  const [modules, permissions] = await Promise.all([portalModules(), PortalPermission.find({ isActive: true }).sort({ displayOrder: 1 }).lean()]);
  const byId = new Map(modules.map(module => [String(module._id), module]));
  return permissions.flatMap(permission => {
    const module = byId.get(String(permission.moduleId));
    return module ? [{ code: permission.code as Permission, moduleId: permission.moduleId, module: module.name, category: module.category,
      action: permission.action, description: permission.description, supportedScopes: ['SOCIETY'], required: permission.code === 'dashboard:read' }] : [];
  });
}

export async function roleCatalog() {
  const [items, templates, custom] = await Promise.all([
    permissionRegistry(), portalRoleTemplates(), PortalRoleTemplate.find({ custom: true }).sort({ displayOrder: 1 }).lean(),
  ]);
  const codes = new Set(items.map(item => item.code));
  return { items, customTemplates: custom.map(({ name, base }) => ({ name, base })),
    delegatableBases: templates.map(item => item.base).filter(base => base !== 'SOCIETY_ADMIN'),
    ceilings: Object.fromEntries(templates.map(({ base }) => [base, roleCeiling(base as SocietyRole).filter(code => codes.has(code))])) };
}
