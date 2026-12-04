import { NOTIFICATION_TYPES } from '../constants';
import { BackgroundJob, Gate, GuardAttendance, GuardShift, SecurityGuard } from '../models/shared';
import { notify } from '../services/notification.service';

/** Sends one reminder per shift starting within the next 15 minutes (deduplicated via backgroundjobs). */
export async function sendShiftReminders(leadMinutes = 15) {
  const now = new Date();
  const shifts = await GuardShift.find({ status: 'SCHEDULED', startsAt: { $gt: now, $lte: new Date(now.getTime() + leadMinutes * 60_000) } }).limit(200).lean();
  let sent = 0;
  for (const shift of shifts) {
    if (await GuardAttendance.exists({ shiftId: shift._id })) continue;
    const key = 'guard-shift-reminder:' + String(shift._id);
    const claimed = await BackgroundJob.updateOne({ idempotencyKey: key }, { $setOnInsert: { idempotencyKey: key, kind: 'guard.shift-reminder',
      referenceId: shift._id, societyId: shift.societyId, attempts: 1, nextRunAt: now, status: 'COMPLETE' } }, { upsert: true });
    if (!claimed.upsertedCount) continue;
    const [guard, gate] = await Promise.all([
      SecurityGuard.findOne({ _id: shift.guardId, societyId: shift.societyId, status: 'ACTIVE' }).select('userId').lean(),
      Gate.findById(shift.gateId).select('name').lean(),
    ]);
    if (!guard) continue;
    await notify({ userIds: [guard.userId], societyId: String(shift.societyId), app: 'guard', type: NOTIFICATION_TYPES.shiftReminder,
      title: 'Shift starting soon', message: `Your shift at ${gate?.name ?? 'the gate'} starts at ${shift.startsAt.toISOString()}.`,
      resourceType: 'shift', resourceId: String(shift._id) });
    sent++;
  }
  return sent;
}
