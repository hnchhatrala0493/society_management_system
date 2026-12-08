import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { administeredSocietyIds, allows, authorityFor, forbidden, isPlatformAdmin, requirePermission } from '../access/authority.js';
import { conflict, cursorQuery, define, isDuplicate, notFound, page } from '../core/routes.js';
import { findSocieties } from '../locations/routes.js';
import { audit, Floor, Gate, SecurityGuard, settingDefaults, SocietySettings } from '../platform/models.js';
import { Block, Flat, Society, SocietyMembership, validTimezone } from '../resident/models.js';
import { authorizedFlat, memberships } from '../resident/service.js';
import { recordChange, requireSocietyAdmin } from '../society-settings/service.js';
import { describeMemberships, formatFlat } from '../residents/views.js';

const label = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const optionalText = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}<>]*$/u).optional();
const timezone = z.string().max(64).refine(validTimezone, 'Invalid timezone');
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/);
const contact = z.strictObject({ officeMobile: optionalText(20), officeEmail: z.email().max(254).optional(), emergencyMobile: optionalText(20),
  securityMobile: optionalText(20), website: z.url({ protocol: /^https$/ }).max(200).optional() });
const societyFields = {
  name: label(120), description: optionalText(1000), address: optionalText(300), city: optionalText(80), state: optionalText(80),
  postalCode: optionalText(12), timezone: timezone.optional(), contact: contact.optional(),
};
const createSociety = z.strictObject({ ...societyFields, societyCode: code, country: z.string().regex(/^[A-Z]{2}$/).default('IN') });
const updateSociety = z.strictObject({ ...societyFields, name: societyFields.name.optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED']).optional() })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const settingsInput = z.strictObject({
  ...Object.fromEntries(Object.keys(settingDefaults).map(key => [key, z.boolean().optional()])) as Record<keyof typeof settingDefaults, z.ZodOptional<z.ZodBoolean>>,
  defaultLanguage: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional(), timezone: timezone.optional(),
}).refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const societyList = z.strictObject({ ...cursorQuery, status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED']).optional(),
  /** With a city: societies there that accept join requests, instead of the caller's own. */
  cityId: objectId.optional(), search: z.string().trim().max(60).regex(/^[^\p{Cc}<>]*$/u).optional() })
  .refine(value => value.cityId || !value.search, 'search needs a cityId');
const bySociety = z.strictObject({ societyId: objectId, status: z.enum(['ACTIVE', 'INACTIVE']).optional() });
const blockInput = z.strictObject({ societyId: objectId, blockName: label(60), blockCode: code, totalFloors: z.number().int().min(0).max(200),
  createFloors: z.boolean().default(false) });
const blockChanges = z.strictObject({ blockName: label(60).optional(), totalFloors: z.number().int().min(0).max(200).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const floorInput = z.strictObject({ blockId: objectId, floorNumber: z.number().int().min(-5).max(200), label: optionalText(40) });
const floorChanges = z.strictObject({ label: optionalText(40), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const flatInput = z.strictObject({ blockId: objectId, flatNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9/-]{0,15}$/),
  floorNumber: z.number().int().min(-5).max(200), flatType: optionalText(20) });
const flatChanges = z.strictObject({ flatType: optionalText(20), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const flatList = z.strictObject({ ...cursorQuery, societyId: objectId, blockId: objectId.optional(), q: z.string().trim().max(16).optional() });

type SocietyDoc = { _id: unknown; name: string; societyCode: string; status: string; city?: string | null; state?: string | null;
  postalCode?: string | null; address?: string | null; country?: string | null; timezone?: string | null; description?: string | null;
  logo?: string | null; contact?: Record<string, unknown> | null };
const societyView = (row: SocietyDoc) => ({
  id: String(row._id), name: row.name, societyCode: row.societyCode, status: row.status, description: row.description ?? null,
  address: row.address ?? null, city: row.city ?? null, state: row.state ?? null, postalCode: row.postalCode ?? null,
  country: row.country ?? null, timezone: row.timezone ?? null, logo: row.logo ?? null, contact: row.contact ?? {},
});
const blockView = (row: { _id: unknown; societyId: unknown; blockName: string; blockCode: string; totalFloors: number; status: string }) => ({
  id: String(row._id), societyId: String(row.societyId), name: row.blockName, code: row.blockCode, totalFloors: row.totalFloors, status: row.status });
const floorView = (row: { _id: unknown; societyId: unknown; blockId: unknown; floorNumber: number; label?: string | null; status: string }) => ({
  id: String(row._id), societyId: String(row.societyId), blockId: String(row.blockId), floorNumber: row.floorNumber, label: row.label ?? null, status: row.status });

async function settingsFor(societyId: string) {
  const row = await SocietySettings.findOne({ societyId }).lean();
  const values: Record<string, unknown> = { ...settingDefaults, defaultLanguage: 'en', timezone: 'Asia/Kolkata' };
  for (const key of Object.keys(values)) values[key] = (row as Record<string, unknown> | null)?.[key] ?? values[key];
  return values;
}
async function loadBlock(id: string) {
  const row = await Block.findById(objectId.parse(id)).lean();
  if (!row) throw notFound('Block');
  return row;
}
async function loadFlat(id: string) {
  const row = await Flat.findById(objectId.parse(id)).lean();
  if (!row) throw notFound('Flat');
  return row;
}

export function societyRoutes() {
  return [
    define({ method: 'post', path: '/societies', tag: 'Societies', summary: 'Create a society', roles: 'SUPER_ADMIN', body: createSociety, status: 201,
      run: async ({ identity, body }) => {
        if (!await isPlatformAdmin(identity.claims.sub)) throw forbidden();
        try {
          const row = await Society.create({ ...body, status: 'ACTIVE', createdBy: identity.claims.sub });
          await SocietySettings.create({ societyId: row._id, ...(body.timezone && { timezone: body.timezone }) });
          await audit({ societyId: String(row._id), actorId: identity.claims.sub, action: 'society.created', actorRole: 'SUPER_ADMIN', resourceType: 'Society', resourceId: String(row._id) });
          return societyView(row.toObject());
        } catch (error) {
          if (isDuplicate(error)) throw conflict('SOCIETY_CODE_TAKEN', 'Society code already in use');
          throw error;
        }
      } }),

    define({ method: 'get', path: '/societies', tag: 'Societies', summary: 'Societies you administer, guard or live in (all societies for SUPER_ADMIN). With cityId: societies of that city you can ask to join',
      query: societyList, run: async ({ identity, query }) => {
        if (query.cityId) return findSocieties({ cityId: query.cityId, q: query.search || undefined, page: 1, limit: query.limit });
        const platform = await isPlatformAdmin(identity.claims.sub);
        const filter: Record<string, unknown> = {};
        if (!platform) {
          const ids = [...new Set([...await administeredSocietyIds(identity.claims.sub), ...(await memberships(identity.claims.sub)).map(row => row.society.id)])];
          Object.assign(filter, { _id: { $in: ids }, status: 'ACTIVE' });
        } else if (query.status) filter.status = query.status;
        if (query.before) filter._id = { ...(filter._id as object), $lt: query.before };
        const rows = await Society.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean();
        return page(rows.map(row => societyView(row as SocietyDoc)), query.limit);
      } }),

    define({ method: 'get', path: '/societies/:id', tag: 'Societies', summary: 'Society details', roles: 'Any role in the society',
      run: async ({ identity, params }) => {
        const id = objectId.parse(params.id);
        await requirePermission(identity.claims.sub, id, 'societies:read');
        const row = await Society.findById(id).lean();
        if (!row) throw notFound('Society');
        return societyView(row as SocietyDoc);
      } }),

    define({ method: 'patch', path: '/societies/:id', tag: 'Societies', summary: 'Edit society profile. Status changes need SUPER_ADMIN',
      roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER, SUPER_ADMIN', body: updateSociety, run: async ({ identity, params, body }) => {
        const id = objectId.parse(params.id);
        const authority = await requirePermission(identity.claims.sub, id, 'societies:update');
        if (body.status && !authority.platform) throw forbidden('Only a platform administrator can change society status');
        const row = await Society.findByIdAndUpdate(id, { $set: { ...body, updatedBy: identity.claims.sub } }, { returnDocument: 'after', runValidators: true }).lean();
        if (!row) throw notFound('Society');
        await audit({ societyId: id, actorId: identity.claims.sub, action: 'society.updated', resourceType: 'Society', resourceId: id, changedFields: Object.keys(body) });
        return societyView(row as SocietyDoc);
      } }),

    define({ method: 'get', path: '/societies/:id/settings', tag: 'Societies', summary: 'Feature switches of a society', roles: 'SOCIETY_ADMIN',
      run: async ({ identity, params }) => {
        const id = objectId.parse(params.id);
        await requireSocietyAdmin(identity.claims.sub, id);
        return settingsFor(id);
      } }),

    define({ method: 'patch', path: '/societies/:id/settings', tag: 'Societies', summary: 'Change the feature switches of a society', roles: 'SOCIETY_ADMIN',
      body: settingsInput, run: async ({ identity, params, body }) => {
        const id = objectId.parse(params.id);
        await requireSocietyAdmin(identity.claims.sub, id);
        const before = await settingsFor(id);
        await SocietySettings.updateOne({ societyId: id }, { $set: { ...body, updatedBy: identity.claims.sub } }, { upsert: true, runValidators: true });
        await recordChange({ id: identity.claims.sub, societyId: id, source: 'RESIDENT_APP' }, { key: 'switches', title: 'Feature switches' }, before, { ...before, ...body });
        await audit({ societyId: id, actorId: identity.claims.sub, action: 'society.settings_updated', resourceType: 'SocietySettings', changedFields: Object.keys(body) });
        return settingsFor(id);
      } }),

    define({ method: 'get', path: '/societies/:id/summary', tag: 'Societies', summary: 'Counts for the society overview', roles: 'Society staff',
      run: async ({ identity, params }) => {
        const id = objectId.parse(params.id);
        const authority = await requirePermission(identity.claims.sub, id, 'societies:read');
        if (!allows(authority, 'structure:read')) throw forbidden();
        const [blocks, flats, occupied, residents, pendingJoinRequests, gates, guards] = await Promise.all([
          Block.countDocuments({ societyId: id, status: 'ACTIVE' }), Flat.countDocuments({ societyId: id, status: 'ACTIVE' }),
          SocietyMembership.distinct('flatId', { societyId: id, status: 'APPROVED' }).then(rows => rows.length),
          SocietyMembership.countDocuments({ societyId: id, status: 'APPROVED' }),
          SocietyMembership.countDocuments({ societyId: id, status: 'PENDING' }),
          Gate.countDocuments({ societyId: id, status: 'ACTIVE' }), SecurityGuard.countDocuments({ societyId: id, status: 'ACTIVE' }),
        ]);
        return { blocks, flats, occupiedFlats: occupied, vacantFlats: Math.max(0, flats - occupied), residents, pendingJoinRequests, gates, guards };
      } }),

    // Blocks (wings)
    define({ method: 'post', path: '/blocks', tag: 'Structure', summary: 'Create a block or wing', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: blockInput, status: 201,
      run: async ({ identity, body }) => {
        const { createFloors, ...fields } = body;
        await requirePermission(identity.claims.sub, body.societyId, 'structure:manage');
        try {
          const row = await Block.create(fields);
          if (createFloors) await Floor.insertMany(Array.from({ length: body.totalFloors + 1 }, (_, floorNumber) => ({
            societyId: body.societyId, blockId: row._id, floorNumber, label: floorNumber === 0 ? 'Ground' : 'Floor ' + floorNumber })), { ordered: false });
          await audit({ societyId: body.societyId, actorId: identity.claims.sub, action: 'block.created', resourceType: 'Block', resourceId: String(row._id) });
          return blockView(row);
        } catch (error) {
          if (isDuplicate(error)) throw conflict('BLOCK_CODE_TAKEN', 'Block code already in use in this society');
          throw error;
        }
      } }),
    define({ method: 'get', path: '/blocks', tag: 'Structure', summary: 'Blocks of a society', roles: 'Society staff', query: bySociety,
      run: async ({ identity, query }) => {
        await requirePermission(identity.claims.sub, query.societyId, 'structure:read');
        const rows = await Block.find({ societyId: query.societyId, ...(query.status && { status: query.status }) }).sort({ blockCode: 1 }).lean();
        return { items: rows.map(blockView) };
      } }),
    define({ method: 'get', path: '/blocks/:id', tag: 'Structure', summary: 'Block details with flat count', roles: 'Society staff',
      run: async ({ identity, params }) => {
        const row = await loadBlock(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'structure:read');
        return { ...blockView(row), flats: await Flat.countDocuments({ blockId: row._id, status: 'ACTIVE' }) };
      } }),
    define({ method: 'patch', path: '/blocks/:id', tag: 'Structure', summary: 'Edit a block', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: blockChanges,
      run: async ({ identity, params, body }) => {
        const row = await loadBlock(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'structure:manage');
        if (body.status === 'INACTIVE' && await Flat.exists({ blockId: row._id, status: 'ACTIVE' })) throw conflict('BLOCK_NOT_EMPTY', 'Deactivate the flats of this block first');
        const updated = await Block.findOneAndUpdate({ _id: row._id, societyId: row.societyId }, { $set: body }, { returnDocument: 'after', runValidators: true }).lean();
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'block.updated', resourceType: 'Block', resourceId: String(row._id), changedFields: Object.keys(body) });
        return blockView(updated!);
      } }),
    define({ method: 'delete', path: '/blocks/:id', tag: 'Structure', summary: 'Retire an empty block (soft delete)', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER',
      run: async ({ identity, params }) => {
        const row = await loadBlock(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'structure:manage');
        if (await Flat.exists({ blockId: row._id, status: 'ACTIVE' })) throw conflict('BLOCK_NOT_EMPTY', 'Deactivate the flats of this block first');
        await Block.updateOne({ _id: row._id, societyId: row.societyId }, { $set: { status: 'INACTIVE' } });
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'block.deleted', resourceType: 'Block', resourceId: String(row._id) });
        return { id: String(row._id), status: 'INACTIVE' };
      } }),

    // Floors
    define({ method: 'post', path: '/floors', tag: 'Structure', summary: 'Add a floor to a block', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: floorInput, status: 201,
      run: async ({ identity, body }) => {
        const block = await loadBlock(body.blockId);
        await requirePermission(identity.claims.sub, String(block.societyId), 'structure:manage');
        if (block.totalFloors > 0 && body.floorNumber > block.totalFloors) throw conflict('FLOOR_OUT_OF_RANGE', 'Floor number exceeds the block height');
        try {
          const row = await Floor.create({ ...body, societyId: block.societyId });
          return floorView(row);
        } catch (error) {
          if (isDuplicate(error)) throw conflict('FLOOR_EXISTS', 'This floor already exists');
          throw error;
        }
      } }),
    define({ method: 'get', path: '/floors', tag: 'Structure', summary: 'Floors of a block', roles: 'Society staff', query: z.strictObject({ blockId: objectId }),
      run: async ({ identity, query }) => {
        const block = await loadBlock(query.blockId);
        await requirePermission(identity.claims.sub, String(block.societyId), 'structure:read');
        return { items: (await Floor.find({ societyId: block.societyId, blockId: block._id }).sort({ floorNumber: 1 }).lean()).map(floorView) };
      } }),
    define({ method: 'patch', path: '/floors/:id', tag: 'Structure', summary: 'Edit a floor', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: floorChanges,
      run: async ({ identity, params, body }) => {
        const row = await Floor.findById(objectId.parse(params.id)).lean();
        if (!row) throw notFound('Floor');
        await requirePermission(identity.claims.sub, String(row.societyId), 'structure:manage');
        return floorView((await Floor.findOneAndUpdate({ _id: row._id, societyId: row.societyId }, { $set: body }, { returnDocument: 'after', runValidators: true }).lean())!);
      } }),

    // Flats
    define({ method: 'post', path: '/flats', tag: 'Structure', summary: 'Create a flat', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: flatInput, status: 201,
      run: async ({ identity, body }) => {
        const block = await loadBlock(body.blockId);
        await requirePermission(identity.claims.sub, String(block.societyId), 'structure:manage');
        if (block.status !== 'ACTIVE') throw conflict('BLOCK_INACTIVE', 'Block is inactive');
        if (block.totalFloors > 0 && body.floorNumber > block.totalFloors) throw conflict('FLOOR_OUT_OF_RANGE', 'Floor number exceeds the block height');
        try {
          const row = await Flat.create({ ...body, societyId: block.societyId });
          await audit({ societyId: String(block.societyId), actorId: identity.claims.sub, action: 'flat.created', resourceType: 'Flat', resourceId: String(row._id) });
          return { id: String(row._id), societyId: String(row.societyId), blockId: String(row.blockId), number: row.flatNumber,
            formattedNumber: formatFlat(block.blockCode, row.flatNumber), floorNumber: row.floorNumber, type: row.flatType ?? null, status: row.status };
        } catch (error) {
          if (isDuplicate(error)) throw conflict('FLAT_EXISTS', 'This flat number already exists in the block');
          throw error;
        }
      } }),
    define({ method: 'get', path: '/flats', tag: 'Structure', summary: 'Flats with occupancy, for society staff', roles: 'Society staff', query: flatList,
      run: async ({ identity, query }) => {
        await requirePermission(identity.claims.sub, query.societyId, 'structure:read');
        const filter = { societyId: query.societyId, ...(query.blockId && { blockId: query.blockId }),
          ...(query.q && { flatNumber: new RegExp('^' + query.q.replace(/[^A-Z0-9/-]/gi, ''), 'i') }), ...(query.before && { _id: { $lt: query.before } }) };
        const rows = await Flat.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean();
        const [blocks, occupancy] = await Promise.all([
          Block.find({ _id: { $in: rows.map(row => row.blockId) } }).select('blockCode').lean(),
          SocietyMembership.aggregate<{ _id: unknown; count: number }>([{ $match: { societyId: rows[0]?.societyId, flatId: { $in: rows.map(row => row._id) }, status: 'APPROVED' } },
            { $group: { _id: '$flatId', count: { $sum: 1 } } }]),
        ]);
        const codes = new Map(blocks.map(row => [String(row._id), row.blockCode]));
        const counts = new Map(occupancy.map(row => [String(row._id), row.count]));
        return page(rows.map(row => ({ id: String(row._id), blockId: String(row.blockId), number: row.flatNumber,
          formattedNumber: formatFlat(codes.get(String(row.blockId)) ?? '', row.flatNumber), floorNumber: row.floorNumber,
          type: row.flatType ?? null, status: row.status, residentCount: counts.get(String(row._id)) ?? 0 })), query.limit);
      } }),
    define({ method: 'get', path: '/flats/:id', tag: 'Structure', summary: 'Flat details: staff view, or your own flat as a resident',
      run: async ({ identity, params }) => {
        const id = objectId.parse(params.id);
        const row = await Flat.findById(id).lean();
        if (row && allows(await authorityFor(identity.claims.sub, String(row.societyId)), 'structure:read')) {
          const block = await Block.findById(row.blockId).select('blockName blockCode').lean();
          return { id, number: row.flatNumber, formattedNumber: formatFlat(block?.blockCode ?? '', row.flatNumber), floorNumber: row.floorNumber,
            type: row.flatType ?? null, status: row.status, societyId: String(row.societyId),
            block: block ? { id: String(block._id), name: block.blockName, code: block.blockCode } : null,
            residentCount: await SocietyMembership.countDocuments({ flatId: id, societyId: row.societyId, status: 'APPROVED' }) };
        }
        return authorizedFlat(identity, id);
      } }),
    define({ method: 'patch', path: '/flats/:id', tag: 'Structure', summary: 'Edit a flat', roles: 'SOCIETY_ADMIN, SOCIETY_MANAGER', body: flatChanges,
      run: async ({ identity, params, body }) => {
        const row = await loadFlat(params.id!);
        await requirePermission(identity.claims.sub, String(row.societyId), 'structure:manage');
        if (body.status === 'INACTIVE' && await SocietyMembership.exists({ flatId: row._id, status: { $in: ['APPROVED', 'PENDING'] } })) {
          throw conflict('FLAT_OCCUPIED', 'Move residents out and resolve pending requests first');
        }
        const updated = (await Flat.findOneAndUpdate({ _id: row._id, societyId: row.societyId }, { $set: body }, { returnDocument: 'after', runValidators: true }).lean())!;
        await audit({ societyId: String(row.societyId), actorId: identity.claims.sub, action: 'flat.updated', resourceType: 'Flat', resourceId: String(row._id), changedFields: Object.keys(body) });
        return { id: String(updated._id), number: updated.flatNumber, floorNumber: updated.floorNumber, type: updated.flatType ?? null, status: updated.status };
      } }),
    define({ method: 'get', path: '/flats/:id/members', tag: 'Structure', summary: 'Approved members of a flat. Staff see full numbers; flat members see masked numbers',
      roles: 'Society staff, or an approved member of the flat', run: async ({ identity, params }) => {
        const row = await loadFlat(params.id!);
        const authority = await authorityFor(identity.claims.sub, String(row.societyId));
        if (!allows(authority, 'flat-members:read', String(row._id))) throw notFound('Flat');
        const staff = allows(authority, 'residents:read');
        const rows = await SocietyMembership.find({ societyId: row.societyId, flatId: row._id, status: 'APPROVED' }).sort({ _id: 1 }).lean();
        return { items: (await describeMemberships(rows, { fullMobile: staff })).map(({ id, residentType, role, resident, approvedAt }) =>
          ({ id, residentType, role, resident, approvedAt })) };
      } }),
  ];
}
