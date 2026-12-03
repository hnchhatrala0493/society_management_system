import { Types } from 'mongoose';
import { REALTIME_EVENTS } from '../constants';
import { GuardPreference } from '../models/guard';
import { Notification } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { sendPush } from './push.service';

type Category = 'visitorUpdates' | 'deliveries' | 'shiftReminders' | 'announcements';
const categoryOf = (type: string): Category | undefined => ({
  VISITOR_APPROVED: 'visitorUpdates', VISITOR_REJECTED: 'visitorUpdates', GUEST_INVITATION: 'visitorUpdates',
  DELIVERY_REQUEST: 'deliveries', SHIFT_REMINDER: 'shiftReminders', SOCIETY_ANNOUNCEMENT: 'announcements',
} as Record<string, Category>)[type];

export function notificationView(row: { _id: Types.ObjectId; title: string; message: string; type: string; isRead: boolean; readAt?: Date | null; createdAt: Date; societyId: Types.ObjectId; data?: { resourceType?: string | null; resourceId?: string | null } | null }) {
  return { id: String(row._id), societyId: String(row.societyId), title: row.title, message: row.message, type: row.type, isRead: row.isRead,
    readAt: row.readAt ?? null, createdAt: row.createdAt, resourceType: row.data?.resourceType ?? null, resourceId: row.data?.resourceId ?? null };
}

/** Writes to the shared notifications inbox, emits real-time events and sends push. */
export async function notify(input: { userIds: (string | Types.ObjectId)[]; societyId: string; type: string; title: string; message: string;
  app: 'guard' | 'resident'; resourceType?: string; resourceId?: string }) {
  const userIds = [...new Set(input.userIds.map(String))];
  if (!userIds.length) return [];
  const rows = await Notification.insertMany(userIds.map(userId => ({
    userId, societyId: input.societyId, title: input.title, message: input.message, type: input.type, isRead: false,
    data: { resourceType: input.resourceType, resourceId: input.resourceId, app: input.app },
  })));
  for (const row of rows) publish([rooms.user(String(row.userId))], REALTIME_EVENTS.notificationNew, notificationView(row.toObject()));
  let pushTo = userIds;
  const category = categoryOf(input.type);
  if (input.app === 'guard' && category) {
    const muted = await GuardPreference.find({ userId: { $in: userIds }, ['notifications.' + category]: false }).select('userId').lean();
    const mutedIds = new Set(muted.map(row => String(row.userId)));
    pushTo = userIds.filter(id => !mutedIds.has(id));
  }
  void sendPush(pushTo, input.app, { title: input.title, body: input.message,
    data: { type: input.type, ...(input.resourceType ? { resourceType: input.resourceType } : {}), ...(input.resourceId ? { resourceId: input.resourceId } : {}) } });
  return rows;
}

export const notificationService = {
  async list(userId: string, query: PageInput & { unreadOnly?: boolean; type?: string }) {
    const filter = { userId, ...(query.unreadOnly ? { isRead: false } : {}), ...(query.type ? { type: query.type } : {}) };
    const [rows, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean(),
      Notification.countDocuments(filter),
    ]);
    return pageResult(rows.map(notificationView), total, query);
  },
  async unreadCount(userId: string) {
    return { count: await Notification.countDocuments({ userId, isRead: false }) };
  },
  async markRead(userId: string, id: string) {
    const row = await Notification.findOneAndUpdate({ _id: id, userId }, { $set: { isRead: true, readAt: new Date() } }, { returnDocument: 'after' }).lean();
    if (!row) throw errors.notFound('Notification');
    return notificationView(row);
  },
  async markAllRead(userId: string) {
    const result = await Notification.updateMany({ userId, isRead: false }, { $set: { isRead: true, readAt: new Date() } });
    return { updated: result.modifiedCount };
  },
};
