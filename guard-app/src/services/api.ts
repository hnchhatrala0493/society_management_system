import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { pageLoader, readFailure } from '../loading/page-loader';

export type Tokens = { accessToken: string; refreshToken: string; sessionId: string };
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
/** Guard API base, e.g. http://192.168.1.20:5002/api. Public by design: never put secrets in EXPO_PUBLIC_ variables. */
const base = process.env.EXPO_PUBLIC_API_BASE_URL?.trim().replace(/\/+$/, '');
/** Release builds accept an HTTPS API only; plain HTTP (a LAN address) is for development builds. */
export const apiConfigured = Boolean(base && (__DEV__ ? /^https?:/ : /^https:/).test(base) && /^https?:\/\/[^\s/]+(?:\/[^\s]*)?\/api$/.test(base));
/** Origin used for the Socket.IO connection (same host as the REST API). */
export const realtimeOrigin = apiConfigured ? base!.replace(/\/api$/, '') : '';
const REQUEST_TIMEOUT_MS = 15000;
/** Every call goes to Guard API v1 (/api/v1/guard/...). The server keeps /api/guard as a compatibility alias. */
const versioned = (path: string) => path.startsWith('/guard/') ? '/v1' + path : path;
/** Codes after which this device must forget the session and any cached gate data. */
const DEVICE_LOCKOUT_CODES = new Set(['DEVICE_REVOKED']);
let notice: string | null = null;
const noticeListeners = new Set<() => void>();
/** A one-off message for the sign-in screen (e.g. the society admin removed this device). */
export function useSessionNotice() {
  return useSyncExternalStore(fn => { noticeListeners.add(fn); return () => noticeListeners.delete(fn); }, () => notice, () => null);
}
export function clearSessionNotice() { notice = null; noticeListeners.forEach(fn => fn()); }
const cacheWipers = new Set<() => Promise<void> | void>();
/** Lets features that cache gate data on the device register a wipe for device revocation. */
export function onDeviceWipe(wipe: () => Promise<void> | void) { cacheWipers.add(wipe); return () => { cacheWipers.delete(wipe); }; }
const key = 'myegate-guard-session';
let session: Tokens | null = null;
let revision = 0;
export type RestoredAccount = { sessionId: string; userId: string; roles: string[] };
let restore: Promise<RestoredAccount | null> | undefined;
let refresh: Promise<Tokens> | undefined;
let storage = Promise.resolve();
const listeners = new Set<() => void>();
const publish = (value: Tokens | null) => { session = value; listeners.forEach(fn => fn()); };

export function useSession() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => session, () => null);
}

function store(value: Tokens | null) {
  if (Platform.OS === 'web') return Promise.resolve();
  const work = storage.then(() => value
    ? SecureStore.setItemAsync(key, JSON.stringify(value), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
    : SecureStore.deleteItemAsync(key));
  storage = work.catch(() => {});
  return work;
}

function replace(value: Tokens | null) {
  revision++;
  refresh = undefined;
  publish(value);
  return store(value);
}
export async function startSession(value: Tokens) {
  const saved = { accessToken: value.accessToken, refreshToken: value.refreshToken, sessionId: value.sessionId };
  const generation = ++revision;
  refresh = undefined;
  await store(saved);
  if (generation === revision) publish(saved);
}

/**
 * Every API call. Reads (GET) started while a screen is loading hold the global page loader (loading/page-loader.ts)
 * until they settle; writes, and reads started after the screen is ready (polling, refreshes), never do.
 */
export function publicRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  return trackedRead(options, () => untrackedRequest<T>(path, options));
}

async function trackedRead<T>(options: RequestInit, work: () => Promise<T>): Promise<T> {
  const isRead = !options.method || options.method.toUpperCase() === 'GET';
  const release = isRead ? pageLoader.track() : undefined;
  try {
    const result = await work();
    release?.();
    return result;
  } catch (error) {
    release?.({ failure: readFailure({ cancelled: options.signal?.aborted === true,
      timeout: error instanceof ApiError && error.status === 0 && /too long/i.test(error.message),
      status: error instanceof ApiError ? error.status : 0, message: error instanceof Error ? error.message : undefined }) });
    throw error;
  }
}

async function untrackedRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!apiConfigured) throw new ApiError(0, 'MyEgate Guard API is not configured.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel);
  if (options.signal?.aborted) cancel();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; cancel(); }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(base + versioned(path), { ...options, signal: controller.signal,
      headers: { ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
    const result = await response.json().catch(error => {
      if (controller.signal.aborted) throw error;
      throw new ApiError(response.status, response.status === 503
        ? 'The MyEgate service is temporarily unavailable. Try again later.'
        : 'MyEgate returned an unexpected response.');
    });
    if (!response.ok || !result?.success) {
      const code = typeof result?.error?.code === 'string' ? result.error.code : undefined;
      const message = code === 'CONFIGURATION_UNAVAILABLE' || result?.message === 'Service configuration is unavailable'
        ? 'MyEgate sign-in is unavailable because the server configuration needs attention.'
        : code === 'NOT_READY' || code === 'INITIALIZATION_FAILED'
          ? 'The MyEgate service is temporarily unavailable. Try again later.'
          : code === 'DEVICE_REVOKED'
            ? 'This device was removed by your society admin. Contact your supervisor to sign in again.'
          : typeof result?.message === 'string' && result.message ? result.message : 'Request failed.';
      throw new ApiError(response.status, message, code);
    }
    return result.data as T;
  } catch (error) {
    if (error instanceof ApiError || options.signal?.aborted) throw error;
    if (timedOut) throw new ApiError(0, 'MyEgate took too long to respond. Try again.');
    throw new ApiError(0, 'Could not reach MyEgate. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

function rotate(current: Tokens, generation: number) {
  if (!refresh) {
    const work = publicRequest<Tokens>('/guard/auth/refresh-token', { method: 'POST', body: JSON.stringify({ refreshToken: current.refreshToken }) })
      .then(async value => {
        if (generation !== revision) throw new ApiError(401, 'Session ended.');
        await store(value);
        if (generation !== revision) throw new ApiError(401, 'Session ended.');
        publish(value);
        return value;
      }).catch(async error => {
        if (generation === revision && error instanceof ApiError && error.code && DEVICE_LOCKOUT_CODES.has(error.code)) await wipeDevice(error.message);
        else if (generation === revision && error instanceof ApiError && error.status === 401) await replace(null);
        throw error;
      }).finally(() => { if (refresh === work) refresh = undefined; });
    refresh = work;
  }
  return refresh;
}

const shiftListeners = new Set<() => void>();
/** Called when the server refuses a gate operation because the guard is off duty (shift ended or not started). */
export function onShiftRequired(listener: () => void) { shiftListeners.add(listener); return () => { shiftListeners.delete(listener); }; }
const maintenanceListeners = new Set<() => void>();
/** Called when the server refuses a gate operation because the society switched the Guard App into maintenance. */
export function onSocietyMaintenance(listener: () => void) { maintenanceListeners.add(listener); return () => { maintenanceListeners.delete(listener); }; }

/** An authenticated call; a read counts once for the page loader, including its single network retry. */
export function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  return trackedRead(options, () => sessionApiRequest<T>(path, options));
}

async function sessionApiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const current = session;
  if (!current) throw new ApiError(401, 'Sign in to continue.');
  const generation = revision;
  const send = (value: Tokens) => untrackedRequest<T>(path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + value.accessToken } });
  // Reads are retried once after a network failure. Writes are not retried here: they carry
  // clientRequestId keys, so the caller can safely resubmit the same request.
  const idempotent = !options.method || options.method.toUpperCase() === 'GET';
  const request = async (value: Tokens) => {
    try { return await send(value); }
    catch (error) {
      if (!idempotent || !(error instanceof ApiError) || error.status !== 0 || options.signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, 800));
      return send(value);
    }
  };
  try { return await request(current); }
  catch (error) {
    if (error instanceof ApiError && error.code && DEVICE_LOCKOUT_CODES.has(error.code) && generation === revision) {
      await wipeDevice(error.message);
      throw error;
    }
    if (error instanceof ApiError && error.code === 'GUARD_SHIFT_REQUIRED') shiftListeners.forEach(listener => listener());
    if (error instanceof ApiError && error.code === 'SOCIETY_MAINTENANCE') maintenanceListeners.forEach(listener => listener());
    if (!(error instanceof ApiError) || error.status !== 401 || options.signal?.aborted || generation !== revision || !session) throw error;
    const next = session.accessToken !== current.accessToken ? session : await rotate(current, generation);
    return request(next);
  }
}

export function restoreSession() {
  if (!apiConfigured || Platform.OS === 'web') return Promise.resolve(null);
  if (!restore) {
    const generation = revision;
    restore = (async () => {
      const raw = await SecureStore.getItemAsync(key);
      if (!raw || generation !== revision) return null;
      let saved: Tokens;
      try { saved = JSON.parse(raw); }
      catch { await replace(null); return null; }
      if (typeof saved?.accessToken !== 'string' || typeof saved.refreshToken !== 'string' || typeof saved.sessionId !== 'string') {
        await replace(null);
        return null;
      }
      publish(saved);
      try {
        const account = await apiRequest<RestoredAccount>('/guard/auth/session');
        return revision === generation && session ? account : null;
      }
      catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          if (generation === revision) await replace(null);
          return null;
        }
        throw error;
      }
    })().catch(error => { restore = undefined; throw error; });
  }
  return restore;
}

export async function endSession() {
  const current = session;
  const pending = refresh;
  const cleared = replace(null);
  restore = undefined;
  if (current) {
    const logout = (value: Tokens) =>
      publicRequest('/guard/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + value.accessToken } });
    try {
      await pending?.catch(() => {});
      await logout(current);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await publicRequest<Tokens>('/guard/auth/refresh-token', { method: 'POST', body: JSON.stringify({ refreshToken: current.refreshToken }) })
          .then(logout).catch(() => {});
      }
    }
  }
  await cleared;
}

/**
 * The society admin revoked this device: drop the tokens without calling logout (the server already
 * ended every session of the device), wipe cached gate data and tell the sign-in screen why.
 */
async function wipeDevice(message: string) {
  restore = undefined;
  await replace(null);
  await Promise.all([...cacheWipers].map(wipe => Promise.resolve(wipe()).catch(() => {})));
  notice = message;
  noticeListeners.forEach(fn => fn());
}

export type AppStatus = { currentVersion: string | null; minimumVersion: string; latestVersion: string; updateRequired: boolean; updateAvailable: boolean; maintenanceMode: boolean };
/** Public check before sign-in and on resume: forced update and maintenance mode. */
export function checkAppStatus(currentVersion: string) {
  return publicRequest<AppStatus>('/guard/app/version?current=' + encodeURIComponent(currentVersion));
}

/** Current access token, for the authenticated real-time channel. */
export const currentAccessToken = () => session?.accessToken ?? null;
/** Refreshes the session when the real-time channel reports an expired token. */
export async function refreshAccessToken() {
  const current = session;
  if (!current) return null;
  return (await rotate(current, revision)).accessToken;
}
export const newRequestId = () => (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2));
