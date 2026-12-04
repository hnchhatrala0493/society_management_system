import cors from 'cors';
import type { RequestHandler } from 'express';
import helmet from 'helmet';
import type { Env } from '../config/env';

export function securityHeaders(env: Env, docs = false): RequestHandler {
  return helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], baseUri: ["'self'"], frameAncestors: ["'none'"], objectSrc: ["'none'"], imgSrc: ["'self'", 'data:'],
      scriptSrc: docs ? ["'self'", "'unsafe-inline'"] : ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
      ...(env.NODE_ENV === 'production' ? { upgradeInsecureRequests: [] } : { upgradeInsecureRequests: null }),
    } },
    hsts: env.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
  });
}

/**
 * Native mobile apps send no Origin header and are unaffected by CORS. Browser
 * origins must be listed explicitly in CORS_ORIGINS.
 */
export function corsPolicy(env: Env): RequestHandler {
  return cors({
    origin: (origin, callback) => callback(null, Boolean(origin && env.CORS_ORIGINS.includes(origin))),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
}
