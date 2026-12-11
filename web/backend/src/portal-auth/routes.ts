import type { Request } from 'express';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';
import { User } from '../../../../backend/src/auth/models';
import { objectId } from '../../../../backend/src/auth/schemas';
import { PASSWORD_MAX_LENGTH, passwordProblem } from '../../../../backend/src/credentials/core';
import { HttpError } from '../../../../backend/src/http';
import { Society } from '../../../../backend/src/resident/models';
import { AdminGrant, forbidden } from '../access';
import { societyRoles } from '../role-catalog';
import { pageQuery } from '../platform';
import { AuditLog } from '../setup/models';
import { acceptInvitations, activeSetup, type Actor } from '../setup/service';
import { PortalCredential } from './models';
import {
  changeCredentialUsername, credentialFields, credentialView, issueCredential, resetCredentialPassword, revokeCredentialSessions,
  setCredentialStatus, validUsername, type CredentialActor,
} from './service';

/*
 * Admin Portal account administration.
 * - Super Admin: Society Admin accounts of every society (/super-admin/society-admins).
 * - Society Admin: their own society's staff accounts (/admin/portal-accounts): Manager, Committee Member, Accountant,
 *   Security Supervisor, Maintenance Manager. Never another Society Admin, never themselves, never a Super Admin, and
 *   never a person who also works for another society (that person's credential is the Super Admin's to manage).
 * Nobody can read a password. A generated temporary password is returned once, in the response that issued it.
 */
const password = z.string().min(1).max(PASSWORD_MAX_LENGTH);
const username = z.string().trim().min(1).max(64);
const e164 = z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Enter an international mobile number such as +919876543210');
const name = z.string().trim().min(1).max(100);
const accountStatus = z.enum(['ACTIVE', 'DISABLED']);
const staffRoles = societyRoles.filter(role => role !== 'SOCIETY_ADMIN') as [string, ...string[]];

const credential = z.object({ username: z.string(), status: accountStatus, mustChangePassword: z.boolean(), locked: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(), passwordChangedAt: z.iso.datetime().nullable(), createdAt: z.iso.datetime().nullable() }).nullable();
const societyRow = z.object({ id: objectId, name: z.string(), status: z.string(), assignment: z.string() });
const adminRow = z.object({ userId: objectId, fullName: z.string().nullable(), mobileNumber: z.string(), email: z.string().nullable(),
  societies: z.array(societyRow), credential });
const issued = z.object({ userId: objectId, username: z.string(),
  temporaryPassword: z.string().optional().describe('Generated password, shown once. It is never stored or shown again.') });
const reset = z.object({ revokedSessions: z.number(),
  temporaryPassword: z.string().optional().describe('Generated password, shown once. It is never stored or shown again.') });
const revoked = z.object({ revokedSessions: z.number() });
const empty = z.object({});

const createAdmin = z.strictObject({ societyId: objectId, fullName: name, mobileNumber: e164, email: z.email().max(254).optional(), username,
  password: password.optional(), status: accountStatus.default('ACTIVE') });
const updateAdmin = z.strictObject({ fullName: name.optional(), email: z.email().max(254).nullable().optional(), username: username.optional() })
  .refine(value => Object.keys(value).length > 0, 'Change at least one field');
const resetBody = z.strictObject({ password: password.optional() });
const statusBody = z.strictObject({ status: accountStatus });
const assignBody = z.strictObject({ societyId: objectId, replaceSocietyId: objectId.optional() });
const listQuery = pageQuery.extend({ societyId: objectId.optional(), status: z.enum(['ACTIVE', 'DISABLED', 'NOT_ISSUED']).optional(),
  q: z.string().trim().max(60).optional() });
const createStaff = z.strictObject({ fullName: name, mobileNumber: e164, role: z.enum(staffRoles), username, password: password.optional() });

const live = { $in: ['PENDING', 'APPROVED'] as ('PENDING' | 'APPROVED')[] };

function phone(value: string) {
  const parsed = parsePhoneNumberFromString(value);
  if (!parsed?.isValid()) throw new HttpError(400, 'INVALID_MOBILE', 'Enter a valid international mobile number');
  return parsed;
}

/** Writes nothing: rejects a bad username or password before any account or assignment is created. */
async function precheck(input: { username: string; password?: string; mobileNumber: string; fullName: string }) {
  const normalized = validUsername(input.username);
  if (await PortalCredential.exists({ normalizedUsername: normalized })) throw new HttpError(409, 'USERNAME_TAKEN', 'This username is already in use');
  const problem = input.password && passwordProblem(input.password, { username: input.username, mobileNumber: input.mobileNumber, fullName: input.fullName });
  if (problem) throw new HttpError(400, 'WEAK_PASSWORD', problem);
}

async function findOrCreateUser(input: { mobileNumber: string; fullName: string; email?: string }) {
  const parsed = phone(input.mobileNumber);
  const user = await User.findOneAndUpdate({ mobileNumber: parsed.number }, { $setOnInsert: {
    mobileNumber: parsed.number, countryCode: '+' + parsed.countryCallingCode, fullName: input.fullName, ...(input.email ? { email: input.email } : {}),
  } }, { upsert: true, returnDocument: 'after', runValidators: true });
  if (user.status !== 'active') throw new HttpError(409, 'ACCOUNT_SUSPENDED', 'This person\'s account is suspended');
  return user;
}

async function adminRows(userIds: string[]) {
  const [users, grants, credentials] = await Promise.all([
    User.find({ _id: { $in: userIds } }).select('fullName mobileNumber email').lean(),
    AdminGrant.find({ userId: { $in: userIds }, role: 'SOCIETY_ADMIN', status: live }).select('userId societyId status').lean(),
    PortalCredential.find({ userId: { $in: userIds } }).select(credentialFields).lean(),
  ]);
  const societies = await Society.find({ _id: { $in: grants.map(grant => grant.societyId) } }).select('name status').lean();
  const societyById = new Map(societies.map(society => [society._id.toString(), society]));
  const credentialByUser = new Map(credentials.map(item => [item.userId.toString(), item]));
  const userById = new Map(users.map(user => [user._id.toString(), user]));
  return userIds.flatMap(id => {
    const user = userById.get(id);
    if (!user) return [];
    return [{ userId: id, fullName: user.fullName ?? null, mobileNumber: user.mobileNumber, email: user.email ?? null,
      societies: grants.filter(grant => grant.userId.toString() === id).flatMap(grant => {
        const society = societyById.get(grant.societyId.toString());
        return society ? [{ id: society._id.toString(), name: society.name, status: society.status ?? 'ACTIVE', assignment: grant.status }] : [];
      }),
      credential: credentialView(credentialByUser.get(id)) }];
  });
}

async function societyAdmin(userId: string) {
  if (!await AdminGrant.exists({ userId, role: 'SOCIETY_ADMIN', status: live })) {
    throw new HttpError(404, 'ADMINISTRATOR_NOT_FOUND', 'No Society Admin account with this ID');
  }
  return (await adminRows([userId]))[0]!;
}

async function grantSocietyAdmin(actor: Actor, userId: string, societyId: string) {
  const society = await Society.findById(societyId).select('status name').lean();
  if (!society) throw new HttpError(404, 'SOCIETY_NOT_FOUND', 'Society record unavailable');
  if (society.status === 'ARCHIVED') throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Archived societies are read-only');
  await AdminGrant.updateOne({ userId, societyId }, { $set: { role: 'SOCIETY_ADMIN', status: 'APPROVED', assignedBy: actor.id, approvedAt: new Date(), revokedAt: null } },
    { upsert: true, runValidators: true });
  await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', societyId, action: 'administrator.assigned', resourceType: 'administrator', resourceId: userId });
}

type Entry = { method: 'get' | 'post' | 'patch' | 'delete'; path: string; body?: z.ZodType; output: z.ZodType; run: (req: Request, actor: Actor) => unknown };

export function superAdminAccountRoutes(actorFor: (req: Request) => Promise<Actor>) {
  const base = '/super-admin/society-admins';
  const who = (actor: Actor): CredentialActor => ({ id: actor.id, role: 'SUPER_ADMIN' });
  const entries: Entry[] = [
    { method: 'get', path: base, output: z.object({ items: z.array(adminRow), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number() }) }),
      async run(req) {
        const query = listQuery.parse(req.query);
        let userIds = (await AdminGrant.distinct('userId', { role: 'SOCIETY_ADMIN', status: live, ...(query.societyId ? { societyId: query.societyId } : {}) })).map(String);
        if (query.status) {
          const withStatus = new Set((await PortalCredential.distinct('userId', { userId: { $in: userIds }, ...(query.status === 'NOT_ISSUED' ? {} : { status: query.status }) })).map(String));
          userIds = userIds.filter(id => query.status === 'NOT_ISSUED' ? !withStatus.has(id) : withStatus.has(id));
        }
        if (query.q) {
          const pattern = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
          const [byUser, byUsername] = await Promise.all([
            User.distinct('_id', { _id: { $in: userIds }, $or: [{ fullName: pattern }, { mobileNumber: pattern }] }),
            PortalCredential.distinct('userId', { userId: { $in: userIds }, username: pattern }),
          ]);
          const matches = new Set([...byUser, ...byUsername].map(String));
          userIds = userIds.filter(id => matches.has(id));
        }
        userIds.sort().reverse(); // newest accounts first (ObjectIds sort by creation time)
        const start = (query.page - 1) * query.limit;
        return { items: await adminRows(userIds.slice(start, start + query.limit)), pagination: { page: query.page, limit: query.limit, total: userIds.length } };
      } },
    { method: 'post', path: base, body: createAdmin, output: issued, async run(req, actor) {
      const input = createAdmin.parse(req.body);
      await precheck(input);
      const society = await Society.findById(input.societyId).select('status').lean();
      if (!society) throw new HttpError(404, 'SOCIETY_NOT_FOUND', 'Society record unavailable');
      if (society.status === 'ARCHIVED') throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Archived societies are read-only');
      const user = await findOrCreateUser(input);
      if (await PortalCredential.exists({ userId: user.id })) {
        throw new HttpError(409, 'CREDENTIAL_EXISTS', 'This person already has portal sign-in details. Assign the society to their existing account instead.');
      }
      if (user.platformRoles.includes('SUPER_ADMIN')) throw new HttpError(409, 'PLATFORM_ACCOUNT', 'This person is a Super Admin');
      // The password is checked before the assignment is written, so a weak one leaves nothing behind.
      const { temporaryPassword } = await issueCredential(who(actor), user.id, input, input.societyId);
      await grantSocietyAdmin(actor, user.id, input.societyId);
      await acceptInvitations(user.id, 'ALL');
      if (input.status === 'DISABLED') await setCredentialStatus(who(actor), user.id, 'DISABLED', input.societyId);
      return { userId: user.id, username: input.username.trim(), ...(temporaryPassword ? { temporaryPassword } : {}) };
    } },
    { method: 'get', path: base + '/:id', output: adminRow, run: req => societyAdmin(objectId.parse(req.params.id)) },
    { method: 'patch', path: base + '/:id', body: updateAdmin, output: adminRow, async run(req, actor) {
      const userId = objectId.parse(req.params.id), input = updateAdmin.parse(req.body);
      await societyAdmin(userId);
      if (input.username !== undefined) await changeCredentialUsername(who(actor), userId, input.username);
      const profile = { ...(input.fullName ? { fullName: input.fullName } : {}), ...(input.email !== undefined ? { email: input.email } : {}) };
      if (Object.keys(profile).length) {
        const { email, ...rest } = profile as { email?: string | null; fullName?: string };
        await User.updateOne({ _id: userId }, { ...(Object.keys(rest).length || email ? { $set: { ...rest, ...(email ? { email } : {}) } } : {}),
          ...(email === null ? { $unset: { email: 1 } } : {}) });
        await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', action: 'administrator.profileUpdated', resourceType: 'administrator',
          resourceId: userId, changedFields: Object.keys(profile) });
      }
      return societyAdmin(userId);
    } },
    { method: 'post', path: base + '/:id/credentials', body: z.strictObject({ username, password: password.optional() }), output: issued, async run(req, actor) {
      const userId = objectId.parse(req.params.id), input = z.strictObject({ username, password: password.optional() }).parse(req.body);
      await societyAdmin(userId);
      const { temporaryPassword } = await issueCredential(who(actor), userId, input);
      // Pending assignments (for example from society registration) become active once the Super Admin issues sign-in details.
      await acceptInvitations(userId, 'ALL');
      return { userId, username: input.username.trim(), ...(temporaryPassword ? { temporaryPassword } : {}) };
    } },
    { method: 'post', path: base + '/:id/reset-password', body: resetBody, output: reset, async run(req, actor) {
      const userId = objectId.parse(req.params.id);
      await societyAdmin(userId);
      const result = await resetCredentialPassword(who(actor), userId, resetBody.parse(req.body));
      return { revokedSessions: result.revokedSessions, ...(result.temporaryPassword ? { temporaryPassword: result.temporaryPassword } : {}) };
    } },
    { method: 'patch', path: base + '/:id/status', body: statusBody, output: revoked, async run(req, actor) {
      const userId = objectId.parse(req.params.id);
      if (userId === actor.id) throw new HttpError(409, 'SELF_ACTION', 'You cannot change your own account status');
      await societyAdmin(userId);
      return setCredentialStatus(who(actor), userId, statusBody.parse(req.body).status);
    } },
    { method: 'post', path: base + '/:id/societies', body: assignBody, output: adminRow, async run(req, actor) {
      const userId = objectId.parse(req.params.id), input = assignBody.parse(req.body);
      await societyAdmin(userId);
      await grantSocietyAdmin(actor, userId, input.societyId);
      if (input.replaceSocietyId && input.replaceSocietyId !== input.societyId) {
        const result = await AdminGrant.updateOne({ userId, societyId: input.replaceSocietyId, role: 'SOCIETY_ADMIN', status: live },
          { $set: { status: 'REVOKED', revokedAt: new Date() } });
        if (!result.modifiedCount) throw new HttpError(404, 'ADMINISTRATOR_NOT_FOUND', 'The society to replace is not assigned to this account');
        await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', societyId: input.replaceSocietyId, action: 'administrator.revoked',
          resourceType: 'administrator', resourceId: userId });
        // The previous society's authorization context must not outlive the change.
        await revokeCredentialSessions(who(actor), userId, input.replaceSocietyId);
      }
      return societyAdmin(userId);
    } },
    { method: 'post', path: base + '/:id/revoke-sessions', output: revoked, async run(req, actor) {
      const userId = objectId.parse(req.params.id);
      await societyAdmin(userId);
      return revokeCredentialSessions(who(actor), userId);
    } },
  ];
  return entries.map(entry => ({
    ...entry, authenticated: true, id: entry.path.includes(':id'), permission: 'platform administrator', queryParameters: [],
    async run(req: Request) {
      const actor = await actorFor(req);
      if (!actor.platform) throw forbidden();
      return entry.run(req, actor);
    },
  }));
}

const staffRow = z.object({ userId: objectId, fullName: z.string().nullable(), mobileNumber: z.string().describe('Masked'), role: z.string(),
  assignment: z.string(), manageable: z.boolean(), reason: z.string().nullable(), credential });
const maskMobile = (mobile: string) => mobile.slice(0, 3) + '*'.repeat(Math.max(0, mobile.length - 7)) + mobile.slice(-4);

export function societyStaffAccountRoutes(actorFor: (req: Request) => Promise<Actor>) {
  const base = '/admin/portal-accounts';
  /** Why the Society Admin may not manage this person's credential, or null when they may. */
  async function restriction(societyId: string, actorId: string, userId: string, role?: string) {
    if (userId === actorId) return 'Your own account: change your password from your profile';
    if (role === 'SOCIETY_ADMIN') return 'Society Admin accounts are managed by the Super Admin';
    const [elsewhere, user] = await Promise.all([
      AdminGrant.exists({ userId, societyId: { $ne: societyId }, status: live }),
      User.findById(userId).select('platformRoles').lean(),
    ]);
    if (user?.platformRoles?.includes('SUPER_ADMIN')) return 'Super Admin accounts cannot be managed here';
    if (elsewhere) return 'This person also works for another society; the Super Admin manages their sign-in';
    return null;
  }
  async function target(society: { id: string }, actor: Actor, userId: string) {
    const grant = await AdminGrant.findOne({ userId, societyId: society.id, status: live }).select('role').lean();
    if (!grant) throw new HttpError(404, 'STAFF_NOT_FOUND', 'No staff account with this ID in your society');
    const reason = await restriction(society.id, actor.id, userId, grant.role);
    if (reason) throw new HttpError(403, 'CREDENTIAL_MANAGEMENT_FORBIDDEN', reason);
  }
  const who = (actor: Actor, societyId: string): CredentialActor => ({ id: actor.id, role: 'SOCIETY_ADMIN', societyId });
  const entries: Entry[] = [
    { method: 'get', path: base, output: z.object({ items: z.array(staffRow) }), async run(_req, actor) {
      const society = await activeSetup(actor);
      const grants = await AdminGrant.find({ societyId: society.id, status: live }).select('userId role status').sort({ _id: -1 }).lean();
      const ids = grants.map(grant => grant.userId);
      const [users, credentials] = await Promise.all([
        User.find({ _id: { $in: ids } }).select('fullName mobileNumber').lean(),
        PortalCredential.find({ userId: { $in: ids } }).select(credentialFields).lean(),
      ]);
      const userById = new Map(users.map(user => [user._id.toString(), user]));
      const credentialByUser = new Map(credentials.map(item => [item.userId.toString(), item]));
      const items = await Promise.all(grants.map(async grant => {
        const id = grant.userId.toString(), user = userById.get(id);
        const reason = await restriction(society.id, actor.id, id, grant.role);
        return user ? { userId: id, fullName: user.fullName ?? null, mobileNumber: maskMobile(user.mobileNumber), role: grant.role, assignment: grant.status,
          manageable: !reason, reason, credential: credentialView(credentialByUser.get(id)) } : null;
      }));
      return { items: items.filter(Boolean) };
    } },
    { method: 'post', path: base, body: createStaff, output: issued.extend({ credentialIssued: z.boolean() }), async run(req, actor) {
      const society = await activeSetup(actor);
      const input = createStaff.parse(req.body);
      const known = await User.findOne({ mobileNumber: phone(input.mobileNumber).number }).select('_id').lean();
      if (!known || !await PortalCredential.exists({ userId: known._id })) await precheck(input);
      const user = await findOrCreateUser(input);
      if (user.platformRoles.includes('SUPER_ADMIN')) throw new HttpError(409, 'PLATFORM_ACCOUNT', 'Super Admin accounts cannot be given a society role here');
      const existing = await AdminGrant.findOne({ userId: user.id, societyId: society.id, status: live }).select('role').lean();
      if (existing) throw new HttpError(409, 'ALREADY_ASSIGNED', 'This person already has a role in your society');
      const hasCredential = await PortalCredential.exists({ userId: user.id });
      let temporaryPassword: string | undefined;
      if (!hasCredential) {
        // Issuing a credential for someone who works for another society would hand over their access there.
        const reason = await restriction(society.id, actor.id, user.id);
        if (reason) throw new HttpError(409, 'CREDENTIAL_MANAGEMENT_FORBIDDEN', reason);
        temporaryPassword = (await issueCredential(who(actor, society.id), user.id, input, society.id)).temporaryPassword;
      }
      await AdminGrant.updateOne({ userId: user.id, societyId: society.id }, { $set: { role: input.role, status: 'APPROVED', assignedBy: actor.id,
        approvedAt: new Date(), revokedAt: null } }, { upsert: true, runValidators: true });
      await acceptInvitations(user.id, society.id);
      await AuditLog.create({ actorId: actor.id, actorRole: 'SOCIETY_ADMIN', societyId: society.id, action: 'staff.assigned', resourceType: 'administrator',
        resourceId: user.id, changedFields: [input.role] });
      const credentialRecord = await PortalCredential.findOne({ userId: user.id }).select('username').lean();
      return { userId: user.id, username: credentialRecord?.username ?? input.username.trim(), credentialIssued: !hasCredential,
        ...(temporaryPassword ? { temporaryPassword } : {}) };
    } },
    { method: 'post', path: base + '/:id/credentials', body: z.strictObject({ username, password: password.optional() }), output: issued, async run(req, actor) {
      const society = await activeSetup(actor);
      const userId = objectId.parse(req.params.id), input = z.strictObject({ username, password: password.optional() }).parse(req.body);
      await target(society, actor, userId);
      const { temporaryPassword } = await issueCredential(who(actor, society.id), userId, input, society.id);
      await acceptInvitations(userId, society.id);
      return { userId, username: input.username.trim(), ...(temporaryPassword ? { temporaryPassword } : {}) };
    } },
    { method: 'post', path: base + '/:id/reset-password', body: resetBody, output: reset, async run(req, actor) {
      const society = await activeSetup(actor);
      const userId = objectId.parse(req.params.id);
      await target(society, actor, userId);
      const result = await resetCredentialPassword(who(actor, society.id), userId, resetBody.parse(req.body), society.id);
      return { revokedSessions: result.revokedSessions, ...(result.temporaryPassword ? { temporaryPassword: result.temporaryPassword } : {}) };
    } },
    { method: 'patch', path: base + '/:id/username', body: z.strictObject({ username }), output: empty, async run(req, actor) {
      const society = await activeSetup(actor);
      const userId = objectId.parse(req.params.id);
      await target(society, actor, userId);
      await changeCredentialUsername(who(actor, society.id), userId, z.strictObject({ username }).parse(req.body).username, society.id);
    } },
    { method: 'patch', path: base + '/:id/status', body: statusBody, output: revoked, async run(req, actor) {
      const society = await activeSetup(actor);
      const userId = objectId.parse(req.params.id);
      await target(society, actor, userId);
      return setCredentialStatus(who(actor, society.id), userId, statusBody.parse(req.body).status, society.id);
    } },
    { method: 'post', path: base + '/:id/revoke-sessions', output: revoked, async run(req, actor) {
      const society = await activeSetup(actor);
      const userId = objectId.parse(req.params.id);
      await target(society, actor, userId);
      return revokeCredentialSessions(who(actor, society.id), userId, society.id);
    } },
    { method: 'delete', path: base + '/:id', output: revoked, async run(req, actor) {
      const society = await activeSetup(actor);
      const userId = objectId.parse(req.params.id);
      if (userId === actor.id) throw new HttpError(409, 'SELF_ACTION', 'You cannot remove your own role');
      const grant = await AdminGrant.findOne({ userId, societyId: society.id, status: live }).select('role').lean();
      if (!grant) throw new HttpError(404, 'STAFF_NOT_FOUND', 'No staff account with this ID in your society');
      if (grant.role === 'SOCIETY_ADMIN') throw new HttpError(403, 'CREDENTIAL_MANAGEMENT_FORBIDDEN', 'Society Admin accounts are managed by the Super Admin');
      await AdminGrant.updateOne({ _id: grant._id }, { $set: { status: 'REVOKED', revokedAt: new Date() } });
      await AuditLog.create({ actorId: actor.id, actorRole: 'SOCIETY_ADMIN', societyId: society.id, action: 'staff.removed', resourceType: 'administrator', resourceId: userId });
      // Removing the role ends the person's portal sessions, so this society's context cannot outlive it.
      return revokeCredentialSessions(who(actor, society.id), userId, society.id);
    } },
  ];
  return entries.map(entry => ({
    ...entry, authenticated: true, id: entry.path.includes(':id'), permission: 'Society Admin of the active society', queryParameters: [],
    async run(req: Request) {
      if (entry.method === 'get') z.strictObject({}).parse(req.query);
      return entry.run(req, await actorFor(req));
    },
  }));
}
