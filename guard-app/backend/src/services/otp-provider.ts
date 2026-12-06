import { z } from 'zod';
import type { Env } from '../config/env';
import { AppError } from '../utils/http';
import { sendOtpSms, type Fast2SmsConfig } from './fast2sms.service';
import { devOtpInbox, type DevOtpInbox } from './dev-inbox';

export interface OtpProvider {
  readonly name: string;
  send(mobileE164: string, code: string): Promise<void>;
}

const unavailable = () => new AppError(503, 'OTP_DELIVERY_UNAVAILABLE', 'Verification service unavailable. Try again later.');

async function post(url: string, headers: Record<string, string>, body: unknown) {
  try {
    return await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw unavailable();
  }
}

/** Mock provider: never sends anything. Rejected by configuration in production. */
/**
 * Mock provider: never sends an SMS. Refused in production by configuration. With OTP_DEV_INBOX=1 the code is
 * recorded in the loopback-only development inbox (never in API responses or logs).
 */
export class MockOtpProvider implements OtpProvider {
  readonly name = 'mock';
  constructor(private inbox?: DevOtpInbox, private ttlSeconds = 300) {}
  async send(mobile: string, code: string) { this.inbox?.record(mobile, code, 'Guard App', this.ttlSeconds); }
}

export class Fast2SmsProvider implements OtpProvider {
  readonly name = 'fast2sms';
  constructor(private config: Fast2SmsConfig, private fetcher: typeof fetch = fetch) {}
  send(mobile: string, code: string) { return sendOtpSms(this.config, mobile, code, this.fetcher); }
}

export class Msg91Provider implements OtpProvider {
  readonly name = 'msg91';
  constructor(private apiKey: string, private templateId: string) {}
  async send(mobile: string, code: string) {
    const response = await post('https://control.msg91.com/api/v5/flow', { authkey: this.apiKey }, {
      template_id: this.templateId, recipients: [{ mobiles: mobile.slice(1), OTP: code }],
    });
    const payload = z.object({ type: z.literal('success') }).safeParse(await response.json().catch(() => null));
    if (!response.ok || !payload.success) throw unavailable();
  }
}

export const smsDisabled = () => new AppError(503, 'SMS_OTP_DISABLED',
  'SMS verification is turned off. Ask your society office for a one-time activation or reset code.');

/** AUTH_SMS_OTP_ENABLED off: no SMS provider is created and nothing is ever sent. */
export class DisabledOtpProvider implements OtpProvider {
  readonly name = 'disabled';
  async send(): Promise<void> { throw smsDisabled(); }
}

export function createOtpProvider(env: Env): OtpProvider {
  if (!env.AUTH_SMS_OTP_ENABLED || !env.OTP_PROVIDER) return new DisabledOtpProvider();
  if (env.OTP_PROVIDER === 'fast2sms') {
    return new Fast2SmsProvider({ apiUrl: env.SMS_OTP_API_URL, apiKey: env.OTP_PROVIDER_API_KEY!, route: env.FAST2SMS_ROUTE,
      senderId: env.FAST2SMS_SENDER_ID, messageId: env.FAST2SMS_MESSAGE_ID, expiryMinutes: env.OTP_EXPIRY_MINUTES, timeoutMs: env.SMS_TIMEOUT_MS });
  }
  if (env.OTP_PROVIDER === 'msg91') return new Msg91Provider(env.OTP_PROVIDER_API_KEY!, env.OTP_PROVIDER_TEMPLATE_ID!);
  if (env.NODE_ENV === 'production') throw new Error('The mock OTP provider is not allowed in production');
  return new MockOtpProvider(env.OTP_DEV_INBOX ? devOtpInbox : undefined, env.OTP_EXPIRY_MINUTES * 60);
}
