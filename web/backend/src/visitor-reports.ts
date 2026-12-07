import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { User } from '../../../backend/src/auth/models';
import { objectId } from '../../../backend/src/auth/schemas';
import { HttpError } from '../../../backend/src/http';
import { Block, Flat, Visitor } from '../../../backend/src/resident/models';
import { requireActiveSociety } from './access';
import { zonedInstant } from './admin-actions';
import { shiftDay } from './dashboard.service';
import { AuditLog, Gate } from './setup/models';

/*
 * Visitor reports for the administrator's active society (visitors:read).
 *   GET /admin/visitors/report          one page of visits, totals and totals per gate for the same filters
 *   GET /admin/visitors/report/export   up to 5000 rows for a CSV file; written to the audit log
 * The society always comes from the session. Mobile numbers are masked; searching by number works on the stored number.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
const EXPORT_LIMIT = 5000;
const statuses = ['INSIDE', 'COMPLETED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'] as const;
const entryTypes = ['INVITED', 'WALK_IN'] as const;
const day = z.iso.date();
const filters = {
  from: day.optional(), to: day.optional(), status: z.enum(statuses).optional(), category: z.string().trim().min(1).max(40).optional(),
  gateId: objectId.optional(), entryType: z.enum(entryTypes).optional(), search: z.string().trim().min(2).max(60).optional(),
};
const paging = { page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const listQuery = z.strictObject({ ...filters, ...paging });
const exportQuery = z.strictObject(filters);
type Filters = z.infer<typeof exportQuery>;

const rowOutput = z.object({
  id: z.string(), name: z.string(), maskedMobile: z.string().nullable(), category: z.string(), purpose: z.string().nullable(), company: z.string().nullable(),
  vehicleNumber: z.string().nullable(), visitorCount: z.number(), flat: z.string().nullable(), status: z.string(), entryType: z.enum(entryTypes),
  entryGate: z.string().nullable(), exitGate: z.string().nullable(), registeredBy: z.string().nullable(), checkedInBy: z.string().nullable(), checkedOutBy: z.string().nullable(),
  createdAt: z.string(), checkedInAt: z.string().nullable(), checkedOutAt: z.string().nullable(), durationMinutes: z.number().nullable(), preCheckoutStatus: z.string(),
});
const listOutput = z.object({
  items: z.array(rowOutput), summary: z.object({ total: z.number(), inside: z.number(), completed: z.number(), pending: z.number(), walkIns: z.number() }),
  gates: z.array(z.object({ id: z.string(), name: z.string(), entries: z.number(), exits: z.number() })),
  categories: z.array(z.string()), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number() }),
});
const exportOutput = z.object({ items: z.array(rowOutput), truncated: z.boolean() });
const parameters = (paged: boolean) => [
  ...[['from', 'First day, YYYY-MM-DD in the society time zone'], ['to', 'Last day, YYYY-MM-DD'], ['status', statuses.join(', ')], ['category', 'Visitor type'],
    ['gateId', 'Entry, exit or registration gate'], ['entryType', entryTypes.join(', ')], ['search', 'Name, mobile digits or vehicle number']]
    .map(([name, description]) => ({ name, in: 'query', required: false, description, schema: { type: 'string' } })),
  ...(paged ? ['page', 'limit'].map(name => ({ name, in: 'query', required: false, schema: { type: 'integer', minimum: 1 } })) : []),
];

const mask = (mobile?: string | null) => mobile ? mobile.slice(0, -10) + '******' + mobile.slice(-4) : null;
const open = { status: { $in: ['PENDING', 'APPROVED'] } };
// A walk-in came to the gate without an invitation from a resident or the society office.
const walkIn = { invitationId: null, passId: null, expectedAt: null };
const invited = { $or: [{ invitationId: { $ne: null } }, { passId: { $ne: null } }, { expectedAt: { $ne: null } }] };

function condition(societyId: string, timezone: string, query: Filters, now: Date) {
  if (query.from && query.to && query.from > query.to) throw new HttpError(400, 'INVALID_DATE_RANGE', 'The last day cannot be before the first day');
  const created = { ...(query.from && { $gte: zonedInstant(query.from, '00:00', timezone) }), ...(query.to && { $lt: zonedInstant(shiftDay(query.to, 1), '00:00', timezone) }) };
  const all: Record<string, unknown>[] = [{ societyId: new Types.ObjectId(societyId) }];
  if (query.from || query.to) all.push({ createdAt: created });
  if (query.status === 'INSIDE') all.push({ status: 'CHECKED_IN' });
  else if (query.status === 'COMPLETED') all.push({ status: 'CHECKED_OUT' });
  else if (query.status === 'EXPIRED') all.push(open, { $or: [{ approvalExpiresAt: null }, { approvalExpiresAt: { $lte: now } }] });
  else if (query.status) all.push({ status: query.status }, ...(query.status === 'PENDING' || query.status === 'APPROVED' ? [{ approvalExpiresAt: { $gt: now } }] : []));
  if (query.category) all.push({ category: query.category });
  if (query.gateId) { const id = new Types.ObjectId(query.gateId); all.push({ $or: [{ gateId: id }, { checkInGateId: id }, { checkOutGateId: id }] }); }
  if (query.entryType) all.push(query.entryType === 'WALK_IN' ? walkIn : invited);
  if (query.search) {
    const term = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), digits = query.search.replace(/[\s()+-]/g, '');
    all.push({ $or: [{ fullName: term }, { vehicleNumber: term }, ...(/^\d{3,}$/.test(digits) ? [{ mobileNumber: new RegExp(digits) }] : [])] });
  }
  return { $and: all };
}

type Row = Record<'_id' | 'flatId', Types.ObjectId> & Partial<Record<'gateId' | 'checkInGateId' | 'checkOutGateId' | 'createdBy' | 'checkedInBy' | 'checkedOutBy' | 'invitationId' | 'passId', Types.ObjectId | null>>
  & Partial<Record<'fullName' | 'mobileNumber' | 'category' | 'purpose' | 'company' | 'vehicleNumber' | 'preCheckoutStatus', string | null>>
  & { status: string; createdAt: Date; visitorCount?: number | null; expectedAt?: Date | null; approvalExpiresAt?: Date | null; checkedInAt?: Date | null; checkedOutAt?: Date | null };

async function present(societyId: string, rows: Row[], now: Date) {
  const [flats, gates, people] = await Promise.all([
    Flat.find({ societyId, _id: { $in: rows.map(row => row.flatId) } }).select('blockId flatNumber').lean(),
    Gate.find({ societyId }).select('name').lean(),
    User.find({ _id: { $in: rows.flatMap(row => [row.createdBy, row.checkedInBy, row.checkedOutBy].filter(id => id != null)) } }).select('fullName').lean(),
  ]);
  const codes = new Map((await Block.find({ societyId, _id: { $in: flats.map(flat => flat.blockId) } }).select('blockCode').lean()).map(block => [String(block._id), block.blockCode]));
  const flatNames = new Map(flats.map(flat => {
    const prefix = (codes.get(String(flat.blockId)) ?? '') + '-';
    return [String(flat._id), prefix === '-' || flat.flatNumber.startsWith(prefix) ? flat.flatNumber : prefix + flat.flatNumber];
  }));
  const gateNames = new Map(gates.map(gate => [String(gate._id), gate.name]));
  const names = new Map(people.map(person => [String(person._id), person.fullName ?? null]));
  return rows.map(row => {
    const entered = Boolean(row.checkedInAt);
    return {
      id: String(row._id), name: row.fullName ?? 'Visitor', maskedMobile: mask(row.mobileNumber), category: row.category ?? 'Other', purpose: row.purpose ?? null,
      company: row.company ?? null, vehicleNumber: row.vehicleNumber ?? null, visitorCount: row.visitorCount ?? 1, flat: flatNames.get(String(row.flatId)) ?? null,
      status: row.status === 'CHECKED_IN' ? 'INSIDE' : row.status === 'CHECKED_OUT' ? 'COMPLETED'
        : open.status.$in.includes(row.status) && (!row.approvalExpiresAt || row.approvalExpiresAt <= now) ? 'EXPIRED' : row.status,
      entryType: row.invitationId || row.passId || row.expectedAt ? 'INVITED' as const : 'WALK_IN' as const,
      entryGate: entered ? gateNames.get(String(row.checkInGateId ?? row.gateId)) ?? null : null, exitGate: row.checkedOutAt ? gateNames.get(String(row.checkOutGateId)) ?? null : null,
      registeredBy: names.get(String(row.createdBy)) ?? null, checkedInBy: names.get(String(row.checkedInBy)) ?? null, checkedOutBy: names.get(String(row.checkedOutBy)) ?? null,
      createdAt: row.createdAt.toISOString(), checkedInAt: row.checkedInAt?.toISOString() ?? null, checkedOutAt: row.checkedOutAt?.toISOString() ?? null,
      durationMinutes: row.checkedInAt && row.checkedOutAt ? Math.max(0, Math.round((row.checkedOutAt.getTime() - row.checkedInAt.getTime()) / 60_000)) : null,
      preCheckoutStatus: row.preCheckoutStatus ?? 'NOT_REQUESTED',
    };
  });
}
const find = (filter: Record<string, unknown>) => Visitor.find(filter).sort({ createdAt: -1, _id: -1 });

export function visitorReportRoutes(identity: (req: Request) => Promise<Identity>) {
  const scope = async (req: Request) => {
    const { claims, adminActiveSocietyId } = await identity(req);
    return { actorId: claims.sub, society: await requireActiveSociety(claims.sub, adminActiveSocietyId, 'visitors:read') };
  };
  // The report shows who visited whom, so every export and every walk-in review leaves a trace.
  const trace = (actorId: string, society: { id: string; role: string }, action: string, query: Filters) => AuditLog.create({ actorId, actorRole: society.role,
    societyId: society.id, action, resourceType: 'Visitor', resourceId: society.id, changedFields: Object.keys(query).filter(key => key !== 'search') });
  const common = { method: 'get' as const, authenticated: true, permission: 'visitors:read' };
  return [
    { ...common, path: '/admin/visitors/report', output: listOutput, queryParameters: parameters(true), async run(req: Request) {
      const { page, limit, ...query } = listQuery.parse(req.query);
      const { actorId, society } = await scope(req);
      const now = new Date(), filter = condition(society.id, society.timezone, query, now);
      const at = (...fields: string[]) => ({ $ifNull: [...fields.map(field => '$' + field), null] });
      const perGate = (field: object, time: string) => Visitor.aggregate<{ _id: Types.ObjectId | null; count: number }>([
        { $match: { $and: [...filter.$and, { [time]: { $ne: null } }] } }, { $group: { _id: field, count: { $sum: 1 } } }]);
      const count = (extra: Record<string, unknown>) => Visitor.countDocuments({ $and: [...filter.$and, extra] });
      const [rows, total, inside, completed, pending, walkIns, entries, exits, gates, categories] = await Promise.all([
        find(filter).skip((page - 1) * limit).limit(limit).lean<Row[]>(), Visitor.countDocuments(filter), count({ status: 'CHECKED_IN' }), count({ status: 'CHECKED_OUT' }),
        count({ status: 'PENDING', approvalExpiresAt: { $gt: now } }), count(walkIn), perGate(at('checkInGateId', 'gateId'), 'checkedInAt'), perGate(at('checkOutGateId'), 'checkedOutAt'),
        Gate.find({ societyId: society.id }).select('name').sort({ name: 1 }).lean(), Visitor.distinct('category', { societyId: society.id }),
      ]);
      if (query.entryType === 'WALK_IN' && page === 1) await trace(actorId, society, 'visitors.walk_ins.reviewed', query);
      const of = (list: typeof entries, id: Types.ObjectId) => list.find(row => row._id?.equals(id))?.count ?? 0;
      return { items: await present(society.id, rows, now), summary: { total, inside, completed, pending, walkIns },
        gates: gates.map(gate => ({ id: String(gate._id), name: gate.name, entries: of(entries, gate._id), exits: of(exits, gate._id) })),
        categories: categories.filter((value): value is string => typeof value === 'string' && value !== '').sort(), pagination: { page, limit, total } };
    } },
    { ...common, path: '/admin/visitors/report/export', output: exportOutput, queryParameters: parameters(false), async run(req: Request) {
      const query = exportQuery.parse(req.query);
      const { actorId, society } = await scope(req);
      const now = new Date();
      const rows = await find(condition(society.id, society.timezone, query, now)).limit(EXPORT_LIMIT + 1).lean<Row[]>();
      await trace(actorId, society, 'visitors.report.exported', query);
      return { items: await present(society.id, rows.slice(0, EXPORT_LIMIT), now), truncated: rows.length > EXPORT_LIMIT };
    } },
  ];
}
