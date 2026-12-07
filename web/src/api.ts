import axios, { type AxiosRequestConfig } from 'axios';
import { QueryClient } from '@tanstack/react-query';
import { signedIn, signedOut, store } from './state';
import type { Bootstrap, Challenge, Session, Society } from './types';

type Envelope<T> = { success: true; data: T };
const publicApi = axios.create({
  baseURL: (import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:5001/api/v1').replace(/\/+$/, ''),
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

export function request<T>(path: string, config: AxiosRequestConfig = {}) {
  return authorized(path, config, (response: { data: Envelope<T> }) => response.data.data);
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

export const otpSend = (countryCode: string, mobileNumber: string) => publicApi.post<Envelope<Challenge>>('/auth/otp/send', { countryCode, mobileNumber }).then(r => r.data.data);
export const otpResend = (challengeId: string) => publicApi.post<Envelope<Challenge>>('/auth/otp/resend', { challengeId }).then(r => r.data.data);
export const devLoginEnabled = (signal: AbortSignal) => publicApi.get<Envelope<{ enabled: boolean }>>('/auth/dev/status', { signal })
  .then(response => response.data.data.enabled);

export async function devLogin(mobileNumber: string, otp: string) {
  const start = ++generation;
  const { data } = await browserLock(() => publicApi.post<Envelope<Session & { account: Bootstrap }>>('/auth/dev/login', { mobileNumber, otp }));
  if (start !== generation) return;
  queryClient.clear();
  const { account, ...session } = data.data;
  queryClient.setQueryData(['bootstrap', session.sessionId], account);
  store.dispatch(signedIn(session));
}
let deviceId: string | undefined;
export async function otpVerify(challengeId: string, otp: string) {
  deviceId ??= crypto.randomUUID();
  const start = ++generation;
  const { data } = await browserLock(() => publicApi.post<Envelope<Session & { account?: Bootstrap }>>('/auth/otp/verify', { challengeId, otp,
    device: { deviceId, platform: 'web', appVersion: '1.0.0' } }));
  if (start !== generation) return;
  queryClient.clear();
  const { account, ...session } = data.data;
  if (account) queryClient.setQueryData(['bootstrap', session.sessionId], account);
  store.dispatch(signedIn(session));
}

export async function logout(reason: 'expired' | 'unauthorized' | null = null) {
  const pending = refreshInFlight;
  clearSession(reason);
  await pending?.catch(() => {});
  await browserLock(() => publicApi.post('/auth/logout'));
}
export const bootstrap = (signal: AbortSignal) => request<Bootstrap>('/admin/bootstrap', { signal });
export const switchSociety = (societyId: string) => request<Society>('/auth/switch-society', { method: 'POST', data: { societyId } });
