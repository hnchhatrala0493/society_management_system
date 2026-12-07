import { Types, type PipelineStage } from 'mongoose';
import { User } from '../../../backend/src/auth/models';
import { Block, Delivery, Flat, MaintenanceRequest, Notice, Notification, SocietyMembership, Visitor } from '../../../backend/src/resident/models';
import type { Permission, requireSociety } from './access';
import { liveNotices, publishedStatus } from '../../../backend/src/notices/visibility';
import { AmenityBooking, CommunityEvent, SecurityGuard, Vehicle } from './dashboard.models';

export type Context = Awaited<ReturnType<typeof requireSociety>>;
export type Range = { from: string; to: string };
const oneDay = 86400000;
const activeMaintenance = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED'];
const oid = (id: string) => new Types.ObjectId(id);
const enabled = (context: Context, permission: Permission) => context.permissions.includes(permission);
const when = <T>(context: Context, permission: Permission, load: () => Promise<T>) => enabled(context, permission) ? load() : Promise.resolve(null);
export const shiftDay = (date: string, amount: number) => new Date(Date.parse(date) + amount * oneDay).toISOString().slice(0, 10);

export function localDay(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find(value => value.type === type)?.value;
  return part('year') + '-' + part('month') + '-' + part('day');
}

function todayRange(timezone: string) {
  const to = localDay(timezone);
  return { from: to, to };
}
export function defaultRange(timezone: string) {
  const { to } = todayRange(timezone);
  return { from: shiftDay(to, -6), to };
}

function localRange(context: Context, range: Range, field: 'createdAt' | 'checkedInAt' | 'startsAt' | 'approvedAt' = 'createdAt'): PipelineStage[] {
  const start = { $dateFromString: { dateString: range.from, timezone: context.timezone } };
  const end = { $dateFromString: { dateString: shiftDay(range.to, 1), timezone: context.timezone } };
  return [
    { $match: { societyId: oid(context.id), [field]: { $gte: new Date(shiftDay(range.from, -1)), $lt: new Date(shiftDay(range.to, 2)) } } },
    { $match: { $expr: { $and: [{ $gte: ['$' + field, start] }, { $lt: ['$' + field, end] }] } } },
  ];
}
type VisitorDay = { date: string; total: number; approved: number; checkedIn: number; rejected: number };
export async function visitorActivity(context: Context, range: Range, actualCheckIns = false) {
  const days = await Visitor.aggregate<VisitorDay>([
    ...localRange(context, range),
    { $group: {
      _id: { $dateToString: { date: '$createdAt', timezone: context.timezone, format: '%Y-%m-%d' } },
      total: { $sum: 1 },
      approved: { $sum: { $cond: [{ $eq: ['$status', 'APPROVED'] }, 1, 0] } },
      checkedIn: { $sum: { $cond: [{ $in: ['$status', ['CHECKED_IN', 'CHECKED_OUT']] }, 1, 0] } },
      rejected: { $sum: { $cond: [{ $eq: ['$status', 'REJECTED'] }, 1, 0] } },
    } },
    { $project: { _id: 0, date: '$_id', total: 1, approved: 1, checkedIn: 1, rejected: 1 } },
  ]);
  const byDate = new Map(days.map(value => [value.date, value]));
  const visits = actualCheckIns ? await countsByDay(Visitor, context, range, 'checkedInAt') : undefined;
  const items: VisitorDay[] = [];
  for (let date = range.from; date <= range.to; date = shiftDay(date, 1)) {
    const row = byDate.get(date) ?? { date, total: 0, approved: 0, checkedIn: 0, rejected: 0 };
    items.push(visits ? { ...row, checkedIn: visits.get(date) ?? 0 } : row);
  }
  return { ...range, items };
}

export async function summary(context: Context, reportRange?: Range) {
  const societyId = context.id;
  const now = new Date();
  const { to } = todayRange(context.timezone);
  const yesterday = shiftDay(to, -1);
  const [residentRows, activity, pendingDeliveries, activeMaintenanceRequests, amenityBookings, registeredVehicles] = await Promise.all([
    when(context, 'residents:read', () => SocietyMembership.aggregate<{ count: number }>([
      { $match: { societyId: oid(societyId), status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: now } }] } },
      { $group: { _id: '$userId' } },
      { $lookup: { from: User.collection.name, localField: '_id', foreignField: '_id', pipeline: [{ $match: { status: 'active' } }, { $project: { _id: 1 } }], as: 'account' } },
      { $match: { 'account.0': { $exists: true } } }, { $count: 'count' },
    ])),
    when(context, 'visitors:read', () => visitorActivity(context, { from: yesterday, to }, !!reportRange)),
    when(context, 'deliveries:read', () => Delivery.countDocuments({ societyId, status: 'PENDING' }).exec()),
    when(context, 'maintenance:read', () => MaintenanceRequest.countDocuments({ societyId, status: { $in: activeMaintenance } }).exec()),
    when(context, 'amenities:read', () => reportRange ? countBookings(context, reportRange) :
      AmenityBooking.countDocuments({ societyId, status: { $in: ['PENDING', 'APPROVED'] }, startsAt: { $gte: now } }).exec()),
    when(context, 'parking:read', () => Vehicle.countDocuments({ societyId, status: 'ACTIVE', approvalStatus: { $in: [null, 'APPROVED'] } } as never).exec()),
  ]);
  return { totalResidents: residentRows ? residentRows[0]?.count ?? 0 : null,
    visitorsToday: (reportRange ? activity?.items[1]?.checkedIn : activity?.items[1]?.total) ?? null,
    visitorsYesterday: (reportRange ? activity?.items[0]?.checkedIn : activity?.items[0]?.total) ?? null,
    pendingDeliveries, activeMaintenanceRequests, amenityBookings, registeredVehicles };
}

type Activity = { id: string; status: string; createdAt: Date; flatNumber: string | null;
  title: string | null; category: string | null; priority: string | null; purpose: string | null; checkedInAt: Date | null };

function flatLookup(societyId: Types.ObjectId): PipelineStage.Lookup {
  return { $lookup: {
    from: Flat.collection.name, localField: 'flatId', foreignField: '_id', pipeline: [
      { $match: { societyId } },
      { $lookup: { from: Block.collection.name, localField: 'blockId', foreignField: '_id',
        pipeline: [{ $match: { societyId } }, { $project: { blockCode: 1 } }], as: 'block' } },
      { $project: { flatNumber: 1, blockCode: { $first: '$block.blockCode' } } },
    ], as: 'unit',
  } };
}
async function activityRows(context: Context, dataset: 'visitors' | 'deliveries' | 'maintenance', checkIns = false) {
  const models = { visitors: Visitor, deliveries: Delivery, maintenance: MaintenanceRequest };
  const titleFields = { visitors: '$fullName', deliveries: '$carrier', maintenance: '$title' };
  const pipeline: PipelineStage[] = dataset === 'visitors' ? localRange(context, todayRange(context.timezone), checkIns ? 'checkedInAt' : 'createdAt')
    : [{ $match: { societyId: oid(context.id), status: dataset === 'deliveries' ? 'PENDING' : { $in: activeMaintenance } } }];
  const rows = await models[dataset].aggregate<Activity & { blockCode?: string }>([
    ...pipeline,
    { $sort: { [checkIns ? 'checkedInAt' : 'createdAt']: -1, _id: -1 } }, { $limit: 8 }, flatLookup(oid(context.id)),
    { $project: { _id: 0, id: { $toString: '$_id' }, createdAt: 1, status: 1,
      title: { $ifNull: [titleFields[dataset], null] }, category: { $ifNull: ['$category', null] },
      priority: { $ifNull: ['$priority', null] }, purpose: { $ifNull: ['$purpose', null] },
      checkedInAt: { $ifNull: ['$checkedInAt', null] }, flatNumber: { $ifNull: [{ $first: '$unit.flatNumber' }, null] },
      blockCode: { $first: '$unit.blockCode' },
    } },
  ]);
  return rows.map(({ blockCode, ...row }) => ({ ...row,
    flatNumber: row.flatNumber && blockCode && !row.flatNumber.startsWith(blockCode + '-') ? blockCode + '-' + row.flatNumber : row.flatNumber }));
}
export const recentVisitors = (context: Context) => activityRows(context, 'visitors');
export const recentDeliveries = (context: Context) => activityRows(context, 'deliveries');
export const maintenance = (context: Context) => activityRows(context, 'maintenance');

export async function maintenanceSummary(context: Context) {
  const groups = await MaintenanceRequest.aggregate<{ status: string; count: number }>([
    { $match: { societyId: oid(context.id) } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
    { $project: { _id: 0, status: '$_id', count: 1 } }, { $sort: { status: 1 } },
  ]);
  return { statuses: groups };
}

export async function recentNotices(context: Context) {
  const rows = await Notice.find(liveNotices(context.id))
    .sort({ publishedAt: -1, _id: -1 }).limit(8).select('title category publishedAt').lean();
  return rows.map(row => ({ id: row._id.toString(), title: row.title ?? null, category: row.category ?? null, publishedAt: row.publishedAt, status: 'PUBLISHED' }));
}

export async function upcomingEvents(context: Context) {
  const rows = await CommunityEvent.find({ societyId: context.id, status: 'PUBLISHED', startsAt: { $gte: new Date() } })
    .sort({ startsAt: 1, _id: 1 }).limit(8).select('title venue startsAt image').lean();
  return rows.map(row => ({ id: row._id.toString(), title: row.title, startsAt: row.startsAt, venue: row.venue ?? null, image: row.image ?? null }));
}

export function pendingApprovals(context: Context) {
  return SocietyMembership.aggregate<{ id: string; fullName: string | null; flatNumber: string | null; residentType: string; createdAt: Date }>([
    { $match: { societyId: oid(context.id), status: 'PENDING' } },
    { $sort: { createdAt: -1, _id: -1 } }, { $limit: 8 }, flatLookup(oid(context.id)),
    { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id',
      pipeline: [{ $project: { fullName: 1 } }], as: 'account' } },
    { $project: { _id: 0, id: { $toString: '$_id' }, residentType: 1, createdAt: 1,
      fullName: { $ifNull: [{ $first: '$account.fullName' }, null] }, flatNumber: { $ifNull: [{ $first: '$unit.flatNumber' }, null] },
    } },
  ]);
}

export async function occupancy(context: Context) {
  const societyId = oid(context.id);
  const rows = await Flat.aggregate<{ total: number; occupied: number }>([
    { $match: { societyId, status: 'ACTIVE' } },
    { $lookup: { from: SocietyMembership.collection.name, localField: '_id', foreignField: 'flatId',
      pipeline: [{ $match: { societyId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] } },
        { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id', pipeline: [{ $match: { status: 'active' } }, { $project: { _id: 1 } }], as: 'user' } },
        { $match: { 'user.0': { $exists: true } } }, { $limit: 1 }, { $project: { _id: 1 } }], as: 'occupants' } },
    { $group: { _id: null, total: { $sum: 1 }, occupied: { $sum: { $cond: [{ $gt: [{ $size: '$occupants' }, 0] }, 1, 0] } } } },
    { $project: { _id: 0, total: 1, occupied: 1 } },
  ]);
  const { total = 0, occupied = 0 } = rows[0] ?? {};
  return { total, occupied, vacant: total - occupied };
}

export function unreadCount(context: Context, userId: string) {
  return Notification.countDocuments({ societyId: context.id, userId, isRead: false }).exec();
}
export async function notifications(context: Context, userId: string) {
  const rows = await Notification.find({ societyId: context.id, userId }).select('title message type isRead createdAt').sort({ createdAt: -1, _id: -1 }).limit(20).lean();
  return rows.map(row => ({ id: row._id.toString(), title: row.title, message: row.message, type: row.type, isRead: row.isRead, createdAt: row.createdAt }));
}
export async function markRead(context: Context, userId: string, id?: string) {
  await Notification.updateMany({ societyId: context.id, userId, isRead: false, ...(id ? { _id: id } : {}) },
    { $set: { isRead: true, readAt: new Date() } });
}

export async function recentActivity(context: Context) {
  const [visitors, deliveries, requests, notices] = await Promise.all([
    when(context, 'visitors:read', () => recentVisitors(context)),
    when(context, 'deliveries:read', () => recentDeliveries(context)),
    when(context, 'maintenance:read', () => maintenance(context)),
    when(context, 'notices:read', () => recentNotices(context)),
  ]);
  return activityPreview(visitors, deliveries, requests, notices);
}

function activityPreview(visitors: Awaited<ReturnType<typeof recentVisitors>> | null,
  deliveries: Awaited<ReturnType<typeof recentDeliveries>> | null, requests: Awaited<ReturnType<typeof maintenance>> | null,
  notices: Awaited<ReturnType<typeof recentNotices>> | null) {
  return [
    ...(visitors ?? []).map(row => ({ ...row, type: 'VISITOR' })),
    ...(deliveries ?? []).map(row => ({ ...row, type: 'DELIVERY' })),
    ...(requests ?? []).map(row => ({ ...row, type: 'MAINTENANCE' })),
    ...(notices ?? []).map(row => ({ ...row, createdAt: row.publishedAt, type: 'NOTICE' })),
  ].sort((a, b) => +b.createdAt - +a.createdAt).slice(0, 10)
    .map(({ id, type, title, status, createdAt }) => ({ id, type, title, status, createdAt }));
}

export async function dashboard(context: Context, userId: string, range = defaultRange(context.timezone), report = false) {
  const [metrics, visitors, flats, notices, recent, deliveries, requests, events, pending, unreadNotifications] = await Promise.all([
    summary(context, report ? range : undefined),
    when(context, 'visitors:read', () => visitorActivity(context, range, report)),
    when(context, 'residents:read', () => occupancy(context)),
    when(context, 'notices:read', () => recentNotices(context)),
    when(context, 'visitors:read', () => activityRows(context, 'visitors', report)),
    when(context, 'deliveries:read', () => recentDeliveries(context)),
    when(context, 'maintenance:read', () => maintenance(context)),
    when(context, 'events:read', () => upcomingEvents(context)),
    when(context, 'residents:read', () => pendingApprovals(context)),
    unreadCount(context, userId),
  ]);
  return { metrics, visitors, occupancy: flats, notices, recentVisitors: recent, deliveries, maintenance: requests, events, approvals: pending, unreadNotifications };
}

async function countsByDay(
  model: Pick<typeof Visitor, 'aggregate'>, context: Context, range: Range,
  field: 'createdAt' | 'checkedInAt' | 'approvedAt', match: Record<string, unknown> = {},
) {
  const rows = await model.aggregate<{ _id: string; count: number }>([
    ...localRange(context, range, field), { $match: match },
    { $group: { _id: { $dateToString: { date: '$' + field, timezone: context.timezone, format: '%Y-%m-%d' } }, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map(row => [row._id, row.count]));
}

async function countBookings(context: Context, range: Range) {
  const rows = await AmenityBooking.aggregate<{ count: number }>([
    ...localRange(context, range, 'startsAt'), { $match: { status: { $in: ['PENDING', 'APPROVED'] } } }, { $count: 'count' },
  ]);
  return rows[0]?.count ?? 0;
}

export async function periodTrend(context: Context, range: Range, kind: 'residents' | 'deliveries') {
  const length = Math.round((Date.parse(range.to) - Date.parse(range.from)) / oneDay) + 1;
  const prior = { from: shiftDay(range.from, -length), to: shiftDay(range.from, -1) };
  const read = (window: Range) => kind === 'residents'
    ? countsByDay(SocietyMembership, context, window, 'approvedAt')
    : countsByDay(Delivery, context, window, 'createdAt');
  const [current, previous] = await Promise.all([read(range), read(prior)]);
  const items = Array.from({ length }, (_, index) => {
    const date = shiftDay(range.from, index);
    return { date, count: current.get(date) ?? 0 };
  });
  const total = items.reduce((sum, row) => sum + row.count, 0);
  const previousTotal = [...previous.values()].reduce((sum, value) => sum + value, 0);
  return { ...range, items, total, previousTotal, percentChange: previousTotal ? Math.round(1000 * (total - previousTotal) / previousTotal) / 10 : null };
}

export async function overview(context: Context, userId: string, range: Range) {
  const now = new Date();
  const [view, households, pendingResidentApprovals, pendingVisitorApprovals, activeSecurityGuards, recentActivities] = await Promise.all([
    dashboard(context, userId, range, true),
    when(context, 'residents:read', () => SocietyMembership.aggregate<{ _id: string; count: number }>([
      { $match: { societyId: oid(context.id), status: 'APPROVED', residentType: { $in: ['OWNER', 'TENANT'] },
        $or: [{ moveOutDate: null }, { moveOutDate: { $gt: now } }] } },
      { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id',
        pipeline: [{ $match: { status: 'active' } }, { $project: { _id: 1 } }], as: 'account' } },
      { $match: { 'account.0': { $exists: true } } }, { $group: { _id: '$residentType', count: { $sum: 1 } } },
    ])),
    when(context, 'residents:read', () => SocietyMembership.countDocuments({ societyId: context.id, status: 'PENDING' }).exec()),
    when(context, 'visitors:read', () => Visitor.countDocuments({ societyId: context.id, status: 'PENDING' }).exec()),
    when(context, 'security:read', () => SecurityGuard.countDocuments({ societyId: context.id, status: 'ACTIVE' }).exec()),
    recordedActivities(context),
  ]);
  const { metrics, occupancy: flats, unreadNotifications } = view;
  const percentage = metrics.visitorsToday !== null && metrics.visitorsYesterday
    ? Math.round(1000 * (metrics.visitorsToday - metrics.visitorsYesterday) / metrics.visitorsYesterday) / 10 : null;
  return {
    ...view,
    statistics: { ...metrics, totalOwners: households ? households.find(row => row._id === 'OWNER')?.count ?? 0 : null,
      totalTenants: households ? households.find(row => row._id === 'TENANT')?.count ?? 0 : null,
      totalFlats: flats?.total ?? null, occupiedFlats: flats?.occupied ?? null, vacantFlats: flats?.vacant ?? null,
      pendingResidentApprovals, pendingVisitorApprovals, activeSecurityGuards, unreadNotifications, visitorCheckInPercentChange: percentage },
    maintenanceRequests: view.maintenance, upcomingEvents: view.events,
    recentActivities,
  };
}

export async function deleteNotification(context: Context, userId: string, id: string) {
  await Notification.deleteOne({ societyId: context.id, userId, _id: id });
}

type RecordedActivity = { type: string; resourceId: string; timestamp: Date; actorId: string | null };
export async function recordedActivities(context: Context) {
  const sources = [
    { model: SocietyMembership, permission: 'residents:read', field: 'approvedAt', type: 'resident:approved', actor: '$approvedBy' },
    { model: Visitor, permission: 'visitors:read', field: 'checkedInAt', type: 'visitor:checked-in' },
    { model: Delivery, permission: 'deliveries:read', field: 'createdAt', type: 'delivery:logged' },
    { model: MaintenanceRequest, permission: 'maintenance:read', field: 'createdAt', type: 'maintenance:created' },
    { model: Notice, permission: 'notices:read', field: 'publishedAt', type: 'notice:published' },
  ] as const;
  const groups = await Promise.all(sources.filter(source => enabled(context, source.permission)).map(source =>
    source.model.aggregate<RecordedActivity>([
      { $match: { societyId: oid(context.id), [source.field]: { $type: 'date', $lte: new Date() }, ...(source.type === 'notice:published' && { status: publishedStatus }) } },
      { $sort: { [source.field]: -1, _id: -1 } }, { $limit: 10 },
      { $project: { _id: 0, resourceId: { $toString: '$_id' }, timestamp: '$' + source.field, type: { $literal: source.type },
        actorId: 'actor' in source ? { $toString: source.actor } : { $literal: null } } },
    ]),
  ));
  return groups.flat().sort((a, b) => +b.timestamp - +a.timestamp).slice(0, 15);
}
