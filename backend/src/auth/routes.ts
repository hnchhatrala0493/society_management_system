import { Router, type Request } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import { respond, HttpError } from '../http.js';
import type { Challenges } from './challenges.js';
import { device, normalizeMobile, objectId, schemas } from './schemas.js';
import type { AuthService } from './service.js';

type Identity = Awaited<ReturnType<AuthService['authenticate']>>;
export type Route = {
  method: 'get' | 'post' | 'delete';
  path: string;
  body?: z.ZodType;
  query?: z.ZodObject;
  id?: boolean;
  output?: z.ZodType;
  message?: string;
  example?: object;
} & (
  | { authenticated: true; run: (req: Request, identity: Identity) => unknown }
  | { authenticated?: false; run: (req: Request) => unknown }
);
const challengeOutput = z.object({ challengeId: z.uuid(), expiresIn: z.number(), resendAfter: z.number(), maskedMobileNumber: z.string() });
const account = z.object({
  profileCompleted: z.boolean(), membershipStatus: z.enum(['NONE', 'APPROVED', 'PENDING']),
  nextAction: z.enum(['COMPLETE_PROFILE', 'SELECT_SOCIETY', 'SELECT_MEMBERSHIP', 'PENDING_APPROVAL', 'DASHBOARD']),
  user: z.object({ id: objectId, fullName: z.string().nullable(), mobileNumber: z.string(), roles: z.array(z.string()) }),
});
const tokens = z.object({ accessToken: z.string(), refreshToken: z.string(), accessExpiresIn: z.number(), sessionId: objectId });
const sessionList = z.object({
  items: z.array(z.object({ id: objectId, device, createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(), current: z.boolean() })),
  nextCursor: objectId.nullable(),
});
const listQuery = z.strictObject({ before: objectId.optional() });

export function authRoutes(auth: AuthService, challenges: Challenges, logger: Logger, connect: () => Promise<void>, extra: Route[] = []) {
  const definitions: Route[] = [
    { method: 'post', path: '/otp/send', body: schemas.send, output: challengeOutput, message: 'OTP requested successfully',
      example: { countryCode: '+91', mobileNumber: '9876543210' },
      run: req => challenges.send(normalizeMobile(schemas.send.parse(req.body))) },
    { method: 'post', path: '/otp/resend', body: schemas.resend, output: challengeOutput, message: 'OTP requested successfully',
      run: req => challenges.resend(schemas.resend.parse(req.body).challengeId) },
    { method: 'post', path: '/otp/verify', body: schemas.verify, message: 'Mobile number verified successfully',
      example: { challengeId: '28881450-8a74-4537-b393-3b242689e6d4', otp: '123456', device: { deviceId: 'test-installation', platform: 'android', appVersion: '1.0.0' } },
      output: z.union([account.extend({ ...tokens.shape, isNewUser: z.boolean() }), z.object({ nextAction: z.literal('ACCOUNT_SUSPENDED') })]),
      run: async req => {
        try {
          const result = await auth.login(schemas.verify.parse(req.body));
          logger.info({ event: 'auth.mobile.login', outcome: 'accessToken' in result ? 'issued' : 'denied' });
          return result;
        } catch (error) {
          logger.info({ event: 'auth.mobile.login', outcome: 'failed' });
          throw error;
        }
      } },
    { method: 'post', path: '/refresh', body: schemas.refresh, output: tokens, run: req => auth.refresh(schemas.refresh.parse(req.body)) },
    { method: 'post', path: '/logout', authenticated: true, run: (_, identity) => auth.logout(identity.claims) },
    { method: 'post', path: '/logout-all', authenticated: true, run: (_, identity) => auth.logoutAll(identity.claims) },
    { method: 'get', path: '/me', authenticated: true, output: account, run: (_, identity) => auth.me(identity) },
    { method: 'get', path: '/sessions', authenticated: true, query: listQuery, output: sessionList,
      run: (req, identity) => auth.sessions(identity.claims, listQuery.parse(req.query).before) },
    { method: 'delete', path: '/sessions/:id', id: true, authenticated: true,
      run: (req, identity) => auth.logout({ ...identity.claims, sid: objectId.parse(req.params.id) }) },
    ...extra,
  ];
  // Credential guessing surfaces get a tighter per-IP budget than ordinary account calls.
  const strict = new Set(['/otp/send', '/otp/resend', '/login/mobile', '/login/username', '/login/mpin', '/activate', '/password/forgot', '/password/reset']);
  const router = Router();
  for (const route of definitions) {
    router[route.method](route.path, async (req, res) => {
      await connect();
      const max = strict.has(route.path) ? 20 : 120;
      await challenges.limit('ip:' + route.path, req.ip ?? 'unknown', max, 900);
      if (route.body && !req.is('application/json')) {
        throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
      }
      let identity: Identity | undefined;
      const data = route.authenticated
        ? await route.run(req, identity = await auth.authenticate(req.get('authorization')))
        : await route.run(req);
      logger.info({ event: 'auth.operation', operation: route.path, userId: identity?.claims.sub, requestId: res.get('X-Request-Id') });
      respond(res, data, 200, route.message);
    });
  }
  return { router, definitions };
}
