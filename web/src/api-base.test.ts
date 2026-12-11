import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apiBaseUrl } from './api-base';

describe('Admin API address', () => {
  it('is same-origin in production builds so the session cookie survives a refresh', () => {
    expect(apiBaseUrl({ PROD: true })).toBe('/api/v1');
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: '  ' })).toBe('/api/v1');
  });
  it('uses the local API in development and honours any explicit setting there', () => {
    expect(apiBaseUrl({ PROD: false })).toBe('http://localhost:5001/api/v1');
    expect(apiBaseUrl({ PROD: false, VITE_API_BASE_URL: 'http://192.168.1.82:5001/api/v1/' })).toBe('http://192.168.1.82:5001/api/v1');
  });
  it('never lets a production build call a cross-site API, whose refresh cookie the browser would drop', () => {
    const portal = 'https://societyadministrator.vercel.app';
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: 'https://admin-api-myegate.vercel.app/api/v1' }, portal)).toBe('/api/v1');
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: '//admin-api-myegate.vercel.app/api/v1' }, portal)).toBe('/api/v1');
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: 'not a url' }, portal)).toBe('/api/v1');
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: 'https://admin-api-myegate.vercel.app/api/v1' }, undefined)).toBe('/api/v1');
  });
  it('honours a same-origin setting in production', () => {
    const portal = 'https://societyadministrator.vercel.app';
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: '/portal-api/v1/' }, portal)).toBe('/portal-api/v1');
    expect(apiBaseUrl({ PROD: true, VITE_API_BASE_URL: portal + '/api/v1' }, portal)).toBe(portal + '/api/v1');
  });
  it('forwards /api/* to the Admin API before the single-page fallback', () => {
    const { rewrites } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { rewrites: { source: string; destination: string }[] };
    const api = rewrites.findIndex(rule => rule.source === '/api/:path*');
    expect(api).toBeGreaterThanOrEqual(0);
    expect(rewrites[api]?.destination).toMatch(/^https:\/\/[^/]+\/api\/:path\*$/);
    expect(api).toBeLessThan(rewrites.findIndex(rule => rule.destination === '/index.html'));
  });
});
