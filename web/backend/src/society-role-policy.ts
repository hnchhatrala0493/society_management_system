import { model, Schema, Types } from 'mongoose';
import { HttpError } from '../../../backend/src/http';
import { Society } from '../../../backend/src/resident/models';
import { grantablePermissions, permissions, roleCeiling, rolePermissions, societyRoles, type Permission, type SocietyRole } from './role-catalog';
import { portalRoleTemplates } from './role-registry';

export type RoleProfile = { id: string; name: string; description: string; base: SocietyRole; isCustom: boolean; active: boolean; permissions: Permission[] };
export type RolePolicy = { version: number; roles: RoleProfile[]; assignments: Record<string, string> };
type Revision = { societyId: Types.ObjectId; version: number; roles: RoleProfile[]; assignments: Record<string, string>;
  actorId: Types.ObjectId; reason: string; requestId: string; details: unknown; changedAt?: Date };
const profile = new Schema<RoleProfile>({
  id: { type: String, required: true }, name: { type: String, required: true }, description: { type: String, default: '' },
  base: { type: String, enum: societyRoles, required: true }, isCustom: { type: Boolean, required: true },
  active: { type: Boolean, required: true }, permissions: { type: [String], enum: permissions, required: true },
}, { _id: false, id: false, strict: 'throw' });
const schema = new Schema<Revision>({
  societyId: { type: Schema.Types.ObjectId, required: true, ref: 'Society' },
  version: { type: Number, required: true },
  roles: { type: [profile], required: true },
  assignments: { type: Schema.Types.Mixed, required: true },
  actorId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  reason: { type: String, required: true }, requestId: { type: String, required: true }, details: Schema.Types.Mixed,
}, { strict: 'throw', timestamps: { createdAt: 'changedAt', updatedAt: false }, minimize: false });
schema.index({ societyId: 1, version: -1 }, { unique: true });
export const SocietyRoleRevision = model<Revision>('SocietyRoleRevision', schema);

export const SocietyRoleBaseline = model('SocietyRoleBaseline', new Schema({
  societyId: { type: Schema.Types.ObjectId, required: true, unique: true, ref: 'Society' },
  roles: { type: [profile], required: true },
}, { timestamps: true }));

async function insertBaselines(ids: Types.ObjectId[]) {
  const roles = (await portalRoleTemplates()).map(item => ({
    id: item.code, base: item.base as SocietyRole, name: item.name, description: 'Protected portal role',
    isCustom: false, active: true, permissions: item.permissions as Permission[],
  }));
  if (roles.length !== societyRoles.length) throw new Error('Portal role templates are incomplete');
  const now = new Date();
  await SocietyRoleBaseline.bulkWrite(ids.map(societyId => ({
    updateOne: { filter: { societyId }, update: { $setOnInsert: { societyId, roles, createdAt: now, updatedAt: now } },
      upsert: true, timestamps: false },
  })));
}

export async function seedSocietyRoleBaselines(dryRun = false) {
  if (!dryRun) await SocietyRoleBaseline.createIndexes();
  let missing = 0;
  for await (const society of Society.find().select('_id').lean().cursor()) {
    if (await SocietyRoleBaseline.exists({ societyId: society._id })) continue;
    missing++;
    if (!dryRun) await insertBaselines([society._id]);
  }
  return missing;
}

export async function societyRoleDefaults(ids: Types.ObjectId[]) {
  const rows = await SocietyRoleBaseline.find({ societyId: { $in: ids } }).lean();
  const bySociety = new Map(rows.map(row => [String(row.societyId), row.roles]));
  const missing = ids.filter(id => !bySociety.has(String(id)));
  if (missing.length) {
    await insertBaselines(missing);
    const inserted = await SocietyRoleBaseline.find({ societyId: { $in: missing } }).lean();
    for (const row of inserted) bySociety.set(String(row.societyId), row.roles);
  }
  return bySociety;
}

function snapshot(defaults: RoleProfile[], row?: Pick<Revision, 'version' | 'roles' | 'assignments'>): RolePolicy {
  if (!row) return { version: 0, roles: defaults, assignments: {} };
  return { version: row.version, roles: [...defaults.map(role => row.roles.find(saved => saved.id === role.id) ?? role),
    ...row.roles.filter(role => role.isCustom)], assignments: row.assignments };
}
export async function rolePolicy(societyId: string) {
  const id = new Types.ObjectId(societyId);
  return (await rolePolicies([id])).get(String(id))!;
}
export async function rolePolicies(societyIds: Types.ObjectId[]) {
  const [defaults, rows] = await Promise.all([societyRoleDefaults(societyIds), SocietyRoleRevision.aggregate<Revision>([
    { $match: { societyId: { $in: societyIds } } },
    { $sort: { societyId: 1, version: -1 } },
    { $group: { _id: '$societyId', latest: { $first: '$$ROOT' } } }, { $replaceWith: '$latest' },
    { $project: { societyId: 1, version: 1, roles: 1, assignments: 1 } },
  ])]);
  const latest = new Map(rows.map(row => [String(row.societyId), row]));
  return new Map(societyIds.map(id => [String(id), snapshot(defaults.get(String(id)) ?? [], latest.get(String(id)))]));
}
export function effectiveRolePermissions(policy: RolePolicy | undefined, base: SocietyRole, userId: string) {
  const ceiling = roleCeiling(base);
  if (!policy) return rolePermissions[base];
  const builtIn = policy.roles.find(role => role.id === base)?.permissions ?? rolePermissions[base];
  const assignment = policy.assignments[userId];
  if (!assignment || base === 'SOCIETY_ADMIN') return ceiling.filter(permission => builtIn.includes(permission));
  const custom = assignedCustomRole(policy, base, userId);
  const delegated = custom?.permissions ?? ['dashboard:read'];
  // A grantable permission may be held by one custom role without giving it to everybody on the base role.
  const grantable = grantablePermissions[base] ?? [];
  return ceiling.filter(permission => (builtIn.includes(permission) || grantable.includes(permission)) && delegated.includes(permission));
}
export function assignedCustomRole(policy: RolePolicy | undefined, base: SocietyRole, userId: string) {
  if (base === 'SOCIETY_ADMIN') return undefined;
  return policy?.roles.find(role => role.id === policy.assignments[userId] && role.isCustom && role.base === base && role.active);
}
export const roleConflict = () => new HttpError(409, 'ROLE_VERSION_CONFLICT', 'Society permissions changed. Reload before saving.');
export async function saveRolePolicy(societyId: string, expected: number, next: RolePolicy,
  audit: { actorId: string; reason: string; requestId: string; details: unknown }) {
  if (expected !== next.version) throw roleConflict();
  try {
    await new SocietyRoleRevision({ societyId, version: expected + 1, roles: next.roles, assignments: next.assignments, ...audit }).save();
    return { ...next, version: expected + 1 };
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw roleConflict();
    throw error;
  }
}
