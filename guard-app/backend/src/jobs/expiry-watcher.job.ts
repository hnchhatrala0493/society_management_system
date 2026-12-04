import type { Types } from 'mongoose';
import { NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { Visitor, type VisitorDoc } from '../models/shared';
import { notify } from '../services/notification.service';
import { views } from '../services/visitor.service';
import { publish, rooms } from '../sockets/publisher';

/**
 * Announces approval requests that expired without a resident decision. The
 * stored status stays PENDING (the Resident API derives EXPIRED the same way);
 * this job only claims each expiry once, then tells the gate and the guard.
 * Nothing is ever auto-approved.
 */
export async function processExpiredRequests(batch = 50) {
  const now = new Date();
  let processed = 0;
  for (; processed < batch; processed++) {
    const claimed = await Visitor.findOne({
      status: 'PENDING', approvalExpiresAt: { $lte: now, $gt: new Date(now.getTime() - 86_400_000) }, approvalRequestCount: { $gt: 0 }, gateId: { $type: 'objectId' },
    }).where({ $or: [{ expiryNotifiedAt: { $exists: false } }, { $expr: { $lt: ['$expiryNotifiedAt', '$approvalRequestedAt'] } }] })
      .sort({ approvalExpiresAt: 1 }).select('_id approvalRequestedAt').lean();
    if (!claimed) break;
    const row = await Visitor.findOneAndUpdate({ _id: claimed._id, status: 'PENDING', approvalExpiresAt: { $lte: now },
      $or: [{ expiryNotifiedAt: { $exists: false } }, { expiryNotifiedAt: { $lt: claimed.approvalRequestedAt ?? now } }] },
    { $set: { expiryNotifiedAt: now } }, { returnDocument: 'after' }).lean<VisitorDoc & { _id: Types.ObjectId }>();
    if (!row) continue;
    const [visitor] = await views([row]);
    const societyId = String(row.societyId), gateId = String(row.gateId);
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.visitorExpired, { visitor });
    publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId, gateId });
    if (row.createdBy) {
      await notify({ userIds: [row.createdBy], societyId, app: 'guard', type: NOTIFICATION_TYPES.visitorExpired, title: 'Approval request expired',
        message: `No resident responded for ${row.fullName ?? 'the visitor'} (${visitor?.flat.label ?? 'flat'}). Resend the request or escalate; do not admit without approval.`,
        resourceType: 'visitor', resourceId: String(row._id) });
    }
  }
  return processed;
}
