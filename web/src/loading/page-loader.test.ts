import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPageLoader, pageTitle, readFailure } from './page-loader';

let clock = 0;
const make = () => createPageLoader({ settleMs: 100, minVisibleMs: 300, maxMs: 5000, now: () => clock });
const advance = async (ms: number) => { clock += ms; await vi.advanceTimersByTimeAsync(ms); };

describe('global page loader', () => {
  beforeEach(() => { vi.useFakeTimers(); clock = 0; });
  afterEach(() => vi.useRealTimers());

  it('shows immediately and stays until every critical read of the page has finished', async () => {
    const loader = make();
    loader.begin('Loading Visitors...');
    expect(loader.getState()).toMatchObject({ visible: true, title: 'Loading Visitors...' });
    const list = loader.track(); const filters = loader.track(); const counts = loader.track();
    await advance(400); list();
    await advance(400); expect(loader.getState().visible).toBe(true); // first of several finished: still loading
    filters(); await advance(400); expect(loader.getState().visible).toBe(true);
    counts(); await advance(99); expect(loader.getState().visible).toBe(true);
    await advance(2); expect(loader.getState().visible).toBe(false);
  });

  it('counts reads a page starts after its first data arrives (dependent requests)', async () => {
    const loader = make();
    loader.begin('Loading Flats...');
    const first = loader.track(); await advance(200); first();
    await advance(50); const dependent = loader.track(); // within the quiet period
    await advance(500); expect(loader.getState().visible).toBe(true);
    dependent(); await advance(150); expect(loader.getState().visible).toBe(false);
  });

  it('a page with no reads does not flash: minimum display time, then hides', async () => {
    const loader = make();
    loader.begin('Loading Profile...');
    await advance(200); expect(loader.getState().visible).toBe(true);
    await advance(101); expect(loader.getState().visible).toBe(false);
  });

  it('a slower request from an older page cannot hide or extend a newer navigation', async () => {
    const loader = make();
    loader.begin('Loading Visitors...');
    const old = loader.track();
    await advance(50);
    loader.begin('Loading Complaints...');
    const fresh = loader.track();
    old(); await advance(1000);
    expect(loader.getState()).toMatchObject({ visible: true, title: 'Loading Complaints...' });
    fresh(); await advance(150);
    expect(loader.getState().visible).toBe(false);
    const late = loader.track(); // background polling after the page is ready: never tracked
    expect(loader.getState().visible).toBe(false); late();
  });

  it('fast navigation keeps one loader up without flicker', async () => {
    const loader = make();
    const seen: boolean[] = []; loader.subscribe(() => seen.push(loader.getState().visible));
    loader.begin('A'); await advance(30); loader.begin('B'); await advance(30); loader.begin('C');
    expect(seen.every(Boolean)).toBe(true);
    await advance(400); expect(loader.getState()).toMatchObject({ visible: false, navigation: 3 });
  });

  it('a failed critical read turns into an error screen; a cancelled one does not', async () => {
    const loader = make();
    loader.begin('Loading Visitors...');
    const cancelled = loader.track(); const failed = loader.track();
    cancelled({ failure: readFailure({ cancelled: true }) });
    failed({ failure: readFailure({ status: 503 }) });
    await advance(400);
    expect(loader.getState()).toMatchObject({ visible: true, failure: { kind: 'error' } });
    loader.begin('Loading Visitors...'); // Retry
    expect(loader.getState().failure).toBeNull();
    const ok = loader.track(); ok(); await advance(400);
    expect(loader.getState().visible).toBe(false);
  });

  it('never loads forever: a window that does not settle becomes a timeout with Retry', async () => {
    const loader = make();
    loader.begin('Loading Reports...');
    loader.track();
    await advance(5001);
    expect(loader.getState()).toMatchObject({ visible: true, failure: { kind: 'timeout' } });
    loader.dismiss();
    expect(loader.getState()).toMatchObject({ visible: false, failure: null });
  });

  it('classifies reads: 4xx and auth are left to the page and session rules', () => {
    expect(readFailure({ status: 404 })).toBeUndefined();
    expect(readFailure({ status: 401 })).toBeUndefined();
    expect(readFailure({ timeout: true })?.kind).toBe('timeout');
    expect(readFailure({ status: 0 })?.kind).toBe('error');
    expect(readFailure({ status: 500 })?.kind).toBe('error');
  });

  it('names the destination page', () => {
    expect(pageTitle('/admin/dashboard')).toBe('Loading Your Dashboard...');
    expect(pageTitle('/admin/staff-accounts')).toBe('Loading Staff Accounts...');
    expect(pageTitle('/super-admin/societies/6650f1c2a9b8c7d6e5f4a3b2/admins')).toBe('Loading Admins...');
    expect(pageTitle('/resident/amenities')).toBe('Loading Amenities...');
    expect(pageTitle('/')).toBe('Loading Your Dashboard...');
  });

  it('is the same file in the Admin Portal, Resident App and Guard App', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const web = read('./page-loader.ts');
    expect(read('../../../app/src/loading/page-loader.ts')).toBe(web);
    expect(read('../../../guard-app/src/loading/page-loader.ts')).toBe(web);
  });
});
