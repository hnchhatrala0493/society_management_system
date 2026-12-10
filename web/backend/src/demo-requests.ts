import { createHash, randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { model, Schema, type Types } from 'mongoose';
import type { Logger } from 'pino';
import { z } from 'zod';
import { User } from '../../../backend/src/auth/models';
import { HttpError, respond } from '../../../backend/src/http';
import { objectId } from '../../../backend/src/auth/schemas';
import { demoScheduled, requesterAcknowledgement, teamNotification, type DemoEmailSettings, type Mailer } from './demo-email';
import { AuditLog } from './setup/models';

/** Lead pipeline. "Trial" in the product brief is TRIAL_STARTED; NOT_INTERESTED is kept for existing records. */
export const leadStatuses = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'TRIAL_STARTED', 'CONVERTED', 'NOT_INTERESTED', 'CLOSED'] as const;
export const openStatuses = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'TRIAL_STARTED'] as const;
/** How long a repeat submission for the same email and society returns the existing lead instead of creating another. */
export const DUPLICATE_WINDOW_MS = 24 * 3_600_000;
/** Acknowledgement emails per recipient per day, so the public form cannot be used to flood an inbox. */
const REQUESTER_EMAILS_PER_DAY = 3;
export const EXPORT_LIMIT = 5000;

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

const deliveryStates = ['PENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;
const delivery = new Schema({ status: { type: String, enum: deliveryStates }, at: Date }, { _id: false, strict: 'throw' });
const base = new Schema({
  submissionId: { type: String, required: true, unique: true, select: false },
  referenceNumber: { type: String, required: true, unique: true },
  /** sha256(email + normalized society name): finds repeat submissions without storing another copy of personal data. */
  dedupeKey: { type: String, select: false },
  fullName: String, email: String, phone: String, designation: String, organizationName: String, organizationType: String,
  city: String, state: String, totalFlats: Number, existingSoftware: String, interestedModules: [String],
  preferredDate: String, preferredTime: String, requirements: String, consent: Boolean,
  source: { utm_source: String, utm_medium: String, utm_campaign: String },
  status: { type: String, default: 'NEW', enum: leadStatuses },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  followUpDate: Date,
  notes: { type: [{ text: String, authorId: { type: Schema.Types.ObjectId, ref: 'User' }, createdAt: Date }], default: [], select: false },
  emailDelivery: { team: delivery, requester: delivery, scheduled: delivery },
}, { timestamps: true, strict: 'throw' });
base.index({ status: 1, createdAt: -1 });
base.index({ dedupeKey: 1, createdAt: -1 }, { partialFilterExpression: { dedupeKey: { $type: 'string' } } });
base.index({ email: 1, createdAt: -1 });
base.index({ createdAt: -1 });
export const DemoRequest = model('DemoRequest', base);

const status = z.enum(leadStatuses);
const day = z.iso.date();
const filterFields = {
  q: cleanText(100).optional(), status: status.optional(), from: day.optional(), to: day.optional(),
  assigned: z.enum(['me', 'unassigned']).optional(), city: cleanText(100).optional(),
};
const orderedRange = (value: { from?: string; to?: string }) => !value.from || !value.to || value.from <= value.to;
const rangeIssue = { path: ['to'], message: 'The end date must be on or after the start date' };
const exportInput = z.strictObject(filterFields).refine(orderedRange, rangeIssue);
const listInput = z.strictObject({ ...filterFields, page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25) }).refine(orderedRange, rangeIssue);
type ListQuery = z.infer<typeof exportInput>;
const missing = () => new HttpError(404, 'DEMO_NOT_FOUND', 'Demo request unavailable');
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const dedupeKey = (email: string, organization: string) =>
  createHash('sha256').update(email.trim().toLowerCase() + '\u0000' + organization.trim().toLowerCase().replace(/\s+/g, ' ')).digest('hex');

/** IST calendar day boundaries, since leads are worked in India. */
const istDay = (value: string, end = false) => new Date(new Date(value + 'T00:00:00+05:30').getTime() + (end ? 86_400_000 : 0));

function listFilter(query: ListQuery, actorId: string) {
  const term = query.q ? new RegExp(escapeRegex(query.q), 'i') : undefined;
  const created = query.from || query.to ? { createdAt: { ...(query.from ? { $gte: istDay(query.from) } : {}), ...(query.to ? { $lt: istDay(query.to, true) } : {}) } } : {};
  return {
    ...(query.status ? { status: query.status } : {}),
    ...(term ? { $or: [{ fullName: term }, { organizationName: term }, { email: term }, { referenceNumber: term }, { city: term }] } : {}),
    ...(query.city ? { city: new RegExp('^' + escapeRegex(query.city) + '$', 'i') } : {}),
    ...(query.assigned === 'me' ? { assignedTo: actorId } : query.assigned === 'unassigned' ? { assignedTo: null } : {}),
    ...created,
  };
}

/** Spreadsheet-safe CSV cell: quotes, doubles quotes, and neutralizes formula prefixes (CSV injection). */
export const csvCell = (value: unknown) => {
  const text = value == null ? '' : value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join('; ') : String(value);
  return '"' + (/^[\s]*[=+\-@]|^[\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
};
const exportColumns: [string, (lead: Record<string, unknown>) => unknown][] = [
  ['Reference', lead => lead.referenceNumber], ['Received (UTC)', lead => lead.createdAt], ['Status', lead => lead.status],
  ['Full name', lead => lead.fullName], ['Business email', lead => lead.email], ['Contact number', lead => lead.phone],
  ['Designation', lead => lead.designation], ['Society', lead => lead.organizationName], ['Organization type', lead => lead.organizationType],
  ['City', lead => lead.city], ['State', lead => lead.state], ['Flats', lead => lead.totalFlats],
  ['Preferred date', lead => lead.preferredDate], ['Preferred time (IST)', lead => lead.preferredTime],
  ['Interested modules', lead => lead.interestedModules], ['Requirements', lead => lead.requirements],
  ['Follow-up / demo time (UTC)', lead => lead.followUpDate], ['Assigned to', lead => lead.assignedTo],
  ['UTM source', lead => (lead.source as Record<string, string> | undefined)?.utm_source],
  ['UTM campaign', lead => (lead.source as Record<string, string> | undefined)?.utm_campaign],
];

export type DemoEmailOptions = { mailer: Mailer; settings: DemoEmailSettings; logger?: Logger };

export function registerDemoRoutes(app: Express, authorize: (req: Request) => Promise<{ id: string; platform: boolean }>,
  limit: (ip: string) => Promise<void>, policy: () => Promise<{ enabled: boolean; defaultStatus: 'NEW' | 'CONTACTED' }>,
  email?: DemoEmailOptions) {
  const path = '/api/demo-requests';

  /** Records each email outcome on the lead so administrators can see whether contact succeeded. Never throws. */
  async function deliver(leadId: string | Types.ObjectId, channel: 'team' | 'requester' | 'scheduled', message: Parameters<Mailer['send']>[0] | null) {
    if (!email?.mailer.enabled || !message) {
      await DemoRequest.updateOne({ _id: leadId }, { $set: { ['emailDelivery.' + channel]: { status: 'SKIPPED', at: new Date() } } }).catch(() => undefined);
      return;
    }
    let state: (typeof deliveryStates)[number] = 'SENT';
    try { await email.mailer.send(message); }
    catch (error) {
      state = 'FAILED';
      // Log the failure class only: SMTP errors can echo recipient addresses.
      email.logger?.error({ channel, errorType: (error as Error)?.name, code: (error as { code?: string })?.code }, 'Demo request email failed');
    }
    await DemoRequest.updateOne({ _id: leadId }, { $set: { ['emailDelivery.' + channel]: { status: state, at: new Date() } } }).catch(() => undefined);
  }

  async function notifyNewLead(lead: InstanceType<typeof DemoRequest>) {
    const summary = lead.toObject() as Parameters<typeof teamNotification>[0];
    await deliver(lead._id, 'team', email?.settings.team.length ? teamNotification(summary, email.settings.team) : null);
    let requester: ReturnType<typeof requesterAcknowledgement> | null = null;
    if (email?.settings.requester) {
      // Counts this lead and the earlier ones only: emails go out after the response, so a later request may already be stored.
      const recent = await DemoRequest.countDocuments({ email: lead.email, createdAt: { $gt: new Date(Date.now() - 86_400_000) }, _id: { $lte: lead._id } });
      if (recent <= REQUESTER_EMAILS_PER_DAY) requester = requesterAcknowledgement(summary);
    }
    await deliver(lead._id, 'requester', requester);
  }

  app.post(path, async (req, res) => {
    if (!req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
    await limit(req.ip ?? '');
    const input = demoInput.parse(req.body);
    const { enabled, defaultStatus } = await policy();
    if (!enabled) throw new HttpError(503, 'DEMO_BOOKING_UNAVAILABLE', 'Demo booking is temporarily unavailable');
    const key = dedupeKey(input.email, input.organizationName);
    // A repeat request for the same society from the same email while the first is still open is not a new lead.
    const recent = await DemoRequest.findOne({ dedupeKey: key, status: { $in: openStatuses }, createdAt: { $gt: new Date(Date.now() - DUPLICATE_WINDOW_MS) } })
      .select('referenceNumber').lean();
    if (recent) return respond(res, { referenceNumber: recent.referenceNumber }, 200, 'Demo request already received');
    try {
      const referenceNumber = 'MYE-' + randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase();
      const lead = await DemoRequest.create({ ...input, referenceNumber, dedupeKey: key, status: defaultStatus,
        emailDelivery: { team: { status: 'PENDING' }, requester: { status: 'PENDING' } } });
      respond(res, { referenceNumber: lead.referenceNumber }, 201, 'Demo request received');
      // Email after the response: a slow or failing mail server never delays or fails the submission.
      void notifyNewLead(lead).catch(() => undefined);
    } catch (error) {
      if (typeof error !== 'object' || !error || !('code' in error) || error.code !== 11000) throw error;
      const existing = await DemoRequest.findOne({ submissionId: input.submissionId, email: input.email }).select('referenceNumber').lean();
      if (!existing) throw new HttpError(409, 'DEMO_CONFLICT', 'Demo request could not be saved. Try again.');
      respond(res, { referenceNumber: existing.referenceNumber }, 200, 'Demo request already received');
    }
  });

  const audit = (actorId: string, action: string, resourceId?: string | Types.ObjectId, changedFields?: string[]) =>
    AuditLog.create({ actorId, actorRole: 'SUPER_ADMIN', action, resourceType: 'demo_request', resourceId, changedFields });
  async function platformActor(req: Request) {
    const actor = await authorize(req);
    if (!actor.platform) throw new HttpError(403, 'PLATFORM_ACCESS_REQUIRED', 'Super Admin access is required');
    return actor;
  }
  function admin(method: 'get' | 'patch' | 'post', suffix: string, run: (req: Request, actorId: string) => Promise<unknown>) {
    app[method](path + suffix, async (req: Request, res: Response) => {
      const actor = await platformActor(req);
      if (method !== 'get' && !req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
      respond(res, await run(req, actor.id));
    });
  }
  admin('get', '', async (req, actorId) => {
    const { page, limit, ...query } = listInput.parse(req.query);
    const filter = listFilter(query, actorId);
    const [items, total] = await Promise.all([
      DemoRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      DemoRequest.countDocuments(filter),
    ]);
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  });
  admin('get', '/stats', async () => {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [counts, last30Days, upcoming] = await Promise.all([
      DemoRequest.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      DemoRequest.countDocuments({ createdAt: { $gte: since } }),
      DemoRequest.countDocuments({ status: 'DEMO_SCHEDULED', followUpDate: { $gte: new Date() } }),
    ]);
    const statuses = Object.fromEntries(leadStatuses.map(key => [key, counts.find(row => row._id === key)?.count ?? 0])) as Record<(typeof leadStatuses)[number], number>;
    const total = counts.reduce((sum, row) => sum + row.count, 0);
    return {
      total, statuses, conversionRate: total ? 100 * statuses.CONVERTED / total : 0,
      // Dashboard cards: pending = not yet contacted or awaiting a demo slot.
      pending: statuses.NEW + statuses.CONTACTED, scheduled: statuses.DEMO_SCHEDULED, upcomingDemos: upcoming,
      completed: statuses.DEMO_COMPLETED, trial: statuses.TRIAL_STARTED, converted: statuses.CONVERTED, last30Days,
    };
  });
  // CSV export. Registered before "/:id". Contains contact details, so it is audited and capped.
  app.get(path + '/export.csv', async (req, res) => {
    const actor = await platformActor(req);
    const query = exportInput.parse(req.query);
    const filter = listFilter(query, actor.id);
    const total = await DemoRequest.countDocuments(filter);
    if (total > EXPORT_LIMIT) throw new HttpError(422, 'EXPORT_TOO_LARGE', `Narrow the filters to at most ${EXPORT_LIMIT} requests (currently ${total})`);
    const leads = await DemoRequest.find(filter).sort({ createdAt: -1, _id: -1 }).lean();
    await audit(actor.id, 'demo_request.exported', undefined, Object.keys(query).filter(key => query[key as keyof ListQuery] !== undefined));
    const csv = '﻿' + [exportColumns.map(([label]) => csvCell(label)).join(','),
      ...leads.map(lead => exportColumns.map(([, pick]) => csvCell(pick(lead as unknown as Record<string, unknown>))).join(','))].join('\r\n') + '\r\n';
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="myegate-demo-requests-${new Date().toISOString().slice(0, 10)}.csv"`,
      'X-Content-Type-Options': 'nosniff' });
    res.status(200).send(csv);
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
  admin('patch', '/:id/status', async (req, actorId) => {
    const changes = z.strictObject({ status, followUpDate: z.iso.datetime().nullable().optional() }).parse(req.body);
    const before = await DemoRequest.findById(objectId.parse(req.params.id)).select('status followUpDate').lean();
    if (!before) throw missing();
    const lead = await update(req, { $set: changes });
    await audit(actorId, 'demo_request.status_changed', lead._id, Object.keys(changes));
    // Tell the requester when a demo is newly scheduled (or rescheduled) for a future time.
    const at = lead.followUpDate ? new Date(lead.followUpDate) : null;
    const rescheduled = before.status !== 'DEMO_SCHEDULED' || before.followUpDate?.getTime() !== at?.getTime();
    if (lead.status === 'DEMO_SCHEDULED' && at && at > new Date() && rescheduled && email?.settings.requester) {
      void deliver(lead._id, 'scheduled', demoScheduled(lead as Parameters<typeof demoScheduled>[0], at)).catch(() => undefined);
    }
    return lead;
  });
  admin('patch', '/:id/assign', async (req, actorId) => {
    const { assignedTo } = z.strictObject({ assignedTo: objectId.nullable() }).parse(req.body);
    if (assignedTo && !await User.exists({ _id: assignedTo, status: 'active', ...(assignedTo === actorId ? {} : { platformRoles: 'SUPER_ADMIN' }) })) {
      throw new HttpError(400, 'INVALID_ASSIGNEE', 'Select an active Super Admin');
    }
    const lead = await update(req, { $set: { assignedTo } });
    await audit(actorId, 'demo_request.assigned', lead._id, ['assignedTo']);
    return lead;
  });
  admin('post', '/:id/notes', async (req, actorId) => {
    const { text } = z.strictObject({ text: mandatory(2000) }).parse(req.body);
    const _id = objectId.parse(req.params.id);
    const lead = await DemoRequest.findOneAndUpdate({ _id, 'notes.99': { $exists: false } },
      { $push: { notes: { text, authorId: actorId, createdAt: new Date() } } },
      { returnDocument: 'after', runValidators: true }).select('+notes').lean();
    if (lead) {
      await audit(actorId, 'demo_request.note_added', _id, ['notes']);
      return lead;
    }
    if (!await DemoRequest.exists({ _id })) throw missing();
    throw new HttpError(409, 'DEMO_NOTE_LIMIT', 'This request has reached its 100-note limit');
  });
}

/** OpenAPI paths for the demo request endpoints (merged into /api/openapi.json). */
export function demoOpenApi() {
  const error = { $ref: '#/components/schemas/DemoError' };
  const json = (schema: object) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: object = { type: 'object' }) => ({ description, ...json({ type: 'object', properties: { success: { const: true }, message: { type: 'string' }, data: schema } }) });
  const errors = (...codes: number[]) => Object.fromEntries(codes.map(code => [String(code), { description: ({ 400: 'VALIDATION_ERROR', 401: 'Authentication required', 403: 'PLATFORM_ACCESS_REQUIRED', 404: 'DEMO_NOT_FOUND', 409: 'DEMO_CONFLICT or DEMO_NOTE_LIMIT', 415: 'UNSUPPORTED_BODY', 422: 'EXPORT_TOO_LARGE', 429: 'RATE_LIMITED', 503: 'DEMO_BOOKING_UNAVAILABLE' } as Record<number, string>)[code] ?? 'Error', ...json(error) }]));
  const secured = { security: [{ bearerAuth: [] }], tags: ['Demo requests (Super Admin)'] };
  const id = { name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-f0-9]{24}$' } };
  const filters = [
    { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'Name, society, email, city or reference' },
    { name: 'status', in: 'query', schema: { type: 'string', enum: leadStatuses } },
    { name: 'from', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Received on or after (IST day)' },
    { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Received on or before (IST day)' },
    { name: 'assigned', in: 'query', schema: { type: 'string', enum: ['me', 'unassigned'] } },
    { name: 'city', in: 'query', schema: { type: 'string' } },
  ];
  const lead = { type: 'object', properties: {
    _id: { type: 'string' }, referenceNumber: { type: 'string' }, fullName: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' },
    designation: { type: 'string' }, organizationName: { type: 'string' }, organizationType: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' },
    totalFlats: { type: 'integer' }, interestedModules: { type: 'array', items: { type: 'string' } }, preferredDate: { type: 'string', format: 'date' },
    preferredTime: { type: 'string' }, requirements: { type: 'string' }, status: { type: 'string', enum: leadStatuses }, assignedTo: { type: 'string', nullable: true },
    followUpDate: { type: 'string', format: 'date-time' }, emailDelivery: { type: 'object' }, createdAt: { type: 'string', format: 'date-time' },
    notes: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, authorId: { type: 'string' }, createdAt: { type: 'string' } } } },
  } };
  const body = (schema: object) => ({ required: true, ...json(schema) });
  return {
    schemas: {
      DemoError: { type: 'object', properties: { success: { const: false }, message: { type: 'string' }, error: { type: 'object', properties: { code: { type: 'string' }, details: {} } } } },
      DemoRequestInput: { type: 'object', additionalProperties: false, required: ['submissionId', 'fullName', 'email', 'phone', 'organizationName', 'organizationType', 'city', 'state', 'interestedModules', 'consent'],
        properties: { submissionId: { type: 'string', format: 'uuid', description: 'Client-generated idempotency key' }, fullName: { type: 'string', maxLength: 100 },
          email: { type: 'string', format: 'email' }, phone: { type: 'string', example: '+91 90000 00000' }, designation: { type: 'string' },
          organizationName: { type: 'string', maxLength: 160, description: 'Society name' }, organizationType: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' },
          totalFlats: { type: 'integer', minimum: 0, maximum: 100000 }, existingSoftware: { type: 'string' }, interestedModules: { type: 'array', maxItems: 12, items: { type: 'string' } },
          preferredDate: { type: 'string', format: 'date' }, preferredTime: { type: 'string', example: '10:30' }, requirements: { type: 'string', maxLength: 2000 },
          consent: { const: true }, source: { type: 'object', properties: { utm_source: { type: 'string' }, utm_medium: { type: 'string' }, utm_campaign: { type: 'string' } } } } },
      DemoRequest: lead,
    },
    paths: {
      '/api/demo-requests': {
        post: { tags: ['Demo requests (public)'], summary: 'Submit a demo request',
          description: 'Public. Rate limited to 8 per IP per hour. Idempotent on submissionId; a repeat for the same email and society within 24 hours returns the original reference. Returns only the reference number.',
          requestBody: body({ $ref: '#/components/schemas/DemoRequestInput' }),
          responses: { 201: ok('Created', { type: 'object', properties: { referenceNumber: { type: 'string' } } }), 200: ok('Already received (duplicate)', { type: 'object', properties: { referenceNumber: { type: 'string' } } }), ...errors(400, 409, 415, 429, 503) } },
        get: { ...secured, summary: 'List demo requests', parameters: [...filters, { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } }],
          responses: { 200: ok('Page of requests', { type: 'object', properties: { items: { type: 'array', items: lead }, total: { type: 'integer' }, page: { type: 'integer' }, limit: { type: 'integer' }, totalPages: { type: 'integer' } } }), ...errors(400, 401, 403) } },
      },
      '/api/demo-requests/stats': { get: { ...secured, summary: 'Lead dashboard counts', responses: { 200: ok('Counts', { type: 'object', properties: {
        total: { type: 'integer' }, pending: { type: 'integer' }, scheduled: { type: 'integer' }, upcomingDemos: { type: 'integer' }, completed: { type: 'integer' },
        trial: { type: 'integer' }, converted: { type: 'integer' }, last30Days: { type: 'integer' }, conversionRate: { type: 'number' }, statuses: { type: 'object' } } }), ...errors(401, 403) } } },
      '/api/demo-requests/export.csv': { get: { ...secured, summary: 'Export matching requests as CSV', description: `Audited. At most ${EXPORT_LIMIT} rows; formula-like cells are neutralized.`, parameters: filters,
        responses: { 200: { description: 'CSV file', content: { 'text/csv': { schema: { type: 'string' } } } }, ...errors(400, 401, 403, 422) } } },
      '/api/demo-requests/{id}': { get: { ...secured, summary: 'Request detail with follow-up notes', parameters: [id], responses: { 200: ok('Request', lead), ...errors(400, 401, 403, 404) } } },
      '/api/demo-requests/{id}/status': { patch: { ...secured, summary: 'Update lead status and follow-up or demo time',
        description: 'Scheduling a future demo (DEMO_SCHEDULED with followUpDate) emails the requester when requester emails are enabled.', parameters: [id],
        requestBody: body({ type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: leadStatuses }, followUpDate: { type: 'string', format: 'date-time', nullable: true } } }),
        responses: { 200: ok('Updated request', lead), ...errors(400, 401, 403, 404, 415) } } },
      '/api/demo-requests/{id}/assign': { patch: { ...secured, summary: 'Assign to a Super Admin', parameters: [id],
        requestBody: body({ type: 'object', additionalProperties: false, required: ['assignedTo'], properties: { assignedTo: { type: 'string', nullable: true } } }),
        responses: { 200: ok('Updated request', lead), ...errors(400, 401, 403, 404, 415) } } },
      '/api/demo-requests/{id}/notes': { post: { ...secured, summary: 'Add a follow-up note (max 100 per request)', parameters: [id],
        requestBody: body({ type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string', maxLength: 2000 } } }),
        responses: { 200: ok('Updated request', lead), ...errors(400, 401, 403, 404, 409, 415) } } },
    },
  };
}
