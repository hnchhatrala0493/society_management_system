/*
 * Reads the OpenAPI document each backend builds from its own route definitions (the same objects that serve requests)
 * and writes them to docs/api-documentation/build/. Nothing connects to a database: the apps are constructed with test
 * secrets and stubbed data services, and only GET /api/openapi.json is called.
 *
 *   node docs/api-documentation/tools/extract-specs.cjs
 *
 * Needs the compiled backends: `npm run build` in backend/, guard-app/backend/ and web/backend/.
 */
const { mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const request = require('supertest');

const root = path.resolve(__dirname, '..', '..', '..');
const out = path.join(__dirname, '..', 'build');
const from = (...parts) => require(path.join(root, ...parts));
const secrets = { JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'r'.repeat(40), AUTH_HASH_SECRET: 'h'.repeat(40), OTP_HMAC_SECRET: 'o'.repeat(40) };

/**
 * Every method + path registered on an Express 5 app, including routes added outside the documented route lists.
 * Mounted routers keep no path string in Express 5, so their prefix is supplied by the caller (`mounts`).
 */
function registeredRoutes(app, mounts = []) {
  const out = [];
  const walk = (stack, prefix, mountIndex) => {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const p of paths) for (const [method, on] of Object.entries(layer.route.methods)) if (on && method !== '_all') out.push(method.toUpperCase() + ' ' + prefix + p);
      } else if (layer.handle?.stack) {
        // One mounted router per entry of `mounts`, in registration order (e.g. the guard router at /api/v1/guard and /api/guard).
        const mount = mounts[mountIndex.value++] ?? '<mounted>';
        walk(layer.handle.stack, prefix + mount, { value: 0 });
      }
    }
  };
  walk((app.router ?? app._router).stack, '', { value: 0 });
  return [...new Set(out)].sort();
}

async function residentSpec() {
  const pino = from('backend', 'node_modules', 'pino');
  const Redis = from('backend', 'node_modules', 'ioredis');
  const { loadConfig } = from('backend', 'dist', 'config.js');
  const { createApp } = from('backend', 'dist', 'app.js');
  const config = loadConfig({ NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:1/unused', REDIS_URL: 'redis://127.0.0.1:1', OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'https://myegate.example', ...secrets });
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0 });
  const app = createApp(config, redis, { send: async () => undefined }, async () => false, pino({ level: 'silent' }), async () => { throw new Error('no database'); });
  const spec = (await request(app).get('/api/openapi.json').expect(200)).body;
  spec['x-registered-routes'] = registeredRoutes(app);
  redis.disconnect();
  return spec;
}

async function guardSpec() {
  Object.assign(process.env, { NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:1/unused', OTP_PROVIDER: 'mock', STORAGE_PROVIDER: 'none',
    REALTIME_PROVIDER: 'none', JOBS_ENABLED: '0', REDIS_URL: '', ...secrets });
  const { loadEnv } = from('guard-app', 'backend', 'dist', 'config', 'env.js');
  const { createServices } = from('guard-app', 'backend', 'dist', 'services', 'index.js');
  const { createLogger } = from('guard-app', 'backend', 'dist', 'config', 'logger.js');
  const { createApp } = from('guard-app', 'backend', 'dist', 'app.js');
  const env = loadEnv(process.env);
  const app = createApp(env, createServices(env, {}), { connect: async () => undefined, ready: async () => false }, createLogger('silent'));
  return { ...app.openapi, 'x-registered-routes': registeredRoutes(app, ['/api/v1/guard', '/api/guard']) };
}

async function adminSpec() {
  const pino = from('web', 'backend', 'node_modules', 'pino');
  const { loadPortalConfig } = from('web', 'backend', 'dist', 'web', 'backend', 'src', 'config');
  const { createApp } = from('web', 'backend', 'dist', 'web', 'backend', 'src', 'app');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:1/unused', REDIS_URL: 'redis://127.0.0.1:1', OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173', ...secrets });
  const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => undefined }, pino({ level: 'silent' }));
  const spec = (await request(app).get('/api/openapi.json').expect(200)).body;
  spec['x-registered-routes'] = registeredRoutes(app);
  return spec;
}

(async () => {
  mkdirSync(out, { recursive: true });
  for (const [name, load] of [['resident-api', residentSpec], ['guard-api', guardSpec], ['admin-api', adminSpec]]) {
    const spec = await load();
    const operations = Object.values(spec.paths).reduce((sum, methods) => sum + Object.keys(methods).filter(m => /^(get|post|put|patch|delete)$/.test(m)).length, 0);
    writeFileSync(path.join(out, name + '.openapi.json'), JSON.stringify(spec, null, 1));
    console.log(name, Object.keys(spec.paths).length, 'paths', operations, 'operations', spec['x-registered-routes'].length, 'registered routes');
  }
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
