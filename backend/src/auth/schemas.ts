import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';
import { HttpError } from '../http.js';

export const challengeId = z.uuid();
export const objectId = z.string().regex(/^[a-f0-9]{24}$/);
export const device = z.strictObject({
  deviceId: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  platform: z.enum(['ios', 'android', 'web']),
  appVersion: z.string().min(1).max(40).regex(/^[a-zA-Z0-9.+-]+$/),
});
export const schemas = {
  send: z.strictObject({ countryCode: z.string().regex(/^\+[1-9]\d{0,2}$/), mobileNumber: z.string().regex(/^[\d ()-]{4,24}$/) }),
  resend: z.strictObject({ challengeId }),
  verify: z.strictObject({ challengeId, otp: z.string().regex(/^\d{6}$/), device }),
  refresh: z.strictObject({ refreshToken: z.string().min(20).max(2048) }),
};

export function normalizeMobile(input: z.infer<typeof schemas.send>) {
  const national = input.mobileNumber.replace(/\D/g, '');
  const phone = parsePhoneNumberFromString(input.countryCode + national);
  if (!phone?.isValid() || '+' + phone.countryCallingCode !== input.countryCode ||
      !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType() ?? '')) {
    throw new HttpError(400, 'INVALID_MOBILE', 'Enter a valid mobile number');
  }
  return phone.number;
}
