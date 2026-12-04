/**
 * Local development OTP test inbox (Guard API copy of backend/src/auth/dev-inbox.ts: same routes and rules).
 *
 * The mock SMS provider sends nothing. When OTP_DEV_INBOX=1 it records each code here instead, so a developer
 * can read it at GET /__dev/otp-inbox on their own machine, the way they would read an SMS.
 *
 * Isolation:
 *  - config refuses OTP_DEV_INBOX outside development/test, and with any provider other than mock;
 *  - the route exists only when enabled and answers only loopback clients (127.0.0.1 / ::1);
 *  - codes never appear in API responses or logs; entries live only in this process's memory and expire
 *    with the OTP.
 * It is not a bypass: a code read here still goes through normal verification, attempts and expiry.
 */
import type express from 'express';

export type InboxEntry = { mobileNumber: string; code: string; app: string; createdAt: string; expiresAt: string };

const MAX_ENTRIES = 50;

export class DevOtpInbox {
  private entries: InboxEntry[] = [];
  constructor(private now: () => number = Date.now) {}

  record(mobileNumber: string, code: string, app: string, ttlSeconds: number) {
    const created = this.now();
    this.entries.unshift({ mobileNumber: maskMobile(mobileNumber), code, app,
      createdAt: new Date(created).toISOString(), expiresAt: new Date(created + ttlSeconds * 1000).toISOString() });
    this.entries.length = Math.min(this.entries.length, MAX_ENTRIES);
  }

  /** Unexpired entries, newest first. */
  list() {
    const now = this.now();
    this.entries = this.entries.filter(entry => Date.parse(entry.expiresAt) > now);
    return [...this.entries];
  }

  clear() { this.entries = []; }
}

/** One inbox per process, shared by the mock provider and the route. */
export const devOtpInbox = new DevOtpInbox();

export const maskMobile = (mobile: string) => mobile.length > 4 ? mobile.slice(0, 3) + '*'.repeat(Math.max(0, mobile.length - 7)) + mobile.slice(-4) : '****';

export const isLoopback = (address?: string) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

/** GET /__dev/otp-inbox (HTML, refreshes every 3 s) and /__dev/otp-inbox.json. Mount only when the inbox is enabled. */
export function mountDevOtpInbox(app: express.Express, inbox: DevOtpInbox = devOtpInbox) {
  const guard: express.RequestHandler = (req, res, next) => {
    // The socket address, not X-Forwarded-For: a proxy header cannot make a remote client look local.
    if (!isLoopback(req.socket.remoteAddress)) { res.status(404).json({ success: false, message: 'Endpoint not found', error: { code: 'NOT_FOUND', details: [] } }); return; }
    res.set('Cache-Control', 'no-store');
    next();
  };
  app.get('/__dev/otp-inbox.json', guard, (_, res) => { res.json({ success: true, data: { items: inbox.list() } }); });
  app.get('/__dev/otp-inbox', guard, (_, res) => {
    const rows = inbox.list().map(entry => `<tr><td>${escapeHtml(entry.app)}</td><td>${escapeHtml(entry.mobileNumber)}</td>` +
      `<td class="code">${escapeHtml(entry.code)}</td><td>${escapeHtml(entry.createdAt.slice(11, 19))}</td><td>${escapeHtml(entry.expiresAt.slice(11, 19))}</td></tr>`).join('');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.type('html').send(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Dev OTP inbox</title>
<style>body{font:14px system-ui;margin:24px;color:#102744}table{border-collapse:collapse}td,th{padding:6px 12px;border-bottom:1px solid #dbe5f1;text-align:left}
.code{font:700 18px monospace;letter-spacing:2px}.note{color:#526783}</style></head><body><h1>Development OTP inbox</h1>
<p class="note">Mock SMS provider. Local development only: never enabled in production. Times are UTC.</p>
<table><tr><th>App</th><th>Mobile</th><th>Code</th><th>Sent</th><th>Expires</th></tr>${rows || '<tr><td colspan="5" class="note">No codes yet</td></tr>'}</table></body></html>`);
  });
}
