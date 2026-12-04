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
