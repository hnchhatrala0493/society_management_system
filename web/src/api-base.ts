/*
 * Where the portal calls the Admin API.
 *
 * Production builds default to "/api/v1" on the portal's own origin: the portal's host (vercel.json) forwards /api/* to
 * the Admin API. Keeping the API same-origin is what lets the session survive a page refresh: the refresh token is a
 * Secure, HttpOnly, SameSite=Strict cookie, and browsers neither store nor send such a cookie for an API on another
 * site (two *.vercel.app hosts are different sites, as vercel.app is a public suffix). VITE_API_BASE_URL overrides the
 * default; an API on another site breaks session restore.
 */
export function apiBaseUrl(env: { VITE_API_BASE_URL?: string; PROD?: boolean }) {
  const configured = env.VITE_API_BASE_URL?.trim();
  return (configured || (env.PROD ? '/api/v1' : 'http://localhost:5001/api/v1')).replace(/\/+$/, '');
}
