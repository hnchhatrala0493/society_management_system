import { describe, expect, it } from 'vitest';
import { administratorHome, portalGate } from './guard';

const base = { resolved: true, signedIn: true, loading: false, societyCount: 1, selected: false };
describe('portal route gate', () => {
  it('requires a session and waits while it is restored', () => {
    expect(portalGate({ ...base, resolved: false })).toBe('loading');
    expect(portalGate({ ...base, signedIn: false })).toBe('login');
    expect(portalGate({ ...base, loading: true })).toBe('loading');
  });
  it('routes verified administrators to their authorized portal', () => {
    expect(administratorHome(true, '/admin/dashboard')).toBe('/super-admin/dashboard');
    expect(administratorHome(false, '/super-admin/societies/create')).toBe('/admin/dashboard');
    expect(administratorHome(true, '/super-admin/audit-logs')).toBeUndefined();
    expect(administratorHome(false, '/admin/society/settings')).toBeUndefined();
  });
  it('blocks denied or expired sessions and asks for a society when needed', () => {
    expect(portalGate({ ...base, status: 403 })).toBe('unauthorized');
    expect(portalGate({ ...base, status: 401 })).toBe('expired');
    expect(portalGate(base)).toBe('societies');
    expect(portalGate({ ...base, societyCount: 2 })).toBe('societies');
    expect(portalGate({ ...base, societyCount: 2, selected: true })).toBe('portal');
  });
});
