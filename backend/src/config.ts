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
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//),
  REDIS_URL: z.string().regex(/^rediss?:\/\//),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  AUTH_HASH_SECRET: z.string().min(32),
  OTP_HMAC_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: duration('15m', 30, 900),
  JWT_REFRESH_EXPIRES_IN: duration('30d', 900, 2592000),
  CORS_ORIGINS: z.string().default('').transform(value => value.split(',').map(x => x.trim()).filter(Boolean))
    .pipe(z.array(z.url({ protocol: /^https?$/ }).refine(value => new URL(value).origin === value))),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  OTP_PROVIDER: z.enum(['mock', 'msg91', 'twilio-verify']),
  OTP_LENGTH: z.coerce.number().pipe(z.literal(6)).default(6),
  OTP_EXPIRY_SECONDS: z.coerce.number().int().min(60).max(300).default(300),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(60).max(300).default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(5),
  OTP_SMS_HOURLY_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  OTP_SMS_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_TEMPLATE_ID: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_VERIFY_SERVICE_SID: z.string().optional(),
}).superRefine((value, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (new Set([value.JWT_ACCESS_SECRET, value.JWT_REFRESH_SECRET, value.AUTH_HASH_SECRET, value.OTP_HMAC_SECRET]).size !== 4) {
    issue('OTP_HMAC_SECRET', 'Use independent secrets');
  }
  if (value.OTP_PROVIDER === 'msg91' && !(value.MSG91_AUTH_KEY && value.MSG91_TEMPLATE_ID)) issue('MSG91_AUTH_KEY', 'Configure MSG91 credentials and template');
  if (value.OTP_PROVIDER === 'twilio-verify' && !(/^AC[\da-f]{32}$/i.test(value.TWILIO_ACCOUNT_SID ?? '') &&
      /^VA[\da-f]{32}$/i.test(value.TWILIO_VERIFY_SERVICE_SID ?? '') && value.TWILIO_AUTH_TOKEN)) {
    issue('TWILIO_ACCOUNT_SID', 'Configure Twilio Verify credentials and service');
  }
  if (value.OTP_PROVIDER === 'mock' && (value.NODE_ENV === 'production' ||
      (value.NODE_ENV === 'development' && value.HOST !== '127.0.0.1' && value.HOST !== '::1'))) {
    issue('OTP_PROVIDER', 'Mock provider requires local development or tests');
  }
  if (value.NODE_ENV === 'production' && value.CORS_ORIGINS.some(origin => !origin.startsWith('https://'))) {
    issue('CORS_ORIGINS', 'Production origins must use HTTPS');
  }
});
export type Config = z.infer<typeof schema>;
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env.VERCEL === '1' ? {
    ...env,
    NODE_ENV: 'production',
    TRUST_PROXY_HOPS: env.TRUST_PROXY_HOPS ?? '1',
  } : env);
  if (!result.success) {
    throw new Error('Invalid environment settings: ' + [...new Set(result.error.issues.map(issue => issue.path.join('.')))].join(', '));
  }
  return result.data;
}
