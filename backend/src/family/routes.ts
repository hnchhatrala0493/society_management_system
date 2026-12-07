import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { conflict, define, notFound } from '../core/routes.js';
import { activeFlat, householdRights, requireHousehold, type ActiveFlat } from '../household.js';
import { HttpError } from '../http.js';
import { imageTypes, readMedia, saveMedia, withMedia } from '../media.js';
import { sendFile } from '../notices/routes.js';
import { audit } from '../platform/models.js';
import type { Identity } from '../resident/service.js';
import { Vehicle } from '../vehicles/models.js';
import { FamilyMember, relationships } from './models.js';

/*
 * Family members of the active flat. Everybody in the flat may see the list; only the primary member changes it.
 * Removing deactivates the record. It never touches a user account or a society membership.
 */
const tag = 'Family members';
const base = '/resident/family-members';
const MAX_MEMBERS = 20;
const fields = {
  fullName: z.string().trim().min(2).max(100).regex(/^[^\p{Cc}<>]+$/u), relationship: z.enum(relationships),
  mobileNumber: z.string().trim().max(20).nullish(), email: z.email().max(254).nullish(),
  dateOfBirth: z.iso.date().refine(value => new Date(value) <= new Date() && value >= '1900-01-01', 'Enter a past date').nullish(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).nullish(), isEmergencyContact: z.boolean().optional(),
};
const create = z.strictObject(fields);
const update = z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change');
const nullable = z.string().nullable();
const member = z.object({ id: z.string(), fullName: z.string(), relationship: z.string(), mobileNumber: nullable, email: nullable, dateOfBirth: nullable, gender: nullable,
  isEmergencyContact: z.boolean(), hasPhoto: z.boolean(), status: z.string(), createdAt: z.string() });

type Row = { _id: unknown; fullName: string; relationship: string; mobileNumber?: string | null; email?: string | null; dateOfBirth?: Date | null; gender?: string | null;
  isEmergencyContact: boolean; status: string; createdAt: Date };
const view = (row: Row, photos: Set<string>) => ({
  id: String(row._id), fullName: row.fullName, relationship: row.relationship, mobileNumber: row.mobileNumber ?? null, email: row.email ?? null,
  dateOfBirth: row.dateOfBirth?.toISOString().slice(0, 10) ?? null, gender: row.gender ?? null, isEmergencyContact: row.isEmergencyContact,
  hasPhoto: photos.has(String(row._id)), status: row.status, createdAt: row.createdAt.toISOString(),
});
const scope = (flat: ActiveFlat) => ({ societyId: flat.societyId, flatId: flat.flatId, status: 'ACTIVE' as const });
async function load(flat: ActiveFlat, id: string) {
  const row = await FamilyMember.findOne({ ...scope(flat), _id: objectId.parse(id) }).lean();
  if (!row) throw notFound('Family member');
  return row as unknown as Row;
}
const one = async (row: Row) => view(row, await withMedia('FAMILY', [row._id]));
function cleaned(input: Partial<z.infer<typeof create>>) {
  const { mobileNumber, dateOfBirth, ...rest } = input;
  const result: Record<string, unknown> = { ...rest };
  if (mobileNumber !== undefined) {
    const phone = mobileNumber ? parsePhoneNumberFromString(mobileNumber, 'IN') : undefined;
    if (mobileNumber && !phone?.isValid()) throw Object.assign(new HttpError(400, 'INVALID_MOBILE', 'Enter a valid mobile number'), { field: 'mobileNumber' });
    result.mobileNumber = phone?.number ?? null;
  }
  if (dateOfBirth !== undefined) result.dateOfBirth = dateOfBirth ? new Date(dateOfBirth) : null;
  const entries = Object.entries(result);
  return { set: Object.fromEntries(entries.filter(([, value]) => value !== null && value !== undefined)),
    unset: Object.fromEntries(entries.filter(([, value]) => value === null).map(([key]) => [key, 1])) };
}
async function manager(identity: Identity) {
  const flat = await activeFlat(identity);
  await requireHousehold(flat, 'canManageFamily');
  return flat;
}
const record = (flat: ActiveFlat, action: string, id: unknown, changedFields?: string[]) =>
  audit({ societyId: flat.societyId, actorId: flat.userId, action, resourceType: 'FamilyMember', resourceId: String(id), ...(changedFields && { changedFields }) });

export function familyRoutes() {
  const roles = 'primary member of the flat (family:manage)';
  const anyone = 'approved resident of the flat';
  return [
    define({ method: 'get', path: base, tag, roles: anyone, summary: 'Family members of your active flat', query: z.strictObject({}),
      output: z.object({ items: z.array(member), canManage: z.boolean() }), run: async ({ identity }) => {
        const flat = await activeFlat(identity);
        const [rows, rights] = await Promise.all([FamilyMember.find(scope(flat)).sort({ createdAt: 1 }).lean(), householdRights(flat)]);
        const photos = await withMedia('FAMILY', rows.map(row => row._id));
        return { items: rows.map(row => view(row as unknown as Row, photos)), canManage: rights.canManageFamily };
      } }),
    define({ method: 'get', path: base + '/permissions', tag, roles: anyone, summary: 'Whether you may manage family members and vehicles of the active flat', query: z.strictObject({}),
      output: z.object({ flat: z.string(), isPrimaryMember: z.boolean(), canManageFamily: z.boolean(), canManageVehicles: z.boolean() }), run: async ({ identity }) => {
        const flat = await activeFlat(identity);
        const rights = await householdRights(flat);
        return { flat: flat.flat, isPrimaryMember: rights.isPrimary, canManageFamily: rights.canManageFamily, canManageVehicles: rights.canManageVehicles };
      } }),
    define({ method: 'post', path: base, tag, roles, status: 201, summary: 'Add a family member', body: create, output: member, run: async ({ identity, body }) => {
      const flat = await manager(identity);
      if (await FamilyMember.countDocuments(scope(flat)) >= MAX_MEMBERS) throw conflict('TOO_MANY_MEMBERS', 'A flat can list at most ' + MAX_MEMBERS + ' family members');
      const { set } = cleaned(body);
      const row = new FamilyMember({ ...set, societyId: flat.societyId, blockId: flat.blockId, flatId: flat.flatId, primaryMemberId: flat.userId, createdBy: flat.userId, status: 'ACTIVE' });
      await row.save();
      await record(flat, 'family.member.added', row._id);
      return one(row.toObject() as unknown as Row);
    } }),
    define({ method: 'get', path: base + '/:id', tag, roles: anyone, summary: 'One family member', output: member,
      run: async ({ identity, params }) => one(await load(await activeFlat(identity), params.id!)) }),
    define({ method: 'patch', path: base + '/:id', tag, roles, summary: 'Edit a family member (null clears an optional field)', body: update, output: member, run: async ({ identity, params, body }) => {
      const flat = await manager(identity);
      const { _id } = await load(flat, params.id!);
      const { set, unset } = cleaned(body);
      await FamilyMember.updateOne({ ...scope(flat), _id } as never, { $set: set, $unset: unset } as never, { runValidators: true });
      await record(flat, 'family.member.updated', _id, Object.keys(body));
      return one(await load(flat, params.id!));
    } }),
    define({ method: 'delete', path: base + '/:id', tag, roles, summary: 'Remove a family member from the flat. The record is deactivated; any account the person has is untouched',
      output: z.object({ id: z.string(), removed: z.literal(true) }), run: async ({ identity, params }) => {
        const flat = await manager(identity);
        const { _id } = await load(flat, params.id!);
        await FamilyMember.updateOne({ ...scope(flat), _id } as never, { $set: { status: 'INACTIVE', removedAt: new Date(), removedBy: flat.userId } } as never);
        await Vehicle.updateMany({ societyId: flat.societyId, flatId: flat.flatId, familyMemberId: _id } as never, { $unset: { familyMemberId: 1 } });
        await record(flat, 'family.member.removed', _id);
        return { id: String(_id), removed: true as const };
      } }),
    define({ method: 'post', path: base + '/:id/photo', tag, roles, status: 201, summary: 'Add or replace the photo (JPEG, PNG or WebP, up to 512 KB, raw image body)',
      upload: { types: imageTypes, limit: '512kb' }, run: async ({ identity, params, req }) => {
        const flat = await manager(identity);
        const { _id } = await load(flat, params.id!);
        await saveMedia('FAMILY', { societyId: flat.societyId, ownerId: String(_id), uploadedBy: flat.userId }, req.body as Buffer);
        await record(flat, 'family.member.updated', _id, ['profilePhoto']);
        return { id: String(_id), hasPhoto: true };
      } }),
    define({ method: 'get', path: base + '/:id/photo', tag, roles: anyone, summary: 'Photo of a family member', run: async ({ identity, params, res }) => {
      const flat = await activeFlat(identity);
      const { _id } = await load(flat, params.id!);
      sendFile(res, await readMedia('FAMILY', flat.societyId, String(_id)));
    } }),
  ];
}
