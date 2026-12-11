import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Session handling of the portal API client: a reload restores the session through the HttpOnly refresh cookie, many
 * simultaneous 401s share one refresh, a request is retried once, 403 never triggers a refresh, and only a refused
 * refresh (401/403) — never a network failure — ends the session.
 */
type Call = { method: string; url: string; auth?: string };
const calls: Call[] = [];
let handler: (call: Call) => Promise<unknown>;
const axiosError = (status?: number) => Object.assign(new Error('request failed'), { isAxiosError: true, response: status ? { status, data: {} } : undefined });
vi.mock('axios', () => {
  const instance = {
    post: (url: string) => { const call = { method: 'post', url }; calls.push(call); return handler(call); },
    request: (config: { url: string; method?: string; headers?: Record<string, string> }) => {
      const call = { method: config.method ?? 'get', url: config.url, auth: config.headers?.Authorization }; calls.push(call); return handler(call);
    },
  };
  return { default: { create: () => instance, isAxiosError: (value: { isAxiosError?: boolean }) => Boolean(value?.isAxiosError), isCancel: () => false } };
});
const session = (token: string) => ({ data: { data: { accessToken: token, accessExpiresIn: 900, sessionId: 's1' } } });

async function load() {
  vi.resetModules();
  calls.length = 0;
  const api = await import('./api');
  const { store } = await import('./state');
  return { api, store };
}

describe('portal session', () => {
  beforeEach(() => { handler = async () => ({ data: { data: {} } }); });

  it('restores a session on reload from the refresh cookie alone', async () => {
    const { api, store } = await load();
    handler = async call => call.url === '/auth/refresh' ? session('fresh') : { data: { data: {} } };
    expect(store.getState().auth.resolved).toBe(false); // initializing: no redirect to sign-in yet
    await api.restoreSession();
    expect(store.getState().auth).toMatchObject({ resolved: true, session: { accessToken: 'fresh' }, reason: null });
  });

  it('a reload without a valid refresh session lands on sign-in', async () => {
    const { api, store } = await load();
    handler = async () => { throw axiosError(401); };
    await api.restoreSession();
    expect(store.getState().auth).toMatchObject({ resolved: true, session: null, reason: null });
  });

  it('an unreachable API during restore is reported as unavailable, not as a sign-out by the server', async () => {
    const { api, store } = await load();
    handler = async () => { throw axiosError(); };
    await api.restoreSession();
    expect(store.getState().auth.reason).toBe('unavailable');
    handler = async call => call.url === '/auth/refresh' ? session('back') : { data: { data: {} } };
    await api.restoreSession(); // "Try again"
    expect(store.getState().auth.session?.accessToken).toBe('back');
  });

  it('simultaneous 401s share a single refresh and each request is retried once', async () => {
    const { api } = await load();
    handler = async call => call.url === '/auth/refresh' ? session('old') : { data: { data: {} } };
    await api.restoreSession();
    let refreshes = 0;
    handler = async call => {
      if (call.url === '/auth/refresh') { refreshes++; await new Promise(resolve => setTimeout(resolve, 20)); return session('new'); }
      if (call.auth === 'Bearer old') throw axiosError(401);
      return { data: { data: { ok: call.url } } };
    };
    const results = await Promise.all(['/a', '/b', '/c', '/d'].map(path => api.request<{ ok: string }>(path)));
    expect(results.map(result => result.ok)).toEqual(['/a', '/b', '/c', '/d']);
    expect(refreshes).toBe(1);
    expect(calls.filter(call => call.url === '/a')).toHaveLength(2);
  });

  it('a request still refused after refreshing is not retried again (no loop)', async () => {
    const { api } = await load();
    handler = async call => call.url === '/auth/refresh' ? session('t') : { data: { data: {} } };
    await api.restoreSession();
    handler = async call => { if (call.url === '/auth/refresh') return session('t2'); throw axiosError(401); };
    await expect(api.request('/x')).rejects.toMatchObject({ response: { status: 401 } });
    expect(calls.filter(call => call.url === '/x')).toHaveLength(2);
    expect(calls.filter(call => call.url === '/auth/refresh')).toHaveLength(2); // restore + one refresh
  });

  it('403 is an authorization answer: no refresh, session kept', async () => {
    const { api, store } = await load();
    handler = async call => call.url === '/auth/refresh' ? session('t') : { data: { data: {} } };
    await api.restoreSession();
    handler = async () => { throw axiosError(403); };
    await expect(api.request('/admin/other-society')).rejects.toBeTruthy();
    expect(calls.filter(call => call.url === '/auth/refresh')).toHaveLength(1);
    expect(store.getState().auth.session?.accessToken).toBe('t');
  });

  it('a revoked or expired refresh session ends the session as expired; a network failure does not', async () => {
    const { api, store } = await load();
    handler = async call => call.url === '/auth/refresh' ? session('t') : { data: { data: {} } };
    await api.restoreSession();
    handler = async call => { if (call.url === '/auth/refresh') throw axiosError(); throw axiosError(401); };
    await expect(api.request('/y')).rejects.toBeTruthy();
    expect(store.getState().auth.session?.accessToken).toBe('t');
    handler = async call => { throw axiosError(call.url === '/auth/refresh' ? 401 : 401); };
    await expect(api.request('/z')).rejects.toBeTruthy();
    expect(store.getState().auth).toMatchObject({ session: null, reason: 'expired' });
  });

  it('logout clears local state and revokes the server session', async () => {
    const { api, store } = await load();
    handler = async call => call.url === '/auth/refresh' ? session('t') : { data: { data: {} } };
    await api.restoreSession();
    await api.logout();
    expect(store.getState().auth).toMatchObject({ session: null, resolved: true });
    expect(calls.some(call => call.url === '/auth/logout')).toBe(true);
  });
});
