import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { pin } from './contracts';

const settings = z.strictObject({
  enabled: z.enum(['true', 'false']).default('false'),
  maxFailedAttempts: z.coerce.number().int().min(1).max(5).default(5),
  lockoutMinutes: z.coerce.number().int().min(15).max(1440).default(15),
  trustedDeviceTtlDays: z.coerce.number().int().min(1).max(30).default(30),
});
export function loadMpinConfig(env: NodeJS.ProcessEnv) {
  const parsed = settings.safeParse({
    enabled: env.MPIN_ENABLED, maxFailedAttempts: env.MPIN_MAX_FAILED_ATTEMPTS,
    lockoutMinutes: env.MPIN_LOCKOUT_MINUTES, trustedDeviceTtlDays: env.MPIN_TRUSTED_DEVICE_TTL_DAYS,
  });
  if (!parsed.success) throw new Error('Invalid MPIN configuration');
  if (parsed.data.enabled === 'false') return { ...parsed.data, enabled: false as const };
  if (!['development', 'test'].includes(env.NODE_ENV ?? '') || env.VERCEL === '1' || env.VERCEL_ENV ||
      !['127.0.0.1', '::1', 'localhost'].includes(env.HOST ?? '127.0.0.1')) {
    throw new Error('MPIN is unavailable in hosted or production environments');
  }
  const pepper = env.MPIN_PEPPER_SECRET;
  if (!pepper || Buffer.byteLength(pepper.trim()) < 32 ||
      [env.AUTH_HASH_SECRET, env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET, env.OTP_HMAC_SECRET].includes(pepper)) {
    throw new Error('Configure an independent MPIN_PEPPER_SECRET');
  }
  return { ...parsed.data, enabled: true as const, pepper };
}

const version = 'scrypt-v1' as const;
const options = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
export type PinDigest = { version: typeof version; salt: string; digest: string };

function derive(value: string, salt: Buffer, pepper: string) {
  const input = createHmac('sha256', pepper).update('myegate:admin-mpin:v1\0').update(value).digest();
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(input, salt, 32, options, (error, key) => {
      input.fill(0);
      if (error) reject(error);
      else resolve(key);
    });
  });
}
export async function hashPin(value: string, pepper: string): Promise<PinDigest> {
  if (!pin.safeParse(value).success) throw new Error('Invalid MPIN format');
  const salt = randomBytes(16);
  const hash = await derive(value, salt, pepper);
  return { version, salt: salt.toString('hex'), digest: hash.toString('hex') };
}
export async function verifyPin(value: string, record: PinDigest, pepper: string) {
  if (!pin.safeParse(value).success || record.version !== version ||
    !/^[a-f0-9]{32}$/.test(record.salt) || !/^[a-f0-9]{64}$/.test(record.digest)) return false;
  return timingSafeEqual(await derive(value, Buffer.from(record.salt, 'hex'), pepper), Buffer.from(record.digest, 'hex'));
}
export const generateTrustedToken = () => randomBytes(32).toString('base64url');
export function hashTrustedToken(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || Buffer.from(token, 'base64url').toString('base64url') !== token) {
    throw new Error('Invalid browser credential');
  }
  return createHash('sha256').update('myegate:admin-mpin-device:v1\0').update(token).digest('hex');
}
