import { Router, type Request } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Challenges } from '../auth/challenges.js';
import type { AuthService } from '../auth/service.js';
import { HttpError, respond } from '../http.js';
import type { Identity } from '../resident/service.js';
import { errors, outputs, schemas, translate, type ResidentAuthService } from './service.js';

type Route = {
  method: 'get' | 'post'; path: string; summary: string; body?: z.ZodType; output: z.ZodType; message?: string; example?: object;
  /** Credential-guessing and SMS surfaces get a tight per-IP budget. */
  strict?: boolean;
} & (
    | { authenticated: true; run: (req: Request, identity: Identity) => unknown }
    | { authenticated?: false; run: (req: Request) => unknown }
  );

const ip = (req: Request) => req.ip ?? 'unknown';
const device = { deviceId: 'b5a1c7e2-0000-4000-8000-000000000001', platform: 'android', appVersion: '1.0.0' };

/**
 * Resident App authentication: /api/v1/resident/auth. A facade over the shared account system: the same User
 * records, Argon2id password hashes, sessions and refresh-token rotation as /api/v1/auth, with the Resident
 * App's request shapes and error codes.
 */
export function residentAuthRoutes(service: ResidentAuthService, auth: AuthService, challenges: Challenges, logger: Logger, connect: () => Promise<void>) {
  const definitions: Route[] = [
    {
      method: 'post', path: '/login', strict: true, body: schemas.login, output: outputs.login, message: 'Signed in successfully',
      summary: 'Sign in with mobile number + password or username + password',
      example: { loginType: 'mobile', countryCode: '+91', mobileNumber: '9876543210', password: '<your password>', device },
      run: req => service.login(schemas.login.parse(req.body), ip(req))
    },
    {
      method: 'post', path: '/refresh', strict: true, body: schemas.refresh, output: outputs.tokens, message: 'Session refreshed',
      summary: 'Rotate the refresh token (single use; reuse ends the session)',
      run: req => service.refresh(schemas.refresh.parse(req.body))
    },
    {
      method: 'post', path: '/forgot-password', strict: true, body: schemas.forgotPassword, output: outputs.forgot,
      message: 'If the number is registered, a verification code has been sent', summary: 'Start password recovery by SMS OTP',
      // example: { countryCode: '+91', mobileNumber: '9876543210' },
      run: req => service.forgotPassword(schemas.forgotPassword.parse(req.body), ip(req))
    },
    {
      method: 'post', path: '/forgot-password/verify-otp', strict: true, body: schemas.verifyOtp, output: outputs.verified, message: 'Code verified',
      summary: 'Verify the recovery OTP and receive a single-use reset token (10 minutes)',      
      run: req => service.verifyOtp(schemas.verifyOtp.parse(req.body), ip(req))
    },
    {
      method: 'post', path: '/reset-password', strict: true, body: schemas.resetPassword, output: outputs.reset,
      message: 'Password reset. Sign in with your new password.', summary: 'Set a new password with the reset token; ends every session',
      run: req => service.resetPassword(schemas.resetPassword.parse(req.body))
    },
    {
      method: 'get', path: '/me', authenticated: true, output: outputs.account, summary: 'Current resident profile and society memberships',
      run: (_, identity) => service.me(identity)
    },
    {
      method: 'post', path: '/set-password', authenticated: true, strict: true, body: schemas.setPassword, output: outputs.account, message: 'Password created',
      summary: 'Create the first password (and optional username) after OTP activation',
      run: (req, identity) => service.setPassword(identity, schemas.setPassword.parse(req.body))
    },
    {
      method: 'post', path: '/change-password', authenticated: true, strict: true, body: schemas.changePassword, output: outputs.changed,
      message: 'Password changed; other sessions ended', summary: 'Change the password (current password required)',
      run: (req, identity) => service.changePassword(identity, schemas.changePassword.parse(req.body))
    },
    {
      method: 'get', path: '/my-societies', authenticated: true, output: outputs.mySocieties,
      summary: 'My societies and flats, and which of them I can switch to',
      run: (_, identity) => service.mySocieties(identity)
    },
    {
      method: 'post', path: '/switch-society', authenticated: true, body: schemas.switchSociety, output: outputs.account, message: 'Society selected',
      summary: 'Activate one of your approved memberships (membership is verified server-side)',
      run: (req, identity) => service.switchSociety(identity, schemas.switchSociety.parse(req.body))
    },
    {
      method: 'post', path: '/logout', authenticated: true, body: schemas.logout, output: outputs.loggedOut, message: 'Signed out',
      summary: 'Revoke this session (or every session with allDevices)',
      run: (req, identity) => service.logout(identity, schemas.logout.parse(req.body ?? {}))
    },
  ];

  const router = Router();
  for (const route of definitions) {
    router[route.method](route.path, async (req, res) => {
      try {
        await connect();
        await challenges.limit('ip:resident-auth' + route.path, ip(req), route.strict ? 20 : 120, 900);
        const hasBody = Number(req.get('content-length') ?? 0) > 0 || Boolean(req.get('transfer-encoding'));
        if (route.body && hasBody && !req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
        let identity: Identity | undefined;
        if (route.authenticated) {
          try { identity = await auth.authenticate(req.get('authorization')); }
          catch (error) { throw error instanceof HttpError && error.status === 401 ? errors.sessionExpired() : error; }
        }
        const data = identity && route.authenticated ? await route.run(req, identity) : await (route.run as (req: Request) => unknown)(req);
        logger.info({ event: 'resident.auth', operation: route.path, outcome: 'ok', userId: identity?.claims.sub, requestId: res.get('X-Request-Id') });
        respond(res, data, 200, route.message);
      } catch (error) {
        const translated = translate(error);
        // Only codes are logged: never request bodies, passwords, OTPs or tokens.
        logger.info({
          event: 'resident.auth', operation: route.path, outcome: 'error',
          code: translated instanceof HttpError ? translated.code : 'error', requestId: res.get('X-Request-Id')
        });
        throw translated;
      }
    });
  }
  return { router, definitions };
}
