import { Types } from 'mongoose';
import { Notification, SocietyMembership } from '../resident/models.js';
import { notificationAllowed } from '../society-settings/rules.js';
import { pushNotifications } from './push.js';

/**
 * Domain events. Every event becomes an in-app Notification for its recipients; a realtime transport
 * (Socket.IO, attached in Phase 4) and push delivery subscribe through `setRealtime`. Rooms follow the Guard API
 * naming: user:<id>, society:<id>, flat:<societyId>:<flatId>, gate:<societyId>:<gateId>.
 */
export type Room = `user:${string}` | `society:${string}` | `flat:${string}:${string}` | `gate:${string}:${string}`;
export type Realtime = { emit(rooms: Room[], event: string, payload: unknown): void };
let realtime: Realtime | undefined;
export const setRealtime = (value: Realtime | undefined) => { realtime = value; };
export const rooms = {
  user: (id: string): Room => `user:${id}`, society: (id: string): Room => `society:${id}`,
  flat: (societyId: string, flatId: string): Room => `flat:${societyId}:${flatId}`,
  gate: (societyId: string, gateId: string): Room => `gate:${societyId}:${gateId}`,
};

export function emit(target: Room[], event: string, payload: object) {
  try { realtime?.emit(target, event, { ...payload, emittedAt: new Date().toISOString() }); } catch { /* realtime is best effort */ }
}

export async function flatResidentIds(societyId: string | Types.ObjectId, flatId: string | Types.ObjectId) {
  const rows = await SocietyMembership.find({ societyId, flatId, status: 'APPROVED',
    $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('userId').lean();
  return [...new Set(rows.map(row => String(row.userId)))];
}

export async function notify(userIds: string[], societyId: string, note: { title: string; message: string; type: string; resourceType?: string; resourceId?: string },
  app: 'resident' | 'guard' = 'resident') {
  if (!userIds.length || (app === 'resident' && !await notificationAllowed(societyId, note.type))) return;
  // `app` is always stored: the shared push retry worker uses it to pick the right phones.
  const data = { app, ...(note.resourceType && { resourceType: note.resourceType, resourceId: note.resourceId }) };
  const rows = await Notification.insertMany(userIds.map(userId => ({ userId, societyId, title: note.title, message: note.message, type: note.type, data })));
  for (const row of rows) emit([rooms.user(String(row.userId))], 'notification:new', { id: String(row._id), title: row.title, type: row.type });
  pushNotifications(rows, societyId, app, { title: note.title, body: note.message,
    data: { type: note.type, ...(note.resourceType && { resourceType: note.resourceType }), ...(note.resourceId && { resourceId: note.resourceId }) } });
}
