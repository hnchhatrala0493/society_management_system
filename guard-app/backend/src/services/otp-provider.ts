import { z } from 'zod';
import type { Env } from '../config/env';
import { AppError } from '../utils/http';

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
export class MockOtpProvider implements OtpProvider {
  readonly name = 'mock';
  async send() {}
}

export class Fast2SmsProvider implements OtpProvider {
  readonly name = 'fast2sms';
  constructor(private apiKey: string, private expiryMinutes: number) {}
  async send(mobile: string, code: string) {
    if (!/^\+91[6-9]\d{9}$/.test(mobile)) throw new AppError(400, 'INVALID_MOBILE', 'SMS delivery requires an Indian mobile number');
    const response = await post('https://www.fast2sms.com/dev/bulkV2', { Authorization: this.apiKey }, {
      route: 'q', numbers: mobile.slice(3),
      message: `${code} is your MyEgate Guard login code. Valid for ${this.expiryMinutes} minutes. Do not share it with anyone.`,
    });
    const payload = z.object({ return: z.boolean() }).safeParse(await response.json().catch(() => null));
    if (!response.ok || !payload.success || !payload.data.return) throw unavailable();
  }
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

export function createOtpProvider(env: Env): OtpProvider {
  if (env.OTP_PROVIDER === 'fast2sms') return new Fast2SmsProvider(env.OTP_PROVIDER_API_KEY!, env.OTP_EXPIRY_MINUTES);
  if (env.OTP_PROVIDER === 'msg91') return new Msg91Provider(env.OTP_PROVIDER_API_KEY!, env.OTP_PROVIDER_TEMPLATE_ID!);
  return new MockOtpProvider();
}
