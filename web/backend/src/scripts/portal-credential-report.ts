import mongoose from 'mongoose';
import { User } from '../../../../backend/src/auth/models';
import { Society } from '../../../../backend/src/resident/models';
import { AdminGrant } from '../access';
import { loadPortalConfig } from '../config';
import { connectDatabase } from '../database';
import { PortalCredential } from '../portal-auth/models';
import { platformIds } from '../setup/service';

/*
 * Read-only migration report for the move from OTP to username/password portal sign-in. It writes nothing, and prints
 * counts plus account IDs (ObjectIds) only: no names, mobile numbers, usernames, hashes or OTP data.
 *
 *   npm run portal:report            counts
 *   npm run portal:report -- --ids   counts and the account IDs in each group
 */
type Group = { count: number; ids?: string[] };
const group = (ids: Iterable<string>, withIds: boolean): Group => {
  const list = [...new Set(ids)].sort();
  return { count: list.length, ...(withIds ? { ids: list } : {}) };
};

export async function credentialReport(withIds = false, platformAdminIds?: string) {
  const grants = await AdminGrant.find({ status: { $in: ['PENDING', 'APPROVED'] } }).select('userId societyId role status').lean();
  const societies = await Society.find({ _id: { $in: grants.map(grant => grant.societyId) } }).select('status').lean();
  const societyStatus = new Map(societies.map(society => [society._id.toString(), society.status ?? 'ACTIVE']));
  const platformUsers = (await User.find({ platformRoles: 'SUPER_ADMIN' }).distinct('_id')).map(String);
  const platform = new Set([...platformUsers, ...platformIds(platformAdminIds)]);
  const portalUserIds = new Set([...grants.map(grant => grant.userId.toString()), ...platform]);
  const [users, credentials] = await Promise.all([
    User.find({ _id: { $in: [...portalUserIds] } }).select('status mobileVerifiedAt').lean(),
    PortalCredential.find({ userId: { $in: [...portalUserIds] } }).select('userId status mustChangePassword').lean(),
  ]);
  const userById = new Map(users.map(user => [user._id.toString(), user]));
  const credentialByUser = new Map(credentials.map(item => [item.userId.toString(), item]));
  const scope = (filter: (grant: typeof grants[number]) => boolean) => [...new Set(grants.filter(filter).map(grant => grant.userId.toString()))];
  const admins = scope(grant => grant.role === 'SOCIETY_ADMIN');
  const staff = scope(grant => grant.role !== 'SOCIETY_ADMIN').filter(id => !admins.includes(id));

  const describe = (ids: string[]) => ({
    total: group(ids, withIds),
    withPasswordCredential: group(ids.filter(id => credentialByUser.has(id)), withIds),
    otpOnlyNeedsCredential: group(ids.filter(id => !credentialByUser.has(id)), withIds),
    awaitingFirstSignIn: group(ids.filter(id => credentialByUser.get(id)?.mustChangePassword), withIds),
    credentialInactive: group(ids.filter(id => credentialByUser.get(id)?.status === 'DISABLED'), withIds),
    accountSuspended: group(ids.filter(id => userById.get(id)?.status === 'suspended'), withIds),
    accountMissing: group(ids.filter(id => !userById.has(id)), withIds),
    neverVerifiedMobile: group(ids.filter(id => userById.has(id) && !userById.get(id)?.mobileVerifiedAt), withIds),
  });
  const assignmentProblems = (role: (value: string) => boolean) => {
    const relevant = grants.filter(grant => role(grant.role));
    return {
      pendingAssignments: group(relevant.filter(grant => grant.status === 'PENDING').map(grant => grant.userId.toString()), withIds),
      societyMissing: group(relevant.filter(grant => !societyStatus.has(grant.societyId.toString())).map(grant => grant.userId.toString()), withIds),
      societyNotActive: group(relevant.filter(grant => ['INACTIVE', 'SUSPENDED', 'ARCHIVED', 'DRAFT'].includes(societyStatus.get(grant.societyId.toString()) ?? ''))
        .map(grant => grant.userId.toString()), withIds),
      multipleSocieties: group(Object.entries(relevant.reduce<Record<string, number>>((counts, grant) => {
        counts[grant.userId.toString()] = (counts[grant.userId.toString()] ?? 0) + 1; return counts;
      }, {})).filter(([, count]) => count > 1).map(([id]) => id), withIds),
    };
  };
  // Usernames are unique by index; a duplicate here would mean the index is missing in this database.
  const duplicateUsernames = await PortalCredential.aggregate([{ $group: { _id: '$normalizedUsername', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: 'total' }]);
  return {
    generatedAt: new Date().toISOString(),
    societyAdmins: { ...describe(admins), assignments: assignmentProblems(role => role === 'SOCIETY_ADMIN') },
    societyStaff: { ...describe(staff), assignments: assignmentProblems(role => role !== 'SOCIETY_ADMIN') },
    superAdmins: describe([...platform]),
    duplicateUsernames: duplicateUsernames[0]?.total ?? 0,
    credentialsWithoutPortalRole: group(credentials.length ? (await PortalCredential.distinct('userId')).map(String).filter(id => !portalUserIds.has(id)) : [], withIds),
  };
}

async function main() {
  const config = loadPortalConfig(process.env);
  await connectDatabase(config.MONGODB_URI);
  console.log(JSON.stringify(await credentialReport(process.argv.includes('--ids'), config.platformAdminIds), null, 2));
}

if (require.main === module) {
  void main().catch(() => {
    console.error('Report failed. Check configuration and database access.');
    process.exitCode = 1;
  }).finally(() => mongoose.disconnect());
}
