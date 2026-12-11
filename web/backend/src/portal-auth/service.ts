import { randomInt } from 'node:crypto';
import { Types } from 'mongoose';
import { Session, User } from '../../../../backend/src/auth/models';
import { hashPassword, needsRehash, normalizeUsername, passwordProblem, usernameProblem, verifyPassword } from '../../../../backend/src/credentials/core';
import { HttpError } from '../../../../backend/src/http';
import { AuditLog } from '../setup/models';
import { PortalCredential } from './models';

/*
 * Admin Portal username/password credentials.
 * - Passwords use the shared Argon2id hashing and NIST-style policy (backend/src/credentials/core.ts).
 * - A generated temporary password is returned once, to the administrator who issued it, and never stored in plain text.
 * - Issuing, resetting or disabling a credential ends the person's portal sessions only; their Resident App
 *   or Guard App sessions are a different channel and stay signed in.
 */
export type CredentialActor = { id: string; role: 'SUPER_ADMIN' | 'SOCIETY_ADMIN'; societyId?: string };
export type LoginLimits = { maxAttempts: number; lockMinutes: number };

const GENERATED_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 20 random symbols (about 115 bits) in four groups, for example `k7Pq2-...`. */
export function generateTemporaryPassword() {
  for (;;) {
    const groups = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => GENERATED_ALPHABET[randomInt(GENERATED_ALPHABET.length)]).join(''));
    const value = groups.join('-');
    if (!passwordProblem(value)) return value;
  }
}

const invalidCredentials = () => new HttpError(401, 'INVALID_CREDENTIALS', 'The username or password is incorrect');
const locked = () => new HttpError(429, 'ACCOUNT_LOCKED', 'Too many failed sign-in attempts. Try again later.');
export const inactiveAccount = () => new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is inactive. Contact your administrator.');

export function validUsername(value: string) {
  const problem = usernameProblem(value);
  if (problem) throw new HttpError(400, 'INVALID_USERNAME', problem);
  return normalizeUsername(value);
}

async function assertUsernameFree(normalized: string, userId?: string) {
  if (await PortalCredential.exists({ normalizedUsername: normalized, ...(userId ? { userId: { $ne: userId } } : {}) })) {
    throw new HttpError(409, 'USERNAME_TAKEN', 'This username is already in use');
  }
}

function validPassword(password: string, person: { username?: string; mobileNumber?: string | null; fullName?: string | null }) {
  const problem = passwordProblem(password, person);
  if (problem) throw new HttpError(400, 'WEAK_PASSWORD', problem);
}

/** Ends every live Admin Portal session of this person (other apps are untouched). */
export async function revokePortalSessions(userId: string, except?: string) {
  const result = await Session.updateMany({ userId, channel: 'web-admin', revokedAt: null, ...(except ? { _id: { $ne: except } } : {}) },
    { $set: { revokedAt: new Date() } });
  return result.modifiedCount;
}

async function record(actor: CredentialActor, action: string, userId: string, societyId?: string, changedFields?: string[]) {
  await AuditLog.create({ actorId: actor.id, actorRole: actor.role, societyId: societyId ?? actor.societyId, action,
    resourceType: 'portalCredential', resourceId: userId, changedFields });
}

type CredentialRecord = { username: string; status: string; mustChangePassword: boolean; lockedUntil?: Date | null;
  lastLoginAt?: Date | null; passwordChangedAt?: Date | null; createdAt?: Date };
export function credentialView(credential: CredentialRecord | null | undefined) {
  if (!credential) return null;
  return { username: credential.username, status: credential.status as 'ACTIVE' | 'DISABLED', mustChangePassword: credential.mustChangePassword,
    locked: Boolean(credential.lockedUntil && credential.lockedUntil > new Date()),
    lastLoginAt: credential.lastLoginAt?.toISOString() ?? null, passwordChangedAt: credential.passwordChangedAt?.toISOString() ?? null,
    createdAt: credential.createdAt?.toISOString() ?? null };
}
export const credentialFields = 'username status mustChangePassword lockedUntil lastLoginAt passwordChangedAt createdAt userId';

async function person(userId: string) {
  const user = await User.findById(userId).select('fullName mobileNumber').lean();
  if (!user) throw new HttpError(404, 'USER_NOT_FOUND', 'Account unavailable');
  return user;
}

/** Creates a portal credential. Without a password a temporary one is generated and returned once. */
export async function issueCredential(actor: CredentialActor, userId: string, input: { username: string; password?: string }, societyId?: string) {
  const owner = await person(userId);
  if (await PortalCredential.exists({ userId })) throw new HttpError(409, 'CREDENTIAL_EXISTS', 'This person already has portal sign-in details. Reset the password instead.');
  const normalizedUsername = validUsername(input.username);
  await assertUsernameFree(normalizedUsername);
  const temporaryPassword = input.password ? undefined : generateTemporaryPassword();
  const password = input.password ?? temporaryPassword!;
  validPassword(password, { username: input.username, mobileNumber: owner.mobileNumber, fullName: owner.fullName });
  try {
    await PortalCredential.create({ userId, username: input.username.trim(), normalizedUsername, passwordHash: await hashPassword(password),
      status: 'ACTIVE', mustChangePassword: true, failedAttempts: 0, passwordChangedAt: new Date(), createdBy: actor.id, updatedBy: actor.id });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new HttpError(409, 'USERNAME_TAKEN', 'This username is already in use');
    throw error;
  }
  await revokePortalSessions(userId);
  await record(actor, 'portalCredential.created', userId, societyId);
  return { temporaryPassword };
}

export async function resetCredentialPassword(actor: CredentialActor, userId: string, input: { password?: string }, societyId?: string) {
  const owner = await person(userId);
  const credential = await PortalCredential.findOne({ userId }).select('username').lean();
  if (!credential) throw new HttpError(404, 'CREDENTIAL_NOT_FOUND', 'This person has no portal sign-in details yet');
  const temporaryPassword = input.password ? undefined : generateTemporaryPassword();
  const password = input.password ?? temporaryPassword!;
  validPassword(password, { username: credential.username, mobileNumber: owner.mobileNumber, fullName: owner.fullName });
  await PortalCredential.updateOne({ userId }, { $set: { passwordHash: await hashPassword(password), mustChangePassword: true, failedAttempts: 0,
    passwordChangedAt: new Date(), updatedBy: actor.id }, $unset: { lockedUntil: 1 } });
  const revokedSessions = await revokePortalSessions(userId);
  await record(actor, 'portalCredential.passwordReset', userId, societyId);
  return { temporaryPassword, revokedSessions };
}

export async function changeCredentialUsername(actor: CredentialActor, userId: string, username: string, societyId?: string) {
  const normalizedUsername = validUsername(username);
  await assertUsernameFree(normalizedUsername, userId);
  let result;
  try {
    result = await PortalCredential.updateOne({ userId }, { $set: { username: username.trim(), normalizedUsername, updatedBy: actor.id } });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new HttpError(409, 'USERNAME_TAKEN', 'This username is already in use');
    throw error;
  }
  if (!result.matchedCount) throw new HttpError(404, 'CREDENTIAL_NOT_FOUND', 'This person has no portal sign-in details yet');
  await record(actor, 'portalCredential.usernameChanged', userId, societyId, ['username']);
}

export async function setCredentialStatus(actor: CredentialActor, userId: string, status: 'ACTIVE' | 'DISABLED', societyId?: string) {
  const result = await PortalCredential.updateOne({ userId }, status === 'DISABLED'
    ? { $set: { status, disabledAt: new Date(), updatedBy: actor.id } }
    : { $set: { status, failedAttempts: 0, updatedBy: actor.id }, $unset: { disabledAt: 1, lockedUntil: 1 } });
  if (!result.matchedCount) throw new HttpError(404, 'CREDENTIAL_NOT_FOUND', 'This person has no portal sign-in details yet');
  const revokedSessions = status === 'DISABLED' ? await revokePortalSessions(userId) : 0;
  await record(actor, status === 'DISABLED' ? 'portalCredential.disabled' : 'portalCredential.enabled', userId, societyId);
  return { revokedSessions };
}

export async function revokeCredentialSessions(actor: CredentialActor, userId: string, societyId?: string) {
  const revokedSessions = await revokePortalSessions(userId);
  await record(actor, 'portalCredential.sessionsRevoked', userId, societyId);
  return { revokedSessions };
}

/**
 * Checks a username and password. Unknown usernames take as long as known ones, and both give the same answer.
 * Repeated failures lock the credential for a while; the account's status is only revealed after a correct password.
 */
export async function verifyPortalLogin(username: string, password: string, limits: LoginLimits) {
  const normalized = normalizeUsername(username);
  const credential = await PortalCredential.findOne({ normalizedUsername: normalized }).select('+passwordHash userId status mustChangePassword lockedUntil');
  const matches = await verifyPassword(password, credential?.passwordHash);
  if (credential?.lockedUntil && credential.lockedUntil > new Date()) throw locked();
  if (!credential || !matches) {
    if (credential) {
      const updated = await PortalCredential.findOneAndUpdate({ _id: credential._id }, { $inc: { failedAttempts: 1 } }, { returnDocument: 'after' }).lean();
      if (updated && updated.failedAttempts >= limits.maxAttempts) {
        await PortalCredential.updateOne({ _id: credential._id, failedAttempts: { $gte: limits.maxAttempts } },
          { $set: { lockedUntil: new Date(Date.now() + limits.lockMinutes * 60000), failedAttempts: 0 } });
      }
    }
    throw invalidCredentials();
  }
  if (credential.status !== 'ACTIVE') throw inactiveAccount();
  const update: Record<string, unknown> = { failedAttempts: 0, lastLoginAt: new Date() };
  if (needsRehash(credential.passwordHash)) update.passwordHash = await hashPassword(password);
  await PortalCredential.updateOne({ _id: credential._id }, { $set: update, $unset: { lockedUntil: 1 } });
  return { userId: credential.userId.toString(), mustChangePassword: credential.mustChangePassword };
}

/** The signed-in person replaces their password (required after an administrator issued or reset it). */
export async function changeOwnPassword(userId: string, sessionId: string, input: { currentPassword: string; newPassword: string }, limits: LoginLimits) {
  const credential = await PortalCredential.findOne({ userId }).select('+passwordHash username status lockedUntil');
  if (!credential || credential.status !== 'ACTIVE') throw inactiveAccount();
  if (credential.lockedUntil && credential.lockedUntil > new Date()) throw locked();
  if (!await verifyPassword(input.currentPassword, credential.passwordHash)) {
    const updated = await PortalCredential.findOneAndUpdate({ _id: credential._id }, { $inc: { failedAttempts: 1 } }, { returnDocument: 'after' }).lean();
    if (updated && updated.failedAttempts >= limits.maxAttempts) {
      await PortalCredential.updateOne({ _id: credential._id }, { $set: { lockedUntil: new Date(Date.now() + limits.lockMinutes * 60000), failedAttempts: 0 } });
    }
    throw new HttpError(400, 'INVALID_CURRENT_PASSWORD', 'The current password is incorrect');
  }
  if (input.currentPassword === input.newPassword) throw new HttpError(400, 'PASSWORD_REUSED', 'Choose a password different from the current one');
  const owner = await person(userId);
  validPassword(input.newPassword, { username: credential.username, mobileNumber: owner.mobileNumber, fullName: owner.fullName });
  await PortalCredential.updateOne({ _id: credential._id }, { $set: { passwordHash: await hashPassword(input.newPassword), mustChangePassword: false,
    failedAttempts: 0, passwordChangedAt: new Date(), updatedBy: userId }, $unset: { lockedUntil: 1 } });
  await revokePortalSessions(userId, sessionId);
  await AuditLog.create({ actorId: userId, action: 'portalCredential.passwordChanged', resourceType: 'portalCredential', resourceId: new Types.ObjectId(userId) });
}

/** Status the session check needs: null when the person has no portal credential (sessions from before the change). */
export async function credentialGate(userId: string) {
  return PortalCredential.findOne({ userId }).select('status mustChangePassword username').lean();
}
