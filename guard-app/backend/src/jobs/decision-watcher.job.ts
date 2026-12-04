import { Types } from 'mongoose';
import type { Env } from '../config/env';
import { NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { SecurityGuard, Visitor, type VisitorDoc } from '../models/shared';
import { notify } from '../services/notification.service';
import { views } from '../services/visitor.service';
import { publish, rooms } from '../sockets/publisher';

/**
 * Residents approve or reject through the Resident API, which updates the
 * shared visitor record. This job claims each new decision exactly once
 * (atomic claim, safe across instances), extends the check-in window from the
 * decision time and pushes the update to the gate in real time.
 */
export async function processResidentDecisions(env: Env, batch = 50) {
  const now = new Date();
  let processed = 0;
  for (; processed < batch; processed++) {
    const claimed = await Visitor.findOneAndUpdate(
      { status: { $in: ['APPROVED', 'REJECTED'] }, decidedAt: { $gt: new Date(now.getTime() - 86_400_000) }, gateId: { $type: 'objectId' },
        guardDecisionNotifiedAt: { $exists: false } },
      { $set: { guardDecisionNotifiedAt: now } }, { sort: { decidedAt: 1 }, returnDocument: 'after' },
    ).lean<VisitorDoc & { _id: Types.ObjectId }>();
    if (!claimed) break;
    let row = claimed;
    if (row.status === 'APPROVED' && row.decidedAt) {
      // Give the gate a full check-in window from the moment the resident approved.
      const window = new Date(row.decidedAt.getTime() + env.APPROVAL_EXPIRY_MINUTES * 60_000);
      if (!row.approvalExpiresAt || row.approvalExpiresAt < window) {
        row = (await Visitor.findOneAndUpdate({ _id: row._id, status: 'APPROVED' }, { $set: { approvalExpiresAt: window } }, { returnDocument: 'after' })
          .lean<VisitorDoc & { _id: Types.ObjectId }>()) ?? row;
      }
    }
    const [visitor] = await views([row]);
    const societyId = String(row.societyId), gateId = String(row.gateId);
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.visitorApprovalUpdated, { visitor });
    publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId, gateId });
    const recipient = row.createdBy ? String(row.createdBy)
      : row.guardId ? String((await SecurityGuard.findById(row.guardId).select('userId').lean())?.userId ?? '') : '';
    if (recipient) {
      const approved = row.status === 'APPROVED';
      await notify({ userIds: [recipient], societyId, app: 'guard', type: approved ? NOTIFICATION_TYPES.visitorApproved : NOTIFICATION_TYPES.visitorRejected,
        title: approved ? 'Visitor approved' : 'Visitor rejected',
        message: `${row.fullName ?? 'Visitor'} for ${visitor?.flat.label ?? 'the flat'} was ${approved ? 'approved' : 'rejected'} by the resident.`,
        resourceType: 'visitor', resourceId: String(row._id) });
    }
  }
  return processed;
}
