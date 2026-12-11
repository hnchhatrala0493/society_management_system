/**
 * Keeps docs/MyEgate.admin.postman_collection.json in step with the Admin API's OpenAPI document (npm run docs:postman,
 * after npm run build). Operations missing from the collection are appended; requests for operations that no longer
 * exist are removed; every existing request (with its saved body and variables) is left as it is.
 * Path parameters of new requests use Postman variables of the same name, e.g. /admin/security/guards/{{id}}.
 */
const fs = require('node:fs');
const path = require('node:path');
const pino = require('pino');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');

const file = path.join(__dirname, '..', 'docs', 'MyEgate.admin.postman_collection.json');
// Configuration for building the document only: nothing connects to these addresses.
const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/docs', REDIS_URL: 'redis://localhost',
  JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32), OTP_HMAC_SECRET: 'd'.repeat(32),
  OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, pino({ level: 'silent' }));

/** Same normalisation as tests/foundation.test.cjs: Postman variables back to OpenAPI parameters. */
const key = item => item.request.method + ' /' + item.request.url.path.join('/')
  .replace(/\{\{(?:targetSessionId|notificationId|setupSocietyId|membershipId|demoRequestId|flatId|credentialUserId|locationRecordId|locationImportId|societyServiceId|noticeId|vehicleId|vehicleTagId|parkingSlotId|parkingViolationId|evStationId|evBookingId|helperId)\}\}/, '{id}')
  .replace('{{setupRecordId}}', '{recordId}').replace('{{setupResource}}', '{resource}').replace('{{administratorUserId}}', '{userId}')
  .replace(/\{\{(\w+)\}\}/g, '{$1}');

const server = app.listen(0, '127.0.0.1', async () => {
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/openapi.json`);
    const spec = await response.json();
    const operations = new Map(Object.entries(spec.paths).flatMap(([route, methods]) =>
      Object.entries(methods).map(([method, operation]) => [method.toUpperCase() + ' ' + route, operation])));
    const collection = JSON.parse(fs.readFileSync(file, 'utf8'));
    const before = collection.item.length;
    collection.item = collection.item.filter(item => operations.has(key(item)));
    const removed = before - collection.item.length;
    const present = new Set(collection.item.map(key));
    let added = 0;
    for (const [operationKey, operation] of operations) {
      if (present.has(operationKey)) continue;
      const [method, route] = operationKey.split(' ');
      const segments = route.split('/').filter(Boolean).map(segment => segment.replace(/^\{(\w+)\}$/, '{{$1}}'));
      const body = operation.requestBody?.content?.['application/json'];
      collection.item.push({ name: operationKey + (operation.summary ? ' — ' + operation.summary : ''), request: {
        method, header: [...(body ? [{ key: 'Content-Type', value: 'application/json' }] : []),
          ...(method === 'GET' ? [] : [{ key: 'Origin', value: '{{origin}}' }, { key: 'X-MyEgate-Portal', value: '1' }])],
        ...(body && { body: { mode: 'raw', raw: '{}', options: { raw: { language: 'json' } } } }),
        url: { raw: '{{baseUrl}}/' + segments.join('/'), host: ['{{baseUrl}}'], path: segments } } });
      added++;
    }
    fs.writeFileSync(file, JSON.stringify(collection, null, 2) + '\n');
    console.log(`Postman collection: ${added} added, ${removed} removed, ${collection.item.length} requests`);
  } finally {
    server.close();
  }
});
