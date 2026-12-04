import { z } from 'zod';
import { countryCode, mobileNumber, objectId } from './common';

export const device = z.strictObject({
  deviceId: z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/),
  platform: z.enum(['ios', 'android', 'web']),
  appVersion: z.string().min(1).max(40).regex(/^[A-Za-z0-9.+-]+$/),
});
export const sendOtpBody = z.strictObject({ countryCode, mobileNumber });
export const resendOtpBody = z.strictObject({ challengeId: objectId });
export const verifyOtpBody = z.strictObject({ challengeId: objectId, otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'), device });
export const refreshBody = z.strictObject({ refreshToken: z.string().min(20).max(4096) });
