import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { pageLoader, readFailure } from '../loading/page-loader';

export type Tokens = { accessToken: string; refreshToken: string; sessionId: string };
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
export const apiConfigured = Boolean(process.env.EXPO_PUBLIC_API_URL);
/** The sample-data demo exists only in development builds; a release build without an API address offers nothing. */
export const demoAvailable = __DEV__ && !apiConfigured;
const base = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');
/** Release builds talk to the API over HTTPS only; plain HTTP (a LAN address) is allowed in development builds. */
const insecure = Boolean(base) && !__DEV__ && !base!.startsWith('https://');
const key = 'myegate-session';
let session: Tokens | null = null;
let revision = 0;
type RestoredAccount = { user: { roles: string[] } };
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

/** Every JSON answer is unwrapped from its envelope; `read` takes a successful answer as it is (a file). */
/**
 * Every API call. Reads (GET) started while a screen is loading hold the global page loader (loading/page-loader.ts)
 * until they settle; writes, and reads started after the screen is ready (polling, refreshes), never do.
 */
export async function publicRequest<T>(path: string, options: RequestInit = {}, read?: (response: Response) => Promise<T>): Promise<T> {
  const isRead = !options.method || options.method.toUpperCase() === 'GET';
  const release = isRead ? pageLoader.track() : undefined;
  try {
    const result = await untrackedRequest<T>(path, options, read);
    release?.();
    return result;
  } catch (error) {
    release?.({ failure: readFailure({ cancelled: options.signal?.aborted === true,
      timeout: error instanceof ApiError && error.status === 0 && /too long/i.test(error.message),
      status: error instanceof ApiError ? error.status : 0, message: error instanceof Error ? error.message : undefined }) });
    throw error;
  }
}

async function untrackedRequest<T>(path: string, options: RequestInit = {}, read?: (response: Response) => Promise<T>): Promise<T> {
  if (!base) throw new ApiError(0, 'MyEgate API is not configured.');
  if (insecure) throw new ApiError(0, 'MyEgate requires a secure connection. This app build is misconfigured.', 'INSECURE_API_URL');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel);
  if (options.signal?.aborted) cancel();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; cancel(); }, 10000);
  try {
    const response = await fetch(base + path, { ...options, signal: controller.signal,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
    if (read && response.ok) return await read(response);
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
    const work = publicRequest<Tokens>('/resident/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: current.refreshToken }) })
      .then(async value => {
        if (generation !== revision) throw new ApiError(401, 'Session ended.');
        await store(value);
        if (generation !== revision) throw new ApiError(401, 'Session ended.');
        publish(value);
        return value;
      }).catch(async error => {
        if (generation === revision && error instanceof ApiError && error.status === 401) await replace(null);
        throw error;
      }).finally(() => { if (refresh === work) refresh = undefined; });
    refresh = work;
  }
  return refresh;
}

const maintenanceListeners = new Set<() => void>();
/** Called when the server refuses a request because the active society's Resident App is in maintenance. */
export function onSocietyMaintenance(listener: () => void) { maintenanceListeners.add(listener); return () => { maintenanceListeners.delete(listener); }; }

export async function apiRequest<T>(path: string, options: RequestInit = {}, read?: (response: Response) => Promise<T>) {
  try { return await sessionRequest<T>(path, options, read); }
  catch (error) {
    if (error instanceof ApiError && error.code === 'SOCIETY_MAINTENANCE') maintenanceListeners.forEach(listener => listener());
    throw error;
  }
}

async function sessionRequest<T>(path: string, options: RequestInit, read?: (response: Response) => Promise<T>) {
  const current = session;
  if (!current) throw new ApiError(401, 'Sign in to continue.');
  const generation = revision;
  const request = (value: Tokens) => publicRequest<T>(path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + value.accessToken } }, read);
  try { return await request(current); }
  catch (error) {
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
        const account = await apiRequest<RestoredAccount>('/auth/me');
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
      publicRequest('/resident/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + value.accessToken } });
    try {
      await pending?.catch(() => {});
      await logout(current);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await publicRequest<Tokens>('/resident/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: current.refreshToken }) })
          .then(logout).catch(() => {});
      }
    }
  }
  await cleared;
}
