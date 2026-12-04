const request = require('supertest');
const pino = require('pino');
const { createApp } = require('../dist/app.js');
const { describeRedisTarget, describeMongoTarget, diagnoseRedisError, diagnoseMongoError, sanitizeErrorMessage } = require('../dist/dependency-diagnostics.js');
const { testConfig } = require('./environment.cjs');

test('Redis and MongoDB targets are described without credentials', () => {
  const secret = 'S3cr3t-Value';
  const redis = describeRedisTarget(`rediss://default:${secret}@cache.example.com:6380/2`);
  expect(redis).toEqual({ scheme: 'rediss', host: 'cache.example.com', port: 6380, database: 2, tls: true, authentication: true });
  expect(describeRedisTarget('redis://127.0.0.1:6379')).toMatchObject({ host: '127.0.0.1', port: 6379, tls: false, authentication: false });
  const mongo = describeMongoTarget(`mongodb+srv://user:${secret}@cluster.example.net/app?retryWrites=true`);
  expect(mongo).toEqual({ scheme: 'mongodb+srv', hosts: ['cluster.example.net'], authentication: true });
  expect(JSON.stringify([redis, mongo])).not.toContain(secret);
});

test('Redis connection errors are classified with an actionable hint', () => {
  const error = (code, message = '') => Object.assign(new Error(message), { code });
  expect(diagnoseRedisError(error('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:6379'))).toMatchObject({ code: 'ECONNREFUSED', reason: 'refused' });
  expect(diagnoseRedisError(error('ENOTFOUND'))).toMatchObject({ reason: 'dns' });
  expect(diagnoseRedisError(error('ETIMEDOUT'))).toMatchObject({ reason: 'timeout' });
  expect(diagnoseRedisError(new Error('WRONGPASS invalid username-password pair'))).toMatchObject({ reason: 'authentication' });
  expect(diagnoseRedisError(error('ECONNRESET'))).toMatchObject({ reason: 'reset' });
  expect(diagnoseRedisError(new Error('something else'))).toMatchObject({ reason: 'unknown' });
});

test('GET /health and GET /ready expose liveness and dependency readiness', async () => {
  let dependenciesUp = true;
  const app = createApp(testConfig(), { eval: async () => 1 }, { mode: 'local', send: async () => {} }, async () => dependenciesUp, pino({ level: 'silent' }));
  await request(app).get('/health').expect('Cache-Control', 'no-store').expect(200);
  const ready = await request(app).get('/ready').expect('Cache-Control', 'no-store').expect(200);
  expect(ready.body.data).toEqual({ status: 'ready', dependencies: { mongodb: 'ok', redis: 'ok' } });
  dependenciesUp = false;
  const notReady = await request(app).get('/ready').expect(503);
  expect(notReady.body.error.code).toBe('NOT_READY');
});

test('MongoDB connection errors report name, code and a sanitized message', () => {
  const secret = 'Pa55word';
  expect(sanitizeErrorMessage(`failed for mongodb+srv://admin:${secret}@cluster.example.net/db and admin:${secret}@host`))
    .toBe('failed for <connection-string> and <credentials>@host');
  const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:27017'), { name: 'MongooseServerSelectionError' });
  expect(diagnoseMongoError(refused)).toMatchObject({ errorName: 'MongooseServerSelectionError', reason: 'refused' });
  const auth = Object.assign(new Error('bad auth : authentication failed'), { name: 'MongoServerError', code: 8000, codeName: 'AtlasError' });
  expect(diagnoseMongoError(auth)).toMatchObject({ code: 8000, codeName: 'AtlasError', reason: 'authentication' });
  const dns = new Error('querySrv ENOTFOUND _mongodb._tcp.cluster.example.net');
  expect(diagnoseMongoError(new Error('Server selection timed out', { cause: dns }))).toMatchObject({ reason: 'dns' });
  const leaked = diagnoseMongoError(new Error(`connect failed mongodb://u:${secret}@h/db`));
  expect(JSON.stringify(leaked)).not.toContain(secret);
});
