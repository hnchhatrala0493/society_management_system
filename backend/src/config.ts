import { z } from 'zod';

const duration = (fallback: string, min: number, max: number) => z.string().default(fallback).transform((value, ctx) => {
  const match = /^(\d+)([smhd]?)$/.exec(value);
  const factor = ({ '': 1, s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[match?.[2] ?? ''];
  const seconds = Number(match?.[1]) * (factor ?? 0);
  if (!Number.isInteger(seconds) || seconds < min || seconds > max) {
    ctx.addIssue({ code: 'custom', message: 'Invalid duration' });
    return z.NEVER;
  }
  return seconds;
});
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.enum(['127.0.0.1', '0.0.0.0', '::1', '::']).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/[^\s/]+/),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(5000),
  /** Startup connection attempts (with backoff) before a server refuses to start. */
  MONGODB_STARTUP_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  REDIS_URL: z.url({ protocol: /^rediss?$/, hostname: /.+/ }),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(5000),
  /** Startup connection attempts before the server refuses to start. */
  REDIS_STARTUP_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  AUTH_HASH_SECRET: z.string().min(32),
  OTP_HMAC_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: duration('15m', 30, 900),
  JWT_REFRESH_EXPIRES_IN: duration('30d', 900, 2592000),
  CORS_ORIGINS: z.string().default('').transform(value => value.split(',').map(x => x.trim()).filter(Boolean))
    .pipe(z.array(z.url({ protocol: /^https?$/ }).refine(value => new URL(value).origin === value))),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  /** Required only when AUTH_SMS_OTP_ENABLED=true. With SMS OTP disabled no SMS provider is initialized. */
  OTP_PROVIDER: z.preprocess(value => value === '' ? undefined : value, z.enum(['mock', 'msg91', 'twilio-verify', 'fast2sms']).optional()),
  // Login methods. SMS OTP is used for account activation and Forgot Password/MPIN, never for daily sign-in of
  // accounts that have configured a password.
  AUTH_MOBILE_PASSWORD_ENABLED: z.enum(['true', 'false']).default('true'),
  AUTH_USERNAME_PASSWORD_ENABLED: z.enum(['true', 'false']).default('true'),
  AUTH_MPIN_ENABLED: z.enum(['true', 'false']).default('false'),
  AUTH_SMS_OTP_ENABLED: z.enum(['true', 'false']).default('true'),
  MPIN_LENGTH: z.coerce.number().pipe(z.literal(6)).default(6),
  MPIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  MPIN_LOCK_DURATION_MINUTES: z.coerce.number().int().min(5).max(1440).default(15),
  /** Server-held pepper for MPIN hashes. Required when AUTH_MPIN_ENABLED=true; independent of every other secret. */
  MPIN_PEPPER_SECRET: z.string().optional(),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(10),
  LOGIN_LOCK_DURATION_MINUTES: z.coerce.number().int().min(5).max(1440).default(15),
  /** Minutes after a password/OTP/activation sign-in during which MPIN setup and device registration are allowed. */
  RECENT_AUTH_MINUTES: z.coerce.number().int().min(2).max(60).default(10),
  CREDENTIAL_CODE_TTL_HOURS: z.coerce.number().int().min(1).max(72).default(24),
  /** Optional Expo access token for push delivery (Expo projects with enhanced push security). */
  EXPO_ACCESS_TOKEN: z.string().trim().optional(),
  GUARD_AUTH_TEST_PREVIEW: z.enum(['0', '1']).default('0'),
  /** 1 = the mock provider records codes in the loopback-only dev inbox (GET /__dev/otp-inbox). Development/test only. */
  OTP_DEV_INBOX: z.enum(['0', '1']).default('0'),
  OTP_LENGTH: z.coerce.number().pipe(z.literal(6)).default(6),
  OTP_EXPIRY_SECONDS: z.coerce.number().int().min(60).max(300).default(300),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(60).max(300).default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(5),
  OTP_SMS_HOURLY_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  OTP_SMS_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_TEMPLATE_ID: z.string().optional(),
  FAST2SMS_API_KEY: z.string().trim().optional(),
  FAST2SMS_API_URL: z.string().trim().default('https://www.fast2sms.com/dev/bulkV2'),
  FAST2SMS_ROUTE: z.string().trim().default('q'),
  FAST2SMS_SENDER_ID: z.string().trim().optional(),
  FAST2SMS_MESSAGE_ID: z.string().trim().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_VERIFY_SERVICE_SID: z.string().optional(),
  APP_MINIMUM_VERSION: z.string().regex(/^\d+\.\d+\.\d+$/).default('1.0.0'),
  APP_LATEST_VERSION: z.string().regex(/^\d+\.\d+\.\d+$/).default('1.0.0'),
  VISITOR_APPROVAL_MINUTES: z.coerce.number().int().min(2).max(60).default(15),
  /** An invitation's QR admits the guest from this long before the expected arrival... */
  VISITOR_EARLY_ARRIVAL_MINUTES: z.coerce.number().int().min(0).max(180).default(60),
  /** ...until the expected departure, but at most this long after the expected arrival. */
  VISITOR_PASS_HOURS: z.coerce.number().int().min(1).max(20).default(12),
}).superRefine((value, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (new Set([value.JWT_ACCESS_SECRET, value.JWT_REFRESH_SECRET, value.AUTH_HASH_SECRET, value.OTP_HMAC_SECRET]).size !== 4) {
    issue('OTP_HMAC_SECRET', 'Use independent secrets');
  }
  if (value.GUARD_AUTH_TEST_PREVIEW === '1' && value.NODE_ENV !== 'test') issue('GUARD_AUTH_TEST_PREVIEW', 'Guard preview requires an isolated test runtime');
  if (value.AUTH_SMS_OTP_ENABLED === 'true' && !value.OTP_PROVIDER) issue('OTP_PROVIDER', 'Choose an OTP provider or set AUTH_SMS_OTP_ENABLED=false');
  if (value.AUTH_MPIN_ENABLED === 'true') {
    const pepper = value.MPIN_PEPPER_SECRET?.trim() ?? '';
    if (Buffer.byteLength(pepper) < 32 || [value.JWT_ACCESS_SECRET, value.JWT_REFRESH_SECRET, value.AUTH_HASH_SECRET, value.OTP_HMAC_SECRET].includes(pepper)) {
      issue('MPIN_PEPPER_SECRET', 'Configure an independent pepper of at least 32 bytes');
    }
  }
  if (value.AUTH_SMS_OTP_ENABLED === 'false' && value.AUTH_MOBILE_PASSWORD_ENABLED === 'false' && value.AUTH_USERNAME_PASSWORD_ENABLED === 'false') {
    issue('AUTH_MOBILE_PASSWORD_ENABLED', 'Enable at least one primary sign-in method');
  }
  // With SMS OTP disabled no provider is used, so provider settings are not validated.
  const provider = value.AUTH_SMS_OTP_ENABLED === 'true' ? value.OTP_PROVIDER : undefined;
  if (provider === 'msg91') {
    if (!value.MSG91_AUTH_KEY?.trim()) issue('MSG91_AUTH_KEY', 'Configure MSG91 auth key');
    if (!value.MSG91_TEMPLATE_ID?.trim()) issue('MSG91_TEMPLATE_ID', 'Configure MSG91 template');
  }
  if (provider === 'fast2sms') {
    if (!value.FAST2SMS_API_KEY || !/^[!-~]+$/.test(value.FAST2SMS_API_KEY)) issue('FAST2SMS_API_KEY', 'Configure the Fast2SMS authorization key');
    if (value.FAST2SMS_API_URL !== 'https://www.fast2sms.com/dev/bulkV2') issue('FAST2SMS_API_URL', 'Use the official Fast2SMS bulkV2 endpoint');
    if (!['q', 'dlt'].includes(value.FAST2SMS_ROUTE)) issue('FAST2SMS_ROUTE', 'Use Quick SMS or the approved DLT route');
    if (value.FAST2SMS_ROUTE === 'dlt') {
      if (!/^[A-Za-z]{3,6}$/.test(value.FAST2SMS_SENDER_ID ?? '')) issue('FAST2SMS_SENDER_ID', 'Configure the approved DLT sender ID');
      if (!/^[1-9]\d*$/.test(value.FAST2SMS_MESSAGE_ID ?? '') || !Number.isSafeInteger(Number(value.FAST2SMS_MESSAGE_ID))) {
        issue('FAST2SMS_MESSAGE_ID', 'Configure the numeric message ID from Fast2SMS DLT Manager');
      }
    }
  }
  if (provider === 'twilio-verify') {
    if (!/^AC[\da-f]{32}$/i.test(value.TWILIO_ACCOUNT_SID ?? '')) issue('TWILIO_ACCOUNT_SID', 'Configure Twilio account SID');
    if (!/^VA[\da-f]{32}$/i.test(value.TWILIO_VERIFY_SERVICE_SID ?? '')) issue('TWILIO_VERIFY_SERVICE_SID', 'Configure Twilio Verify service SID');
    if (!value.TWILIO_AUTH_TOKEN?.trim()) issue('TWILIO_AUTH_TOKEN', 'Configure Twilio auth token');
  }
  if (value.OTP_DEV_INBOX === '1' && (value.NODE_ENV === 'production' || provider !== 'mock')) {
    issue('OTP_DEV_INBOX', 'The OTP test inbox requires the mock provider in development or tests');
  }
  if (provider === 'mock' && (value.NODE_ENV === 'production' ||
      (value.NODE_ENV === 'development' && value.HOST !== '127.0.0.1' && value.HOST !== '::1'))) {
    issue('OTP_PROVIDER', 'Mock provider requires local development or tests');
  }
  if (value.NODE_ENV === 'production' && value.CORS_ORIGINS.some(origin => !origin.startsWith('https://'))) {
    issue('CORS_ORIGINS', 'Production origins must use HTTPS');
  }
});
export type Config = z.infer<typeof schema>;
export class ConfigurationError extends Error {
  constructor(readonly settings: { name: string; reason: 'missing' | 'invalid' }[]) {
    // Names and missing/invalid only: never a value, so the message is safe for hosting logs.
    super('Invalid environment settings: ' + settings.map(setting => `${setting.name} (${setting.reason})`).join(', '));
  }
}

export function isProduction(env: NodeJS.ProcessEnv) {
  return env.VERCEL === '1' || env.NODE_ENV === 'production';
}

export function loadConfig(input: NodeJS.ProcessEnv): Config {
  // ACCESS_TOKEN_EXPIRY / REFRESH_TOKEN_EXPIRY are accepted as aliases of the JWT_*_EXPIRES_IN settings.
  const env: NodeJS.ProcessEnv = { ...input, JWT_ACCESS_EXPIRES_IN: input.JWT_ACCESS_EXPIRES_IN ?? input.ACCESS_TOKEN_EXPIRY,
    JWT_REFRESH_EXPIRES_IN: input.JWT_REFRESH_EXPIRES_IN ?? input.REFRESH_TOKEN_EXPIRY };
  const settings = env.VERCEL === '1' ? {
    ...env,
    NODE_ENV: 'production',
    TRUST_PROXY_HOPS: env.TRUST_PROXY_HOPS ?? '1',
  } : env;
  const result = schema.safeParse(settings);
  if (!result.success) {
    const names = new Set(result.error.issues.map(issue => String(issue.path[0])));
    throw new ConfigurationError([...names].map(name => ({
      name, reason: settings[name]?.trim() ? 'invalid' : 'missing',
    })));
  }
  return result.data;
}
