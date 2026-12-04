import type { Types } from 'mongoose';
import { User } from '../auth/models.js';
import { Block, Flat, Society } from '../resident/models.js';

type MembershipRow = {
  _id: Types.ObjectId; userId: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; residentType: string; role: string;
  status: string; requestedAt?: Date | null; approvedAt?: Date | null; moveInDate?: Date | null; moveOutDate?: Date | null;
  decisionReason?: string | null; createdAt?: Date; statusHistory?: { status: string; at: Date; by: Types.ObjectId; reason?: string | null }[] | null;
};
const ids = (values: Types.ObjectId[]) => [...new Set(values.map(String))];
const byId = <T extends { _id: Types.ObjectId }>(rows: T[]) => new Map(rows.map(row => [String(row._id), row]));

export const formatFlat = (blockCode: string, flatNumber: string) =>
  flatNumber.startsWith(blockCode + '-') ? flatNumber : blockCode + '-' + flatNumber;

export function maskMobile(mobile: string) {
  return mobile.slice(0, 3) + '*'.repeat(Math.max(0, mobile.length - 7)) + mobile.slice(-4);
}

/**
 * Describes memberships with their society, block and flat. `people` adds the member's name and mobile number:
 * full numbers for society staff, masked numbers otherwise.
 */
export async function describeMemberships(rows: MembershipRow[], people?: { fullMobile: boolean; history?: boolean }) {
  if (!rows.length) return [];
  const [societies, flats, users] = await Promise.all([
    Society.find({ _id: { $in: ids(rows.map(row => row.societyId)) } }).select('name').lean(),
    Flat.find({ _id: { $in: ids(rows.map(row => row.flatId)) } }).select('blockId flatNumber floorNumber').lean(),
    people ? User.find({ _id: { $in: ids(rows.map(row => row.userId)) } }).select('fullName mobileNumber avatar').lean() : [],
  ]);
  const blocks = await Block.find({ _id: { $in: ids(flats.map(row => row.blockId)) } }).select('blockName blockCode').lean();
  const societyById = byId(societies), flatById = byId(flats), blockById = byId(blocks), userById = byId(users);
  return rows.map(row => {
    const flat = flatById.get(String(row.flatId));
    const block = flat && blockById.get(String(flat.blockId));
    const user = userById.get(String(row.userId));
    return {
      id: String(row._id), status: row.status, residentType: row.residentType, role: row.role,
      society: { id: String(row.societyId), name: societyById.get(String(row.societyId))?.name ?? null },
      block: block ? { id: String(block._id), name: block.blockName, code: block.blockCode } : null,
      flat: flat ? { id: String(flat._id), number: flat.flatNumber, floorNumber: flat.floorNumber,
        formattedNumber: block ? formatFlat(block.blockCode, flat.flatNumber) : flat.flatNumber } : null,
      requestedAt: (row.requestedAt ?? row.createdAt ?? null)?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null, moveOutDate: row.moveOutDate?.toISOString() ?? null,
      decisionReason: row.decisionReason ?? null,
      ...(people ? { resident: user ? { id: String(user._id), fullName: user.fullName ?? null, avatar: user.avatar ?? null,
        mobileNumber: people.fullMobile ? user.mobileNumber : maskMobile(user.mobileNumber) } : null } : {}),
      ...(people?.history ? { history: (row.statusHistory ?? []).map(item => ({ status: item.status, at: item.at.toISOString(), by: String(item.by), reason: item.reason ?? null })) } : {}),
    };
  });
}
