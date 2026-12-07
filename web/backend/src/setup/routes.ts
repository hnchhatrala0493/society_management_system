import type { Request } from 'express';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../../../../backend/src/auth/schemas';
import { HttpError } from '../../../../backend/src/http';
import { User } from '../../../../backend/src/auth/models';
import { Block, Flat, Society, SocietyMembership, residentTypes } from '../../../../backend/src/resident/models';
import { rulesOf } from '../../../../backend/src/society-settings/rules';
import { recordChange } from '../../../../backend/src/society-settings/service';
import { AdminGrant, forbidden, type Permission } from '../access';
import { Amenity, AuditLog, EmergencyContact, Floor, Gate, ParkingSlot, SocietyCommittee, SocietyDocument } from './models';
import * as schemas from './schemas';
import * as setup from './service';
import { registerSociety, type InvitationProvider } from './registration';
import { SocietySettings, settingDefaults } from './models';

const ok = z.object({});
const paged = z.strictObject({ page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });
const residentQuery = paged.extend({ residentType: z.enum(residentTypes).optional() });
const resourceModels = { blocks: Block, floors: Floor, flats: Flat, gates: Gate, parking: ParkingSlot, amenities: Amenity, emergency: EmergencyContact };
const resourceKey = z.enum(['blocks', 'floors', 'flats', 'gates', 'parking', 'amenities', 'emergency']);
const inputs = {
  blocks: z.strictObject({ blockName: z.string().trim().min(1).max(160), blockCode: schemas.blockCode,
    // 0 means the number of floors is not recorded.
    totalFloors: z.number().int().min(0).max(100).default(0), status: schemas.recordStatus.optional() }),
  floors: schemas.floorInput, flats: schemas.unitInput, gates: schemas.gateInput, parking: schemas.parkingInput,
  amenities: schemas.named, emergency: schemas.emergencyContact,
};
const editInputs = {
  blocks: inputs.blocks.pick({ blockName: true, status: true }).partial(),
  floors: schemas.floorInput.pick({ label: true }).partial(),
  flats: schemas.unitInput.pick({ flatType: true, status: true }).partial(),
  gates: schemas.gateInput.partial(), parking: schemas.parkingInput.partial(),
  amenities: schemas.named.partial(), emergency: schemas.emergencyContact.partial(),
};
const packageInput = z.strictObject({ version: z.number().int().nonnegative(), data: schemas.setup, allowDuplicate: z.boolean().optional() });
const summary = z.object({ blocks: z.number(), flats: z.number(), occupied: z.number(), vacant: z.number(), residents: z.number(), owners: z.number(), tenants: z.number(), administrators: z.number() });
const row = z.object({ id: objectId, name: z.string(), code: z.string(), status: z.string(), city: z.string().nullable(),
  address: z.string().nullable(), timezone: z.string().nullable(), type: z.string().nullable(), logo: z.string().nullable(),
  cover: z.string().nullable(), administrator: z.string().nullable(), summary,
  area: z.string().nullable(), state: z.string().nullable(), postalCode: z.string().nullable(), createdAt: z.string().nullable() });
const pagination = z.object({ page: z.number(), limit: z.number(), total: z.number() });
const windowed = z.object({ items: z.array(z.record(z.string(), z.unknown())), pagination });
const settingKeys = Object.keys(settingDefaults) as Array<keyof typeof settingDefaults>;
const settingFields = Object.fromEntries(settingKeys.map(key => [key, z.boolean()])) as Record<keyof typeof settingDefaults, z.ZodBoolean>;
const settingsInput = z.strictObject({
  ...z.object(settingFields).partial().shape,
  defaultLanguage: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).optional(),
  timezone: schemas.address.shape.timezone,
});
const controlledFeatures = {
  qrVisitorPassEnabled: 'visitors',
  maintenanceEnabled: 'maintenance',
  amenitiesEnabled: 'amenities',
  billingEnabled: 'billing',
  parkingEnabled: 'parking',
  dailyHelpEnabled: 'dailyHelp',
} satisfies Partial<Record<keyof typeof settingDefaults, string>>;
type FeatureSetting = keyof typeof controlledFeatures;
const settingsOutput = z.object({ ...settingFields, societyId: objectId, defaultLanguage: z.string(), timezone: z.string(),
  lockedFeatures: z.array(z.enum(Object.keys(controlledFeatures) as FeatureSetting[])) });

function lockedSettings(moduleConfig: unknown): FeatureSetting[] {
  const modules = moduleConfig as Record<string, boolean> | undefined;
  return (Object.keys(controlledFeatures) as FeatureSetting[]).filter(key => modules?.[controlledFeatures[key]] === false);
}

function settingsResponse(saved: object | null, society: Awaited<ReturnType<typeof own>>, locks: FeatureSetting[]) {
  return { ...settingDefaults, defaultLanguage: 'en', timezone: society.timezone ?? 'Asia/Kolkata',
    ...saved, societyId: society.id, ...Object.fromEntries(locks.map(key => [key, false])), lockedFeatures: locks };
}

const recordInUse = () => new HttpError(409, 'RECORD_IN_USE', 'This record has associated infrastructure or resident memberships');
/** Whether a record still has flats, floors or residents and so cannot be deactivated. */
async function inUse(key: keyof typeof resourceModels, societyId: string, record: Record<string, unknown>) {
  const recordId = String(record._id);
  return Boolean(key === 'blocks' ? await Flat.exists({ societyId, blockId: recordId }) || await Floor.exists({ societyId, blockId: recordId })
    : key === 'floors' ? await Flat.exists({ societyId, blockId: String(record.blockId), floorNumber: Number(record.floorNumber) })
      : key === 'flats' ? await SocietyMembership.exists({ societyId, flatId: recordId, status: { $in: ['APPROVED', 'PENDING', 'NEEDS_INFORMATION'] } }) : false);
}
/** Each flat's block and how many current owners and tenants it has. Counts only: names stay in the resident list. */
async function flatDetails(societyId: string, items: Array<Record<string, unknown>>) {
  const [blocks, people] = await Promise.all([
    Block.find({ societyId, _id: { $in: items.map(item => String(item.blockId)) } }).select('blockName').lean(),
    SocietyMembership.find({ societyId, flatId: { $in: items.map(item => String(item._id)) }, status: 'APPROVED',
      $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('flatId residentType').lean(),
  ]);
  const names = new Map(blocks.map(block => [String(block._id), block.blockName]));
  return items.map(item => {
    const count = (type: string) => people.filter(person => String(person.flatId) === String(item._id) && person.residentType === type).length;
    return { ...item, blockName: names.get(String(item.blockId)), owners: count('OWNER'), tenants: count('TENANT') };
  });
}

type Entry = { method: 'get' | 'post' | 'patch' | 'delete'; path: string; body?: z.ZodType; output: z.ZodType;
  run: (req: Request, actor: setup.Actor) => unknown };
const anyObject = z.record(z.string(), z.unknown());
const resourceModel = (key: keyof typeof resourceModels) => resourceModels[key] as unknown as Model<Record<string, unknown>>;
const oid = (id: string) => new Types.ObjectId(id);
const idFrom = (req: Request) => objectId.parse(req.params.id);
const docFrom = (req: Request) => objectId.parse(req.params.recordId);
const own = (actor: setup.Actor, req: Request) => setup.recordFor(actor, idFrom(req));
const writeable = async (actor: setup.Actor, req: Request) => {
  const society = await own(actor, req);
  if (society.status === 'ARCHIVED' || society.status === 'DRAFT' || society.setupLock) {
    throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Activate the society before changing operational records');
  }
  return society.id as string;
};

export async function listSocieties(actor: setup.Actor, input: z.infer<typeof schemas.listQuery>, accessibleIds?: Types.ObjectId[]) {
  const ids = actor.platform ? undefined : accessibleIds ?? [oid((await setup.activeSetup(actor)).id)];
  const scope = ids ? { _id: { $in: ids } } : {};
  const term = input.q ? new RegExp(input.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : undefined;
  const filter = { ...scope, status: input.status || { $ne: 'ARCHIVED' as const },
    ...(input.city ? { city: input.city } : {}), ...(input.state ? { state: input.state } : {}),
    ...(term ? { $or: [{ name: term }, { societyCode: term }, { city: term }] } : {}) };
  const [rows, total, statusRows, allIds] = await Promise.all([
    Society.find(filter).sort(input.sort === 'name' ? { name: 1, _id: 1 } : { createdAt: -1, _id: -1 })
      .skip((input.page - 1) * input.limit).limit(input.limit).lean(),
    Society.countDocuments(filter), Society.aggregate<{ _id: string; total: number }>([
      { $match: scope }, { $group: { _id: '$status', total: { $sum: 1 } } },
    ]), Society.find(scope).distinct('_id'),
  ]);
  const metrics = await setup.summaries(allIds);
  const grants = await AdminGrant.find({ societyId: { $in: rows.map(record => record._id) }, role: 'SOCIETY_ADMIN', status: 'APPROVED' })
    .select('societyId userId').sort({ _id: 1 }).lean();
  const names = new Map((await User.find({ _id: { $in: grants.map(grant => grant.userId) } }).select('fullName').lean()).map(user => [String(user._id), user.fullName]));
  const cities = rows.map(record => ({ id: String(record._id), name: record.name, code: record.societyCode, status: record.status,
    city: record.city ?? null, address: record.address ?? null, timezone: record.timezone ?? null, logo: record.logo ?? null,
    cover: record.cover ?? null, type: record.societyType ?? schemas.setup.safeParse(record.setup).data?.basic?.type ?? null,
    area: record.addressDetails?.area ?? schemas.setup.safeParse(record.setup).data?.address?.area ?? null,
    state: record.state ?? null, postalCode: record.postalCode ?? null, createdAt: record.createdAt?.toISOString() ?? null,
    administrator: names.get(String(grants.find(grant => String(grant.societyId) === String(record._id))?.userId)) ?? null,
    summary: metrics.get(String(record._id)),
  }));
  const count = (status: string) => statusRows.find(item => item._id === status)?.total ?? 0;
  const values = [...metrics.values()];
  return { items: cities, pagination: { page: input.page, limit: input.limit, total },
    totals: { all: allIds.length, active: count('ACTIVE'), inactive: count('INACTIVE'), suspended: count('SUSPENDED'), drafts: count('DRAFT'),
      flats: values.reduce((n, value) => n + value.flats, 0), residents: values.reduce((n, value) => n + value.residents, 0) } };
}

export function setupRoutes(actorFor: (req: Request) => Promise<setup.Actor>, context: (req: Request, permission?: Permission) => Promise<{ id: string; role: string }>, invitationProvider?: InvitationProvider) {
  const residentList = (path: string, mode: 'setup' | 'directory' | 'export'): Entry => ({
    method: 'get', path, output: windowed, run: async (req, actor) => {
      const active = await context(req, 'residents:read');
      if (active.id !== idFrom(req)) throw forbidden();
      if (actor.platform) {
        await setup.audit(actor, active.id, mode === 'export' ? 'residents.exported' : 'residents.list.viewed');
      } else if (mode === 'setup') await own(actor, req);
      const { page, limit, residentType } = residentQuery.parse(req.query), societyId = oid(idFrom(req));
      const filter = { societyId, residentType: residentType ?? { $in: residentTypes }, status: 'APPROVED' as const,
        $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] };
      const [items, total] = await Promise.all([
        SocietyMembership.aggregate([{ $match: filter }, { $sort: { _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
          { $lookup: { from: User.collection.name, localField: 'userId', foreignField: '_id',
            pipeline: [{ $project: { fullName: 1, status: 1 } }], as: 'user' } },
          { $lookup: { from: Flat.collection.name, localField: 'flatId', foreignField: '_id',
            pipeline: [{ $match: { societyId } }, { $project: { flatNumber: 1 } }], as: 'flat' } },
          { $project: { residentType: 1, fullName: { $first: '$user.fullName' }, accountStatus: { $first: '$user.status' },
            flatNumber: { $first: '$flat.flatNumber' }, ...(mode === 'directory' && { userId: 1 }) } }]),
        SocietyMembership.countDocuments(filter),
      ]);
      return { items, pagination: { page, limit, total } };
    },
  });
  const entries: Entry[] = [
    { method: 'get', path: '/admin/society-setup', output: z.object({ items: z.array(row), pagination,
      totals: z.object({ all: z.number(), active: z.number(), inactive: z.number(), suspended: z.number(), drafts: z.number(), flats: z.number(), residents: z.number() }) }),
      run: (req, actor) => listSocieties(actor, schemas.listQuery.parse(req.query)) },
    { method: 'post', path: '/admin/societies', body: schemas.setup, output: z.object({ id: objectId, code: z.string(), version: z.number() }),
      run: (req, actor) => setup.createDraft(actor, schemas.setup.parse(req.body)) },
    { method: 'get', path: '/admin/societies/:id', output: anyObject, run: async (req, actor) => {
      const record = await own(actor, req);
      const metrics = await setup.summaries([record._id]);
      return { id: record.id, name: record.name, code: record.societyCode, status: record.status, version: record.setupVersion,
        data: setup.readSetup(record), contact: record.contact, slug: record.slug, summary: metrics.get(record.id) };
    } },
    { method: 'patch', path: '/admin/societies/:id', body: packageInput, output: z.object({ version: z.number() }),
      run: (req, actor) => { const input = packageInput.parse(req.body); return setup.saveSetup(actor, idFrom(req), input.version, input.data, input.allowDuplicate); } },
    { method: 'get', path: '/admin/societies/:id/settings', output: anyObject, run: async (req, actor) => setup.readSetup(await own(actor, req)) },
    { method: 'patch', path: '/admin/societies/:id/settings', body: packageInput, output: z.object({ version: z.number() }),
      run: (req, actor) => { const input = packageInput.parse(req.body); return setup.saveSetup(actor, idFrom(req), input.version, input.data, input.allowDuplicate); } },
    { method: 'get', path: '/admin/societies/:id/summary', output: summary, run: async (req, actor) => {
      const record = await own(actor, req);
      return (await setup.summaries([record._id])).get(record.id);
    } },
    { method: 'post', path: '/admin/societies/:id/preview', body: schemas.setup, output: z.array(anyObject),
      run: async (req, actor) => { await own(actor, req); return setup.preview(schemas.setup.parse(req.body)); } },
    { method: 'post', path: '/admin/societies/:id/activate', output: ok, run: (req, actor) => setup.activate(actor, idFrom(req)) },
    { method: 'patch', path: '/admin/societies/:id/status', body: schemas.statusChange, output: ok,
      run: (req, actor) => setup.changeStatus(actor, idFrom(req), schemas.statusChange.parse(req.body).status) },
    { method: 'get', path: '/admin/societies/:id/committee', output: z.array(anyObject), run: async (req, actor) => {
      await own(actor, req); return SocietyCommittee.find({ societyId: idFrom(req) }).select('phone position acceptedAt').sort({ createdAt: -1 }).limit(100).lean();
    } },
    { method: 'post', path: '/admin/societies/:id/committee', body: schemas.committeeEntry, output: ok, run: async (req, actor) => {
      const id = await writeable(actor, req), entry = schemas.committeeEntry.parse(req.body);
      if (entry.position === 'ADMINISTRATOR' && !actor.platform) throw forbidden();
      if (!actor.platform && !(await rulesOf(id)).security.committeeRoles.includes(entry.position)) throw new HttpError(409, 'ROLE_NOT_APPROVED', 'Your society settings do not allow inviting this role');
      await setup.invite(id, entry);
      await setup.audit(actor, id, 'committee.invited');
    } },
    { method: 'delete', path: '/admin/societies/:id/committee/:recordId', output: ok, run: async (req, actor) => {
      const id = await writeable(actor, req);
      const result = await SocietyCommittee.deleteOne({ societyId: id, _id: docFrom(req), userId: { $exists: false }, acceptedAt: { $exists: false } });
      if (!result.deletedCount) throw new HttpError(409, 'INVITE_UNAVAILABLE', 'Only pending invitations can be withdrawn');
      await setup.audit(actor, id, 'committee.invitation.withdrawn', docFrom(req));
    } },
    { method: 'get', path: '/admin/societies/:id/documents', output: z.array(anyObject), run: async (req, actor) => {
      await own(actor, req); return SocietyDocument.find({ societyId: idFrom(req) }).select('name kind mime bytes createdAt').sort({ createdAt: -1 }).limit(100).lean();
    } },
    { method: 'post', path: '/admin/societies/:id/documents', body: schemas.documentUpload, output: z.object({ id: objectId }),
      run: (req, actor) => setup.upload(actor, idFrom(req), schemas.documentUpload.parse(req.body)) },
    { method: 'get', path: '/admin/societies/:id/documents/:recordId', output: anyObject, run: async (req, actor) => {
      await own(actor, req);
      const doc = await SocietyDocument.findOne({ societyId: idFrom(req), _id: docFrom(req) }).select('name mime +content');
      if (!doc) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', 'Document unavailable');
      await setup.audit(actor, idFrom(req), 'society.document.downloaded', doc.id);
      return { name: doc.name, mime: doc.mime, content: doc.content.toString('base64') };
    } },
    { method: 'delete', path: '/admin/societies/:id/documents/:recordId', output: ok, run: async (req, actor) => {
      const record = await own(actor, req);
      if (record.status === 'ARCHIVED') throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Archived societies are read-only');
      const id = docFrom(req);
      const result = await SocietyDocument.deleteOne({ _id: id, societyId: record.id });
      if (!result.deletedCount) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', 'Document unavailable');
      await setup.audit(actor, record.id, 'society.document.removed', id);
    } },
    residentList('/admin/societies/:id/members', 'setup'),
    { method: 'get', path: '/admin/societies/:id/audit-logs', output: windowed, run: async (req, actor) => {
      await own(actor, req); const { page, limit } = paged.parse(req.query), filter = { societyId: idFrom(req) };
      const [items, total] = await Promise.all([AuditLog.find(filter).select('actorId actorRole action resourceType resourceId changedFields createdAt').sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit).limit(limit).lean(), AuditLog.countDocuments(filter)]);
      return { items, pagination: { page, limit, total } };
    } },
    { method: 'get', path: '/admin/societies/:id/records/:resource', output: windowed, run: async (req, actor) => {
      await own(actor, req);
      const { page, limit } = paged.parse(req.query);
      const key = resourceKey.parse(req.params.resource), model = resourceModel(key), filter = { societyId: idFrom(req) };
      const [items, total] = await Promise.all([model.find(filter).sort({ createdAt: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), model.countDocuments(filter)]);
      return { items: key === 'flats' ? await flatDetails(idFrom(req), items) : items, pagination: { page, limit, total } };
    } },
    { method: 'post', path: '/admin/societies/:id/records/:resource', body: z.union(Object.values(inputs)), output: z.object({ id: objectId }), run: async (req, actor) => {
      const id = await writeable(actor, req), resource = resourceKey.parse(req.params.resource);
      const input = inputs[resource].parse(req.body);
      if ('blockId' in input && !await Block.exists({ _id: input.blockId, societyId: id, status: 'ACTIVE' })) {
        throw new HttpError(400, 'INVALID_BLOCK', 'Select an active block in this society');
      }
      if (resource === 'flats' && 'blockId' in input && !await Floor.exists({ societyId: id, blockId: input.blockId, floorNumber: input.floorNumber, status: { $ne: 'INACTIVE' } })) {
        throw new HttpError(400, 'INVALID_FLOOR', 'Create the floor in this block before adding flats');
      }
      const model = resourceModel(resource);
      const entry = await model.create({ ...input, societyId: id });
      await setup.audit(actor, id, resource + '.created', entry.id);
      return { id: entry.id };
    } },
    { method: 'patch', path: '/admin/societies/:id/records/:resource/:recordId', body: z.union(Object.values(editInputs)), output: ok, run: async (req, actor) => {
      const id = await writeable(actor, req), key = resourceKey.parse(req.params.resource), recordId = docFrom(req);
      const fields = editInputs[key].parse(req.body);
      if (!Object.keys(fields).length) throw new HttpError(400, 'EMPTY_EDIT', 'Choose a field to edit');
      if ('status' in fields) {
        const record = await resourceModel(key).findOne({ societyId: id, _id: recordId }).lean();
        if (record && fields.status === 'INACTIVE' && record.status !== 'INACTIVE' && await inUse(key, id, record)) throw recordInUse();
        if (record && fields.status === 'ACTIVE' && key === 'flats' && !await Block.exists({ _id: String(record.blockId), societyId: id, status: 'ACTIVE' })) {
          throw new HttpError(409, 'BLOCK_INACTIVE', 'Activate the block before its flats');
        }
      }
      const result = await resourceModel(key).updateOne({ societyId: id, _id: recordId }, { $set: fields }, { runValidators: true });
      if (!result.matchedCount) throw new HttpError(404, 'RECORD_NOT_FOUND', 'Record unavailable');
      await setup.audit(actor, id, key + '.updated', recordId);
    } },
    { method: 'delete', path: '/admin/societies/:id/records/:resource/:recordId', output: ok, run: async (req, actor) => {
      const id = await writeable(actor, req), key = resourceKey.parse(req.params.resource), recordId = docFrom(req);
      const model = resourceModel(key);
      const record = await model.findOne({ societyId: id, _id: recordId }).lean();
      if (!record) throw new HttpError(404, 'RECORD_NOT_FOUND', 'Record unavailable');
      if (await inUse(key, id, record)) throw recordInUse();
      await model.updateOne({ societyId: id, _id: recordId }, { $set: { status: 'INACTIVE' } }, { runValidators: true });
      await setup.audit(actor, id, key + '.deactivated', recordId);
    } },
  ];
  const alias = (method: Entry['method'], original: string, path: string) => {
    const entry = entries.find(item => item.method === method && item.path === original)!;
    return { ...entry, path };
  };
  const base = '/admin/societies/:id';
  const platform = '/super-admin/societies';
  const platformEntries = [
    { method: 'get' as const, path: '/super-admin/dashboard', output: anyObject, async run(_req: Request, actor: setup.Actor) {
      const since = new Date();
      since.setUTCDate(1);
      since.setUTCHours(0, 0, 0, 0);
      const year = new Date(since);
      year.setUTCMonth(year.getUTCMonth() - 11);
      const [listing, administrators, registrations, statuses] = await Promise.all([
        listSocieties(actor, schemas.listQuery.parse({ sort: 'newest', limit: 6 })),
        AdminGrant.distinct('userId', { role: 'SOCIETY_ADMIN', status: 'APPROVED' }),
        Society.aggregate<{ _id: string; total: number }>([
          { $match: { createdAt: { $gte: year } } },
          { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, total: { $sum: 1 } } },
        ]),
        Society.aggregate<{ _id: string; total: number }>([{ $group: { _id: '$status', total: { $sum: 1 } } }]),
      ]);
      const months = Array.from({ length: 12 }, (_, i) => {
        const date = new Date(year);
        date.setUTCMonth(date.getUTCMonth() + i);
        const month = date.toISOString().slice(0, 7);
        return { month, total: registrations.find(item => item._id === month)?.total ?? 0 };
      });
      const registrationsBeforeWindow = await Society.countDocuments({ createdAt: { $lt: year } });
      let cumulative = registrationsBeforeWindow;
      return { ...listing, administrators: administrators.length, months: months.map(month => ({ ...month, cumulative: cumulative += month.total })), statuses };
    } },
    alias('get', '/admin/society-setup', platform),
    { method: 'post' as const, path: platform, body: schemas.registration, output: anyObject,
      run: (req: Request, actor: setup.Actor) => registerSociety(actor, schemas.registration.parse(req.body), invitationProvider) },
    alias('get', base, platform + '/:id'), alias('patch', base, platform + '/:id'),
    alias('get', base + '/summary', platform + '/:id/statistics'),
    alias('get', base + '/audit-logs', platform + '/:id/audit-logs'),
  ];
  const activeEntries = [
    alias('get', base, '/admin/society'),
    { method: 'get' as const, path: '/admin/society/settings', output: settingsOutput, async run(req: Request, actor: setup.Actor) {
      const society = await own(actor, req);
      const saved = await SocietySettings.findOne({ societyId: society.id }).select('-_id -__v').lean();
      return settingsResponse(saved, society, lockedSettings(society.moduleConfig));
    } },
    { method: 'patch' as const, path: '/admin/society/settings', body: settingsInput, output: settingsOutput, async run(req: Request, actor: setup.Actor) {
      const society = await own(actor, req);
      const changes = settingsInput.parse(req.body);
      const locks = lockedSettings(society.moduleConfig);
      if (locks.some(key => changes[key] === true)) {
        throw new HttpError(409, 'PLATFORM_FEATURE_DISABLED', 'A platform-disabled feature cannot be enabled in society settings');
      }
      for (const key of locks) delete changes[key];
      if (!Object.keys(changes).length) {
        const current = await SocietySettings.findOne({ societyId: society.id }).select('-_id -__v').lean();
        return settingsResponse(current, society, locks);
      }
      const before = settingsResponse(await SocietySettings.findOne({ societyId: society.id }).select('-_id -__v').lean(), society, locks) as Record<string, unknown>;
      const settings = await SocietySettings.findOneAndUpdate({ societyId: society.id },
        { $set: changes, ...(!changes.timezone ? { $setOnInsert: { timezone: society.timezone ?? 'Asia/Kolkata' } } : {}) },
        { upsert: true, returnDocument: 'after', runValidators: true }).select('-_id -__v').lean();
      await setup.audit(actor, society.id, 'society.settings.updated', society.id, Object.keys(changes));
      await recordChange({ id: actor.id, societyId: society.id, source: 'ADMIN_WEB' }, { key: 'switches', title: 'Feature switches' }, before, changes);
      return settingsResponse(settings, society, locks);
    } },
    residentList('/admin/residents', 'directory'),
    residentList('/admin/residents/export', 'export'),
  ];
  return [...entries, ...platformEntries, ...activeEntries].map(entry => ({
    ...entry, authenticated: true, id: entry.path.includes(':id'),
    permission: entry.path.startsWith('/super-admin/') ? 'platform administrator' : 'authorized society administrator',
    queryParameters: [...(entry.method === 'get' && [platform, '/admin/society-setup'].includes(entry.path)
      ? Object.entries(schemas.listQuery.shape).map(([name, schema]) => ({ name, in: 'query', required: false, schema: z.toJSONSchema(schema) }))
      : []), ...(entry.method === 'get' && [base + '/members', '/admin/residents', '/admin/residents/export'].includes(entry.path)
      ? Object.entries(residentQuery.shape).map(([name, schema]) => ({ name, in: 'query', required: false, schema: z.toJSONSchema(schema) }))
      : []), ...[...entry.path.matchAll(/:(recordId|resource)/g)].map(match => ({
      name: match[1], in: 'path', required: true, schema: match[1] === 'resource' ? z.toJSONSchema(resourceKey) : z.toJSONSchema(objectId),
    }))],
    async run(req: Request) {
      const actor = await actorFor(req);
      const residentsRead = entry.path === '/admin/residents' || entry.path === '/admin/residents/export';
      if (!actor.platform && !residentsRead && !(await setup.writableIds(actor.id)).length) throw forbidden();
      if (entry.path.startsWith('/super-admin/') && !actor.platform) throw forbidden();
      if (activeEntries.some(item => item.path === entry.path)) {
        if (!residentsRead) z.strictObject({}).parse(req.query);
        const active = await context(req, residentsRead ? 'residents:read' : undefined);
        if (entry.path === '/admin/residents/export') await context(req, 'residents:export');
        if (!residentsRead && active.role !== 'SOCIETY_ADMIN') throw forbidden();
        req.params.id = active.id;
      }
      try { return await entry.run(req, actor); }
      catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
          throw new HttpError(409, 'DUPLICATE_RECORD', 'An entry with this code or name already exists');
        }
        throw error;
      }
    },
  }));
}
