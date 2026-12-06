Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: process.env.GUARD_TEST_MONGO_URI ?? 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:1/never-used',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef012',
  AUTH_HASH_SECRET: 'test-hash-secret-0123456789abcdef012345',
  OTP_HMAC_SECRET: 'test-otp-secret-0123456789abcdef0123456',
  OTP_PROVIDER: 'mock',
  STORAGE_PROVIDER: 'none',
  REALTIME_PROVIDER: 'none',
  JOBS_ENABLED: '0',
  REDIS_URL: '',
});
