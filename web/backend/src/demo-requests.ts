import { randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { model, Schema } from 'mongoose';
import { z } from 'zod';
import { User } from '../../../backend/src/auth/models';
import { HttpError, respond } from '../../../backend/src/http';
import { objectId } from '../../../backend/src/auth/schemas';

export const leadStatuses = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'TRIAL_STARTED', 'CONVERTED', 'NOT_INTERESTED', 'CLOSED'] as const;
const cleanText = (max: number) => z.string().trim().max(max).refine(value => !Array.from(value).some(character => {
  const code = character.charCodeAt(0);
  return code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127;
}), 'Invalid text');
const mandatory = (max: number) => cleanText(max).refine(Boolean, 'Required');
const source = z.strictObject({
  utm_source: cleanText(100).optional(), utm_medium: cleanText(100).optional(), utm_campaign: cleanText(100).optional(),
});
export const demoInput = z.strictObject({
  submissionId: z.uuid(), fullName: mandatory(100), email: z.string().trim().email().max(254).toLowerCase(),
  phone: z.string().trim().regex(/^\+?[\d ()-]{8,24}$/).refine(value => /^\d{8,15}$/.test(value.replace(/\D/g, ''))),
  designation: cleanText(100).optional(), organizationName: mandatory(160), organizationType: mandatory(80),
  city: mandatory(100), state: mandatory(100), totalFlats: z.number().int().min(0).max(100000).optional(),
  existingSoftware: cleanText(160).optional(), interestedModules: z.array(mandatory(80)).max(12),
  preferredDate: z.iso.date().optional(), preferredTime: z.iso.time({ precision: -1 }).optional(),
  requirements: cleanText(2000).optional(), consent: z.literal(true), source: source.optional(),
}).superRefine((value, context) => {
  if (Boolean(value.preferredDate) !== Boolean(value.preferredTime)) {
    context.addIssue({ code: 'custom', path: ['preferredDate'], message: 'Provide both the preferred date and time' });
  }
});

const base = new Schema({
  submissionId: { type: String, required: true, unique: true, select: false },
  referenceNumber: { type: String, required: true, unique: true },
  fullName: String, email: String, phone: String, designation: String, organizationName: String, organizationType: String,
  city: String, state: String, totalFlats: Number, existingSoftware: String, interestedModules: [String],
  preferredDate: String, preferredTime: String, requirements: String, consent: Boolean,
  source: { utm_source: String, utm_medium: String, utm_campaign: String },
  status: { type: String, default: 'NEW', enum: leadStatuses },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  followUpDate: Date,
  notes: { type: [{ text: String, authorId: { type: Schema.Types.ObjectId, ref: 'User' }, createdAt: Date }], default: [], select: false },
}, { timestamps: true, strict: 'throw' });
base.index({ status: 1, createdAt: -1 });
export const DemoRequest = model('DemoRequest', base);

const status = z.enum(leadStatuses);
const listInput = z.strictObject({
  q: cleanText(100).optional(), status: status.optional(), page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const missing = () => new HttpError(404, 'DEMO_NOT_FOUND', 'Demo request unavailable');

export function registerDemoRoutes(app: Express, authorize: (req: Request) => Promise<{ id: string; platform: boolean }>,
  limit: (ip: string) => Promise<void>, policy: () => Promise<{ enabled: boolean; defaultStatus: 'NEW' | 'CONTACTED' }>) {
  const path = '/api/demo-requests';
  app.post(path, async (req, res) => {
    if (!req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
    await limit(req.ip ?? '');
    const input = demoInput.parse(req.body);
    const { enabled, defaultStatus } = await policy();
    if (!enabled) throw new HttpError(503, 'DEMO_BOOKING_UNAVAILABLE', 'Demo booking is temporarily unavailable');
    try {
      const referenceNumber = 'MYE-' + randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase();
      const lead = await DemoRequest.create({ ...input, referenceNumber, status: defaultStatus });
      respond(res, { referenceNumber: lead.referenceNumber }, 201, 'Demo request received');
    } catch (error) {
      if (typeof error !== 'object' || !error || !('code' in error) || error.code !== 11000) throw error;
      const existing = await DemoRequest.findOne({ submissionId: input.submissionId, email: input.email }).select('referenceNumber').lean();
      if (!existing) throw new HttpError(409, 'DEMO_CONFLICT', 'Demo request could not be saved. Try again.');
      respond(res, { referenceNumber: existing.referenceNumber }, 200, 'Demo request already received');
    }
  });
  function admin(method: 'get' | 'patch' | 'post', suffix: string, run: (req: Request, actorId: string) => Promise<unknown>) {
    app[method](path + suffix, async (req: Request, res: Response) => {
      const actor = await authorize(req);
      if (!actor.platform) throw new HttpError(403, 'PLATFORM_ACCESS_REQUIRED', 'Super Admin access is required');
      if (method !== 'get' && !req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
      respond(res, await run(req, actor.id));
    });
  }
  admin('get', '', async req => {
    const { q, page, limit, status } = listInput.parse(req.query);
    const term = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : undefined;
    const filter = { ...(status ? { status } : {}), ...(term ? { $or: [{ fullName: term }, { organizationName: term }, { email: term }, { referenceNumber: term }] } : {}) };
    const [items, total] = await Promise.all([
      DemoRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      DemoRequest.countDocuments(filter),
    ]);
    return { items, total, page, limit };
  });
  admin('get', '/stats', async () => {
    const counts = await DemoRequest.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
    const statuses = Object.fromEntries(leadStatuses.map(key => [key, counts.find(row => row._id === key)?.count ?? 0]));
    const total = counts.reduce((sum, row) => sum + row.count, 0);
    return { total, statuses, conversionRate: total ? 100 * (statuses.CONVERTED ?? 0) / total : 0 };
  });
  admin('get', '/:id', async req => {
    const lead = await DemoRequest.findById(objectId.parse(req.params.id)).select('+notes').lean();
    if (!lead) throw missing();
    return lead;
  });
  async function update(req: Request, changes: Record<string, unknown>) {
    const lead = await DemoRequest.findByIdAndUpdate(objectId.parse(req.params.id), changes, { returnDocument: 'after', runValidators: true }).select('+notes').lean();
    if (!lead) throw missing();
    return lead;
  }
  admin('patch', '/:id/status', async req => {
    const changes = z.strictObject({ status, followUpDate: z.iso.datetime().nullable().optional() }).parse(req.body);
    return update(req, { $set: changes });
  });
  admin('patch', '/:id/assign', async (req, actorId) => {
    const { assignedTo } = z.strictObject({ assignedTo: objectId.nullable() }).parse(req.body);
    if (assignedTo && !await User.exists({ _id: assignedTo, status: 'active', ...(assignedTo === actorId ? {} : { platformRoles: 'SUPER_ADMIN' }) })) {
      throw new HttpError(400, 'INVALID_ASSIGNEE', 'Select an active Super Admin');
    }
    return update(req, { $set: { assignedTo } });
  });
  admin('post', '/:id/notes', async (req, actorId) => {
    const { text } = z.strictObject({ text: mandatory(2000) }).parse(req.body);
    const _id = objectId.parse(req.params.id);
    const lead = await DemoRequest.findOneAndUpdate({ _id, 'notes.99': { $exists: false } },
      { $push: { notes: { text, authorId: actorId, createdAt: new Date() } } },
      { returnDocument: 'after', runValidators: true }).select('+notes').lean();
    if (lead) return lead;
    if (!await DemoRequest.exists({ _id })) throw missing();
    throw new HttpError(409, 'DEMO_NOTE_LIMIT', 'This request has reached its 100-note limit');
  });
}
