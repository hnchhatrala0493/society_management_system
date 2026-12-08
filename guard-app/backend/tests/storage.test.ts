import { loadEnv } from '../src/config/env';

/** Storage settings. tests/e2e/storage.spec.cjs exercises the provider itself. */
const base = { NODE_ENV: 'production', MONGODB_URI: 'mongodb://127.0.0.1:27017/x', JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32),
  OTP_HMAC_SECRET: 'd'.repeat(32), AUTH_SMS_OTP_ENABLED: 'false', STORAGE_PROVIDER: 's3', S3_BUCKET: 'photos', S3_REGION: 'auto', S3_ENDPOINT: 'https://storage.example.com',
  S3_ACCESS_KEY_ID: 'key', S3_SECRET_ACCESS_KEY: 'secret' };

test('S3_* names configure an S3-compatible provider', () => {
  expect(loadEnv(base)).toMatchObject({ STORAGE_BUCKET: 'photos', AWS_REGION: 'auto', AWS_ACCESS_KEY_ID: 'key', S3_FORCE_PATH_STYLE: false });
});

test.each([{ S3_ENDPOINT: 'http://storage.example.com' }, { S3_ENDPOINT: 'storage.example.com' }, { S3_ENDPOINT: 'https://user:pw@storage.example.com' },
  { S3_SECRET_ACCESS_KEY: '' }, { S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '' }, { S3_BUCKET: '' }])('unsafe or incomplete settings are refused: %j', bad => {
  expect(() => loadEnv({ ...base, ...bad })).toThrow('Invalid environment settings');
});

test('AWS may use the host role instead of keys, and storage stays optional', () => {
  expect(loadEnv({ ...base, S3_ENDPOINT: '', S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '' }).STORAGE_PROVIDER).toBe('s3');
  expect(loadEnv({ ...base, STORAGE_PROVIDER: '', S3_ENDPOINT: '' }).STORAGE_PROVIDER).toBe('none');
});
