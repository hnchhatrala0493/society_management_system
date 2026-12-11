/*
 * MyEgate global page loader: one navigation-level loading window shared by the whole app.
 *
 * The same file is used by the Admin Portal (web/src/loading), the Resident App (app/src/loading) and the Guard App
 * (guard-app/src/loading). It has no dependencies; keep the three copies identical (a web test checks this).
 *
 *   begin(title)  a navigation (or a manual page reload) starts: the loader shows at once and a new window opens.
 *   track()       a critical read started for the page; returns release(outcome). Only reads that start while the
 *                 window is open count, and only for the navigation that opened it: a slower request from an older
 *                 page can neither hide nor extend the loader of a newer one. Background work started later
 *                 (polling, realtime refreshes, user actions) is never tracked.
 *   The loader hides once the current window has no pending reads (after a short settle period so the destination
 *   page can mount and start its requests, and a minimum display time so it does not flash). If a read failed with
 *   a network error, a timeout or a server error, it stays up as an error screen with Retry instead. Cancelled
 *   requests are not failures. A hard ceiling turns a window that never settles into a timeout error: never an
 *   endless loader.
 */
export type PageLoadFailure = { kind: 'timeout' | 'error'; message: string };
export type PageLoaderState = { visible: boolean; title: string; failure: PageLoadFailure | null; navigation: number };
export type PageLoadOutcome = { failure?: PageLoadFailure } | void;
type Options = { settleMs?: number; minVisibleMs?: number; maxMs?: number; now?: () => number };

export function createPageLoader({ settleMs = 120, minVisibleMs = 350, maxMs = 20000, now = () => Date.now() }: Options = {}) {
  let state: PageLoaderState = { visible: false, title: '', failure: null, navigation: 0 };
  let open = false;
  let startedAt = 0;
  let pending = 0;
  let failure: PageLoadFailure | null = null;
  let lastActivity = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();

  const set = (next: Partial<PageLoaderState>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };
  const later = (ms: number, run: () => void) => {
    const timer = setTimeout(() => { timers.delete(timer); run(); }, Math.max(0, ms));
    timers.add(timer);
  };
  const clearTimers = () => { timers.forEach(clearTimeout); timers.clear(); };

  // Called whenever the window may be done. The window stays open through a quiet period after the last read, so reads
  // that a page starts only after its first data arrives (dependent requests) still count.
  function settle(navigation: number) {
    if (!open || navigation !== state.navigation || pending > 0) return;
    if (failure) { open = false; clearTimers(); set({ failure }); return; }
    const at = now();
    const quietUntil = Math.max(startedAt + settleMs, lastActivity + settleMs, startedAt + minVisibleMs);
    if (at < quietUntil) { later(quietUntil - at, () => settle(navigation)); return; }
    open = false; clearTimers(); set({ visible: false });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** A navigation or page reload starts. Supersedes any window still open. */
    begin(title: string) {
      clearTimers();
      open = true; pending = 0; failure = null; startedAt = now(); lastActivity = startedAt;
      const navigation = state.navigation + 1;
      set({ visible: true, title, failure: null, navigation });
      later(settleMs, () => settle(navigation));
      later(maxMs, () => {
        if (!open || navigation !== state.navigation) return;
        open = false; clearTimers();
        set({ failure: { kind: 'timeout', message: 'This page is taking too long to load.' } });
      });
    },
    /** Registers a critical read for the current page. Returns a release function; a no-op when no window is open. */
    track(): (outcome?: PageLoadOutcome) => void {
      if (!open) return () => {};
      const navigation = state.navigation;
      pending++;
      lastActivity = now();
      let released = false;
      return outcome => {
        if (released) return;
        released = true;
        if (navigation !== state.navigation) return; // superseded by a newer navigation
        pending--;
        lastActivity = now();
        if (outcome && outcome.failure && !failure) failure = outcome.failure;
        settle(navigation);
      };
    },
    /** Hides the loader (for example "Continue" on the error screen). */
    dismiss() { open = false; clearTimers(); set({ visible: false, failure: null }); },
    /** True while the current navigation is still collecting its reads. */
    isCollecting: () => open,
  };
}

export type PageLoader = ReturnType<typeof createPageLoader>;
export const pageLoader = createPageLoader();

/** "Loading Visitors..." from a route path; ids and route parameters are skipped. */
export function pageTitle(pathname: string, home: string[] = ['dashboard', 'home', 'guard']) {
  const segments = pathname.split(/[/?#]/).filter(Boolean)
    .filter(part => !/^[a-f\d]{24}$/i.test(part) && !/^\d+$/.test(part) && !/^[\da-f]{8}-[\da-f-]{27}$/i.test(part) && !/^\[.*\]$/.test(part)
      && !['admin', 'super-admin', 'resident'].includes(part));
  const last = segments.at(-1);
  if (!last || home.includes(last)) return 'Loading Your Dashboard...';
  const words = decodeURIComponent(last).replace(/[-_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  return 'Loading ' + words + '...';
}

/** Classifies a failed read for the page loader: only network errors, timeouts and server errors block the page. */
export function readFailure(input: { cancelled?: boolean; status?: number; timeout?: boolean; message?: string }): PageLoadFailure | undefined {
  if (input.cancelled) return undefined;
  if (input.timeout) return { kind: 'timeout', message: 'The server is taking too long to respond.' };
  if (!input.status) return { kind: 'error', message: input.message || 'MyEgate could not be reached. Check your connection and try again.' };
  if (input.status >= 500) return { kind: 'error', message: 'MyEgate could not load this page right now.' };
  return undefined; // 4xx: the page shows its own message; 401 follows the session rules
}
