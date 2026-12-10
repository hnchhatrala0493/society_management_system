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

  /** Required only when AUTH_SMS_OTP_ENABLED is on; with SMS off no provider is created and no SMS is sent. */
  OTP_PROVIDER: z.enum(['mock', 'fast2sms', 'msg91']).optional(),
  OTP_PROVIDER_API_KEY: optionalText,
  OTP_PROVIDER_TEMPLATE_ID: optionalText,
  /** Fast2SMS endpoint, used exactly as configured (never rewritten). FAST2SMS_API_URL is accepted as an alias. */
  SMS_OTP_API_URL: z.string().trim().default('https://www.fast2sms.com/dev/bulkV2'),
  /** q = Quick SMS (works without DLT; the central backend's default), dlt = approved DLT template. */
  FAST2SMS_ROUTE: z.enum(['q', 'dlt']).default('q'),
  FAST2SMS_SENDER_ID: optionalText,
  FAST2SMS_MESSAGE_ID: optionalText,
  /** 1 = the mock provider records codes in the loopback-only dev inbox (GET /__dev/otp-inbox). Never in production. */
  OTP_DEV_INBOX: flag('0'),
  SMS_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  OTP_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(10).default(5),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(15).max(300).default(30),
  OTP_SMS_HOURLY_LIMIT: z.coerce.number().int().min(1).max(50).default(5),

  /**
   * Sign-in methods (same names as the Resident API). Daily sign-in uses a password or a trusted-device MPIN; SMS OTP
   * is for first-time activation and recovery. With SMS off, a Society Admin issues one-time activation/reset codes.
   */
  AUTH_MOBILE_PASSWORD_ENABLED: flag('1'),
  AUTH_USERNAME_PASSWORD_ENABLED: flag('1'),
  AUTH_MPIN_ENABLED: flag('0'),
  AUTH_SMS_OTP_ENABLED: flag('1'),
  MPIN_LENGTH: z.literal('6').default('6'),
  MPIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  MPIN_LOCK_DURATION_MINUTES: z.coerce.number().int().min(5).max(1440).default(15),
  /** Server-side MPIN pepper (32+ characters, distinct from every other secret). Required when AUTH_MPIN_ENABLED is on. */
  MPIN_PEPPER_SECRET: optionalText,
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(10),
  LOGIN_LOCK_DURATION_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  RECENT_AUTH_MINUTES: z.coerce.number().int().min(2).max(60).default(10),

  CORS_ORIGINS: z.string().default('').transform(value => value.split(',').map(item => item.trim()).filter(Boolean))
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

  EXPO_ACCESS_TOKEN: optionalText,
  STORAGE_PROVIDER: z.enum(['', 'none', 'local', 's3']).default('').transform(value => (value || 'none') as 'none' | 'local' | 's3'),
  STORAGE_BUCKET: optionalText,
  UPLOAD_DIR: z.string().trim().default('uploads'),
  AWS_REGION: optionalText,
  /** Only for S3-compatible providers other than AWS (Cloudflare R2, Backblaze B2, DigitalOcean Spaces, MinIO...). */
  S3_ENDPOINT: optionalText,
  /** 1 = https://endpoint/bucket/key addresses, which MinIO needs. */
  S3_FORCE_PATH_STYLE: flag('0'),
  AWS_ACCESS_KEY_ID: optionalText,
  AWS_SECRET_ACCESS_KEY: optionalText,
  REDIS_URL: optionalText,
  REALTIME_PROVIDER: z.enum(['', 'socketio', 'none']).default('socketio').transform(value => (value || 'socketio') as 'socketio' | 'none'),

  APPROVAL_EXPIRY_MINUTES: z.coerce.number().int().min(2).max(120).default(15),
  SHIFT_GRACE_MINUTES: z.coerce.number().int().min(0).max(120).default(30),
  /**
   * Guards that have NO GuardAssignment document at all (data created before assignments existed) are
   * treated as authorized for the gates of their own non-cancelled shifts. Turn off (0) after running
   * scripts/migrate-guard-assignments so only explicit assignments count.
   */
  LEGACY_SHIFT_ASSIGNMENTS: flag('1'),
  JOBS_ENABLED: flag('1'),
  JOB_INTERVAL_SECONDS: z.coerce.number().int().min(2).max(300).default(5),
  OVERSTAY_MINUTES: z.coerce.number().int().min(15).max(24 * 60).default(240),
  ESCALATION_AFTER_SECONDS: z.coerce.number().int().min(0).max(3600).default(120),
  /** How long a QR validation lets the same guard, at the same gate, confirm the check-in. */
  QR_VALIDATION_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  /** Residents are told this long before an unused invitation expires (0 = off). */
  INVITATION_EXPIRY_NOTICE_MINUTES: z.coerce.number().int().min(0).max(240).default(30),
  /** Finished visits older than this lose the visitor's mobile number, vehicle and notes (0 = keep everything). */
  VISITOR_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(0),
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
  /**
   * development = fixed DEV_OTP for the test guards in DEV_OTP_ALLOWED_MOBILES (no SMS; mock provider; never in
   * production). live = random codes sent by OTP_PROVIDER. loadEnv maps development onto the DEMO_* settings below.
   */
  OTP_MODE: z.enum(['development', 'live']).default('live'),
  DEMO_MODE: flag('0'),
  DEMO_OTP_ENABLED: flag('0'),
  DEMO_OTP: z.string().trim().regex(/^\d{6}$/, 'Use 6 digits').optional(),
  DEMO_OTP_ALLOWLIST: z.string().default('').transform(value => value.split(',').map(item => item.trim()).filter(Boolean)
    // A bare 10-digit Indian number is accepted and stored as +91XXXXXXXXXX.
    .map(item => /^[6-9]\d{9}$/.test(item) ? '+91' + item : item))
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
  // Provider settings are validated only when SMS OTP is on; with it off they are ignored and never used.
  const provider = value.AUTH_SMS_OTP_ENABLED ? value.OTP_PROVIDER : undefined;
  if (value.AUTH_SMS_OTP_ENABLED && !value.OTP_PROVIDER) issue('OTP_PROVIDER', 'Required when AUTH_SMS_OTP_ENABLED is on');
  if (value.AUTH_MPIN_ENABLED) {
    const pepper = value.MPIN_PEPPER_SECRET ?? '';
    if (pepper.length < 32) issue('MPIN_PEPPER_SECRET', 'Required when AUTH_MPIN_ENABLED is on: use at least 32 characters');
    else if ([value.JWT_ACCESS_SECRET, value.JWT_REFRESH_SECRET, value.AUTH_HASH_SECRET, value.OTP_HMAC_SECRET].includes(pepper)) {
      issue('MPIN_PEPPER_SECRET', 'Must differ from the JWT, AUTH_HASH and OTP_HMAC secrets');
    }
  }
  if (provider === 'mock' && production) issue('OTP_PROVIDER', 'The mock OTP provider is only allowed outside production');
  if (provider && provider !== 'mock' && !value.OTP_PROVIDER_API_KEY) issue('OTP_PROVIDER_API_KEY', 'Required for the selected OTP provider');
  if (value.OTP_DEV_INBOX && (production || provider !== 'mock')) issue('OTP_DEV_INBOX', 'The OTP test inbox requires the mock provider outside production');
  if (provider === 'msg91' && !value.OTP_PROVIDER_TEMPLATE_ID) issue('OTP_PROVIDER_TEMPLATE_ID', 'Required for MSG91');
  if (provider === 'fast2sms') {
    if (value.OTP_PROVIDER_API_KEY && !/^[!-~]+$/.test(value.OTP_PROVIDER_API_KEY)) issue('FAST2SMS_API_KEY', 'The Fast2SMS key contains spaces or invalid characters');
    let url: URL | undefined;
    try { url = new URL(value.SMS_OTP_API_URL); } catch { /* reported below */ }
    if (!url || url.protocol !== 'https:' || !/(^|\.)fast2sms\.com$/.test(url.hostname)) issue('SMS_OTP_API_URL', 'Use the HTTPS Fast2SMS endpoint (https://www.fast2sms.com/dev/bulkV2)');
    if (value.FAST2SMS_ROUTE === 'dlt') {
      if (!/^[A-Za-z]{3,6}$/.test(value.FAST2SMS_SENDER_ID ?? '')) issue('FAST2SMS_SENDER_ID', 'The DLT route needs the approved sender ID from Fast2SMS DLT Manager');
      if (!/^[1-9]\d*$/.test(value.FAST2SMS_MESSAGE_ID ?? '')) issue('FAST2SMS_MESSAGE_ID', 'The DLT route needs the numeric message ID from Fast2SMS DLT Manager');
    }
  }
  if (value.STORAGE_PROVIDER === 'local' && production) issue('STORAGE_PROVIDER', 'Local file storage is not allowed in production');
  if (value.STORAGE_PROVIDER === 's3') {
    if (!value.STORAGE_BUCKET) issue('STORAGE_BUCKET', 'Required for S3 storage');
    if (!value.AWS_REGION) issue('AWS_REGION', 'Required for S3 storage');
    if (Boolean(value.AWS_ACCESS_KEY_ID) !== Boolean(value.AWS_SECRET_ACCESS_KEY)) issue('AWS_SECRET_ACCESS_KEY', 'Set both storage keys or neither');
    if (value.S3_ENDPOINT) {
      let url: URL | undefined;
      try { url = new URL(value.S3_ENDPOINT); } catch { /* reported below */ }
      if (!url || url.username || url.search || !(url.protocol === 'https:' || (url.protocol === 'http:' && !production))) issue('S3_ENDPOINT', 'Use the HTTPS endpoint of the provider');
      // The default AWS credential chain means nothing to another provider.
      if (!value.AWS_ACCESS_KEY_ID) issue('AWS_ACCESS_KEY_ID', 'Required with S3_ENDPOINT');
    }
  }
  if (production && value.CORS_ORIGINS.some(origin => !origin.startsWith('https://'))) issue('CORS_ORIGINS', 'Production origins must use HTTPS');
  if (production && (value.DEMO_MODE || value.DEMO_OTP_ENABLED)) issue('DEMO_OTP_ENABLED', 'Demo mode and fixed OTPs are never allowed in production');
  if (value.OTP_MODE === 'development') {
    if (production) issue('OTP_MODE', 'Development OTP mode is never allowed in production; use OTP_MODE=live with an SMS provider');
    else if (value.NODE_ENV !== 'development' && value.NODE_ENV !== 'test') issue('OTP_MODE', 'Development OTP mode requires NODE_ENV=development');
    if (value.OTP_PROVIDER !== 'mock') issue('OTP_PROVIDER', 'Development OTP mode sends no SMS: use OTP_PROVIDER=mock');
    if (!value.DEMO_OTP) issue('DEV_OTP', 'Set the six-digit development OTP');
    if (!value.DEMO_OTP_ALLOWLIST.length) issue('DEV_OTP_ALLOWED_MOBILES', 'List the test guard numbers that may use the development OTP');
  }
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
  input.JWT_ACCESS_EXPIRY ??= source.JWT_ACCESS_EXPIRES_IN ?? source.ACCESS_TOKEN_EXPIRY;
  input.JWT_REFRESH_EXPIRY ??= source.JWT_REFRESH_EXPIRES_IN ?? source.REFRESH_TOKEN_EXPIRY;
  if (!input.OTP_EXPIRY_MINUTES && source.OTP_EXPIRY_SECONDS) input.OTP_EXPIRY_MINUTES = String(Math.ceil(Number(source.OTP_EXPIRY_SECONDS) / 60));
  if (!input.OTP_PROVIDER_API_KEY && source.OTP_PROVIDER === 'fast2sms') input.OTP_PROVIDER_API_KEY = source.FAST2SMS_API_KEY;
  input.SMS_OTP_API_URL ||= source.FAST2SMS_API_URL;
  // OTP_MODE=development: fixed DEV_OTP for allowlisted test guards, built on the demo OTP checks (never production).
  if (source.OTP_MODE === 'development') {
    input.DEMO_MODE = 'true';
    input.DEMO_OTP_ENABLED = 'true';
    input.DEMO_OTP ||= source.DEV_OTP;
    input.DEMO_OTP_ALLOWLIST ||= source.DEV_OTP_ALLOWED_MOBILES;
    input.OTP_PROVIDER ||= 'mock';
  }
  // Same variable names as the central backend, so one .env can configure every MyEgate API.
  if (!input.OTP_PROVIDER_API_KEY && source.OTP_PROVIDER === 'msg91') input.OTP_PROVIDER_API_KEY = source.MSG91_AUTH_KEY;
  input.OTP_PROVIDER_TEMPLATE_ID ||= source.MSG91_TEMPLATE_ID;
  // S3_* names are accepted for the storage settings too.
  input.STORAGE_BUCKET ||= source.AWS_S3_BUCKET || source.S3_BUCKET;
  input.AWS_REGION ||= source.S3_REGION;
  input.AWS_ACCESS_KEY_ID ||= source.S3_ACCESS_KEY_ID;
  input.AWS_SECRET_ACCESS_KEY ||= source.S3_SECRET_ACCESS_KEY;
  for (const key of Object.keys(input)) if (input[key] === '') delete input[key];
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ConfigurationError(result.error.issues.map(issue => ({
      name: String(issue.path[0] ?? 'environment'),
      reason: input[String(issue.path[0])] ? issue.message : 'missing',
    })));
  }
  const hosted = hostedEnvironment(source);
  if (hosted && (result.data.DEMO_OTP_ENABLED || result.data.OTP_MODE === 'development')) {
    // Fixed OTPs are for an isolated local machine only, never a public staging or production deployment.
    throw new ConfigurationError([{ name: 'OTP_MODE', reason: `Fixed OTPs are not allowed on a hosted or staging environment (${hosted})` }]);
  }
  if ((result.data.DEMO_OTP_ENABLED || result.data.OTP_MODE === 'development') && !loopbackHost(result.data.HOST) && !loopbackDatabase(result.data.MONGODB_URI)) {
    // A fixed code on a network-reachable server signs anyone on that network in as a real guard of a shared database (SEC-03).
    throw new ConfigurationError([{ name: 'OTP_MODE', reason: 'Fixed OTPs need HOST=127.0.0.1 or a local MongoDB. For phone testing over Wi-Fi use OTP_MODE=live with an SMS provider.' }]);
  }
  return result.data;
}

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|::1|\[::1\])$/i;
const loopbackHost = (host: string) => LOOPBACK.test(host.trim());
function loopbackDatabase(uri: string) {
  // mongodb://h1:p,h2:p/db — every host must be local; mongodb+srv is always a remote cluster.
  const match = /^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(uri.trim());
  return Boolean(match) && match![1]!.split(',').every(entry => LOOPBACK.test(entry.replace(/:\d+$/, '')));
}

/** Names the hosting platform or declared stage when this process is not a local development machine. */
export function hostedEnvironment(source: NodeJS.ProcessEnv) {
  const stage = (source.APP_ENV ?? source.DEPLOY_ENV ?? source.ENVIRONMENT ?? '').trim().toLowerCase();
  if (['staging', 'stage', 'production', 'prod', 'preview', 'uat'].includes(stage)) return 'APP_ENV=' + stage;
  const platforms: [string, string][] = [['VERCEL', 'Vercel'], ['RENDER', 'Render'], ['RAILWAY_ENVIRONMENT', 'Railway'], ['FLY_APP_NAME', 'Fly.io'],
    ['K_SERVICE', 'Cloud Run'], ['DYNO', 'Heroku'], ['WEBSITE_SITE_NAME', 'Azure App Service'], ['AWS_EXECUTION_ENV', 'AWS'], ['ECS_CONTAINER_METADATA_URI_V4', 'AWS ECS']];
  return platforms.find(([key]) => source[key])?.[1];
}

export const docsEnabled = (env: Env) => env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production';
