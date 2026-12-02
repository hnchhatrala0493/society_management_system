import { z } from 'zod';
import type { Config } from '../config.js';
import { HttpError } from '../http.js';

export type OtpProvider =
  | { mode: 'local'; send: (mobile: string, otp: string) => Promise<void> }
  | { mode: 'managed'; start: (mobile: string) => Promise<string>; verify: (sid: string, otp: string) => Promise<boolean>; cancel: (sid: string) => Promise<void> };

const unavailable = () => new HttpError(503, 'DELIVERY_UNAVAILABLE', 'Verification service unavailable');

async function providerRequest(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(4000) });
  } catch {
    throw unavailable();
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw unavailable();
  }
}

export function codeDelivery(config: Config): OtpProvider {
  if (config.OTP_PROVIDER === 'mock') return { mode: 'local', send: async () => {} };
  if (config.OTP_PROVIDER === 'msg91') {
    return { mode: 'local', async send(mobile, otp) {
      const response = await providerRequest('https://control.msg91.com/api/v5/flow', {
        method: 'POST',
        headers: { authkey: config.MSG91_AUTH_KEY!, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ template_id: config.MSG91_TEMPLATE_ID, recipients: [{ mobiles: mobile.slice(1), OTP: otp }] }),
      });
      if (!response.ok || !z.object({ type: z.literal('success') }).safeParse(await json(response)).success) throw unavailable();
    } };
  }
  const base = 'https://verify.twilio.com/v2/Services/' + config.TWILIO_VERIFY_SERVICE_SID;
  const headers = {
    Authorization: 'Basic ' + Buffer.from(config.TWILIO_ACCOUNT_SID + ':' + config.TWILIO_AUTH_TOKEN).toString('base64'),
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  const post = (path: string, values: Record<string, string>) => providerRequest(base + path, {
    method: 'POST', headers, body: new URLSearchParams(values),
  });
  return {
    mode: 'managed',
    async start(mobile) {
      const response = await post('/Verifications', { To: mobile, Channel: 'sms' });
      if (!response.ok) throw unavailable();
      const result = z.object({ sid: z.string().regex(/^VE[\da-f]{32}$/i), status: z.literal('pending') }).safeParse(await json(response));
      if (!result.success) throw unavailable();
      return result.data.sid;
    },
    async verify(sid, otp) {
      const response = await post('/VerificationCheck', { VerificationSid: sid, Code: otp });
      if (response.status === 404) return false;
      if (!response.ok) throw unavailable();
      const result = z.object({ status: z.string() }).safeParse(await json(response));
      if (!result.success) throw unavailable();
      return result.data.status === 'approved';
    },
    async cancel(sid) {
      const response = await post('/Verifications/' + sid, { Status: 'canceled' });
      if (!response.ok && response.status !== 404) throw unavailable();
      await response.body?.cancel();
    },
  };
}
