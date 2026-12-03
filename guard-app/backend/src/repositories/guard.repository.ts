import { Types } from 'mongoose';
import { Gate, GuardShift, SecurityGuard, Society, SocietySettings, User } from '../models/shared';

export type GuardRecord = { _id: Types.ObjectId; societyId: Types.ObjectId; userId: Types.ObjectId; status: string;
  agencyName?: string | null; supervisorUserId?: Types.ObjectId | null; employeeCode?: string | null; photo?: string | null };
export type SocietyRecord = { _id: Types.ObjectId; name: string; status: string; timezone?: string | null; moduleConfig?: Record<string, unknown> | null };

export const guardRepository = {
  findActiveUserByMobile: (mobileNumber: string) => User.findOne({ mobileNumber, status: 'active' }).lean(),

  /** Active guard records whose society is also active. */
  async activeGuardRecords(userId: string | Types.ObjectId) {
    const guards = await SecurityGuard.find({ userId, status: 'ACTIVE' }).lean<GuardRecord[]>();
    if (!guards.length) return { guards: [], societies: [] as SocietyRecord[] };
    const societies = await Society.find({ _id: { $in: guards.map(row => row.societyId) }, status: 'ACTIVE' })
      .select('name status timezone moduleConfig').lean<SocietyRecord[]>();
    const active = new Set(societies.map(row => String(row._id)));
    return { guards: guards.filter(row => active.has(String(row.societyId))), societies };
  },

  shiftsFor(guards: GuardRecord[], filter: Record<string, unknown>, limit = 100) {
    if (!guards.length) return Promise.resolve([]);
    return GuardShift.find({ $or: guards.map(row => ({ guardId: row._id, societyId: row.societyId })), ...filter })
      .sort({ startsAt: 1 }).limit(limit).lean();
  },

  gates: (pairs: { _id: Types.ObjectId; societyId: Types.ObjectId }[]) => pairs.length
    ? Gate.find({ $or: pairs.map(row => ({ _id: row._id, societyId: row.societyId })), status: 'ACTIVE' }).lean()
    : Promise.resolve([]),

  settings: (societyId: string) => SocietySettings.findOne({ societyId }).lean(),
};
