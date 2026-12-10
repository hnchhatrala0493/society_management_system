import type { Request } from 'express';
import { z } from 'zod';
import { Session, User } from '../../../backend/src/auth/models';
import { objectId } from '../../../backend/src/auth/schemas';
import { digestOneTimeCode, generateOneTimeCode, normalizeUsername, usernameProblem } from '../../../backend/src/credentials/core';
import { CredentialCode, DeviceCredential } from '../../../backend/src/credentials/models';
import { HttpError } from '../../../backend/src/http';
import { SecurityGuard } from './dashboard.models';
import { SocietyMembership } from '../../../backend/src/resident/models';
import { AdminGrant, forbidden, requireActiveSociety, type Permission } from './access';
import { AuditLog } from './setup/models';

/*
 * Credential administration for Society Admins (and Security Supervisors for guards).
 * - The society always comes from the caller's session; the user must belong to it (membership or guard record).
 * - Nobody can read a password, MPIN or code: only status flags are returned. A one-time activation/reset code is
 *   returned once, at issue time, and only its digest is stored. The holder sets their own password with it.
 * - Every action is audited.
 */
type Identity = { claims: { sub: string }; adminActiveSocietyId?: string };
type Context = Awaited<ReturnType<typeof requireActiveSociety>>;

const maskMobile = (mobile: string) => mobile.slice(0, 3) + '*'.repeat(Math.max(0, mobile.length - 7)) + mobile.slice(-4);
const notInSociety = () => new HttpError(404, 'USER_NOT_FOUND', 'No resident or guard with this account in your society');
const codeBody = z.strictObject({ purpose: z.enum(['ACTIVATION', 'RESET']), app: z.enum(['RESIDENT', 'GUARD', 'ANY']).default('ANY') });
const usernameBody = z.strictObject({ username: z.string().trim().min(1).max(64) });
const statusBody = z.strictObject({ status: z.enum(['active', 'suspended']) });
const status = z.object({
  userId: objectId, fullName: z.string().nullable(), mobileNumber: z.string().describe('Masked'), accountStatus: z.enum(['active', 'suspended']),
  username: z.string().nullable(), passwordConfigured: z.boolean(), enabledLoginMethods: z.array(z.string()), setupRequired: z.boolean(),
  locked: z.boolean(), lastLoginAt: z.iso.datetime().nullable(), roles: z.array(z.enum(['RESIDENT', 'GUARD'])),
  trustedDevices: z.object({ resident: z.number(), guard: z.number() }), openCodes: z.number(),
});

/** Which of the society's roles the user holds here; throws when neither (no cross-society access). */
async function scope(context: Context, userId: string) {
  const [member, guard] = await Promise.all([
    SocietyMembership.exists({ userId, societyId: context.id, status: { $in: ['APPROVED', 'PENDING'] } }),
    SecurityGuard.exists({ userId, societyId: context.id }),
  ]);
  if (!member && !guard) throw notInSociety();
  return { resident: Boolean(member), guard: Boolean(guard) };
}

/**
 * Codes, usernames and account status change the person's single account, which every society and both apps share.
 * A society may only do that for an account that is its own alone: no membership or guard record in another
 * society, and no administrator or platform role anywhere. Otherwise a Society Admin could register someone else's
 * number here and take over their account (SEC-02).
 */
async function assertOwnAccount(context: Context, userId: string, isPlatform: (userId: string) => Promise<boolean>) {
  const [otherMemberships, otherGuards, adminGrant, platform] = await Promise.all([
    SocietyMembership.exists({ userId, societyId: { $ne: context.id }, status: { $in: ['APPROVED', 'PENDING'] } }),
    SecurityGuard.exists({ userId, societyId: { $ne: context.id } }),
    AdminGrant.exists({ userId, status: { $in: ['APPROVED', 'PENDING'] } }),
    isPlatform(userId),
  ]);
  if (adminGrant || platform) throw new HttpError(409, 'ADMIN_ACCOUNT', 'This person holds an administrator role. They manage their own sign-in.');
  if (otherMemberships || otherGuards) {
    throw new HttpError(409, 'MULTI_SOCIETY_ACCOUNT', 'This person also belongs to another society. They must use their own sign-in recovery.');
  }
}

/** Credential changes need Society Admin approval rights for residents, or security management for guards. */
function assertManage(context: Context, roles: { resident: boolean; guard: boolean }) {
  const allowed = (roles.resident && context.permissions.includes('residents:approve')) || (roles.guard && context.permissions.includes('security:manage'));
  if (!allowed) throw forbidden();
}

async function audit(actorId: string, context: Context, action: string, userId: string) {
  await AuditLog.create({ actorId, actorRole: context.role, societyId: context.id, action, resourceType: 'user', resourceId: userId });
}

async function view(userId: string, roles: { resident: boolean; guard: boolean }) {
  const user = await User.findById(userId).lean();
  if (!user) throw notInSociety();
  const [resident, guard, openCodes] = await Promise.all([
    DeviceCredential.countDocuments({ userId, app: 'RESIDENT', status: 'ACTIVE' }),
    DeviceCredential.countDocuments({ userId, app: 'GUARD', status: 'ACTIVE' }),
    CredentialCode.countDocuments({ userId, usedAt: { $exists: false }, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }),
  ]);
  return {
    userId, fullName: user.fullName ?? null, mobileNumber: maskMobile(user.mobileNumber), accountStatus: user.status,
    username: user.username ?? null, passwordConfigured: Boolean(user.passwordConfigured), enabledLoginMethods: user.enabledLoginMethods ?? [],
    setupRequired: !user.passwordConfigured, locked: Boolean(user.lockedUntil && user.lockedUntil > new Date()),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    roles: [...(roles.resident ? ['RESIDENT' as const] : []), ...(roles.guard ? ['GUARD' as const] : [])],
    trustedDevices: { resident, guard }, openCodes,
  };
}

type Route = {
  method: 'get' | 'post'; path: string; permission: string; body?: z.ZodType; output: z.ZodType; id: true;
  run: (actor: { userId: string; context: Context }, userId: string, req: Request) => Promise<unknown>;
};

export function credentialAdminRoutes(identity: (req: Request) => Promise<Identity>, codeTtlHours: number,
  isPlatform: (userId: string) => Promise<boolean> = async () => false) {
  const entries: Route[] = [
    { method: 'get', path: '/admin/users/:id/credentials', id: true, permission: 'residents:read or security:read', output: status,
      async run({ context }, userId) {
        if (!['residents:read', 'security:read'].some(permission => context.permissions.includes(permission as Permission))) throw forbidden();
        return view(userId, await scope(context, userId));
      } },
    { method: 'post', path: '/admin/users/:id/credential-codes', id: true, permission: 'residents:approve or security:manage', body: codeBody,
      output: z.object({ code: z.string().describe('Shown once. Hand it to the person; it is never shown again.'), purpose: z.enum(['ACTIVATION', 'RESET']),
        app: z.enum(['RESIDENT', 'GUARD', 'ANY']), expiresAt: z.iso.datetime() }),
      async run({ userId: actorId, context }, userId, req) {
        const input = codeBody.parse(req.body);
        const roles = await scope(context, userId);
        assertManage(context, roles);
        if ((input.app === 'RESIDENT' && !roles.resident) || (input.app === 'GUARD' && !roles.guard)) throw notInSociety();
        await assertOwnAccount(context, userId, isPlatform);
        const user = await User.findById(userId).select('status passwordConfigured').lean();
        if (!user || user.status !== 'active') throw new HttpError(409, 'ACCOUNT_SUSPENDED', 'Activate the account before issuing a code');
        if (input.purpose === 'ACTIVATION' && user.passwordConfigured) {
          throw new HttpError(409, 'ALREADY_ACTIVATED', 'This account already has a password. Issue a reset code instead.');
        }
        if (input.purpose === 'RESET' && !user.passwordConfigured) {
          throw new HttpError(409, 'NOT_ACTIVATED', 'This account has no password yet. Issue an activation code instead.');
        }
        // A new code replaces any open one for the same purpose.
        const now = new Date();
        await CredentialCode.updateMany({ userId, purpose: input.purpose, usedAt: { $exists: false }, revokedAt: { $exists: false } }, { $set: { revokedAt: now } });
        const code = generateOneTimeCode();
        const expiresAt = new Date(now.getTime() + codeTtlHours * 3_600_000);
        await CredentialCode.create({ userId, purpose: input.purpose, app: input.app, codeDigest: digestOneTimeCode(code), societyId: context.id,
          issuedBy: actorId, expiresAt });
        await audit(actorId, context, 'credentials.' + input.purpose.toLowerCase() + '_code_issued', userId);
        return { code, purpose: input.purpose, app: input.app, expiresAt: expiresAt.toISOString() };
      } },
    { method: 'post', path: '/admin/users/:id/trusted-devices/revoke', id: true, permission: 'residents:approve or security:manage',
      output: z.object({ revoked: z.number() }),
      async run({ userId: actorId, context }, userId) {
        const roles = await scope(context, userId);
        assertManage(context, roles);
        // Only the apps this society manages for the user: resident devices for members, guard devices for guards.
        const apps: ('RESIDENT' | 'GUARD')[] = [...(roles.resident ? ['RESIDENT' as const] : []), ...(roles.guard ? ['GUARD' as const] : [])];
        const rows = await DeviceCredential.find({ userId, app: { $in: apps }, status: 'ACTIVE' }).select('deviceId').lean();
        const now = new Date();
        await DeviceCredential.updateMany({ userId, app: { $in: apps }, status: 'ACTIVE' },
          { $set: { status: 'REVOKED', revokedAt: now, mpinEnabled: false }, $unset: { mpinHash: 1 } });
        if (rows.length) {
          await Session.updateMany({ userId, 'device.deviceId': { $in: rows.map(row => row.deviceId) }, revokedAt: { $exists: false } }, { $set: { revokedAt: now } });
        }
        await audit(actorId, context, 'credentials.trusted_devices_revoked', userId);
        return { revoked: rows.length };
      } },
    { method: 'post', path: '/admin/users/:id/username', id: true, permission: 'residents:approve or security:manage', body: usernameBody, output: status,
      async run({ userId: actorId, context }, userId, req) {
        const { username } = usernameBody.parse(req.body);
        const roles = await scope(context, userId);
        assertManage(context, roles);
        await assertOwnAccount(context, userId, isPlatform);
        const problem = usernameProblem(username);
        if (problem) throw new HttpError(400, 'INVALID_USERNAME', problem);
        const user = await User.findById(userId).select('passwordConfigured enabledLoginMethods').lean();
        const methods = new Set(user?.enabledLoginMethods ?? []);
        if (user?.passwordConfigured) methods.add('USERNAME_PASSWORD');
        try {
          await User.updateOne({ _id: userId }, { $set: { username: username.trim(), normalizedUsername: normalizeUsername(username),
            ...(user?.passwordConfigured ? { enabledLoginMethods: [...methods] } : {}) } });
        } catch (error) {
          if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw new HttpError(409, 'USERNAME_TAKEN', 'This username is taken');
          throw error;
        }
        await audit(actorId, context, 'credentials.username_set', userId);
        return view(userId, roles);
      } },
    { method: 'post', path: '/admin/users/:id/account-status', id: true, permission: 'residents:approve or security:manage', body: statusBody, output: status,
      async run({ userId: actorId, context }, userId, req) {
        const input = statusBody.parse(req.body);
        if (userId === actorId) throw new HttpError(409, 'SELF_ACTION', 'You cannot change your own account status');
        const roles = await scope(context, userId);
        assertManage(context, roles);
        // The account is shared by every society the person belongs to: only one society may suspend it outright.
        await assertOwnAccount(context, userId, isPlatform);
        // Suspending also ends every session (authVersion); activating clears a sign-in lock.
        await User.updateOne({ _id: userId }, input.status === 'suspended'
          ? { $set: { status: 'suspended' }, $inc: { authVersion: 1 } }
          : { $set: { status: 'active', failedLoginAttempts: 0 }, $unset: { lockedUntil: 1 } });
        await audit(actorId, context, input.status === 'suspended' ? 'account.suspended' : 'account.activated', userId);
        return view(userId, roles);
      } },
  ];

  return entries.map(entry => ({
    method: entry.method, path: entry.path, body: entry.body, output: entry.output, id: entry.id, authenticated: true,
    permission: entry.permission, queryParameters: [],
    async run(req: Request) {
      const { claims, adminActiveSocietyId } = await identity(req);
      const context = await requireActiveSociety(claims.sub, adminActiveSocietyId);
      if (entry.method === 'get') z.strictObject({}).parse(req.query);
      return entry.run({ userId: claims.sub, context }, objectId.parse(req.params.id), req);
    },
  }));
}
