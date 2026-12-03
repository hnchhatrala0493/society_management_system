import { DeviceToken } from '../models/guard';
import { logger } from '../config/logger';

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
export const expoTokenPattern = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/;
let accessToken: string | undefined;
let enabled = process.env.NODE_ENV !== 'test';
export function configurePush(options: { accessToken?: string; enabled?: boolean }) {
  accessToken = options.accessToken;
  if (options.enabled !== undefined) enabled = options.enabled;
}

/** Sends Expo push notifications; tokens reported as unregistered are revoked. */
export async function sendPush(userIds: string[], app: 'guard' | 'resident', message: { title: string; body: string; data?: Record<string, string> }) {
  if (!enabled || !userIds.length) return { sent: 0 };
  const tokens = await DeviceToken.find({ userId: { $in: userIds }, app, revokedAt: { $exists: false } }).select('token').lean();
  let sent = 0;
  for (let index = 0; index < tokens.length; index += 100) {
    const chunk = tokens.slice(index, index + 100);
    try {
      const response = await fetch(EXPO_URL, {
        method: 'POST', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
        body: JSON.stringify(chunk.map(row => ({ to: row.token, title: message.title, body: message.body, data: message.data ?? {}, sound: 'default', priority: 'high' }))),
      });
      const result = await response.json().catch(() => null) as { data?: { status: string; details?: { error?: string } }[] } | null;
      const stale = (result?.data ?? []).flatMap((ticket, position) => ticket.details?.error === 'DeviceNotRegistered' ? [chunk[position]!.token] : []);
      if (stale.length) await DeviceToken.updateMany({ token: { $in: stale } }, { $set: { revokedAt: new Date() } });
      sent += (result?.data ?? []).filter(ticket => ticket.status === 'ok').length;
    } catch {
      logger.warn({ provider: 'expo', count: chunk.length }, 'Push delivery failed');
    }
  }
  return { sent };
}
