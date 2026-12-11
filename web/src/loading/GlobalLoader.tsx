import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { queryClient } from '../api';
import { BrandLoader } from '../components/BrandLoader';
import { Button } from '../components/ui/button';
import { pageLoader, pageTitle } from './page-loader';

/*
 * The Admin Portal's single global page loader. Mounted once inside the signed-in shell (Portal.tsx). Every path change
 * (links, redirects, browser back/forward) opens a loading window; the API client (api.ts) registers each page read
 * started inside it, and the overlay leaves once they have all settled. Query-string changes (filters, paging) are
 * not navigations and keep their inline loading states. Start-up and session restore are covered by the portal gate.
 */
export function GlobalLoader() {
  const { pathname } = useLocation();
  const state = useSyncExternalStore(pageLoader.subscribe, pageLoader.getState);
  useLayoutEffect(() => { pageLoader.begin(pageTitle(pathname)); }, [pathname]);
  useEffect(() => () => pageLoader.dismiss(), []);

  // Fade out instead of disappearing in one frame; `faded` is the navigation whose fade-out has finished.
  const [faded, setFaded] = useState(0);
  const { navigation, visible } = state;
  useEffect(() => {
    if (visible) return;
    const timer = window.setTimeout(() => setFaded(navigation), 220);
    return () => window.clearTimeout(timer);
  }, [navigation, visible]);
  if (!visible && faded === navigation) return null;

  const retry = () => { pageLoader.begin(state.title); void queryClient.refetchQueries({ type: 'active' }); };
  const failure = state.failure;
  return <BrandLoader overlay leaving={!state.visible} key={failure ? 'failed' : 'loading'}
    title={failure ? (failure.kind === 'timeout' ? 'This is taking too long' : 'This page could not be loaded') : state.title}
    tagline={failure ? failure.message : undefined}>
    {failure ? <div className="gate-actions">
      <Button onClick={retry}>Retry</Button>
      <Button variant="outline" onClick={() => pageLoader.dismiss()}>Continue to page</Button>
    </div> : undefined}
  </BrandLoader>;
}

/** Keeps the global loader up while it is mounted, e.g. as the Suspense fallback of a lazily loaded page. */
export function PageLoadHold({ children }: { children?: ReactNode }) {
  const release = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    release.current = pageLoader.track();
    return () => release.current?.();
  }, []);
  return <>{children}</>;
}

/** Re-opens the loader for a page reload that is not a navigation (e.g. switching the active society). */
export const beginPageLoad = (title = 'Loading Your Dashboard...') => pageLoader.begin(title);
