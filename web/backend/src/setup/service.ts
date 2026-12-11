import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { HttpError } from '../../../../backend/src/http';
import { platformSettings } from '../settings-service';
import { User } from '../../../../backend/src/auth/models';
import { Block, Flat, Society, SocietyMembership } from '../../../../backend/src/resident/models';
import { AdminGrant, forbidden, requireActiveSociety } from '../access';
import { Amenity, AuditLog, EmergencyContact, Floor, Gate, ParkingSlot, SocietyCommittee, SocietyDocument } from './models';
import { rejectDuplicate, resolveAddress, withLocation } from './location';
import { setup as setupSchema, type Setup } from './schemas';

export type Actor = { id: string; platform: boolean; activeId?: string };
const conflict = (message: string) => new HttpError(409, 'SOCIETY_CONFLICT', message);
const missing = () => new HttpError(404, 'SOCIETY_NOT_FOUND', 'Society record unavailable');

export function platformIds(raw?: string) {
  const ids = (raw ?? '').split(',').map(id => id.trim()).filter(Boolean);
  if (ids.some(id => !/^[a-f0-9]{24}$/.test(id))) throw new Error('PORTAL_PLATFORM_ADMIN_IDS must contain User ObjectIds');
  return new Set(ids);
}
export async function writableIds(userId: string) {
  const grants = await AdminGrant.find({ userId, status: 'APPROVED', role: 'SOCIETY_ADMIN' }).select('societyId').lean();
  return Society.find({ _id: { $in: grants.map(grant => grant.societyId) }, status: 'ACTIVE' }).distinct('_id');
}
export async function activeSetup(actor: Actor) {
  const active = await requireActiveSociety(actor.id, actor.activeId);
  if (active.role !== 'SOCIETY_ADMIN') throw forbidden();
  return active;
}
export async function canSetup(actor: Actor, societyId: string) {
  if (!actor.platform && (await activeSetup(actor)).id !== societyId) throw forbidden();
}
export async function audit(actor: Actor, societyId: string, action: string, resourceId = societyId, changedFields?: string[]) {
  await AuditLog.create({ actorId: actor.id, actorRole: actor.platform ? 'SUPER_ADMIN' : 'SOCIETY_ADMIN', societyId, action, resourceType: action.split('.')[0], resourceId, changedFields });
}

function fields(data: Setup) {
  return Object.fromEntries(Object.entries({
    name: data.basic?.name, address: data.address?.line1, city: data.address?.city, state: data.address?.state,
    postalCode: data.address?.postalCode, country: data.address?.country, timezone: data.address?.timezone,
    logo: data.branding?.logo, cover: data.branding?.cover, coverImage: data.branding?.cover,
    societyType: data.basic?.type, description: data.basic?.description, registrationNumber: data.basic?.registrationNumber,
    registrationDate: data.basic?.registrationDate, establishedYear: data.basic?.establishmentYear, contact: data.contact,
    addressDetails: data.address && { addressLine1: data.address.line1, addressLine2: data.address.line2, area: data.address.area,
      landmark: data.address.landmark, city: data.address.city, district: data.address.district, state: data.address.state,
      country: data.address.country, postalCode: data.address.postalCode },
    location: data.address && { latitude: data.address.latitude, longitude: data.address.longitude },
  }).filter(([, value]) => value !== undefined));
}
export function preview(data: Setup) {
  const seen = new Set<string>();
  let total = 0;
  return (data.infrastructure?.blocks ?? []).map(block => {
    if (seen.has(block.code)) throw conflict('Block codes must be unique');
    seen.add(block.code);
    total += block.floors * block.flatsPerFloor;
    if (total > 5000) throw new HttpError(400, 'TOO_MANY_FLATS', 'Generate at most 5,000 flats per setup');
    const floors = Array.from({ length: block.floors }, (_, index) => {
      const floorNumber = index + 1;
      const flatNumbers = Array.from({ length: block.flatsPerFloor }, (_, unit) =>
        floorNumber + (block.numbering === 'DASHED' ? '-' : '') + String(unit + 1).padStart(2, '0'));
      return { floorNumber, flatNumbers };
    });
    return { code: block.code, name: block.name, totalFlats: block.floors * block.flatsPerFloor, floors };
  });
}

export async function createDraft(actor: Actor, data: Setup) {
  if (!actor.platform) throw forbidden();
  if ((await platformSettings.get('registration')).values.enabled === false) {
    throw new HttpError(503, 'SOCIETY_REGISTRATION_PAUSED', 'New society registration is temporarily unavailable');
  }
  if (!data.basic?.name) throw new HttpError(400, 'SOCIETY_NAME_REQUIRED', 'Enter a society name');
  preview(data);
  const located = data.address && await resolveAddress(data.address);
  if (located) data = { ...data, address: located.address };
  const record = await Society.create({ ...fields(data), ...located?.set, societyCode: 'MYE-' + randomBytes(6).toString('hex').toUpperCase(),
    status: 'DRAFT', setup: data, moduleConfig: data.modules ?? {} });
  await audit(actor, record.id, 'society.created');
  return { id: record.id, code: record.societyCode, version: record.setupVersion };
}
export async function recordFor(actor: Actor, id: string) {
  await canSetup(actor, id);
  const record = await Society.findById(id);
  if (!record) throw missing();
  return record;
}
export function readSetup(record: Awaited<ReturnType<typeof recordFor>>): Setup {
  const data = savedSetup(record);
  const address = withLocation(data.address, record);
  return address === data.address ? data : setupSchema.parse({ ...data, address });
}
function savedSetup(record: Awaited<ReturnType<typeof recordFor>>): Setup {
  if (record.setup) return setupSchema.parse(record.setup);
  return {
    basic: { name: record.name, type: setupSchema.shape.basic.unwrap().shape.type.safeParse(record.societyType).data,
      registrationNumber: record.registrationNumber ?? undefined, registrationDate: record.registrationDate?.toISOString().slice(0, 10),
      establishmentYear: record.establishedYear ?? undefined, description: record.description ?? undefined },
    address: { line1: record.addressDetails?.addressLine1 ?? record.address ?? undefined,
      line2: record.addressDetails?.addressLine2 ?? undefined, area: record.addressDetails?.area ?? undefined,
      landmark: record.addressDetails?.landmark ?? undefined, district: record.addressDetails?.district ?? undefined,
      city: record.addressDetails?.city ?? record.city ?? undefined, state: record.addressDetails?.state ?? record.state ?? undefined,
      country: record.addressDetails?.country ?? record.country ?? undefined, postalCode: record.addressDetails?.postalCode ?? record.postalCode ?? undefined,
      latitude: record.location?.latitude ?? undefined, longitude: record.location?.longitude ?? undefined, timezone: record.timezone ?? undefined },
    contact: setupSchema.shape.contact.safeParse(record.toObject().contact).data,
    modules: setupSchema.shape.modules.safeParse(record.moduleConfig).data,
    branding: { logo: record.logo?.startsWith('https://') ? record.logo : undefined,
      cover: record.cover?.startsWith('https://') ? record.cover : undefined },
  };
}
export async function saveSetup(actor: Actor, id: string, version: number, changes: Setup, allowDuplicate = false) {
  const existing = await recordFor(actor, id);
  if (existing.status === 'ARCHIVED') throw conflict('Archived societies are read-only');
  if (!actor.platform && changes.modules) throw forbidden();
  const previous = readSetup(existing);
  const data = { ...previous, ...changes };
  if (changes.modules) data.modules = { ...previous.modules, ...setupSchema.shape.modules.safeParse(existing.moduleConfig).data, ...changes.modules };
  if (existing.status === 'DRAFT' && existing.setupMaterialized) {
    if (version === existing.setupVersion && JSON.stringify(data) === JSON.stringify(previous)) return { version };
    throw conflict('Activation has started. Retry activation with the saved plan.');
  }
  if (existing.status !== 'DRAFT' && changes.infrastructure) throw conflict('Use the infrastructure tools after activation');
  if (existing.status !== 'DRAFT' && changes.management && JSON.stringify(changes.management.committee ?? []) !== JSON.stringify(readSetup(existing).management?.committee ?? [])) {
    throw conflict('Use the committee tools after activation');
  }
  if (existing.status !== 'DRAFT' && changes.security) {
    data.security = { ...changes.security,
      amenities: readSetup(existing).security?.amenities, emergencyContacts: readSetup(existing).security?.emergencyContacts };
  }
  if ((data.address?.country ?? existing.country) === 'IN' && data.address?.postalCode && !/^\d{6}$/.test(data.address.postalCode)) {
    throw new HttpError(400, 'INVALID_POSTAL_CODE', 'Enter a six-digit Indian PIN code');
  }
  preview(data);
  const located = changes.address && await resolveAddress(changes.address, existing);
  if (located) changes = { ...changes, address: located.address };
  // The location lives on the society; the saved setup keeps the plain address.
  const address = located ? located.address : savedSetup(existing).address;
  if (address) data.address = address;
  else delete data.address;
  const identity = (value: Setup) => JSON.stringify([value.basic?.name, value.basic?.registrationNumber, value.address?.city, value.address?.state, value.address?.postalCode]);
  if (existing.status !== 'DRAFT' && (changes.basic || located) && !(actor.platform && allowDuplicate)) {
    const place = located ? { ...located.address, ...located.set } : { ...previous.address, cityId: existing.cityId ?? undefined };
    const next = { ...data, address: { ...previous.address, ...place } as Setup['address'] };
    if (identity(next) !== identity(previous)) {
      await rejectDuplicate({ ...place, name: data.basic?.name ?? existing.name, registrationNumber: data.basic?.registrationNumber }, { excludeId: id, reveal: actor.platform });
    }
  }
  const versionFilter = version === 0 ? { $or: [{ setupVersion: 0 }, { setupVersion: { $exists: false } }] } : { setupVersion: version };
  const record = await Society.findOneAndUpdate({ ...versionFilter, _id: id, status: existing.status, setupLock: { $exists: false } }, {
    $set: { ...fields(changes), ...located?.set, updatedBy: actor.id, setup: data, ...(changes.modules ? { moduleConfig: data.modules } : {}) }, $inc: { setupVersion: 1 },
    ...(located ? { $unset: located.unset } : {}),
  }, { returnDocument: 'after', runValidators: true });
  if (!record) throw conflict('This setup changed. Refresh before saving again.');
  await audit(actor, id, 'society.setup.updated', id, Object.keys(changes));
  return { version: record.setupVersion };
}

export async function invite(societyId: string, entry: NonNullable<NonNullable<Setup['management']>['committee']>[number]) {
  await SocietyCommittee.updateOne({ societyId, phone: entry.phone, position: entry.position }, { $setOnInsert: entry }, { upsert: true });
}
export async function hasActiveCommitteeInvitation(mobileNumber: string) {
  const societyIds = await SocietyCommittee.distinct('societyId', { phone: mobileNumber, acceptedAt: { $exists: false }, userId: { $exists: false } });
  return Boolean(await Society.exists({ _id: { $in: societyIds }, status: 'ACTIVE' }));
}
/**
 * Accepts pending Society Admin assignments and committee invitations addressed to this person's mobile number.
 * Without `issuedFor`, only for a person who proved the number themselves (mobileVerifiedAt). With it, an administrator
 * has just issued the person's portal sign-in and vouches for them, but only within their own authority: every society
 * for a Super Admin, their own society for a Society Admin, so an issued password never opens another society's invitation.
 */
export async function acceptInvitations(userId: string, issuedFor?: 'ALL' | string) {
  const user = await User.findOne({ _id: userId, status: 'active', ...(issuedFor ? {} : { mobileVerifiedAt: { $type: 'date' } }) }).select('mobileNumber').lean();
  if (!user) return;
  const scope = issuedFor && issuedFor !== 'ALL' ? { societyId: issuedFor } : {};
  const pending = await AdminGrant.find({ userId, status: 'PENDING', role: 'SOCIETY_ADMIN', ...scope }).select('societyId').lean();
  const eligible = await Society.find({ _id: { $in: pending.map(item => item.societyId) }, status: 'ACTIVE' }).distinct('_id');
  await AdminGrant.updateMany({ userId, societyId: { $in: eligible }, status: 'PENDING', role: 'SOCIETY_ADMIN' }, { $set: { status: 'APPROVED', approvedAt: new Date() } });
  const invitations = await SocietyCommittee.find({ phone: user.mobileNumber, acceptedAt: { $exists: false }, ...scope }).lean();
  const active = new Set((await Society.find({ _id: { $in: invitations.map(row => row.societyId) }, status: 'ACTIVE' }).distinct('_id')).map(String));
  const priority = (position: string) => position === 'ADMINISTRATOR' ? 0 : position === 'MANAGER' ? 1 : 2;
  invitations.sort((a, b) => priority(a.position) - priority(b.position));
  for (const row of invitations.filter(item => active.has(item.societyId.toString()))) {
    const claimed = await SocietyCommittee.updateOne({ _id: row._id, societyId: row.societyId, acceptedAt: { $exists: false },
      $or: [{ userId: { $exists: false } }, { userId }] }, { $set: { userId } });
    if (!claimed.matchedCount) continue;
    const role = row.position === 'ADMINISTRATOR' ? 'SOCIETY_ADMIN' : row.position === 'MANAGER' ? 'SOCIETY_MANAGER' : 'COMMITTEE_MEMBER';
    await AdminGrant.updateOne({ userId, societyId: row.societyId }, { $setOnInsert: { role, status: 'APPROVED' } }, { upsert: true });
    await SocietyCommittee.updateOne({ _id: row._id, societyId: row.societyId, acceptedAt: { $exists: false } }, { $set: { userId, acceptedAt: new Date() } });
  }
}
export async function activate(actor: Actor, id: string) {
  if (!actor.platform) throw forbidden();
  const existing = await recordFor(actor, id);
  if (existing.status === 'INACTIVE' || existing.status === 'SUSPENDED') {
    const result = await Society.updateOne({ _id: id, status: existing.status }, { $set: { status: 'ACTIVE', updatedBy: actor.id } });
    if (!result.modifiedCount) throw conflict('Society status changed');
    await audit(actor, id, 'society.activated');
    return;
  }
  if (existing.status !== 'DRAFT') throw conflict('Only a draft or inactive society can be activated');
  const data = readSetup(existing);
  const plans = preview(data);
  if (!data.basic?.type || !data.address?.line1?.trim() || !data.address.city?.trim() || !data.address.timezone || !plans.length) {
    throw new HttpError(400, 'SETUP_INCOMPLETE', 'Society type, street address, city, timezone and at least one block are required');
  }
  await rejectDuplicate({ name: existing.name, registrationNumber: existing.registrationNumber, city: existing.city, state: existing.state,
    postalCode: existing.postalCode, cityId: existing.cityId ?? undefined }, { excludeId: id, reveal: true });
  const lock = randomBytes(16).toString('hex');
  const locked = await Society.updateOne({ _id: id, status: 'DRAFT', setupVersion: existing.setupVersion, $or: [{ setupLock: { $exists: false } }, { setupLockAt: { $lt: new Date(Date.now() - 600000) } }] },
    { $set: { setupLock: lock, setupLockAt: new Date(), setupMaterialized: true } });
  if (!locked.modifiedCount) throw conflict('Setup changed or activation is in progress');
  try {
    for (const [index, plan] of plans.entries()) {
      const info = data.infrastructure!.blocks![index]!;
      const block = await Block.findOneAndUpdate({ societyId: id, blockCode: plan.code },
        { $setOnInsert: { blockName: plan.name, totalFloors: info.floors } }, { upsert: true, returnDocument: 'after', runValidators: true });
      const floors = [...Array.from({ length: info.basementFloors ?? 0 }, (_, n) => -n - 1), ...plan.floors.map(floor => floor.floorNumber)];
      await Floor.bulkWrite(floors.map(floorNumber => ({ updateOne: { filter: { societyId: id, blockId: block.id, floorNumber },
        update: { $setOnInsert: { label: floorNumber < 0 ? 'Basement ' + -floorNumber : 'Floor ' + floorNumber } }, upsert: true } })));
      await Flat.bulkWrite(plan.floors.flatMap(floor => floor.flatNumbers.map(flatNumber => ({ updateOne: {
        filter: { societyId: id, blockId: block.id, flatNumber }, update: { $setOnInsert: { floorNumber: floor.floorNumber, flatType: info.flatType } }, upsert: true,
      } }))));
    }
    const infra = data.infrastructure!;
    for (const direction of ['ENTRY', 'EXIT'] as const) {
      const count = direction === 'ENTRY' ? infra.entryGates ?? 0 : infra.exitGates ?? 0;
      if (count) await Gate.bulkWrite(Array.from({ length: count }, (_, n) => ({ updateOne: { filter: { societyId: id, name: direction + ' ' + (n + 1) },
        update: { $setOnInsert: { direction } }, upsert: true } })));
    }
    for (const visitor of [false, true]) {
      const count = visitor ? infra.visitorParking ?? 0 : infra.parkingSlots ?? 0;
      if (count) await ParkingSlot.bulkWrite(Array.from({ length: count }, (_, n) => ({ updateOne: {
        filter: { societyId: id, name: (visitor ? 'V-' : 'P-') + (n + 1) }, update: { $setOnInsert: { visitor } }, upsert: true,
      } })));
    }
    for (const name of new Set(data.security?.amenities ?? [])) await Amenity.updateOne({ societyId: id, name }, { $setOnInsert: { name } }, { upsert: true });
    for (const { name, phone } of data.security?.emergencyContacts ?? []) await EmergencyContact.updateOne({ societyId: id, phone }, { $setOnInsert: { name } }, { upsert: true });
    for (const entry of data.management?.committee ?? []) await invite(id, entry);
    await audit(actor, id, 'society.activated');
    const result = await Society.updateOne({ _id: id, status: 'DRAFT', setupLock: lock }, { $set: { status: 'ACTIVE', updatedBy: actor.id },
      $unset: { setupLock: 1, setupLockAt: 1 }, $inc: { setupVersion: 1 } });
    if (!result.modifiedCount) throw conflict('Activation could not be committed');
  } catch (error) {
    // Upserts make materialization retriable even on standalone MongoDB.
    await Society.updateOne({ _id: id, status: 'DRAFT', setupLock: lock }, { $unset: { setupLock: 1, setupLockAt: 1 } });
    throw error;
  }
}

export async function changeStatus(actor: Actor, id: string, status: 'INACTIVE' | 'SUSPENDED' | 'ARCHIVED') {
  if (!actor.platform) throw forbidden();
  const existing = await recordFor(actor, id);
  if (existing.status === 'ARCHIVED') throw conflict('Archived societies are read-only');
  if (existing.status === 'DRAFT' && status !== 'ARCHIVED') throw conflict('Activate the draft before changing its operating status');
  const result = await Society.updateOne({ _id: id, status: existing.status, setupLock: { $exists: false } },
    { $set: { status, updatedBy: actor.id, ...(status === 'ARCHIVED' ? { deletedAt: new Date(), deletedBy: actor.id } : {}) }, $inc: { setupVersion: 1 } });
  if (!result.matchedCount) throw conflict('Society status changed');
  const actions = { INACTIVE: 'society.deactivated', SUSPENDED: 'society.suspended', ARCHIVED: 'society.archived' };
  await audit(actor, id, actions[status], id, ['status']);
}

export async function summaries(ids: Types.ObjectId[]) {
  const match = { societyId: { $in: ids }, status: 'ACTIVE' };
  const current = { societyId: { $in: ids }, status: 'APPROVED',
    $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] };
  const [blocks, flats, residents, residentialRoles, administrators] = await Promise.all([
    Block.aggregate<{ _id: Types.ObjectId; total: number }>([{ $match: match }, { $group: { _id: '$societyId', total: { $sum: 1 } } }]),
    Flat.aggregate<{ _id: Types.ObjectId; total: number; occupied: number }>([
      { $match: match },
      { $lookup: { from: SocietyMembership.collection.name, localField: '_id', foreignField: 'flatId',
        let: { society: '$societyId' }, pipeline: [{ $match: { ...current, $expr: { $eq: ['$societyId', '$$society'] } } },
          { $limit: 1 }, { $project: { _id: 1 } }], as: 'occupants' } },
      { $group: { _id: '$societyId', total: { $sum: 1 }, occupied: { $sum: { $cond: [{ $gt: [{ $size: '$occupants' }, 0] }, 1, 0] } } } },
    ]),
    SocietyMembership.aggregate<{ _id: Types.ObjectId; total: number }>([
      { $match: current }, { $group: { _id: { user: '$userId', society: '$societyId' } } },
      { $lookup: { from: User.collection.name, localField: '_id.user', foreignField: '_id',
        pipeline: [{ $match: { status: 'active' } }, { $project: { _id: 1 } }], as: 'user' } },
      { $match: { 'user.0': { $exists: true } } }, { $group: { _id: '$_id.society', total: { $sum: 1 } } },
    ]),
    SocietyMembership.aggregate<{ _id: Types.ObjectId; owners: number; tenants: number }>([
      { $match: { ...current, residentType: { $in: ['OWNER', 'TENANT'] } } },
      { $group: { _id: { society: '$societyId', user: '$userId', type: '$residentType' } } },
      { $group: { _id: '$_id.society', owners: { $sum: { $cond: [{ $eq: ['$_id.type', 'OWNER'] }, 1, 0] } },
        tenants: { $sum: { $cond: [{ $eq: ['$_id.type', 'TENANT'] }, 1, 0] } } } },
    ]),
    AdminGrant.aggregate<{ _id: Types.ObjectId; total: number }>([
      { $match: { societyId: { $in: ids }, role: 'SOCIETY_ADMIN', status: 'APPROVED' } },
      { $group: { _id: '$societyId', total: { $sum: 1 } } },
    ]),
  ]);
  const map = <T extends { _id: Types.ObjectId }>(items: T[]) => new Map(items.map(row => [row._id.toString(), row]));
  const blockMap = map(blocks), flatMap = map(flats), residentMap = map(residents);
  const residentRoles = map(residentialRoles), administratorMap = map(administrators);
  return new Map(ids.map(value => {
    const id = value.toString(), flat = flatMap.get(id);
    return [id, { blocks: blockMap.get(id)?.total ?? 0, flats: flat?.total ?? 0,
      occupied: flat?.occupied ?? 0, vacant: (flat?.total ?? 0) - (flat?.occupied ?? 0), residents: residentMap.get(id)?.total ?? 0,
      owners: residentRoles.get(id)?.owners ?? 0, tenants: residentRoles.get(id)?.tenants ?? 0, administrators: administratorMap.get(id)?.total ?? 0 }];
  }));
}

export async function upload(actor: Actor, id: string, data: { name: string; kind: string; mime: string; content: string }) {
  const society = await recordFor(actor, id);
  if (society.status === 'ARCHIVED') throw conflict('Archived societies are read-only');
  const content = Buffer.from(data.content, 'base64');
  const bytes = content.length;
  const ascii = content.subarray(0, 12).toString('ascii');
  const matches = data.mime === 'application/pdf' ? ascii.startsWith('%PDF-') :
    data.mime === 'image/png' ? content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) :
      data.mime === 'image/jpeg' ? content.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) :
        ascii.startsWith('RIFF') && ascii.slice(8) === 'WEBP';
  if (!matches || bytes > 2 * 1024 * 1024 || content.toString('base64') !== data.content ||
    (['LOGO', 'COVER'].includes(data.kind) && !data.mime.startsWith('image/'))) {
    throw new HttpError(400, 'INVALID_DOCUMENT', 'Use a matching PNG, JPEG, WEBP or PDF file of at most 2 MB');
  }
  const file = await SocietyDocument.create({ ...data, content, bytes, societyId: id, uploadedBy: actor.id });
  await audit(actor, id, 'society.document.uploaded', file.id);
  return { id: file.id };
}
