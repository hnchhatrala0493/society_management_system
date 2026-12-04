import { z } from 'zod';

/** Parses "15m", "7d", "900" (seconds) into seconds, bounded. */
const duration = (fallback: string, min: number, max: number) => z.string().trim().default(fallback).transform((value, ctx) => {
  const match = /^(\d+)([smhd]?)$/.exec(value);
  const factor = ({ '': 1, s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[match?.[2] ?? ''] ?? 0;
  const seconds = Number(match?.[1]) * factor;
  if (!Number.isInteger(seconds) || seconds < min || seconds > max) {
    ctx.addIssue({ code: 'custom', message: `Duration must be between ${min}s and ${max}s` });
    return z.NEVER;
  }
  return seconds;
});
const flag = (fallback: '0' | '1') => z.enum(['0', '1', 'true', 'false']).default(fallback).transform(value => value === '1' || value === 'true');
const optionalText = z.string().trim().optional().transform(value => value || undefined);
const secret = z.string().min(32, 'Use at least 32 characters');

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5002),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/\S+/, 'Use a mongodb:// or mongodb+srv:// URI'),
  MONGODB_DB_NAME: optionalText,

  JWT_ACCESS_SECRET: secret,
  JWT_REFRESH_SECRET: secret,
  AUTH_HASH_SECRET: secret,
  OTP_HMAC_SECRET: secret,
  JWT_ACCESS_EXPIRY: duration('15m', 60, 3600),
  JWT_REFRESH_EXPIRY: duration('7d', 3600, 30 * 86400),

  OTP_PROVIDER: z.enum(['mock', 'fast2sms', 'msg91']),
  OTP_PROVIDER_API_KEY: optionalText,
  OTP_PROVIDER_TEMPLATE_ID: optionalText,
  OTP_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(10).default(5),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
  OTP_SMS_HOURLY_LIMIT: z.coerce.number().int().min(1).max(50).default(5),

  CORS_ORIGINS: z.string().default('').transform(value => value.split(',').map(item => item.trim()).filter(Boolean))
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

  EXPO_ACCESS_TOKEN: optionalText,
  STORAGE_PROVIDER: z.enum(['', 'none', 'local', 's3']).default('').transform(value => (value || 'none') as 'none' | 'local' | 's3'),
  STORAGE_BUCKET: optionalText,
  UPLOAD_DIR: z.string().trim().default('uploads'),
  AWS_REGION: optionalText,
  AWS_ACCESS_KEY_ID: optionalText,
  AWS_SECRET_ACCESS_KEY: optionalText,
  REDIS_URL: optionalText,
  REALTIME_PROVIDER: z.enum(['', 'socketio', 'none']).default('socketio').transform(value => (value || 'socketio') as 'socketio' | 'none'),

  APPROVAL_EXPIRY_MINUTES: z.coerce.number().int().min(2).max(120).default(15),
  SHIFT_GRACE_MINUTES: z.coerce.number().int().min(0).max(120).default(30),
  JOBS_ENABLED: flag('1'),
  JOB_INTERVAL_SECONDS: z.coerce.number().int().min(2).max(300).default(5),
  OVERSTAY_MINUTES: z.coerce.number().int().min(15).max(24 * 60).default(240),
  ESCALATION_AFTER_SECONDS: z.coerce.number().int().min(0).max(3600).default(120),
  UPLOAD_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  /** Server-to-server token used by the Society Admin portal for device revocation. */
  INTERNAL_SERVICE_TOKEN: optionalText,

  MIN_APP_VERSION: z.string().trim().regex(/^\d+\.\d+\.\d+$/).default('1.0.0'),
  LATEST_APP_VERSION: z.string().trim().regex(/^\d+\.\d+\.\d+$/).default('1.0.0'),
  MAINTENANCE_MODE: flag('0'),

  /**
   * Demo sign-in. A fixed OTP is accepted only when all of these hold: not
   * production, DEMO_MODE and DEMO_OTP_ENABLED on, and the number is in the
   * allowlist. Every other number still receives a random OTP.
   */
  DEMO_MODE: flag('0'),
  DEMO_OTP_ENABLED: flag('0'),
  DEMO_OTP: z.string().trim().regex(/^\d{6}$/, 'Use 6 digits').optional(),
  DEMO_OTP_ALLOWLIST: z.string().default('').transform(value => value.split(',').map(item => item.trim()).filter(Boolean))
    .pipe(z.array(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Use E.164 numbers such as +919000000001'))),

  API_DOCS_ENABLED: optionalText.transform(value => value === undefined ? undefined : value === '1' || value === 'true'),
  API_DOCS_USER: z.string().trim().default('docs'),
  API_DOCS_PASSWORD: optionalText,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
const schema = baseSchema.superRefine((value, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  const production = value.NODE_ENV === 'production';
  if (new Set([value.JWT_ACCESS_SECRET, value.JWT_REFRESH_SECRET, value.AUTH_HASH_SECRET, value.OTP_HMAC_SECRET]).size !== 4) {
    issue('OTP_HMAC_SECRET', 'JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, AUTH_HASH_SECRET and OTP_HMAC_SECRET must be different');
  }
  if (value.OTP_PROVIDER === 'mock' && production) issue('OTP_PROVIDER', 'The mock OTP provider is only allowed outside production');
  if (value.OTP_PROVIDER !== 'mock' && !value.OTP_PROVIDER_API_KEY) issue('OTP_PROVIDER_API_KEY', 'Required for the selected OTP provider');
  if (value.OTP_PROVIDER === 'msg91' && !value.OTP_PROVIDER_TEMPLATE_ID) issue('OTP_PROVIDER_TEMPLATE_ID', 'Required for MSG91');
  if (value.STORAGE_PROVIDER === 'local' && production) issue('STORAGE_PROVIDER', 'Local file storage is not allowed in production');
  if (value.STORAGE_PROVIDER === 's3') {
    if (!value.STORAGE_BUCKET) issue('STORAGE_BUCKET', 'Required for S3 storage');
    if (!value.AWS_REGION) issue('AWS_REGION', 'Required for S3 storage');
  }
  if (production && value.CORS_ORIGINS.some(origin => !origin.startsWith('https://'))) issue('CORS_ORIGINS', 'Production origins must use HTTPS');
  if (production && (value.DEMO_MODE || value.DEMO_OTP_ENABLED)) issue('DEMO_OTP_ENABLED', 'Demo mode and fixed OTPs are never allowed in production');
  if (value.DEMO_OTP_ENABLED && !value.DEMO_MODE) issue('DEMO_MODE', 'DEMO_OTP_ENABLED requires DEMO_MODE');
  if (value.DEMO_OTP_ENABLED && !value.DEMO_OTP) issue('DEMO_OTP', 'Required when DEMO_OTP_ENABLED is on');
  if (value.DEMO_OTP_ENABLED && !value.DEMO_OTP_ALLOWLIST.length) issue('DEMO_OTP_ALLOWLIST', 'List the synthetic demo numbers allowed to use the demo OTP');
  if (value.INTERNAL_SERVICE_TOKEN !== undefined && value.INTERNAL_SERVICE_TOKEN.length < 32) issue('INTERNAL_SERVICE_TOKEN', 'Use at least 32 characters');
  if (production && value.API_DOCS_ENABLED && (value.API_DOCS_PASSWORD?.length ?? 0) < 16) {
    issue('API_DOCS_PASSWORD', 'Production API docs require a password of at least 16 characters');
  }
});

export type Env = z.output<typeof schema>;
/** Names of every validated setting (used to keep .env.example complete). */
export const envSchemaKeys = Object.keys(baseSchema.shape);

export class ConfigurationError extends Error {
  constructor(readonly settings: { name: string; reason: string }[]) {
    super('Invalid environment settings: ' + settings.map(setting => setting.name).join(', '));
  }
}

/**
 * Validates the environment once at startup. Existing MyEgate variable names
 * (JWT_ACCESS_EXPIRES_IN, OTP_EXPIRY_SECONDS) are accepted as fallbacks so the
 * guard API can share an .env with the resident API.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const input: Record<string, string | undefined> = { ...source };
  if (source.VERCEL === '1') input.NODE_ENV = 'production';
  input.JWT_ACCESS_EXPIRY ??= source.JWT_ACCESS_EXPIRES_IN;
  input.JWT_REFRESH_EXPIRY ??= source.JWT_REFRESH_EXPIRES_IN;
  if (!input.OTP_EXPIRY_MINUTES && source.OTP_EXPIRY_SECONDS) input.OTP_EXPIRY_MINUTES = String(Math.ceil(Number(source.OTP_EXPIRY_SECONDS) / 60));
  if (!input.OTP_PROVIDER_API_KEY && source.OTP_PROVIDER === 'fast2sms') input.OTP_PROVIDER_API_KEY = source.FAST2SMS_API_KEY;
  if (!input.STORAGE_BUCKET) input.STORAGE_BUCKET = source.AWS_S3_BUCKET;
  for (const key of Object.keys(input)) if (input[key] === '') delete input[key];
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ConfigurationError(result.error.issues.map(issue => ({
      name: String(issue.path[0] ?? 'environment'),
      reason: input[String(issue.path[0])] ? issue.message : 'missing',
    })));
  }
  return result.data;
}

export const docsEnabled = (env: Env) => env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production';
