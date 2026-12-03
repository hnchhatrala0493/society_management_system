import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { errors } from './http';

/** Normalises a mobile number to E.164, rejecting landlines and invalid numbers. */
export function normalizeMobile(countryCode: string, mobileNumber: string) {
  const digits = mobileNumber.replace(/[\s()-]/g, '');
  const phone = digits.startsWith('+') ? parsePhoneNumberFromString(digits) : parsePhoneNumberFromString(countryCode + digits);
  if (!phone?.isValid() || !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType() ?? '')) {
    throw errors.invalid('INVALID_MOBILE', 'Enter a valid mobile number');
  }
  return { e164: phone.number as string, countryCode: '+' + phone.countryCallingCode };
}

export function maskMobile(e164?: string | null) {
  if (!e164) return null;
  return e164.slice(0, 3) + '*'.repeat(Math.max(0, e164.length - 7)) + e164.slice(-4);
}
