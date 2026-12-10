import { z } from 'zod';
import { conflict, define, type Limiter } from '../core/routes.js';
import { activeFlat, type ActiveFlat } from '../household.js';
import { HttpError } from '../http.js';
import { audit } from '../platform/models.js';
import { MaintenanceRequest, Society } from './models.js';

/*
 * Repair (maintenance) requests of the resident's active flat. Any approved resident of the flat may raise one and see
 * the flat's requests; the society office progresses them in the Admin Portal (/admin/maintenance/requests).
 * Categories and priorities are the Admin Portal's, so both sides read the same records.
 */
const tag = 'Maintenance requests';
const base = '/resident/maintenance-requests';
export const requestCategories = ['Plumbing', 'Electrical', 'Carpentry', 'Cleaning', 'Lift', 'Security', 'Common area', 'Other'] as const;
export const requestPriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
const OPEN = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED'];
const MAX_OPEN_PER_FLAT = 20;
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{Cc}]|[\t\n\r])+$/u, 'Remove control characters');

const create = z.strictObject({
  title: text(120).refine(value => !/[\r\n]/.test(value), 'Use one line'), category: z.enum(requestCategories),
  priority: z.enum(requestPriorities).default('MEDIUM'), description: text(1000).optional(),
});
const item = z.object({ id: z.string(), title: z.string(), category: z.string().nullable(), priority: z.string().nullable(), description: z.string().nullable(),
  status: z.string(), raisedByMe: z.boolean(), assignedTo: z.string().nullable(), officeNote: z.string().nullable(), createdAt: z.string(), updatedAt: z.string() });
type Row = { _id: unknown; title?: string | null; category?: string | null; priority?: string | null; description?: string | null; status: string;
  createdBy?: unknown; assignedTo?: string | null; officeNote?: string | null; createdAt: Date; updatedAt: Date };
const view = (row: Row, userId: string) => ({ id: String(row._id), title: row.title ?? '', category: row.category ?? null, priority: row.priority ?? null,
  description: row.description ?? null, status: row.status, raisedByMe: String(row.createdBy ?? '') === userId,
  assignedTo: row.assignedTo ?? null, officeNote: row.officeNote ?? null,
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });

/** The flat, unless the society switched the maintenance module off. */
async function flatFor(identity: Parameters<typeof activeFlat>[0]): Promise<ActiveFlat> {
  const flat = await activeFlat(identity);
  const society = await Society.findById(flat.societyId).select('moduleConfig').lean();
  if ((society?.moduleConfig as Record<string, boolean> | undefined)?.maintenance === false) throw new HttpError(403, 'MODULE_DISABLED', 'This feature is switched off for your society');
  return flat;
}

export function maintenanceRequestRoutes(limit: Limiter) {
  const anyone = 'approved resident of the flat';
  return [
    define({ method: 'get', path: base, tag, roles: anyone, summary: 'Repair requests of your active flat, newest first (up to 100)', query: z.strictObject({}),
      output: z.object({ items: z.array(item) }), run: async ({ identity }) => {
        const flat = await flatFor(identity);
        const rows = await MaintenanceRequest.find({ societyId: flat.societyId, flatId: flat.flatId }).sort({ createdAt: -1 }).limit(100).lean();
        return { items: rows.map(row => view(row as unknown as Row, flat.userId)) };
      } }),
    define({ method: 'post', path: base, tag, roles: anyone, status: 201, summary: 'Raise a repair request for your active flat', body: create, output: item,
      run: async ({ identity, body }) => {
        const flat = await flatFor(identity);
        await limit('maintenance-request', flat.userId, 10, 3600);
        if (await MaintenanceRequest.countDocuments({ societyId: flat.societyId, flatId: flat.flatId, status: { $in: OPEN } }) >= MAX_OPEN_PER_FLAT) {
          throw conflict('TOO_MANY_OPEN_REQUESTS', 'Your flat already has ' + MAX_OPEN_PER_FLAT + ' open requests. Wait for some to be resolved.');
        }
        const row = await MaintenanceRequest.create({ societyId: flat.societyId, flatId: flat.flatId, title: body.title, category: body.category,
          priority: body.priority, ...(body.description && { description: body.description }), status: 'OPEN', createdBy: flat.userId, source: 'RESIDENT' });
        await audit({ societyId: flat.societyId, actorId: flat.userId, action: 'maintenance.request.raised', resourceType: 'MaintenanceRequest', resourceId: String(row._id) });
        return view(row.toObject() as unknown as Row, flat.userId);
      } }),
  ];
}
