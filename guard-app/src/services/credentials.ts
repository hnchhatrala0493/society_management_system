import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { ApiError, apiRequest, publicRequest, startSession, type Tokens } from './api';

/*
 * Guard App credential sign-in. Secrets live only in SecureStore (never AsyncStorage): the trusted-device secret from
 * MPIN setup and, if biometrics are turned on, the MPIN in an entry released only after a fingerprint / Face ID check.
 * Passwords are never stored. Guard authorization is always decided by the server (active guard record + assignment).
 */
export type LoginMethod = 'mobile' | 'mpin' | 'username';
export type NextAction = 'DASHBOARD' | 'SELECT_ASSIGNMENT' | 'NO_ACTIVE_SHIFT';
export type GuardLogin = Tokens & {
  guard: { role: string; roles: string[]; fullName: string | null; username: string | null };
  nextAction: NextAction;
  credentials: { passwordConfigured: boolean; username: string | null; enabledLoginMethods: string[]; setupRequired: boolean };
};
export type Methods = { mobilePassword: boolean; usernamePassword: boolean; mpin: boolean; smsOtp: boolean; passwordMinLength: number; mpinLength: number };
export type CredentialStatus = GuardLogin['credentials'] & { mobileNumber: string; methods: Methods; device: { trusted: boolean; mpinEnabled: boolean; mpinLocked: boolean } };
export type TrustedDevice = { deviceId: string; deviceSecret: string; mobileNumber: string };

const installationKey = 'myegate-guard-installation';
const trustedKey = 'myegate-guard-trusted-device';
const biometricKey = 'myegate-guard-mpin-biometric';
const biometricFlagKey = 'myegate-guard-mpin-biometric-on';
const lastMethodKey = 'myegate-guard-last-login-method';
const native = Platform.OS !== 'web';
const secure = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let webId: string | undefined;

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

export async function lastMethod(): Promise<LoginMethod> {
  const value = native ? await SecureStore.getItemAsync(lastMethodKey).catch(() => null) : null;
  return value === 'mpin' || value === 'username' ? value : 'mobile';
}
const rememberMethod = (method: LoginMethod) => native ? SecureStore.setItemAsync(lastMethodKey, method, secure).catch(() => {}) : Promise.resolve();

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
  else await Promise.all([SecureStore.deleteItemAsync(trustedKey), disableBiometrics()]);
}

export const biometricsAvailable = () => native && SecureStore.canUseBiometricAuthentication();
export const biometricEnabled = async () => native && (await SecureStore.getItemAsync(biometricFlagKey).catch(() => null)) === '1';
export async function enableBiometrics(mpin: string) {
  await SecureStore.setItemAsync(biometricKey, mpin, { ...secure, requireAuthentication: true, authenticationPrompt: 'Unlock MyEgate Guard' });
  await SecureStore.setItemAsync(biometricFlagKey, '1', secure);
}
export async function disableBiometrics() {
  if (!native) return;
  await Promise.all([SecureStore.deleteItemAsync(biometricKey), SecureStore.deleteItemAsync(biometricFlagKey)]);
}
export async function biometricMpin() {
  try { return await SecureStore.getItemAsync(biometricKey, { requireAuthentication: true, authenticationPrompt: 'Sign in to MyEgate Guard' }); }
  catch { return null; }
}

const post = <T>(path: string, body: object) => publicRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });
async function finish(result: GuardLogin, method?: LoginMethod) {
  if (result.guard?.role !== 'SECURITY_GUARD' && !result.guard?.roles?.includes('SECURITY_GUARD')) {
    await publicRequest('/guard/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + result.accessToken } }).catch(() => {});
    throw new Error('An eligible guard assignment is required.');
  }
  await startSession(result);
  if (method) await rememberMethod(method);
  return result;
}
export const loginMethods = () => publicRequest<Methods>('/guard/auth/login/methods');
export async function loginWithMobile(mobileNumber: string, password: string) {
  return finish(await post<GuardLogin>('/guard/auth/login/mobile', { mobileNumber, password, appType: 'GUARD', device: await deviceInfo() }), 'mobile');
}
export async function loginWithUsername(username: string, password: string) {
  return finish(await post<GuardLogin>('/guard/auth/login/username', { username, password, appType: 'GUARD', device: await deviceInfo() }), 'username');
}
export async function loginWithMpin(mpin: string) {
  const trusted = await trustedDevice();
  if (!trusted) throw new Error('MPIN is not set up on this phone. Sign in with your password first.');
  try {
    return await finish(await post<GuardLogin>('/guard/auth/login/mpin', { mobileNumber: trusted.mobileNumber, mpin, deviceId: trusted.deviceId,
      deviceSecret: trusted.deviceSecret, appType: 'GUARD', device: await deviceInfo() }), 'mpin');
  } catch (error) {
    if (error instanceof ApiError && error.code === 'DEVICE_NOT_TRUSTED') await saveTrusted(null);
    throw error;
  }
}
export async function activateWithCode(input: { mobileNumber: string; code: string; username?: string; password: string; confirmation: string }) {
  return finish(await post<GuardLogin>('/guard/auth/activate', { ...input, appType: 'GUARD', device: await deviceInfo() }), 'mobile');
}
export const forgotPassword = (identifier: string) =>
  post<{ channel: 'SMS'; challengeId: string; maskedMobileNumber: string | null } | { channel: 'ADMIN_CODE'; message: string }>('/guard/auth/password/forgot', { identifier });
export async function resetPassword(input: { identifier: string; challengeId?: string; otp?: string; code?: string; password: string; confirmation: string }) {
  return finish(await post<GuardLogin>('/guard/auth/password/reset', { ...input, appType: 'GUARD', device: await deviceInfo() }), 'mobile');
}

const send = <T>(path: string, method: string, body?: object) => apiRequest<T>(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
export const credentialStatus = () => apiRequest<CredentialStatus>('/guard/auth/credentials');
export const setupPassword = (input: { username?: string; password: string; confirmation: string }) => send<CredentialStatus>('/guard/auth/password/setup', 'POST', input);
export const changePassword = (input: { currentPassword: string; password: string; confirmation: string }) => send('/guard/auth/password/change', 'POST', input);
export const changeUsername = (input: { username: string; currentPassword: string }) => send<CredentialStatus>('/guard/auth/username', 'POST', input);
export const trustedDevices = () => apiRequest<{ items: { id: string; deviceName: string; platform: string; mpinEnabled: boolean; locked: boolean; lastUsedAt: string | null; current: boolean }[] }>('/guard/auth/devices');
export async function revokeTrustedDevice(id: string, current: boolean) {
  await send(`/guard/auth/devices/${id}`, 'DELETE');
  if (current) await saveTrusted(null);
}
export async function setupMpin(mobileNumber: string, input: { mpin: string; confirmation: string; currentPassword?: string; reset?: boolean }) {
  const { reset, ...body } = input;
  const result = await send<{ deviceId: string; deviceSecret: string }>(reset ? '/guard/auth/mpin/reset' : '/guard/auth/mpin/setup', 'POST',
    { ...body, ...(Constants.deviceName ? { deviceName: Constants.deviceName.slice(0, 80) } : {}) });
  await saveTrusted({ ...result, mobileNumber });
  await disableBiometrics();
}
export async function changeMpin(input: { currentMpin: string; mpin: string; confirmation: string }) {
  const trusted = await trustedDevice();
  if (!trusted) throw new Error('MPIN is not set up on this phone.');
  await send('/guard/auth/mpin/change', 'POST', { ...input, deviceSecret: trusted.deviceSecret });
  await disableBiometrics();
}
export async function disableMpin() {
  await send('/guard/auth/mpin', 'DELETE');
  await saveTrusted(null);
}
