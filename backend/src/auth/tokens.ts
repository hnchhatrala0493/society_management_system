import { createHmac, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Config } from '../config.js';
import { unauthorized } from '../http.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const claimsSchema = z.object({ sub: objectId, sid: objectId, v: z.number().int().nonnegative() });
export type Claims = z.infer<typeof claimsSchema>;
type Kind = 'access' | 'refresh';

export function digest(config: Config, purpose: string, value: string) {
  return createHmac('sha256', config.AUTH_HASH_SECRET).update(JSON.stringify([purpose, value])).digest('hex');
}

export function sign(config: Config, kind: Kind, claims: Claims, lifetime: number) {
  return jwt.sign(claims, kind === 'access' ? config.JWT_ACCESS_SECRET : config.JWT_REFRESH_SECRET, {
    algorithm: 'HS256', issuer: 'myegate', audience: kind, expiresIn: lifetime, jwtid: randomUUID(),
  });
}

export function verify(config: Config, kind: Kind, token: string): Claims {
  try {
    return claimsSchema.parse(jwt.verify(token, kind === 'access' ? config.JWT_ACCESS_SECRET : config.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'], issuer: 'myegate', audience: kind,
    }));
  } catch {
    throw unauthorized();
  }
}
