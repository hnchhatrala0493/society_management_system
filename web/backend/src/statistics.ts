import { Types, type PipelineStage } from 'mongoose';
import { z } from 'zod';
import { User } from '../../../backend/src/auth/models';
import { objectId } from '../../../backend/src/auth/schemas';
import { HttpError } from '../../../backend/src/http';
import { Society, SocietyMembership, Visitor } from '../../../backend/src/resident/models';
import { AdminGrant } from './access';
import { localDay, occupancy, shiftDay, type Context } from './dashboard.service';
import { SecurityGuard } from './dashboard.models';

/*
 * Dashboard statistics, counted in MongoDB from the stored records. Nothing here returns a name, mobile number or other
 * personal detail: only counts, and the name, city and status of societies.
 *
 * Exact meanings (also in docs/system-workflow and on the dashboards):
 *  - Society: ACTIVE, INACTIVE, SUSPENDED and DRAFT (= pending: registration not finished) are Society.status values.
 *    "Registered" societies are every society that is not ARCHIVED (archived = deleted by the platform).
 *  - User account: one User per mobile number. Active = User.status 'active'; inactive = 'suspended'.
 *    Pending user = an account whose only society relationship is an open join request (PENDING or NEEDS_INFORMATION),
 *    with no current approved membership anywhere.
 *  - Membership (one person, one flat, one society): current = status APPROVED and no move-out date in the past.
 *    Inactive membership = SUSPENDED, INACTIVE, or APPROVED with a past move-out date. Pending = PENDING or NEEDS_INFORMATION.
 *    REJECTED and CANCELLED requests are not counted.
 *  - Society member (per society, counted once per person even with several flats): a person with a current or an
 *    inactive membership there. Active member = has a current membership and an active account; inactive member = every
 *    other member (suspended account, suspended or ended membership). Members = active + inactive.
 *  - Guard (SecurityGuard, the society's employment record of a guard): active = status ACTIVE and an active account;
 *    inactive = status INACTIVE or a suspended account. Shifts and assignments are not used: a guard off shift is still active.
 *  - Role-wise totals count distinct people: owners, tenants and family members by current membership type (a person who
 *    is an owner in two societies counts once among owners); guards by active SecurityGuard record; Society Admins and
 *    Committee Members by approved AdminGrant.
 */
const oid = (id: string | Types.ObjectId) => new Types.ObjectId(String(id));
const open = ['PENDING', 'NEEDS_INFORMATION'];
const isCurrent = (now: Date) => ({ $and: [{ $eq: ['$status', 'APPROVED'] }, { $or: [{ $eq: [{ $ifNull: ['$moveOutDate', null] }, null] }, { $gt: ['$moveOutDate', now] }] }] });
const isMember = { $in: ['$status', ['APPROVED', 'SUSPENDED', 'INACTIVE']] };
const accountStatus: PipelineStage.Lookup = { $lookup: { from: User.collection.name, localField: '_id.user', foreignField: '_id', pipeline: [{ $project: { _id: 0, status: 1 } }], as: 'account' } };
const accountActive = { $eq: [{ $first: '$account.status' }, 'active'] };
const sumIf = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });

export type MemberCounts = { members: number; activeMembers: number; inactiveMembers: number; pendingMemberships: number; owners: number; tenants: number; familyMembers: number };
export type GuardCounts = { guards: number; activeGuards: number; inactiveGuards: number };

/** Per society: members (distinct people), their state, and open requests (records). */
export async function memberCounts(ids: Types.ObjectId[], now = new Date()) {
  const rows = await SocietyMembership.aggregate<MemberCounts & { _id: Types.ObjectId }>([
    { $match: { societyId: { $in: ids } } },
    { $group: { _id: { society: '$societyId', user: '$userId' },
      current: { $max: { $cond: [isCurrent(now), 1, 0] } }, member: { $max: { $cond: [isMember, 1, 0] } },
      pending: sumIf({ $in: ['$status', open] }),
      owner: { $max: { $cond: [{ $and: [isCurrent(now), { $eq: ['$residentType', 'OWNER'] }] }, 1, 0] } },
      tenant: { $max: { $cond: [{ $and: [isCurrent(now), { $eq: ['$residentType', 'TENANT'] }] }, 1, 0] } },
      family: { $max: { $cond: [{ $and: [isCurrent(now), { $eq: ['$residentType', 'FAMILY_MEMBER'] }] }, 1, 0] } } } },
    accountStatus,
    { $group: { _id: '$_id.society', members: { $sum: '$member' }, activeMembers: sumIf({ $and: [{ $eq: ['$current', 1] }, accountActive] }),
      pendingMemberships: { $sum: '$pending' }, owners: { $sum: '$owner' }, tenants: { $sum: '$tenant' }, familyMembers: { $sum: '$family' } } },
  ]);
  return new Map(rows.map(({ _id, ...row }) => [String(_id), { ...row, inactiveMembers: row.members - row.activeMembers }]));
}

export async function guardCounts(ids: Types.ObjectId[]) {
  const rows = await SecurityGuard.aggregate<GuardCounts & { _id: Types.ObjectId }>([
    { $match: { societyId: { $in: ids } } },
    { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id', pipeline: [{ $project: { _id: 0, status: 1 } }], as: 'account' } },
    { $group: { _id: '$societyId', guards: { $sum: 1 }, activeGuards: sumIf({ $and: [{ $eq: ['$status', 'ACTIVE'] }, accountActive] }) } },
  ]);
  return new Map(rows.map(({ _id, ...row }) => [String(_id), { ...row, inactiveGuards: row.guards - row.activeGuards }]));
}

const noMembers: MemberCounts = { members: 0, activeMembers: 0, inactiveMembers: 0, pendingMemberships: 0, owners: 0, tenants: 0, familyMembers: 0 };
const noGuards: GuardCounts = { guards: 0, activeGuards: 0, inactiveGuards: 0 };

/** Visitors inside now, and visitor records created today in the society's time zone. */
async function visitorCounts(societyId: string, timezone: string) {
  const today = localDay(timezone);
  const day = (date: string) => ({ $dateFromString: { dateString: date, timezone } });
  const [inside, rows] = await Promise.all([
    Visitor.countDocuments({ societyId, status: 'CHECKED_IN' }),
    Visitor.aggregate<{ count: number }>([
      // A loose index range first, then the exact local day.
      { $match: { societyId: oid(societyId), createdAt: { $gte: new Date(shiftDay(today, -1)), $lt: new Date(shiftDay(today, 2)) } } },
      { $match: { $expr: { $and: [{ $gte: ['$createdAt', day(today)] }, { $lt: ['$createdAt', day(shiftDay(today, 1))] }] } } }, { $count: 'count' },
    ]),
  ]);
  return { insideNow: inside, today: rows[0]?.count ?? 0, day: today };
}

type Sections = { residents: boolean; security: boolean; visitors: boolean };
/** Everything about one society. Each section is null when the caller may not read it (Society Admin portal permissions). */
export async function societyStatistics(society: { id: string; timezone: string }, allowed: Sections = { residents: true, security: true, visitors: true }) {
  const ids = [oid(society.id)];
  const [members, guards, flats, visitors, current] = await Promise.all([
    allowed.residents ? memberCounts(ids) : null,
    allowed.security ? guardCounts(ids) : null,
    allowed.residents ? occupancy({ id: society.id } as Context) : null,
    allowed.visitors ? visitorCounts(society.id, society.timezone) : null,
    allowed.residents ? SocietyMembership.countDocuments({ societyId: society.id, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }) : null,
  ]);
  const people = members?.get(society.id) ?? noMembers;
  return {
    flats: flats && { total: flats.total, occupied: flats.occupied, vacant: flats.vacant },
    residents: members && { approvedMemberships: current ?? 0, ...people },
    guards: guards && (guards.get(society.id) ?? noGuards),
    visitors: visitors && { insideNow: visitors.insideNow, today: visitors.today, day: visitors.day },
    generatedAt: new Date().toISOString(),
  };
}

/** Society Admin dashboard: the active society only, chosen by the server from the session. */
export const societyDashboardStatistics = (context: Context) => societyStatistics(context, {
  residents: context.permissions.includes('residents:read'), security: context.permissions.includes('security:read'), visitors: context.permissions.includes('visitors:read') });

/* ------------------------------------------------------------------ platform (Super Admin) */

const live = { status: { $ne: 'ARCHIVED' as const } };
async function distinctUsers(match: Record<string, unknown>, model: 'membership' | 'guard' | 'grant') {
  const source = model === 'membership' ? SocietyMembership : model === 'guard' ? SecurityGuard : AdminGrant;
  const rows = await (source as typeof SocietyMembership).aggregate<{ count: number }>([{ $match: match }, { $group: { _id: '$userId' } }, { $count: 'count' }]);
  return rows[0]?.count ?? 0;
}

export async function platformStatistics() {
  const now = new Date();
  const societyIds = await Society.distinct('_id', live);
  const inLive = { societyId: { $in: societyIds } };
  const current = { ...inLive, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: now } }] };
  const [statuses, recent, users, pendingUsers, owners, tenants, familyMembers, guards, societyAdmins, committeeMembers, membershipRows] = await Promise.all([
    Society.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Society.find(live).sort({ createdAt: -1, _id: -1 }).limit(5).select('name city status createdAt').lean(),
    User.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    SocietyMembership.aggregate<{ count: number }>([
      { $match: { status: { $in: ['APPROVED', ...open] } } },
      { $group: { _id: '$userId', open: { $max: { $cond: [{ $in: ['$status', open] }, 1, 0] } }, current: { $max: { $cond: [isCurrent(now), 1, 0] } } } },
      { $match: { open: 1, current: 0 } }, { $count: 'count' },
    ]),
    distinctUsers({ ...current, residentType: 'OWNER' }, 'membership'),
    distinctUsers({ ...current, residentType: 'TENANT' }, 'membership'),
    distinctUsers({ ...current, residentType: 'FAMILY_MEMBER' }, 'membership'),
    distinctUsers({ ...inLive, status: 'ACTIVE' }, 'guard'),
    distinctUsers({ ...inLive, role: 'SOCIETY_ADMIN', status: 'APPROVED' }, 'grant'),
    distinctUsers({ ...inLive, role: 'COMMITTEE_MEMBER', status: 'APPROVED' }, 'grant'),
    SocietyMembership.aggregate<{ current: number; inactive: number; pending: number }>([
      { $match: inLive },
      { $group: { _id: null, current: sumIf(isCurrent(now)), pending: sumIf({ $in: ['$status', open] }),
        inactive: sumIf({ $and: [isMember, { $not: [isCurrent(now)] }] }) } },
    ]),
  ]);
  const status = (value: string) => statuses.find(row => row._id === value)?.count ?? 0;
  const account = (value: string) => users.find(row => row._id === value)?.count ?? 0;
  const memberships = membershipRows[0] ?? { current: 0, inactive: 0, pending: 0 };
  return {
    societies: { total: societyIds.length, active: status('ACTIVE'), inactive: status('INACTIVE'), suspended: status('SUSPENDED'), pending: status('DRAFT'), archived: status('ARCHIVED'),
      recent: recent.map(row => ({ id: String(row._id), name: row.name, city: row.city ?? null, status: row.status, registeredAt: row.createdAt?.toISOString() ?? null })) },
    users: { total: users.reduce((sum, row) => sum + row.count, 0), active: account('active'), inactive: account('suspended'), pending: pendingUsers[0]?.count ?? 0 },
    roles: { owners, tenants, familyMembers, guards, societyAdmins, committeeMembers },
    memberships: { current: memberships.current, inactive: memberships.inactive, pending: memberships.pending },
    generatedAt: now.toISOString(),
  };
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const societyListQuery = z.strictObject({
  search: z.string().trim().max(80).optional(), city: z.string().trim().max(80).optional(),
  status: z.enum(['ALL', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'DRAFT', 'ARCHIVED']).default('ALL'),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(10),
});

/** One page of societies with their counts. Counts are computed for that page only. */
export async function societyStatisticsList(input: z.infer<typeof societyListQuery>) {
  const filter: Record<string, unknown> = input.status === 'ALL' ? { ...live } : { status: input.status };
  if (input.search) filter.name = new RegExp(escape(input.search), 'i');
  if (input.city) filter.city = new RegExp('^\\s*' + escape(input.city) + '\\s*$', 'i');
  const [rows, total, cities] = await Promise.all([
    Society.find(filter).sort({ createdAt: input.sort === 'newest' ? -1 : 1, _id: input.sort === 'newest' ? -1 : 1 })
      .skip((input.page - 1) * input.limit).limit(input.limit).select('name city state status createdAt').lean(),
    Society.countDocuments(filter),
    Society.distinct('city', live),
  ]);
  const ids = rows.map(row => row._id);
  const [members, guards] = await Promise.all([memberCounts(ids), guardCounts(ids)]);
  return {
    items: rows.map(row => {
      const id = String(row._id), people = members.get(id) ?? noMembers;
      return { id, name: row.name, city: row.city ?? null, state: row.state ?? null, status: row.status, registeredAt: row.createdAt?.toISOString() ?? null,
        members: people.members, activeMembers: people.activeMembers, inactiveMembers: people.inactiveMembers, pendingMemberships: people.pendingMemberships,
        ...(guards.get(id) ?? noGuards) };
    }),
    pagination: { page: input.page, limit: input.limit, total, hasMore: input.page * input.limit < total },
    cities: (cities as unknown[]).filter((city): city is string => typeof city === 'string' && city.trim() !== '').map(city => city.trim())
      .filter((city, index, list) => list.findIndex(other => other.toLowerCase() === city.toLowerCase()) === index).sort((a, b) => a.localeCompare(b)),
  };
}

/** One society in full, for the Super Admin's detail view. */
export async function platformSocietyStatistics(id: string) {
  const society = await Society.findById(objectId.parse(id)).select('name city state status createdAt timezone').lean();
  if (!society) throw new HttpError(404, 'SOCIETY_NOT_FOUND', 'Society unavailable');
  const [statistics, administrators, committeeMembers] = await Promise.all([
    societyStatistics({ id: String(society._id), timezone: society.timezone ?? 'Asia/Kolkata' }),
    AdminGrant.countDocuments({ societyId: society._id, role: 'SOCIETY_ADMIN', status: 'APPROVED' }),
    AdminGrant.countDocuments({ societyId: society._id, role: 'COMMITTEE_MEMBER', status: 'APPROVED' }),
  ]);
  return { society: { id: String(society._id), name: society.name, city: society.city ?? null, state: society.state ?? null, status: society.status,
    registeredAt: society.createdAt?.toISOString() ?? null, timezone: society.timezone ?? 'Asia/Kolkata' }, ...statistics, administration: { societyAdmins: administrators, committeeMembers } };
}
