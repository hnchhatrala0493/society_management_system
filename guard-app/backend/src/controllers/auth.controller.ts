import type { z } from 'zod';
import type { Services } from '../services';
import type { HandlerInput } from '../types';
import type { refreshBody, resendOtpBody, sendOtpBody, verifyOtpBody } from '../validators/auth.validators';

type In<B = undefined> = HandlerInput<B, undefined, undefined>;
export const authController = (s: Services) => ({
  sendOtp: async ({ body, req }: In<typeof sendOtpBody>) => ({ data: await s.auth.sendOtp({ mobileNumber: (body as z.output<typeof sendOtpBody>).mobileNumber }, req.ip ?? 'unknown'), message: 'OTP sent successfully' }),
  resendOtp: async ({ body, req }: In<typeof resendOtpBody>) => ({ data: await s.auth.resendOtp(body.challengeId, req.ip ?? 'unknown'), message: 'OTP sent successfully' }),
  verifyOtp: async ({ body, req }: In<typeof verifyOtpBody>) => ({ data: await s.auth.verifyOtp(body, req.ip ?? 'unknown'), message: 'Login successful' }),
  refresh: async ({ body, req }: In<typeof refreshBody>) => ({ data: await s.auth.refresh(body.refreshToken, req.ip ?? 'unknown'), message: 'Token refreshed' }),
  logout: async ({ identity }: In) => ({ data: await s.auth.logout(identity.claims), message: 'Signed out successfully' }),
  session: async ({ identity }: In) => {
    const resolved = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    return { data: { sessionId: identity.sessionId, userId: identity.userId, device: identity.session.device, expiresAt: identity.session.expiresAt,
      assignment: resolved.assignment ?? null, assignments: resolved.assignments, roles: ['SECURITY_GUARD'] } };
  },
});
