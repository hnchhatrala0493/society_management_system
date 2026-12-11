import axios, { type AxiosRequestConfig } from 'axios';
import { QueryClient } from '@tanstack/react-query';
import { signedIn, signedOut, store } from './state';
import type { Bootstrap, Session, Society } from './types';
import { apiBaseUrl } from './api-base';
import { pageLoader, readFailure } from './loading/page-loader';

type Envelope<T> = { success: true; data: T };
const publicApi = axios.create({
  baseURL: apiBaseUrl(import.meta.env),
  timeout: 12000,
  withCredentials: true,
  headers: { 'X-MyEgate-Portal': '1', Accept: 'application/json' },
});
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 20_000 } } });
let refreshInFlight: Promise<Session> | undefined;
let generation = 0;

export const httpStatus = (error: unknown) => axios.isAxiosError(error) ? error.response?.status : undefined;
export const errorCode = (error: unknown): unknown => axios.isAxiosError(error) ? error.response?.data?.error?.code : undefined;
export function errorMessage(error: unknown) {
  if (!axios.isAxiosError(error)) return 'Something went wrong. Try again.';
  const message = error.response?.data?.message;
  if (typeof message === 'string' && message) return message;
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') return 'The MyEgate API took too long to respond. Try again.';
  if (error.response) return 'The MyEgate API returned an unexpected response. Try again.';
  return import.meta.env.DEV
    ? 'The MyEgate portal API is unreachable. Check that the API is running and VITE_API_BASE_URL is correct.'
    : 'The MyEgate portal API is unreachable. Try again.';
}

const browserLock = async <T,>(task: () => Promise<T>): Promise<T> => typeof navigator !== 'undefined' && navigator.locks
  ? await navigator.locks.request('myegate-admin-session', task) : task();

function refresh() {
  if (!refreshInFlight) {
    const start = generation;
    const work = browserLock(() => publicApi.post<Envelope<Session>>('/auth/refresh')).then(response => {
      if (start !== generation) throw new Error('Session ended');
      store.dispatch(signedIn(response.data.data));
      return response.data.data;
    }).finally(() => { if (refreshInFlight === work) refreshInFlight = undefined; });
    refreshInFlight = work;
  }
  return refreshInFlight;
}

export function clearSession(reason: 'expired' | 'unauthorized' | 'unavailable' | null = null) {
  generation++;
  queryClient.clear();
  store.dispatch(signedOut(reason));
}

export async function restoreSession() {
  const start = generation;
  try { await refresh(); }
  catch (error) {
    if (start !== generation) return;
    const status = httpStatus(error);
    clearSession(status === 403 ? 'unauthorized' : status === 401 ? null : 'unavailable');
  }
}

/** Options of an authenticated call. `background`: a read that does not decide what the current page shows (polling,
 * dropdown contents); it never holds the global page loader. */
export type RequestConfig = AxiosRequestConfig & { background?: boolean };

export function request<T>(path: string, config: RequestConfig = {}) {
  return tracked(config, () => authorized(path, withoutFlags(config), (response: { data: Envelope<T> }) => response.data.data));
}
function withoutFlags(config: RequestConfig): AxiosRequestConfig {
  const plain = { ...config };
  delete plain.background;
  return plain;
}

/** Reads (GET) started while a page is loading hold the global page loader until they settle. Writes never do. */
async function tracked<T>(config: RequestConfig, work: () => Promise<T>): Promise<T> {
  const read = !config.method || config.method.toLowerCase() === 'get';
  const release = read && !config.background ? pageLoader.track() : undefined;
  try {
    const result = await work();
    release?.();
    return result;
  } catch (error) {
    release?.({ failure: readFailure({ cancelled: axios.isCancel(error) || config.signal?.aborted === true,
      timeout: axios.isAxiosError(error) && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'),
      status: axios.isAxiosError(error) ? error.response?.status : 0, message: errorMessage(error) }) });
    throw error;
  }
}

/** Authenticated file download (for example a CSV export). Resolves to the file and its server-provided name. */
export function download(path: string, config: AxiosRequestConfig = {}) {
  return authorized(path, { ...config, responseType: 'blob' }, (response: { data: Blob; headers: Record<string, unknown> }) => {
    const disposition = String(response.headers['content-disposition'] ?? '');
    return { blob: response.data, filename: /filename="([^"]+)"/.exec(disposition)?.[1] };
  });
}

async function authorized<R, T>(path: string, config: AxiosRequestConfig, pick: (response: R) => T): Promise<T> {
  const session = store.getState().auth.session;
  if (!session) throw new Error('Sign in required');
  const start = generation;
  const perform = (value: Session) => publicApi.request({ ...config, url: path,
    headers: { ...config.headers, Authorization: 'Bearer ' + value.accessToken } }).then(response => pick(response as R));
  try { return await perform(session); }
  catch (error) {
    if (httpStatus(error) !== 401 || config.signal?.aborted || start !== generation) throw error;
    let updated;
    try {
      const current = store.getState().auth.session;
      updated = current && current.accessToken !== session.accessToken ? current : await refresh();
    } catch (refreshError) {
      const status = httpStatus(refreshError);
      if (start === generation && (status === 401 || status === 403)) clearSession(status === 403 ? 'unauthorized' : 'expired');
      throw refreshError;
    }
    return perform(updated);
  }
}

let deviceId: string | undefined;
/** Username and password sign-in. The refresh token arrives as an HttpOnly cookie; only the access token is kept in memory. */
export async function passwordLogin(username: string, password: string) {
  deviceId ??= crypto.randomUUID();
  const start = ++generation;
  const { data } = await browserLock(() => publicApi.post<Envelope<Session & { account?: Bootstrap }>>('/auth/login', { username, password,
    device: { deviceId, platform: 'web', appVersion: '1.0.0' } }));
  if (start !== generation) return;
  queryClient.clear();
  const { account, ...session } = data.data;
  if (account) queryClient.setQueryData(['bootstrap', session.sessionId], account);
  store.dispatch(signedIn(session));
}
/** Replaces the signed-in person's password. Their other portal sessions end; this one continues. */
export const changePassword = (currentPassword: string, newPassword: string) =>
  request<Record<string, never>>('/auth/password/change', { method: 'POST', data: { currentPassword, newPassword } });

export async function logout(reason: 'expired' | 'unauthorized' | null = null) {
  const pending = refreshInFlight;
  clearSession(reason);
  await pending?.catch(() => {});
  await browserLock(() => publicApi.post('/auth/logout'));
}
// The portal gate covers the first bootstrap with its own loader; later refreshes are polling.
export const bootstrap = (signal: AbortSignal) => request<Bootstrap>('/admin/bootstrap', { signal, background: true });
export const switchSociety = (societyId: string) => request<Society>('/auth/switch-society', { method: 'POST', data: { societyId } });
