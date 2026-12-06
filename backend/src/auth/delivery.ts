import { z } from 'zod';
import type { Config } from '../config.js';
import { HttpError } from '../http.js';
import { devOtpInbox, type DevOtpInbox } from './dev-inbox.js';

export type OtpProvider =
  | { mode: 'local'; send: (mobile: string, otp: string) => Promise<void> }
  | { mode: 'managed'; start: (mobile: string) => Promise<string>; verify: (sid: string, otp: string) => Promise<boolean>; cancel: (sid: string) => Promise<void> };

const unavailable = () => new HttpError(503, 'DELIVERY_UNAVAILABLE', 'Verification service unavailable');
export const smsDisabled = () => new HttpError(503, 'SMS_OTP_DISABLED',
  'SMS verification is turned off. Ask your society office for a one-time activation or reset code.');
const timedOut = (error: unknown) => typeof error === 'object' && error !== null &&
  'name' in error && error.name === 'TimeoutError';
const deliveryTimeout = () => new HttpError(503, 'DELIVERY_TIMEOUT', 'Verification service timed out. Try again later.');

async function providerRequest(url: string, init: RequestInit, timeoutError = unavailable) {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(4000) });
  } catch (error) {
    if (timedOut(error)) throw timeoutError();
    throw unavailable();
  }
}

async function json(response: Response, timeoutError = unavailable): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (timedOut(error)) throw timeoutError();
    throw unavailable();
  }
}

/**
 * The single provider factory for the Resident API and the Admin Portal (which imports it). OTP_PROVIDER switches
 * between mock, fast2sms, msg91 and twilio-verify. `app` only labels entries in the dev inbox.
 */
export function codeDelivery(config: Config, app = 'Resident App', inbox: DevOtpInbox = devOtpInbox): OtpProvider {
  if (config.AUTH_SMS_OTP_ENABLED !== 'true' || !config.OTP_PROVIDER) {
    // SMS OTP disabled: no provider is initialized and nothing is ever sent.
    return { mode: 'local', send: async () => { throw smsDisabled(); } };
  }
  if (config.OTP_PROVIDER === 'mock') {
    // Sends nothing. With OTP_DEV_INBOX=1 (development/test only) the code goes to the loopback-only dev inbox.
    const record = config.OTP_DEV_INBOX === '1' && config.NODE_ENV !== 'production';
    return { mode: 'local', send: async (mobile, otp) => { if (record) inbox.record(mobile, otp, app, config.OTP_EXPIRY_SECONDS); } };
  }
  if (config.OTP_PROVIDER === 'fast2sms') {
    return { mode: 'local', async send(mobile, otp) {
      if (!/^\+91[6-9]\d{9}$/.test(mobile)) {
        throw new HttpError(400, 'INVALID_MOBILE', 'Fast2SMS requires an Indian mobile number');
      }
      const numbers = mobile.slice(3);
      const seconds = config.OTP_EXPIRY_SECONDS;
      const minutes = seconds / 60;
      const validity = seconds % 60 === 0
        ? minutes + (minutes === 1 ? ' minute' : ' minutes')
        : seconds + ' seconds';
      const payloadBody = config.FAST2SMS_ROUTE === 'dlt'
        ? {
          numbers,
          sender_id: config.FAST2SMS_SENDER_ID,
          message: Number(config.FAST2SMS_MESSAGE_ID),
          variables_values: otp,
          route: 'dlt',
        } : {
          numbers,
          message: `${otp} is your verification code to log in to VMS. This code is valid for ${validity}. Please do not share it with anyone`,
          route: 'q',
        };
      const response = await providerRequest(config.FAST2SMS_API_URL, {
        method: 'POST',
        headers: { Authorization: config.FAST2SMS_API_KEY!, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payloadBody),
      }, deliveryTimeout);
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => {});
        throw new HttpError(503, 'DELIVERY_CREDENTIALS_INVALID', 'Verification service authorization failed');
      }
      const payload = z.object({ return: z.boolean().optional(), status_code: z.union([z.number(), z.string()]).optional() })
        .safeParse(await json(response, deliveryTimeout));
      if (response.ok && payload.success && payload.data.return === true) return;
      const status = payload.success ? Number(payload.data.status_code) : NaN;
      if ([412, 413].includes(status)) {
        throw new HttpError(503, 'DELIVERY_CREDENTIALS_INVALID', 'Verification service authorization failed');
      }
      if (status === 416) throw new HttpError(503, 'DELIVERY_BALANCE_LOW', 'Verification service is temporarily unavailable');
      if ([406, 422, 424, 425, 426].includes(status)) {
        throw new HttpError(503, 'DELIVERY_TEMPLATE_INVALID', 'Verification service template is unavailable');
      }
      throw unavailable();
    } };
  }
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
