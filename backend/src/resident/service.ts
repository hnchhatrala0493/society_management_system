import { model, Types } from 'mongoose';
import { HttpError, unauthorized } from '../http.js';
import { Session, User } from '../auth/models.js';
import { liveSession } from '../auth/repository.js';
import type { AuthService } from '../auth/service.js';
import { noticesFor } from '../notices/visibility.js';
import { rulesOf } from '../society-settings/rules.js';
import { Block, Delivery, Flat, MaintenanceRequest, Notice, NoticeRead, Notification, openRequestStatuses, roles, Society, SocietyMembership, Visitor } from './models.js';

export type Identity = Awaited<ReturnType<AuthService['authenticate']>>;
const forbidden = () => new HttpError(403, 'MEMBERSHIP_REQUIRED', 'An approved membership is required');

export function profile(user: Identity['user']) {
  return { id: user.id as string, fullName: user.fullName ?? null, mobileNumber: user.mobileNumber,
    email: user.email ?? null, avatar: user.avatar ?? null, profileCompleted: Boolean(user.profileCompleted && user.fullName?.trim()) };
}

export async function updateProfile(identity: Identity, changes: { fullName?: string; email?: string | null }) {
  const update = { ...changes, ...(changes.fullName ? { profileCompleted: true } : {}) };
  const user = await User.findOneAndUpdate({ _id: identity.claims.sub, status: 'active', authVersion: identity.claims.v },
    { $set: update }, { returnDocument: 'after', runValidators: true });
  if (!user) throw unauthorized();
  return profile(user);
}

export async function memberships(userId: string) {
  const records = await SocietyMembership.find({ userId, status: 'APPROVED',
    $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }],
  }).select('societyId flatId residentType role').sort({ _id: 1 }).lean();
  if (!records.length) return [];
  const [societies, flats] = await Promise.all([
    Society.find({ _id: { $in: records.map(row => row.societyId) }, status: 'ACTIVE' }).select('name timezone').lean(),
    Flat.find({ _id: { $in: records.map(row => row.flatId) }, status: 'ACTIVE' }).select('societyId blockId flatNumber floorNumber flatType').lean(),
  ]);
  const blocks = await Block.find({ _id: { $in: flats.map(row => row.blockId) }, status: 'ACTIVE' }).select('societyId blockName blockCode').lean();
  const byId = <T extends { _id: { toString(): string } }>(rows: T[]) => new Map(rows.map(row => [row._id.toString(), row]));
  const societyById = byId(societies), flatById = byId(flats), blockById = byId(blocks);
  return records.flatMap(row => {
    const societyId = row.societyId.toString();
    const society = societyById.get(societyId);
    const flat = flatById.get(row.flatId.toString());
    const block = flat && blockById.get(flat.blockId.toString());
    if (!society || !flat || !block || flat.societyId.toString() !== societyId || block.societyId.toString() !== societyId ||
      row.role !== roles[row.residentType]) return [];
    const prefix = block.blockCode + '-';
    return [{
      id: row._id.toString(), residentType: row.residentType, role: row.role,
      society: { id: societyId, name: society.name, timezone: society.timezone ?? null },
      block: { id: block._id.toString(), name: block.blockName, code: block.blockCode },
      flat: { id: flat._id.toString(), number: flat.flatNumber, formattedNumber: flat.flatNumber.startsWith(prefix) ? flat.flatNumber : prefix + flat.flatNumber,
        floorNumber: flat.floorNumber, type: flat.flatType ?? null },
    }];
  });
}

export async function membershipContext(identity: { claims: Pick<Identity['claims'], 'sub'>; user: Identity['user']; activeMembershipId?: string }) {
  const allowed = await memberships(identity.claims.sub);
  const active = allowed.find(row => row.id === identity.activeMembershipId) ??
    (!identity.activeMembershipId && allowed.length === 1 ? allowed[0] : undefined);
  const pending = !allowed.length && Boolean(await SocietyMembership.exists({ userId: identity.claims.sub, status: { $in: [...openRequestStatuses] } }));
  const nextAction = !profile(identity.user).profileCompleted ? 'COMPLETE_PROFILE' :
    active ? 'DASHBOARD' : allowed.length ? 'SELECT_MEMBERSHIP' : pending ? 'PENDING_APPROVAL' : 'SELECT_SOCIETY';
  return { allowed, active, nextAction, membershipStatus: active || allowed.length ? 'APPROVED' : pending ? 'PENDING' : 'NONE' };
}

export async function chooseMembership(identity: Identity, selector: { societyId?: string; membershipId?: string }) {
  const rows = (await memberships(identity.claims.sub)).filter(row => selector.membershipId ? row.id === selector.membershipId : row.society.id === selector.societyId);
  if (!rows.length) throw forbidden();
  if (rows.length !== 1) throw new HttpError(409, 'SELECT_MEMBERSHIP', 'Select one of your flats in this society');
  const row = rows[0]!;
  const changed = await Session.updateOne(liveSession(identity.claims), { $set: { activeMembershipId: row.id } });
  if (!changed.matchedCount) throw unauthorized();
  return row;
}

export async function authorizedFlat(identity: Identity, id: string) {
  const row = (await memberships(identity.claims.sub)).find(item => item.flat.id === id);
  if (!row) throw new HttpError(404, 'FLAT_NOT_FOUND', 'Flat unavailable');
  return { ...row.flat, society: row.society, block: row.block };
}

export async function unreadCount(identity: Identity) {
  const { active } = await membershipContext(identity);
  if (!active || !profile(identity.user).profileCompleted) throw forbidden();
  return { count: await Notification.countDocuments({ userId: identity.claims.sub, societyId: active.society.id, isRead: false }) };
}

const notificationScope = async (identity: Identity) => {
  const { active } = await membershipContext(identity);
  if (!active || !profile(identity.user).profileCompleted) throw forbidden();
  return { userId: identity.claims.sub, societyId: active.society.id, 'data.app': { $ne: 'guard' } };
};

/** The caller's own notifications of the active society, newest first. */
export async function listNotifications(identity: Identity, { page, limit }: { page: number; limit: number }) {
  const scope = await notificationScope(identity);
  const [rows, total] = await Promise.all([Notification.find(scope).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<{ _id: unknown; title: string; message: string; type: string; isRead: boolean; createdAt: Date; data?: { resourceType?: string | null; resourceId?: string | null } }[]>(), Notification.countDocuments(scope)]);
  return { items: rows.map(row => ({ id: String(row._id), title: row.title, message: row.message, type: row.type, read: row.isRead, createdAt: row.createdAt.toISOString(), resourceType: row.data?.resourceType ?? null, resourceId: row.data?.resourceId ?? null })),
    pagination: { page, limit, total, hasMore: page * limit < total } };
}

export async function readNotifications(identity: Identity) {
  const result = await Notification.updateMany({ ...await notificationScope(identity), isRead: false }, { $set: { isRead: true, readAt: new Date() } });
  return { read: result.modifiedCount };
}

export async function residentDashboard(identity: Identity) {
  const { active, nextAction, allowed } = await membershipContext(identity);
  if (!active || nextAction !== 'DASHBOARD') return { nextAction, memberships: allowed };
  const scope = { societyId: active.society.id, flatId: active.flat.id };
  const [society, rules, societyAdmin] = await Promise.all([Society.findById(scope.societyId).select('moduleConfig').lean(), rulesOf(scope.societyId), model('AdminGrant').exists({ userId: identity.claims.sub, societyId: scope.societyId, role: 'SOCIETY_ADMIN', status: 'APPROVED' } as never)]);
  const modules = society?.moduleConfig as Record<string, boolean> | undefined;
  const [pendingVisitorCount, pendingDeliveryCount, unreadNoticeCount, activeMaintenanceRequestCount, unreadNotificationCount] = await Promise.all([
    modules?.visitors === false ? 0 : Visitor.countDocuments({ ...scope, status: 'PENDING' }),
    modules?.deliveries === false ? 0 : Delivery.countDocuments({ ...scope, status: 'PENDING' }),
    modules?.notices === false || !rules.noticeBoard.enabled ? 0 : Notice.aggregate<{ count: number }>([
      { $match: noticesFor({ societyId: scope.societyId, blockId: active.block.id, residentType: active.residentType }) },
      { $lookup: { from: NoticeRead.collection.name, localField: '_id', foreignField: 'noticeId',
        pipeline: [{ $match: { societyId: new Types.ObjectId(scope.societyId), userId: identity.user._id } }, { $limit: 1 }], as: 'reads' } },
      { $match: { 'reads.0': { $exists: false } } }, { $count: 'count' },
    ]).then(rows => rows[0]?.count ?? 0),
    modules?.maintenance === false ? 0 : MaintenanceRequest.countDocuments({ ...scope, status: { $in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED'] } }),
    Notification.countDocuments({ userId: identity.claims.sub, societyId: scope.societyId, isRead: false }),
  ]);
  return {
    nextAction, resident: { id: identity.claims.sub, fullName: identity.user.fullName, avatar: identity.user.avatar ?? null, type: active.residentType },
    society: active.society, block: active.block, flat: active.flat, membershipId: active.id, memberships: allowed,
    /** Shows the Society Settings entry of the app. The settings API checks the role itself. */
    canManageSociety: Boolean(societyAdmin),
    counts: { pendingVisitorCount, pendingDeliveryCount, unreadNoticeCount, activeMaintenanceRequestCount, unreadNotificationCount },
  };
}
