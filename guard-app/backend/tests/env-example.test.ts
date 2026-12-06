import { readFileSync } from 'node:fs';
import path from 'node:path';
import { envSchemaKeys, loadEnv } from '../src/config/env';

/** Keeps .env.example in step with the validated schema. */
describe('.env.example', () => {
  const entries = Object.fromEntries(readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8').split(/\r?\n/)
    .filter(line => /^[A-Z_][A-Z0-9_]*=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));

  test('documents every validated setting', () => {
    expect(envSchemaKeys.filter(key => !(key in entries))).toEqual([]);
  });

  test('is valid once the required secrets are filled in', () => {
    const filled = { ...entries, MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27017/myegate', JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32),
      AUTH_HASH_SECRET: 'c'.repeat(32), OTP_HMAC_SECRET: 'd'.repeat(32) };
    const env = loadEnv(filled);
    expect(env.DEMO_OTP_ENABLED).toBe(false);
    expect(env.MAINTENANCE_MODE).toBe(false);
  });
});
