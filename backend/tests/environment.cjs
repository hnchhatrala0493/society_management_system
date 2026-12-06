const { loadConfig } = require('../dist/config.js');

function testConfig(overrides = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    MONGODB_URI: process.env.TEST_MONGODB_URI ?? 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27017/myegate_test',
    REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'r'.repeat(32),
    AUTH_HASH_SECRET: 'h'.repeat(32),
    OTP_HMAC_SECRET: 'o'.repeat(32),
    OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'https://myegate.example',
    ...overrides,
  });
}

module.exports = { testConfig };
