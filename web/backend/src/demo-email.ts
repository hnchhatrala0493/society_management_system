import { createTransport } from 'nodemailer';
import type { Logger } from 'pino';
import { z } from 'zod';

/**
 * Email delivery for demo requests, configured only through environment variables.
 *
 *   EMAIL_PROVIDER              none (default) | smtp | log
 *   EMAIL_FROM                  "MyEgate <no-reply@example.com>"   (required for smtp)
 *   SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASSWORD
 *   DEMO_NOTIFICATION_EMAILS    comma-separated internal sales addresses (new lead alerts)
 *   DEMO_REQUESTER_EMAILS       true | false (default true): acknowledgement and scheduling emails to the requester
 *
 * `log` is for development: it records that an email would be sent, never the recipient or the content.
 */
export type EmailMessage = { to: string[]; subject: string; text: string; html: string };
export interface Mailer { readonly enabled: boolean; send(message: EmailMessage): Promise<void> }
export type DemoEmailSettings = { team: string[]; requester: boolean };

export class EmailConfigurationError extends Error {}

const address = z.email().max(254);
const flag = (value: string | undefined, fallback: boolean) => value === undefined || value === '' ? fallback : value === 'true';

export function loadEmailConfig(env: NodeJS.ProcessEnv) {
  const provider = (env.EMAIL_PROVIDER || 'none').trim();
  if (!['none', 'smtp', 'log'].includes(provider)) throw new EmailConfigurationError('EMAIL_PROVIDER must be none, smtp or log');
  const team = (env.DEMO_NOTIFICATION_EMAILS ?? '').split(',').map(value => value.trim()).filter(Boolean);
  if (team.some(value => !address.safeParse(value).success)) throw new EmailConfigurationError('DEMO_NOTIFICATION_EMAILS must be a comma-separated list of email addresses');
  if (team.length > 20) throw new EmailConfigurationError('DEMO_NOTIFICATION_EMAILS accepts at most 20 addresses');
  const settings: DemoEmailSettings = { team, requester: flag(env.DEMO_REQUESTER_EMAILS, true) };
  if (provider !== 'smtp') return { provider: provider as 'none' | 'log', settings };
  const from = env.EMAIL_FROM?.trim() ?? '';
  const host = env.SMTP_HOST?.trim() ?? '';
  const port = Number(env.SMTP_PORT || 587);
  if (!from || /[\r\n]/.test(from)) throw new EmailConfigurationError('EMAIL_FROM is required for EMAIL_PROVIDER=smtp');
  if (!host || !/^[a-z0-9.-]{1,253}$/i.test(host)) throw new EmailConfigurationError('SMTP_HOST is required for EMAIL_PROVIDER=smtp');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EmailConfigurationError('SMTP_PORT must be a valid port');
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) throw new EmailConfigurationError('Set both SMTP_USER and SMTP_PASSWORD, or neither');
  return { provider: 'smtp' as const, settings, smtp: { from, host, port, secure: flag(env.SMTP_SECURE, port === 465),
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD! } : undefined } };
}

export function createMailer(config: ReturnType<typeof loadEmailConfig>, logger: Logger): Mailer {
  if (config.provider === 'none') return { enabled: false, send: async () => undefined };
  if (config.provider === 'log') {
    return { enabled: true, send: async message => { logger.info({ recipients: message.to.length, bytes: message.text.length }, 'Email delivery simulated (EMAIL_PROVIDER=log)'); } };
  }
  const { from, ...options } = config.smtp!;
  // Pool connections, require TLS on submission ports, and never let SMTP read files or URLs.
  const transport = createTransport({ ...options, pool: true, maxConnections: 2, requireTLS: !options.secure && options.port === 587,
    disableFileAccess: true, disableUrlAccess: true, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  return {
    enabled: true,
    send: async message => { await transport.sendMail({ from, to: message.to, subject: message.subject, text: message.text, html: message.html }); },
  };
}

/* ------------------------------------------------------------- Templates */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
/** Subjects are single-line: strip CR/LF/tab so user input cannot inject headers. */
const oneLine = (value: string, max = 120) => value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);

function layout(title: string, paragraphs: string[], rows: [string, string][] = []) {
  const table = rows.length ? '<table role="presentation" cellpadding="6" style="border-collapse:collapse;margin:16px 0;font-size:14px">' +
    rows.map(([key, value]) => `<tr><td style="color:#526783;vertical-align:top;white-space:nowrap">${escapeHtml(key)}</td><td style="color:#0b2545">${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`).join('') +
    '</table>' : '';
  const html = `<!doctype html><html><body style="margin:0;background:#f4f8fb;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:24px"><div style="background:#0b2545;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0;font-size:18px;font-weight:bold">MyEgate</div>
<div style="background:#fff;padding:22px;border-radius:0 0 12px 12px;border-top:4px solid #14b8a6"><h1 style="font-size:20px;color:#0b2545;margin:0 0 12px">${escapeHtml(title)}</h1>
${paragraphs.map(text => `<p style="font-size:14px;line-height:1.6;color:#334e68">${escapeHtml(text)}</p>`).join('')}${table}</div></div></body></html>`;
  const text = [title, '', ...paragraphs, ...(rows.length ? ['', ...rows.map(([key, value]) => `${key}: ${value}`)] : [])].join('\n');
  return { html, text };
}

export type LeadSummary = {
  referenceNumber: string; fullName: string; email: string; phone: string; designation?: string | null; organizationName: string;
  organizationType: string; city: string; state: string; totalFlats?: number | null; preferredDate?: string | null; preferredTime?: string | null;
  requirements?: string | null; interestedModules?: string[];
};

/** Internal alert for the sales team. Contains contact details, so it is sent only to configured internal addresses. */
export function teamNotification(lead: LeadSummary, to: string[]): EmailMessage {
  const preferred = lead.preferredDate ? `${lead.preferredDate}${lead.preferredTime ? ' ' + lead.preferredTime + ' IST' : ''}` : 'Not specified';
  const body = layout('New demo request', [`${lead.fullName} requested a demo for ${lead.organizationName}.`], [
    ['Reference', lead.referenceNumber], ['Name', lead.fullName], ['Email', lead.email], ['Contact number', lead.phone],
    ['Designation', lead.designation || '—'], ['Society', lead.organizationName], ['Type', lead.organizationType],
    ['Location', `${lead.city}, ${lead.state}`], ['Flats', lead.totalFlats == null ? '—' : String(lead.totalFlats)], ['Preferred demo', preferred],
    ['Modules', lead.interestedModules?.join(', ') || '—'], ['Requirements', lead.requirements || '—'],
  ]);
  return { to, subject: oneLine(`New demo request: ${lead.organizationName} (${lead.referenceNumber})`), ...body };
}

/** Acknowledgement to the requester. Echoes only their name and the reference, never other submitted details. */
export function requesterAcknowledgement(lead: Pick<LeadSummary, 'referenceNumber' | 'fullName' | 'email'>): EmailMessage {
  const body = layout('We received your demo request', [
    `Hello ${oneLine(lead.fullName, 100)},`,
    'Thank you for your interest in MyEgate. Our team will contact you shortly to confirm a convenient demo time.',
    `Your reference number is ${lead.referenceNumber}. Please quote it in any correspondence.`,
    'If you did not make this request, you can ignore this email.',
  ]);
  return { to: [lead.email], subject: `Your MyEgate demo request (${lead.referenceNumber})`, ...body };
}

/** Confirmation sent when an administrator schedules the demo. */
export function demoScheduled(lead: Pick<LeadSummary, 'referenceNumber' | 'fullName' | 'email'>, at: Date): EmailMessage {
  const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(at) + ' IST';
  const body = layout('Your MyEgate demo is scheduled', [
    `Hello ${oneLine(lead.fullName, 100)},`, `Your demo is scheduled for ${when}.`,
    'Our team will share joining details before the session. Reply to this email if you need a different time.',
    `Reference: ${lead.referenceNumber}`,
  ]);
  return { to: [lead.email], subject: `Your MyEgate demo is scheduled (${lead.referenceNumber})`, ...body };
}
