import { Types } from 'mongoose';
import { DeviceToken } from '../models/guard';
import { BackgroundJob, Notification, Session, User } from '../models/shared';
import { logger } from '../config/logger';

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
export const expoTokenPattern = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/;
export const PUSH_RETRY_KIND = 'guard.push.retry';
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 3_600_000];
let accessToken: string | undefined;
let enabled = process.env.NODE_ENV !== 'test';
const inFlight = new Set<Promise<unknown>>();

export function configurePush(options: { accessToken?: string; enabled?: boolean }) {
  accessToken = options.accessToken;
  if (options.enabled !== undefined) enabled = options.enabled;
}
/** Waits for fire-and-forget pushes (tests and graceful shutdown). */
export async function flushPushes() { await Promise.allSettled([...inFlight]); }

/** Resident App pushes that carry Approve and Reject buttons (app/src/push.ts uses the same names). */
const approvalTypes = ['VISITOR_REQUESTED', 'DELIVERY_REQUEST'];
/** Guard App notification channel (guard-app/src/push.ts uses the same name). */
const guardPush = { channelId: 'gate-alerts' };
const approvalPush = { categoryId: 'visitor-approval', channelId: 'visitor-requests', ttl: 15 * 60 };

/** Visitor details must not reach a phone whose session was signed out, revoked or has expired. */
async function signedIn<T extends { sessionId?: Types.ObjectId | null }>(tokens: T[]) {
  const ids = tokens.flatMap(row => row.sessionId ? [row.sessionId] : []);
  if (!ids.length) return tokens;
  const sessions = await Session.find({ _id: { $in: ids }, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).select('userId authVersion').lean();
  const users = await User.find({ _id: { $in: sessions.map(row => row.userId) }, status: 'active' }).select('authVersion').lean();
  const live = new Set(sessions.filter(row => users.some(user => user._id.equals(row.userId) && (user.authVersion ?? 0) === row.authVersion)).map(row => String(row._id)));
  return tokens.filter(row => !row.sessionId || live.has(String(row.sessionId)));
}

type Message = { title: string; body: string; data?: Record<string, string> };
type Result = { sent: number; failed: boolean };

/**
 * Sends Expo push notifications. Tokens reported as DeviceNotRegistered are
 * revoked. `failed` is true when a chunk could not be delivered for a
 * transient reason (network, timeout, 5xx), so the caller can retry later.
 */
export async function sendPush(userIds: string[], app: 'guard' | 'resident', message: Message): Promise<Result> {
  if (!enabled || !userIds.length) return { sent: 0, failed: false };
  const tokens = await signedIn(await DeviceToken.find({ userId: { $in: userIds }, app, revokedAt: { $exists: false } }).select('token sessionId').lean());
  const extra = app === 'guard' ? guardPush : approvalTypes.includes(message.data?.type ?? '') ? approvalPush : {};
  let sent = 0, failed = false;
  for (let index = 0; index < tokens.length; index += 100) {
    const chunk = tokens.slice(index, index + 100);
    try {
      const response = await fetch(EXPO_URL, {
        method: 'POST', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
        body: JSON.stringify(chunk.map(row => ({ to: row.token, title: message.title, body: message.body, data: message.data ?? {}, sound: 'default', priority: 'high', ...extra }))),
      });
      if (response.status >= 500 || response.status === 429) { failed = true; continue; }
      const result = await response.json().catch(() => null) as { data?: { status: string; details?: { error?: string } }[] } | null;
      const stale = (result?.data ?? []).flatMap((ticket, position) => ticket.details?.error === 'DeviceNotRegistered' ? [chunk[position]!.token] : []);
      if (stale.length) await DeviceToken.updateMany({ token: { $in: stale } }, { $set: { revokedAt: new Date() } });
      sent += (result?.data ?? []).filter(ticket => ticket.status === 'ok').length;
    } catch {
      failed = true;
      logger.warn({ provider: 'expo', count: chunk.length }, 'Push delivery failed; queued for retry');
    }
  }
  return { sent, failed };
}

/** Queues a retry for each notification whose push failed. The inbox copy already exists. */
async function queueRetries(notificationIds: Types.ObjectId[]) {
  const now = new Date(Date.now() + RETRY_DELAYS_MS[0]!);
  await Promise.all(notificationIds.map(id => BackgroundJob.updateOne({ idempotencyKey: 'guard-push:' + String(id) }, {
    $setOnInsert: { idempotencyKey: 'guard-push:' + String(id), kind: PUSH_RETRY_KIND, referenceId: id, attempts: 0, nextRunAt: now, status: 'QUEUED' },
  }, { upsert: true }).catch(() => undefined)));
}

/** Fire-and-forget push for freshly written notifications, with retry on transient failure. */
export function pushForNotifications(userIds: string[], app: 'guard' | 'resident', message: Message, notificationIds: Types.ObjectId[]) {
  const work = sendPush(userIds, app, message)
    .then(result => result.failed ? queueRetries(notificationIds) : undefined)
    .catch(() => queueRetries(notificationIds))
    .finally(() => inFlight.delete(work));
  inFlight.add(work);
  return work;
}

/** Background job: retries queued pushes with backoff; gives up after the last delay. */
export async function processPushRetries(batch = 20) {
  let processed = 0;
  for (; processed < batch; processed++) {
    const now = new Date();
    const job = await BackgroundJob.findOneAndUpdate(
      { kind: PUSH_RETRY_KIND, status: 'QUEUED', nextRunAt: { $lte: now }, $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lt: now } }] },
      { $set: { status: 'RUNNING', lockedUntil: new Date(now.getTime() + 60_000) }, $inc: { attempts: 1 } }, { sort: { nextRunAt: 1 }, returnDocument: 'after' },
    ).lean();
    if (!job) break;
    const note = await Notification.findById(job.referenceId).lean();
    const app = note?.data?.app === 'resident' ? 'resident' : 'guard';
    const result = note
      ? await sendPush([String(note.userId)], app, { title: note.title, body: note.message, data: { type: note.type,
        ...(note.data?.resourceType ? { resourceType: note.data.resourceType } : {}), ...(note.data?.resourceId ? { resourceId: note.data.resourceId } : {}) } }).catch(() => ({ sent: 0, failed: true }))
      : { sent: 0, failed: false };
    const delay = RETRY_DELAYS_MS[job.attempts];
    await BackgroundJob.updateOne({ _id: job._id }, result.failed
      ? delay ? { $set: { status: 'QUEUED', nextRunAt: new Date(Date.now() + delay) }, $unset: { lockedUntil: 1 } } : { $set: { status: 'FAILED' }, $unset: { lockedUntil: 1 } }
      : { $set: { status: 'COMPLETE' }, $unset: { lockedUntil: 1 } });
  }
  return processed;
}
