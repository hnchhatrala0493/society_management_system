import { z } from 'zod';
import { objectId } from './common';

export const device = z.strictObject({
  deviceId: z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/),
  platform: z.enum(['ios', 'android', 'web']),
  appVersion: z.string().min(1).max(40).regex(/^[A-Za-z0-9.+-]+$/),
});
/** Guard sign-in is India-only: exactly 10 digits starting 6-9. The server adds +91. */
export const indianMobile = z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number');
/** `countryCode` is optional and may only be +91 (sent by app builds that still had a country picker). */
export const sendOtpBody = z.strictObject({ mobileNumber: indianMobile, countryCode: z.literal('+91').optional() });
export const resendOtpBody = z.strictObject({ challengeId: objectId });
export const verifyOtpBody = z.strictObject({
  challengeId: objectId,
  otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  /** Optional cross-check: must be the number the challenge was issued for. */
  mobileNumber: indianMobile.optional(),
  /** The Guard App always sends its installation; API clients without one get a per-challenge device id. */
  device: device.optional(),
});
export const refreshBody = z.strictObject({ refreshToken: z.string().min(20).max(4096) });

// ---------- Credential sign-in (password, username, trusted-device MPIN) ----------
/** Guard numbers are Indian: 10 digits, or the same in E.164 (+91…). */
const guardMobile = z.union([indianMobile, z.string().trim().regex(/^\+91[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number')]);
const password = z.string().min(1).max(512);
const mpin = z.string().regex(/^\d{6}$/, 'Enter 6 digits');
const username = z.string().trim().min(1).max(64);
const appType = z.enum(['RESIDENT', 'GUARD']).optional();
const deviceSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const oneTimeCode = z.string().trim().min(12).max(20);
const deviceName = z.string().trim().min(1).max(80).optional();
export const loginMobileBody = z.strictObject({ mobileNumber: guardMobile, password, appType, device });
export const loginUsernameBody = z.strictObject({ username, password, appType, device });
export const loginMpinBody = z.strictObject({ mobileNumber: guardMobile, mpin, deviceId: device.shape.deviceId, deviceSecret, appType, device: device.optional() });
export const activateBody = z.strictObject({ mobileNumber: guardMobile, code: oneTimeCode, username: username.optional(), password, confirmation: password, appType, device });
export const forgotBody = z.strictObject({ identifier: z.string().trim().min(4).max(64) });
export const resetBody = z.strictObject({
  identifier: z.string().trim().min(4).max(64), challengeId: objectId.optional(), otp: mpin.optional(), code: oneTimeCode.optional(),
  password, confirmation: password, appType, device,
}).refine(value => Boolean(value.code) !== Boolean(value.challengeId && value.otp), { message: 'Provide either an SMS code or a one-time code', path: ['code'] });
export const setupBody = z.strictObject({ username: username.optional(), password, confirmation: password });
export const changePasswordBody = z.strictObject({ currentPassword: password, password, confirmation: password });
export const changeUsernameBody = z.strictObject({ username, currentPassword: password });
export const mpinSetupBody = z.strictObject({ mpin, confirmation: mpin, deviceName, currentPassword: password.optional() });
export const mpinChangeBody = z.strictObject({ currentMpin: mpin, mpin, confirmation: mpin, deviceSecret });
export const mpinResetBody = z.strictObject({ currentPassword: password, mpin, confirmation: mpin, deviceName });
