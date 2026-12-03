import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Env } from '../config/env';
import { hmac } from '../utils/crypto';
import { errors } from '../utils/http';

/**
 * Token format shared with the MyEgate Resident API (backend/src/auth/tokens.ts):
 * HS256, issuer "myegate", audience "access" | "refresh", claims { sub, sid, v }.
 * Guard sessions are isolated by the session channel, not by a token variant.
 */
const claimsSchema = z.object({ sub: z.string().regex(/^[a-f0-9]{24}$/), sid: z.string().regex(/^[a-f0-9]{24}$/), v: z.number().int().nonnegative() });
export type Claims = z.infer<typeof claimsSchema>;
type Kind = 'access' | 'refresh';

export class TokenService {
  constructor(private env: Env) {}

  private secret(kind: Kind) {
    return kind === 'access' ? this.env.JWT_ACCESS_SECRET : this.env.JWT_REFRESH_SECRET;
  }

  sign(kind: Kind, claims: Claims, lifetimeSeconds: number) {
    return jwt.sign({ sub: claims.sub, sid: claims.sid, v: claims.v }, this.secret(kind), {
      algorithm: 'HS256', issuer: 'myegate', audience: kind, expiresIn: lifetimeSeconds, jwtid: randomUUID(),
    });
  }

  verify(kind: Kind, token: string): Claims {
    try {
      return claimsSchema.parse(jwt.verify(token, this.secret(kind), { algorithms: ['HS256'], issuer: 'myegate', audience: kind }));
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError && kind === 'access') throw errors.tokenExpired();
      throw errors.unauthorized();
    }
  }

  /** Same digest as the Resident API so the shared sessions collection stays consistent. */
  digest(purpose: string, value: string) {
    return hmac(this.env.AUTH_HASH_SECRET, purpose, value);
  }

  issue(claims: Claims, sessionExpiresAt: Date) {
    const remaining = Math.floor((sessionExpiresAt.getTime() - Date.now()) / 1000);
    if (remaining < 1) throw errors.unauthorized();
    const accessExpiresIn = Math.min(this.env.JWT_ACCESS_EXPIRY, remaining);
    return {
      accessToken: this.sign('access', claims, accessExpiresIn),
      refreshToken: this.sign('refresh', claims, remaining),
      accessExpiresIn, refreshExpiresAt: sessionExpiresAt.toISOString(), sessionId: claims.sid,
    };
  }
}
