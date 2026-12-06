import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { apiRequest, publicRequest, startSession, type Tokens } from './api';

/*
 * Credential sign-in for the Resident App. Secrets live only in SecureStore (Keychain / Android Keystore), never in
 * AsyncStorage: the trusted-device secret issued at MPIN setup and, when the user turns biometrics on, the MPIN in an
 * entry that the OS releases only after a biometric check. Passwords are never stored.
 */
export type LoginMethod = 'mobile' | 'mpin' | 'username';
export type ResidentRole = 'OWNER' | 'TENANT' | 'FAMILY_MEMBER';
export type ResidentMembership = {
  id: string; role: ResidentRole; systemRole: string;
  society: { id: string; name: string; timezone: string | null };
  unit: { id: string; number: string; block: string; blockCode: string; floor: number | null };
};
/** Response of POST /resident/auth/login and GET /resident/auth/me (the latter without tokens). */
export type ResidentAccount = {
  user: { id: string; fullName: string | null; username: string | null; mobileNumber: string; email: string | null; accountStatus: 'ACTIVE' | 'SUSPENDED';
    isActive: boolean; isMobileVerified: boolean; profileCompleted: boolean; roles: ResidentRole[]; lastLoginAt: string | null; passwordChangedAt: string | null };
  activeMembership: ResidentMembership | null; memberships: ResidentMembership[];
  membershipStatus: 'NONE' | 'APPROVED' | 'PENDING'; nextAction: string;
  credentials: { passwordConfigured: boolean; usernameConfigured: boolean; setupRequired: boolean };
};
export type ResidentLogin = Tokens & ResidentAccount & { tokenType: 'Bearer'; accessExpiresIn: number };
/** Legacy /auth login shape, still returned by MPIN sign-in and office-code activation. */
export type LoginResult = Tokens & {
  user: { id: string; fullName: string | null; username: string | null; mobileNumber: string; role: string | null; roles: string[]; status: string };
  society: { id: string; name: string } | null; nextAction: string;
  credentials: { passwordConfigured: boolean; username: string | null; enabledLoginMethods: string[]; setupRequired: boolean };
};
export type Methods = { mobilePassword: boolean; usernamePassword: boolean; mpin: boolean; smsOtp: boolean; passwordMinLength: number; mpinLength: number };
export type CredentialStatus = LoginResult['credentials'] & { methods: Methods; device: { trusted: boolean; mpinEnabled: boolean; mpinLocked: boolean } };
export type TrustedDevice = { deviceId: string; deviceSecret: string; mobileNumber: string };

const installationKey = 'myegate-installation';
const trustedKey = 'myegate-trusted-device';
const biometricKey = 'myegate-mpin-biometric';
const lastMethodKey = 'myegate-last-login-method';
const native = Platform.OS !== 'web';
const secure = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let webId: string | undefined;

/** Stable id of this installation (not a secret and not proof of anything by itself). */
export async function installationId() {
  if (!native) return webId ??= randomUUID();
  const existing = await SecureStore.getItemAsync(installationKey);
  if (existing) return existing;
  const id = randomUUID();
  await SecureStore.setItemAsync(installationKey, id);
  return id;
}
export async function deviceInfo() {
  return { deviceId: await installationId(), platform: Platform.OS as 'ios' | 'android' | 'web', appVersion: Constants.expoConfig?.version ?? '1.0.0' };
}

// ---------- Remembered preferences (never secrets) ----------
export async function lastMethod(): Promise<LoginMethod> {
  const value = native ? await SecureStore.getItemAsync(lastMethodKey).catch(() => null) : null;
  return value === 'mpin' || value === 'username' ? value : 'mobile';
}
export function rememberMethod(method: LoginMethod) {
  return native ? SecureStore.setItemAsync(lastMethodKey, method, secure).catch(() => {}) : Promise.resolve();
}

// ---------- Trusted device (MPIN) ----------
export async function trustedDevice(): Promise<TrustedDevice | null> {
  if (!native) return null;
  try {
    const value = JSON.parse((await SecureStore.getItemAsync(trustedKey, secure)) ?? 'null');
    return typeof value?.deviceSecret === 'string' && typeof value.mobileNumber === 'string' ? value : null;
  } catch { return null; }
}
async function saveTrusted(value: TrustedDevice | null) {
  if (!native) return;
  if (value) await SecureStore.setItemAsync(trustedKey, JSON.stringify(value), secure);
  else await Promise.all([SecureStore.deleteItemAsync(trustedKey), SecureStore.deleteItemAsync(biometricKey)]);
}

// ---------- Optional biometrics: device unlock for the MPIN, never a replacement for server checks ----------
export const biometricsAvailable = () => native && SecureStore.canUseBiometricAuthentication();
export async function biometricEnabled() {
  return native && (await SecureStore.getItemAsync(trustedKey + '-bio-flag').catch(() => null)) === '1';
}
export async function enableBiometrics(mpin: string) {
  await SecureStore.setItemAsync(biometricKey, mpin, { ...secure, requireAuthentication: true, authenticationPrompt: 'Unlock MyEgate' });
  await SecureStore.setItemAsync(trustedKey + '-bio-flag', '1', secure);
}
export async function disableBiometrics() {
  if (!native) return;
  await Promise.all([SecureStore.deleteItemAsync(biometricKey), SecureStore.deleteItemAsync(trustedKey + '-bio-flag')]);
}
/** Prompts for Face ID / fingerprint; null when cancelled or when the biometric set changed (entry invalidated). */
export async function biometricMpin() {
  try { return await SecureStore.getItemAsync(biometricKey, { requireAuthentication: true, authenticationPrompt: 'Sign in to MyEgate' }); }
  catch { return null; }
}

// ---------- Sign-in ----------
const post = <T>(path: string, body: object) => publicRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });
async function finish<T extends Tokens & { user: { roles: string[] } }>(result: T, method?: LoginMethod) {
  if (result.user.roles.includes('SECURITY_GUARD')) throw new Error('Use the separate MyEgate Guard app to sign in as a security guard.');
  await startSession(result);
  if (method) await rememberMethod(method);
  return result;
}
export const loginMethods = () => publicRequest<Methods>('/auth/login/methods');
/** Mobile number + password. `mobileNumber` is the national number; the country code is sent alongside. */
export async function loginWithMobile(countryCode: string, mobileNumber: string, password: string) {
  return finish(await post<ResidentLogin>('/resident/auth/login', { loginType: 'mobile', countryCode, mobileNumber: mobileNumber.replace(/\D/g, ''),
    password, device: await deviceInfo() }), 'mobile');
}
export async function loginWithUsername(username: string, password: string) {
  return finish(await post<ResidentLogin>('/resident/auth/login', { loginType: 'username', username: username.trim(), password, device: await deviceInfo() }), 'username');
}
export async function loginWithMpin(mpin: string) {
  const trusted = await trustedDevice();
  if (!trusted) throw new Error('MPIN is not set up on this phone. Sign in with your password first.');
  const device = await deviceInfo();
  try {
    return await finish(await post<LoginResult>('/auth/login/mpin', { mobileNumber: trusted.mobileNumber, mpin, deviceId: trusted.deviceId,
      deviceSecret: trusted.deviceSecret, appType: 'RESIDENT', device }), 'mpin');
  } catch (error) {
    // The server no longer trusts this phone (device removed or MPIN reset elsewhere): forget the local secret.
    if (error instanceof Error && 'code' in error && error.code === 'DEVICE_NOT_TRUSTED') await saveTrusted(null);
    throw error;
  }
}
export async function activateWithCode(input: { mobileNumber: string; code: string; username?: string; password: string; confirmation: string }) {
  return finish(await post<LoginResult>('/auth/activate', { ...input, appType: 'RESIDENT', device: await deviceInfo() }), 'mobile');
}

// ---------- Password recovery (verified mobile number + SMS OTP) ----------
export type RecoveryChallenge = { channel: 'SMS'; challengeId: string; expiresIn: number; resendAfter: number; maskedMobileNumber: string | null }
  | { channel: 'ADMIN_CODE'; message: string };
/** Same answer whether or not the number is registered. Calling it again (after resendAfter) sends a new code. */
export const forgotPassword = (countryCode: string, mobileNumber: string) =>
  post<RecoveryChallenge>('/resident/auth/forgot-password', { countryCode, mobileNumber: mobileNumber.replace(/\D/g, '') });
/** Verifies the SMS code; returns a single-use reset token valid for a few minutes. Never stored. */
export async function verifyRecoveryOtp(countryCode: string, mobileNumber: string, challengeId: string, otp: string) {
  return post<{ resetToken: string; expiresIn: number }>('/resident/auth/forgot-password/verify-otp',
    { countryCode, mobileNumber: mobileNumber.replace(/\D/g, ''), challengeId, otp, device: await deviceInfo() });
}
/** Sets the new password. Every session ends (including this phone's); the resident then signs in again. */
export const resetPassword = (input: { resetToken: string; newPassword: string; confirmPassword: string }) =>
  post<{ passwordReset: true; sessionsRevoked: true; nextAction: 'LOGIN' }>('/resident/auth/reset-password', input);
/** Recovery with a one-time code from the society office (used when SMS recovery is turned off). Signs in on success. */
export async function resetWithOfficeCode(input: { identifier: string; code: string; password: string; confirmation: string }) {
  return finish(await post<LoginResult>('/auth/password/reset', { ...input, appType: 'RESIDENT', device: await deviceInfo() }), 'mobile');
}

// ---------- Signed-in management ----------
const send = <T>(path: string, method: string, body?: object) => apiRequest<T>(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
export const credentialStatus = () => apiRequest<CredentialStatus>('/auth/credentials');
export const residentAccount = () => apiRequest<ResidentAccount>('/resident/auth/me');
/** First password after the mobile number was verified by OTP (activation). */
export const setupPassword = (input: { username?: string; password: string; confirmation: string }) =>
  send<ResidentAccount>('/resident/auth/set-password', 'POST', { ...(input.username ? { username: input.username } : {}), password: input.password, confirmPassword: input.confirmation });
export const changePassword = (input: { currentPassword: string; password: string; confirmation: string }) =>
  send('/resident/auth/change-password', 'POST', { currentPassword: input.currentPassword, newPassword: input.password, confirmPassword: input.confirmation });
export const changeUsername = (input: { username: string; currentPassword: string }) => send<CredentialStatus>('/auth/username', 'POST', input);
export const trustedDevices = () => apiRequest<{ items: { id: string; deviceName: string; platform: string; mpinEnabled: boolean; locked: boolean; lastUsedAt: string | null; current: boolean }[] }>('/auth/devices');
export async function revokeTrustedDevice(id: string, current: boolean) {
  await send(`/auth/devices/${id}`, 'DELETE');
  if (current) await saveTrusted(null);
}
export async function setupMpin(mobileNumber: string, input: { mpin: string; confirmation: string; currentPassword?: string; reset?: boolean }) {
  const { reset, ...body } = input;
  const result = await send<{ deviceId: string; deviceSecret: string }>(reset ? '/auth/mpin/reset' : '/auth/mpin/setup', 'POST',
    { ...body, ...(Constants.deviceName ? { deviceName: Constants.deviceName.slice(0, 80) } : {}) });
  await saveTrusted({ ...result, mobileNumber });
  await disableBiometrics();
}
export async function changeMpin(input: { currentMpin: string; mpin: string; confirmation: string }) {
  const trusted = await trustedDevice();
  if (!trusted) throw new Error('MPIN is not set up on this phone.');
  await send('/auth/mpin/change', 'POST', { ...input, deviceSecret: trusted.deviceSecret });
  await disableBiometrics();
}
export async function disableMpin() {
  await send('/auth/mpin', 'DELETE');
  await saveTrusted(null);
}
export const forgetThisDevice = () => saveTrusted(null);
