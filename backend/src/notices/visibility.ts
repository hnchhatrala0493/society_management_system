import { Types } from 'mongoose';

/*
 * Which notices may be shown. Everything that reads the notices collection for display uses one of these filters, so
 * drafts, scheduled, unpublished, archived and expired notices never leak. Older notices have no status or audience and
 * count as published to everybody (or to their block). Ids are ObjectIds, so the filters also work in aggregations.
 */
type Filter = Record<string, unknown>;
export type Reader = { societyId: string; blockId: string; residentType: string };

export const publishedStatus = { $in: [null, 'PUBLISHED'] };
export function liveNotices(societyId: string, now = new Date()) {
  return { societyId: new Types.ObjectId(societyId), status: publishedStatus, publishedAt: { $lte: now }, $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }] as Filter[] } as Filter & { $and: Filter[] };
}
export function noticesFor(reader: Reader, now = new Date()): Filter {
  const live = liveNotices(reader.societyId, now);
  const block = new Types.ObjectId(reader.blockId);
  const audience: Filter[] = [
    { targetAudience: { $in: [null, 'ALL_RESIDENTS'] }, $or: [{ blockId: null }, { blockId: block }] },
    { targetAudience: 'SELECTED_BLOCKS', targetBlockIds: block },
  ];
  if (reader.residentType === 'OWNER') audience.push({ targetAudience: 'OWNERS_ONLY' });
  if (reader.residentType === 'TENANT') audience.push({ targetAudience: 'TENANTS_ONLY' });
  return { ...live, $and: [...live.$and, { $or: audience }] };
}
