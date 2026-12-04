/**
 * Fast2SMS OTP delivery (https://www.fast2sms.com/dev/bulkV2).
 *
 * Same route handling and error mapping as the central backend (backend/src/auth/delivery.ts), so the
 * Resident and Guard apps behave alike on the same Fast2SMS account:
 *  - route "q"   (Quick SMS): plain text message; works without DLT registration. Default, as in the central backend.
 *  - route "dlt" (DLT):       approved sender ID + numeric message ID, OTP in variables_values.
 * Neither the OTP nor the API key is ever logged or returned. Errors carry only a code and a safe message.
 */
import { z } from 'zod';
import { AppError } from '../utils/http';

export type Fast2SmsConfig = {
  apiUrl: string;
  apiKey: string;
  route: 'q' | 'dlt';
  senderId?: string;
  messageId?: string;
  expiryMinutes: number;
  timeoutMs?: number;
};

const fail = (code: string, message: string) => new AppError(503, code, message);
export const smsErrors = {
  timeout: () => fail('SMS_PROVIDER_TIMEOUT', 'The SMS service took too long to respond. Try again.'),
  unavailable: () => fail('OTP_DELIVERY_UNAVAILABLE', 'Verification service unavailable. Try again later.'),
  credentials: () => fail('SMS_PROVIDER_AUTH_FAILED', 'SMS service authorization failed. Contact support.'),
  balance: () => fail('SMS_BALANCE_LOW', 'SMS service is temporarily unavailable. Contact support.'),
  template: () => fail('SMS_CONFIGURATION_ERROR', 'SMS service configuration is incomplete. Contact support.'),
};

const isTimeout = (error: unknown) => typeof error === 'object' && error !== null && 'name' in error &&
  (error.name === 'TimeoutError' || error.name === 'AbortError');

/** Payload for the configured route. `numbers` is the 10-digit national number Fast2SMS expects. */
export function fast2smsPayload(config: Fast2SmsConfig, national: string, otp: string) {
  if (config.route === 'dlt') {
    return { route: 'dlt', sender_id: config.senderId, message: config.messageId, variables_values: otp, numbers: national };
  }
  const minutes = config.expiryMinutes;
  return {
    route: 'q', numbers: national,
    message: `${otp} is your MyEgate Guard login code. Valid for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}. Do not share it with anyone.`,
  };
}

/** Same Fast2SMS status codes the central backend maps. */
function mapStatus(status: number) {
  if ([412, 413].includes(status)) return smsErrors.credentials();
  if (status === 416) return smsErrors.balance();
  if ([406, 422, 424, 425, 426].includes(status)) return smsErrors.template();
  return smsErrors.unavailable();
}

/**
 * Sends one OTP SMS. Duplicate protection lives in the auth service: an atomic per-number send lock
 * (shared store, so it holds across instances) lets only one send through per cooldown window, so a
 * double tap or a retried HTTP request never pays for two SMS.
 */
export async function sendOtpSms(config: Fast2SmsConfig, mobileNumber: string, otp: string, fetcher: typeof fetch = fetch): Promise<void> {
  const national = mobileNumber.replace(/^\+91/, '');
  if (!/^[6-9]\d{9}$/.test(national)) throw new AppError(400, 'INVALID_MOBILE', 'SMS delivery requires a 10-digit Indian mobile number');
  return deliver(config, national, otp, fetcher);
}

async function deliver(config: Fast2SmsConfig, national: string, otp: string, fetcher: typeof fetch) {
  let response: Response;
  try {
    response = await fetcher(config.apiUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.timeoutMs ?? 8000),
      headers: { Authorization: config.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(fast2smsPayload(config, national, otp)),
    });
  } catch (error) {
    throw isTimeout(error) ? smsErrors.timeout() : smsErrors.unavailable();
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    throw smsErrors.credentials();
  }
  let body: unknown;
  try { body = await response.json(); } catch (error) { throw isTimeout(error) ? smsErrors.timeout() : smsErrors.unavailable(); }
  const payload = z.object({ return: z.boolean().optional(), status_code: z.union([z.number(), z.string()]).optional() }).safeParse(body);
  if (response.ok && payload.success && payload.data.return === true) return;
  throw mapStatus(payload.success ? Number(payload.data.status_code) : Number.NaN);
}
