import { NOTIFICATION_TYPES } from '../constants';
import { Visitor, VisitorInvitation } from '../models/shared';
import { notify } from '../services/notification.service';
import { filter as q } from '../utils/query';

/** Tells the inviting resident once that an unused invitation is about to expire. Each invitation is claimed atomically. */
export async function notifyExpiringInvitations(leadMinutes: number, batch = 100) {
  let sent = 0;
  if (!leadMinutes) return sent;
  for (; sent < batch; sent++) {
    const now = new Date(), lead = leadMinutes * 60_000;
    const row = await VisitorInvitation.findOneAndUpdate(q({ status: 'PENDING', expiresAt: { $gt: now, $lte: new Date(now.getTime() + lead) }, expiryNotifiedAt: { $exists: false },
      // An invitation made only moments ago for a short visit needs no reminder.
      createdAt: { $lt: new Date(now.getTime() - lead) } }), { $set: { expiryNotifiedAt: now } }, { sort: { expiresAt: 1 } }).lean();
    if (!row) break;
    await notify({ userIds: [row.invitedBy], societyId: String(row.societyId), app: 'resident', type: NOTIFICATION_TYPES.invitationExpiring, title: 'Invitation about to expire',
      message: `${row.guestName ?? 'Your guest'} has not arrived yet and the invitation expires soon.`, resourceType: 'VisitorInvitation', resourceId: String(row._id) });
  }
  return sent;
}

/** Retention: removes personal details from finished visits. The visit itself (times, gate, flat) stays for reports. */
export async function anonymizeOldVisits(days: number) {
  if (!days) return 0;
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const personal = { mobileNumber: 1, vehicleNumber: 1, notes: 1, checkInNote: 1, checkOutNote: 1, preCheckoutNote: 1 } as const;
  const visits = await Visitor.updateMany(q({ status: { $in: ['CHECKED_OUT', 'REJECTED', 'CANCELLED'] }, updatedAt: { $lt: cutoff }, $or: Object.keys(personal).map(key => ({ [key]: { $exists: true } })) }),
    { $unset: personal }, { timestamps: false });
  await VisitorInvitation.updateMany(q({ expiresAt: { $lt: cutoff }, guestMobile: { $exists: true } }), { $unset: { guestMobile: 1, vehicleNumber: 1, instructions: 1 } }, { timestamps: false });
  return visits.modifiedCount;
}
