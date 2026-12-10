import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { conflict, define, notFound, type Limiter } from '../core/routes.js';
import { activeFlat, type ActiveFlat } from '../household.js';
import { HttpError } from '../http.js';
import { audit } from '../platform/models.js';
import { Society } from '../resident/models.js';
import { changeComplaint, Complaint, complaintCategories, complaintPriorities, complaintStatuses, complaintView, MAX_OPEN_PER_FLAT, REOPEN_DAYS, text,
  type ComplaintRow as Row } from './core.js';

/* Resident App helpdesk (/resident/complaints). The model, views and status rules are in core.ts, shared with the Admin API. */
export { Complaint, changeComplaint } from './core.js';
const line = (max: number) => text(max).refine(value => !/[\r\n]/.test(value), 'Use one line');

async function flatFor(identity: Parameters<typeof activeFlat>[0]): Promise<ActiveFlat> {
  const flat = await activeFlat(identity);
  const society = await Society.findById(flat.societyId).select('moduleConfig').lean();
  if ((society?.moduleConfig as Record<string, boolean> | undefined)?.helpdesk === false) throw new HttpError(403, 'MODULE_DISABLED', 'This feature is switched off for your society');
  return flat;
}
async function ownComplaint(flat: ActiveFlat, id: string) {
  const row = await Complaint.findOne({ _id: objectId.parse(id), societyId: flat.societyId, flatId: flat.flatId }).lean<Row>();
  if (!row) throw notFound('Complaint');
  return row;
}

export function residentComplaintRoutes(limit: Limiter) {
  const tag = 'Helpdesk';
  const roles = 'approved resident of the flat';
  const base = '/resident/complaints';
  const note = z.strictObject({ note: text(1000) });
  return [
    define({ method: 'get', path: base, tag, roles, summary: 'Complaints of your active flat, newest first',
      query: z.strictObject({ status: z.enum([...complaintStatuses, 'ACTIVE']).optional(), before: objectId.optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }),
      run: async ({ identity, query }) => {
        const flat = await flatFor(identity);
        const status = query.status === 'ACTIVE' ? { status: { $in: ['OPEN', 'IN_PROGRESS', 'RESOLVED'] } } : query.status ? { status: query.status } : {};
        const rows = await Complaint.find({ societyId: flat.societyId, flatId: flat.flatId, ...status, ...(query.before && { _id: { $lt: query.before } }) } as never)
          .select('-updates').sort({ _id: -1 }).limit(query.limit + 1).lean<Row[]>();
        const shown = rows.slice(0, query.limit);
        return { items: await Promise.all(shown.map(row => complaintView(row, { flat: flat.flat, viewerId: flat.userId, side: 'RESIDENT' }))),
          nextCursor: rows.length > query.limit ? String(shown.at(-1)!._id) : null, categories: complaintCategories };
      } }),

    define({ method: 'post', path: base, tag, roles, status: 201, message: 'Complaint raised', summary: 'Raise a complaint for your active flat. 10 per hour; at most 20 open per flat',
      body: z.strictObject({ category: z.enum(complaintCategories), title: line(120), description: text(2000), priority: z.enum(complaintPriorities).default('MEDIUM') }),
      run: async ({ identity, body }) => {
        const flat = await flatFor(identity);
        await limit('complaint', flat.userId, 10, 3600);
        if (await Complaint.countDocuments({ societyId: flat.societyId, flatId: flat.flatId, status: { $in: ['OPEN', 'IN_PROGRESS'] } }) >= MAX_OPEN_PER_FLAT) {
          throw conflict('TOO_MANY_OPEN_COMPLAINTS', 'Your flat already has ' + MAX_OPEN_PER_FLAT + ' open complaints. Wait for some to be resolved.');
        }
        // Society-wide running number; a unique index settles a race, and the next number is tried once more.
        let row: Row | undefined;
        for (let attempt = 0; attempt < 3 && !row; attempt++) {
          const last = await Complaint.findOne({ societyId: flat.societyId }).sort({ number: -1 }).select('number').lean();
          try {
            row = (await Complaint.create({ societyId: flat.societyId, flatId: flat.flatId, raisedBy: flat.userId, number: (last?.number ?? 0) + 1, ...body, status: 'OPEN',
              updates: [{ at: new Date(), by: flat.userId, side: 'RESIDENT', status: 'OPEN' }] })).toObject() as unknown as Row;
          } catch (error) { if ((error as { code?: number }).code !== 11000 || attempt === 2) throw error; }
        }
        await audit({ societyId: flat.societyId, actorId: flat.userId, action: 'complaint.raised', resourceType: 'Complaint', resourceId: String(row!._id) });
        return complaintView(row!, { flat: flat.flat, viewerId: flat.userId, side: 'RESIDENT', detail: true });
      } }),

    define({ method: 'get', path: base + '/:id', tag, roles, summary: 'One complaint of your flat with its timeline', run: async ({ identity, params }) => {
      const flat = await flatFor(identity);
      return complaintView(await ownComplaint(flat, params.id!), { flat: flat.flat, viewerId: flat.userId, side: 'RESIDENT', detail: true });
    } }),

    define({ method: 'post', path: base + '/:id/comments', tag, roles, summary: 'Add a comment for the society office (not on closed complaints)', body: note,
      run: async ({ identity, params, body }) => {
        const flat = await flatFor(identity);
        await limit('complaint-comment', flat.userId, 30, 3600);
        const row = await ownComplaint(flat, params.id!);
        const updated = await changeComplaint({ _id: row._id, societyId: flat.societyId }, ['OPEN', 'IN_PROGRESS', 'RESOLVED'], { actorId: flat.userId, side: 'RESIDENT', note: body.note });
        return complaintView(updated, { flat: flat.flat, viewerId: flat.userId, side: 'RESIDENT', detail: true });
      } }),

    define({ method: 'post', path: base + '/:id/reopen', tag, roles, summary: 'Reopen a resolved complaint within 7 days, with the reason', body: note,
      run: async ({ identity, params, body }) => {
        const flat = await flatFor(identity);
        const row = await ownComplaint(flat, params.id!);
        if (row.status !== 'RESOLVED' || !row.resolvedAt || row.resolvedAt.getTime() + REOPEN_DAYS * 86_400_000 < Date.now()) {
          throw conflict('CANNOT_REOPEN', 'Only a complaint resolved in the last ' + REOPEN_DAYS + ' days can be reopened. Raise a new one.');
        }
        const updated = await changeComplaint({ _id: row._id, societyId: flat.societyId }, ['RESOLVED'], { actorId: flat.userId, side: 'RESIDENT', status: 'OPEN', note: body.note });
        return complaintView(updated, { flat: flat.flat, viewerId: flat.userId, side: 'RESIDENT', detail: true });
      } }),

    define({ method: 'post', path: base + '/:id/close', tag, roles, summary: 'Confirm a resolved complaint is fixed and close it', run: async ({ identity, params }) => {
      const flat = await flatFor(identity);
      const row = await ownComplaint(flat, params.id!);
      const updated = await changeComplaint({ _id: row._id, societyId: flat.societyId }, ['RESOLVED'], { actorId: flat.userId, side: 'RESIDENT', status: 'CLOSED' });
      return complaintView(updated, { flat: flat.flat, viewerId: flat.userId, side: 'RESIDENT', detail: true });
    } }),
  ];
}
