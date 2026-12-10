import { Schema, model } from 'mongoose';
import { z } from 'zod';
import { conflict, define, isDuplicate, notFound, type Limiter } from '../core/routes.js';
import { audit } from '../platform/models.js';
import { SocietyMembership } from '../resident/models.js';

/*
 * Account deletion REQUEST (app-store requirement: a user can ask for deletion from inside the app).
 * This records the request and audits it in every society the user belongs to. It never deletes or anonymises
 * anything: how and when an account is erased (retention of gate, billing and audit records) is a policy the
 * owner has not decided yet, so a request stays PENDING until the office processes it by hand.
 */
const tag = 'Profile';
const statuses = ['PENDING', 'CANCELLED', 'COMPLETED', 'REJECTED'] as const;

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  status: { type: String, enum: statuses, required: true, default: 'PENDING' },
  reason: { type: String, maxlength: 500 },
  societyIds: { type: [Schema.Types.ObjectId], default: [] },
  requestedAt: { type: Date, required: true },
  cancelledAt: Date,
}, { timestamps: true, strict: 'throw', collection: 'accountdeletionrequests' });
// At most one open request per user.
schema.index({ userId: 1 }, { unique: true, partialFilterExpression: { status: 'PENDING' } });
schema.index({ userId: 1, requestedAt: -1 });

type Row = { _id: unknown; status: typeof statuses[number]; reason?: string | null; requestedAt: Date; cancelledAt?: Date | null };
export const AccountDeletionRequest = model('AccountDeletionRequest', schema);

const view = (row: Row | null) => row ? { id: String(row._id), status: row.status, reason: row.reason ?? null, requestedAt: row.requestedAt.toISOString(),
  cancelledAt: row.cancelledAt?.toISOString() ?? null, canCancel: row.status === 'PENDING' } : null;
const latest = (userId: string) => AccountDeletionRequest.findOne({ userId }).sort({ requestedAt: -1 }).lean<Row>();

export function accountDeletionRoutes(limit: Limiter) {
  const path = '/profile/deletion-request';
  return [
    define({ method: 'get', path, tag, summary: 'Your latest account deletion request, or null', run: async ({ identity }) => ({ request: view(await latest(identity.claims.sub)) }) }),

    define({ method: 'post', path, tag, status: 201, message: 'Deletion request sent',
      summary: 'Ask for your account to be deleted. Recorded and audited; the office processes it. Nothing is deleted automatically. 3 per day',
      body: z.strictObject({ confirm: z.literal('DELETE'), reason: z.string().trim().max(500).regex(/^[^\p{Cc}<>]*$/u).optional() }),
      run: async ({ identity, body }) => {
        const userId = identity.claims.sub;
        if ((await latest(userId))?.status === 'PENDING') throw conflict('DELETION_ALREADY_REQUESTED', 'You have already asked for your account to be deleted');
        await limit('account-deletion', userId, 3, 86_400);
        const memberships = await SocietyMembership.find({ userId, status: { $in: ['APPROVED', 'PENDING'] } }).select('societyId').lean();
        const societyIds = [...new Set(memberships.map(row => String(row.societyId)))];
        let row;
        try { row = await AccountDeletionRequest.create({ userId, reason: body.reason || undefined, societyIds, requestedAt: new Date() }); }
        catch (error) { if (isDuplicate(error)) throw conflict('DELETION_ALREADY_REQUESTED', 'You have already asked for your account to be deleted'); throw error; }
        const resourceId = String(row._id);
        await Promise.all((societyIds.length ? societyIds : [null]).map(societyId =>
          audit({ societyId, actorId: userId, action: 'account.deletion_requested', resourceType: 'AccountDeletionRequest', resourceId })));
        return { request: view(row.toObject() as Row) };
      } }),

    define({ method: 'post', path: path + '/cancel', tag, summary: 'Withdraw your pending account deletion request', run: async ({ identity }) => {
      const userId = identity.claims.sub;
      const row = await AccountDeletionRequest.findOneAndUpdate({ userId, status: 'PENDING' }, { $set: { status: 'CANCELLED', cancelledAt: new Date() } }, { returnDocument: 'after' }).lean<Row & { societyIds?: unknown[] }>();
      if (!row) throw notFound('Pending deletion request');
      const societyIds = (row.societyIds ?? []).map(String);
      await Promise.all((societyIds.length ? societyIds : [null]).map(societyId =>
        audit({ societyId, actorId: userId, action: 'account.deletion_cancelled', resourceType: 'AccountDeletionRequest', resourceId: String(row._id) })));
      return { request: view(row) };
    } }),
  ];
}
