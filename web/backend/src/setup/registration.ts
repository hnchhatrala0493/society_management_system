import { randomBytes } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';
import { User } from '../../../../backend/src/auth/models';
import { HttpError } from '../../../../backend/src/http';
import { Society } from '../../../../backend/src/resident/models';
import { AdminGrant, forbidden } from '../access';
import { AuditLog, SocietySettings } from './models';
import { administratorInput, registration } from './schemas';
import { plainAddress, rejectDuplicate, resolveAddress } from './location';
import type { Actor } from './service';
import { platformSettings } from '../settings-service';

export type Registration = z.infer<typeof registration>;
export type InvitationProvider = (mobileNumber: string, societyName: string) => Promise<void>;

export async function assignAdministrator(actor: Actor, societyId: string, data: z.infer<typeof administratorInput>, session?: ClientSession) {
  if (!actor.platform) throw forbidden();
  const phone = parsePhoneNumberFromString(data.mobileNumber);
  if (!phone?.isValid()) throw new HttpError(400, 'INVALID_MOBILE', 'Enter a valid international mobile number');
  const user = data.status === 'APPROVED'
    ? await User.findOne({ mobileNumber: phone.number, status: 'active', mobileVerifiedAt: { $type: 'date' } }).session(session ?? null)
    : await User.findOneAndUpdate({ mobileNumber: phone.number }, { $setOnInsert: {
        mobileNumber: phone.number, countryCode: '+' + phone.countryCallingCode, fullName: data.fullName, email: data.email,
      } }, { upsert: true, returnDocument: 'after', session });
  if (!user) {
    throw new HttpError(400, 'VERIFICATION_REQUIRED', 'Only verified active accounts can be approved immediately');
  }
  const filter = { userId: user.id, societyId };
  const existing = await AdminGrant.findOne(filter).session(session ?? null);
  if (existing?.role === 'SOCIETY_ADMIN' && (existing.status === 'APPROVED' || existing.status === data.status)) {
    return { userId: user.id, invited: false };
  }
  const assigned = await AdminGrant.updateOne(existing ? { ...filter, status: existing.status, role: existing.role } : filter,
    existing ? { $set: { role: 'SOCIETY_ADMIN', status: data.status, assignedBy: actor.id, designation: data.designation,
      approvedAt: data.status === 'APPROVED' ? new Date() : null, revokedAt: null } } :
      { $setOnInsert: { role: 'SOCIETY_ADMIN', status: data.status, assignedBy: actor.id, designation: data.designation,
        approvedAt: data.status === 'APPROVED' ? new Date() : null } },
    { upsert: !existing, runValidators: true, session });
  if (!assigned.modifiedCount && !assigned.upsertedCount) return { userId: user.id, invited: false };
  await AuditLog.insertMany([{ actorId: actor.id, actorRole: 'SUPER_ADMIN', societyId, resourceType: 'administrator',
    resourceId: user.id, action: data.status === 'APPROVED' ? 'administrator.assigned' : 'administrator.invited' }], { session });
  return { userId: user.id, invited: data.status === 'PENDING' };
}

export function registrationFields(data: Registration) {
  const { basic, address, branding, contact } = data;
  return {
    name: basic.name, societyType: basic.type, description: basic.description, registrationNumber: basic.registrationNumber,
    registrationDate: basic.registrationDate, establishedYear: basic.establishmentYear,
    address: address.line1, city: address.city, state: address.state, postalCode: address.postalCode, country: address.country,
    addressDetails: { addressLine1: address.line1, addressLine2: address.line2, area: address.area, landmark: address.landmark,
      city: address.city, district: address.district, state: address.state, country: address.country, postalCode: address.postalCode },
    location: { latitude: address.latitude, longitude: address.longitude }, timezone: address.timezone,
    contact, logo: branding?.logo, cover: branding?.cover, coverImage: branding?.cover,
    setup: { basic, address: plainAddress(address), branding, contact },
  };
}

export async function sendInvitation(provider: InvitationProvider | undefined, mobile: string, societyName: string) {
  if (!provider) return 'NOT_CONFIGURED';
  try { await provider(mobile, societyName); return 'SENT'; }
  catch { return 'FAILED'; }
}

export async function registerSociety(actor: Actor, data: Registration, provider?: InvitationProvider) {
  if (!actor.platform) throw forbidden();
  const { values: policy } = await platformSettings.get('registration');
  if (policy.enabled === false) throw new HttpError(503, 'SOCIETY_REGISTRATION_PAUSED', 'New society registration is temporarily unavailable');
  if (policy.requireActivation && data.status === 'ACTIVE') data = { ...data, status: 'INACTIVE' };
  const located = await resolveAddress(data.address);
  data = { ...data, address: located.address };
  if (!data.allowDuplicate) {
    await rejectDuplicate({ name: data.basic.name, registrationNumber: data.basic.registrationNumber, ...data.address, ...located.set }, { reveal: true });
  }
  const suffix = randomBytes(8).toString('hex');
  const code = 'MYE-' + suffix.toUpperCase();
  const slug = (data.basic.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'society') + '-' + suffix;
  const id = new mongoose.Types.ObjectId();
  const topology = await mongoose.connection.db!.admin().command({ hello: 1 });
  async function persist(session?: ClientSession) {
    await new Society({ _id: id, ...registrationFields(data), ...located.set, societyCode: code, slug, status: data.status,
      createdBy: actor.id, updatedBy: actor.id }).save({ session });
    await new SocietySettings({ societyId: id, timezone: data.address.timezone }).save({ session });
    const assigned = data.administrator && await assignAdministrator(actor, String(id), data.administrator, session);
    await AuditLog.insertMany([{ actorId: actor.id, actorRole: 'SUPER_ADMIN', societyId: id, action: 'society.created',
      resourceType: 'society', resourceId: id }], { session });
    return assigned;
  }
  let assigned;
  if (topology.setName || topology.msg === 'isdbgrid') assigned = await mongoose.connection.transaction(persist);
  else {
    try { assigned = await persist(); }
    catch (error) {
      await Promise.all([Society.deleteOne({ _id: id }), SocietySettings.deleteOne({ societyId: id }),
        AdminGrant.deleteMany({ societyId: id }), AuditLog.deleteMany({ societyId: id })]);
      throw error;
    }
  }
  return { id: String(id), code, name: data.basic.name, status: data.status, version: 0,
    invitation: assigned?.invited && data.administrator ? await sendInvitation(provider, data.administrator.mobileNumber, data.basic.name) : undefined };
}
