import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { define, notFound } from '../core/routes.js';
import { activeFlat, type ActiveFlat } from '../household.js';
import { HttpError } from '../http.js';
import { Gate } from '../platform/models.js';
import { Delivery, Society } from './models.js';

/*
 * Parcels of the resident's active flat. The guard records them at the gate (Guard API POST /guard/parcels) and hands
 * them over (collect or return); they live in the shared `deliveries` collection. Residents only read them here.
 */
const tag = 'Deliveries';
const base = '/resident/deliveries';
const statuses = ['PENDING', 'COLLECTED', 'RETURNED'] as const;
const item = z.object({ id: z.string(), status: z.enum(statuses), carrier: z.string().nullable(), category: z.string().nullable(), description: z.string().nullable(),
  packageCount: z.number(), trackingRef: z.string().nullable(), gate: z.string().nullable(), receivedAt: z.string(), collectedAt: z.string().nullable(),
  collectedBy: z.string().nullable() });
type Row = { _id: unknown; status: string; carrier?: string | null; deliveryCategory?: string | null; description?: string | null; packageCount?: number | null;
  trackingRef?: string | null; gateId?: unknown; createdAt: Date; collectedAt?: Date | null; collectedByName?: string | null };

async function flatFor(identity: Parameters<typeof activeFlat>[0]): Promise<ActiveFlat> {
  const flat = await activeFlat(identity);
  const society = await Society.findById(flat.societyId).select('moduleConfig').lean();
  if ((society?.moduleConfig as Record<string, boolean> | undefined)?.deliveries === false) throw new HttpError(403, 'MODULE_DISABLED', 'This feature is switched off for your society');
  return flat;
}

async function views(rows: Row[]) {
  const gates = await Gate.find({ _id: { $in: rows.flatMap(row => row.gateId ? [row.gateId] : []) } }).select('name').lean();
  const gateName = (id: unknown) => gates.find(gate => id && String(gate._id) === String(id))?.name ?? null;
  return rows.map(row => ({ id: String(row._id), status: (statuses as readonly string[]).includes(row.status) ? row.status as typeof statuses[number] : 'PENDING',
    carrier: row.carrier ?? null, category: row.deliveryCategory ?? null, description: row.description ?? null, packageCount: row.packageCount ?? 1,
    trackingRef: row.trackingRef ?? null, gate: gateName(row.gateId), receivedAt: row.createdAt.toISOString(), collectedAt: row.collectedAt?.toISOString() ?? null,
    collectedBy: row.collectedByName ?? null }));
}

export function residentDeliveryRoutes() {
  const roles = 'approved resident of the flat';
  return [
    define({ method: 'get', path: base, tag, roles, summary: 'Parcels of your active flat, newest first. status=PENDING lists those waiting at the gate',
      query: z.strictObject({ status: z.enum(statuses).optional(), before: objectId.optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }),
      output: z.object({ items: z.array(item), counts: z.object({ pending: z.number() }), nextCursor: z.string().nullable() }), run: async ({ identity, query }) => {
        const flat = await flatFor(identity);
        const scope = { societyId: flat.societyId, flatId: flat.flatId };
        const [rows, pending] = await Promise.all([
          Delivery.find({ ...scope, ...(query.status && { status: query.status }), ...(query.before && { _id: { $lt: query.before } }) }).sort({ _id: -1 }).limit(query.limit + 1).lean(),
          Delivery.countDocuments({ ...scope, status: 'PENDING' }),
        ]);
        const shown = rows.slice(0, query.limit) as unknown as Row[];
        return { items: await views(shown), counts: { pending }, nextCursor: rows.length > query.limit ? String(shown.at(-1)!._id) : null };
      } }),
    define({ method: 'get', path: base + '/:id', tag, roles, summary: 'One parcel of your active flat', output: item, run: async ({ identity, params }) => {
      const flat = await flatFor(identity);
      const row = await Delivery.findOne({ _id: objectId.parse(params.id), societyId: flat.societyId, flatId: flat.flatId }).lean();
      if (!row) throw notFound('Delivery');
      return (await views([row as unknown as Row]))[0]!;
    } }),
  ];
}
