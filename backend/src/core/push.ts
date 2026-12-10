import { model, Schema, Types } from 'mongoose';
import { Session, User } from '../auth/models.js';
import { DeviceToken } from '../push-devices.js';
import { rulesOf } from '../society-settings/rules.js';

/*
 * Expo push for notifications written by this API (core/events.ts notify). The Guard API pushes its own notifications;
 * both read the shared `devicetokens` collection. A transient failure is queued as a `guard.push.retry` job in the shared
 * `backgroundjobs` collection, which the Guard API's worker already retries for both apps (it re-reads the notification).
 */
const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const RETRY_KIND = 'guard.push.retry';
const FIRST_RETRY_MS = 30_000;
let accessToken: string | undefined;
/** Off until an API switches it on from its configuration (never in tests). */
let enabled = false;
const inFlight = new Set<Promise<unknown>>();

/** Same schema as guard-app/backend BackgroundJob; only queued retries are written here. */
const BackgroundJob = model('PushRetryJob', new Schema({
  societyId: { type: Schema.Types.ObjectId, ref: 'Society' }, kind: { type: String, required: true }, referenceId: { type: Schema.Types.ObjectId, required: true },
  idempotencyKey: { type: String, required: true }, attempts: { type: Number, required: true }, nextRunAt: { type: Date, required: true },
  lockedUntil: Date, status: { type: String, enum: ['QUEUED', 'RUNNING', 'COMPLETE', 'FAILED'], required: true },
}, { collection: 'backgroundjobs', timestamps: true }));

export function configurePush(options: { accessToken?: string; enabled?: boolean }) {
  accessToken = options.accessToken || undefined;
  if (options.enabled !== undefined) enabled = options.enabled;
}
/** Waits for fire-and-forget pushes (tests and graceful shutdown). */
export async function flushPushes() { await Promise.allSettled([...inFlight]); }

/** Only phones whose session is still signed in, of an active account, receive anything. */
async function liveTokens(userIds: string[], app: 'guard' | 'resident') {
  const tokens = await DeviceToken.find({ userId: { $in: userIds }, app, revokedAt: { $exists: false } }).select('token sessionId').lean();
  const ids = tokens.flatMap(row => row.sessionId ? [row.sessionId] : []);
  if (!ids.length) return tokens;
  const sessions = await Session.find({ _id: { $in: ids }, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).select('userId authVersion').lean();
  const users = await User.find({ _id: { $in: sessions.map(row => row.userId) }, status: 'active' }).select('authVersion').lean();
  const live = new Set(sessions.filter(row => users.some(user => user._id.equals(row.userId) && (user.authVersion ?? 0) === row.authVersion)).map(row => String(row._id)));
  return tokens.filter(row => !row.sessionId || live.has(String(row.sessionId)));
}

type Message = { title: string; body: string; data: Record<string, string> };

/** Returns true when a chunk failed for a transient reason (network, timeout, 5xx, 429). */
async function send(userIds: string[], app: 'guard' | 'resident', message: Message) {
  const tokens = await liveTokens(userIds, app);
  let failed = false;
  for (let index = 0; index < tokens.length; index += 100) {
    const chunk = tokens.slice(index, index + 100);
    try {
      const response = await fetch(EXPO_URL, { method: 'POST', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(accessToken && { Authorization: 'Bearer ' + accessToken }) },
        body: JSON.stringify(chunk.map(row => ({ to: row.token, title: message.title, body: message.body, data: message.data, sound: 'default', priority: 'high',
          ...(app === 'guard' && { channelId: 'gate-alerts' }) }))) });
      if (response.status >= 500 || response.status === 429) { failed = true; continue; }
      const result = await response.json().catch(() => null) as { data?: { details?: { error?: string } }[] } | null;
      const stale = (result?.data ?? []).flatMap((ticket, position) => ticket.details?.error === 'DeviceNotRegistered' ? [chunk[position]!.token] : []);
      if (stale.length) await DeviceToken.updateMany({ token: { $in: stale } }, { $set: { revokedAt: new Date() } });
    } catch { failed = true; }
  }
  return failed;
}

const queueRetries = (societyId: string, ids: Types.ObjectId[]) => Promise.all(ids.map(id => BackgroundJob.updateOne({ idempotencyKey: 'guard-push:' + String(id) }, {
  $setOnInsert: { idempotencyKey: 'guard-push:' + String(id), kind: RETRY_KIND, referenceId: id, societyId, attempts: 0, nextRunAt: new Date(Date.now() + FIRST_RETRY_MS), status: 'QUEUED' },
}, { upsert: true }).catch(() => undefined)));

/**
 * Fire-and-forget push for freshly written notifications. A society that switched push off gets none for its residents;
 * guards are always alerted.
 */
export function pushNotifications(rows: { _id: Types.ObjectId; userId: unknown }[], societyId: string, app: 'guard' | 'resident', message: Message) {
  if (!enabled || !rows.length) return;
  const work = (async () => {
    if (app === 'resident' && !(await rulesOf(societyId)).notifications.push) return;
    const failed = await send([...new Set(rows.map(row => String(row.userId)))], app, message).catch(() => true);
    if (failed) await queueRetries(societyId, rows.map(row => row._id));
  })().catch(() => undefined).finally(() => inFlight.delete(work));
  inFlight.add(work);
}
