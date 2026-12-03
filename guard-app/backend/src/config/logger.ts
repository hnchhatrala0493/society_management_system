import pino from 'pino';

/**
 * Structured logger. Sensitive fields are redacted so that OTPs, tokens,
 * mobile numbers and authorization headers never reach application logs.
 */
export function createLogger(level = process.env.LOG_LEVEL ?? 'info') {
  return pino({
    level: process.env.NODE_ENV === 'test' ? 'silent' : level,
    base: { service: 'myegate-guard-api' },
    redact: {
      paths: [
        'req.headers.authorization', 'headers.authorization', '*.authorization',
        '*.otp', '*.code', '*.token', '*.accessToken', '*.refreshToken', '*.password',
        '*.mobileNumber', '*.mobile', '*.passToken', 'body', '*.body',
      ],
      censor: '[REDACTED]',
    },
  });
}

export type Logger = ReturnType<typeof createLogger>;
export const logger = createLogger();
