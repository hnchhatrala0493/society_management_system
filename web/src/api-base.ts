/*
 * Where the portal calls the Admin API.
 *
 * Production builds always call the API on the portal's own origin ("/api/v1" by default): the portal's host
 * (vercel.json) forwards /api/* to the Admin API. Keeping the API same-origin is what lets the session survive a page
 * refresh: the refresh token is a Secure, HttpOnly, SameSite=Strict cookie, and browsers neither store nor send such a
 * cookie for an API on another site (two *.vercel.app hosts are different sites, as vercel.app is a public suffix).
 *
 * In production VITE_API_BASE_URL may therefore only change the path ("/api/v1") or name the portal's own origin. An
 * absolute address on another origin is ignored there: honouring it signed every administrator out on refresh while
 * sign-in itself still worked, which is how a leftover Vercel variable silently undid the same-origin setup. Development
 * builds honour any address (localhost:5173 and localhost:5001 are the same site, so the cookie works there).
 */
const productionDefault = '/api/v1';

export function apiBaseUrl(env: { VITE_API_BASE_URL?: string; PROD?: boolean },
  pageOrigin: string | undefined = typeof window === 'undefined' ? undefined : window.location.origin) {
  const configured = env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');
  if (!env.PROD) return configured || 'http://localhost:5001/api/v1';
  if (!configured) return productionDefault;
  if (configured.startsWith('/') && !configured.startsWith('//')) return configured;
  let origin: string | undefined;
  try { origin = new URL(configured).origin; } catch { origin = undefined; }
  if (origin && origin === pageOrigin) return configured;
  warnOnce(configured);
  return productionDefault;
}

let warned = false;
function warnOnce(configured: string) {
  if (warned || typeof console === 'undefined') return;
  warned = true;
  console.warn(`[MyEgate] VITE_API_BASE_URL (${configured}) is not on this portal's origin and is ignored; using ${productionDefault}. ` +
    'A cross-site Admin API cannot keep the session cookie, so administrators would be signed out on every refresh.');
}
