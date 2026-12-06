/**
 * Regenerates docs/postman/MyEgate.postman_collection.json from the live OpenAPI document.
 * Hand-written items (with their token-capturing scripts) are kept; operations they do not cover are appended.
 * Usage: npm run build && npm run docs:postman
 */
const fs = require('node:fs');
const path = require('node:path');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/app.js');
const { testConfig } = require('../tests/environment.cjs');

const target = path.join(__dirname, '..', 'docs', 'postman', 'MyEgate.postman_collection.json');
const key = (method, segments) => method + ' /' + segments.join('/')
  .replace(/\{\{(?:targetSessionId|flatId)\}\}/, '{id}').replace(/:(\w+)/g, '{$1}');

function sample(schema, name = 'value') {
  if (!schema || typeof schema !== 'object') return null;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.anyOf || schema.oneOf) return sample((schema.anyOf ?? schema.oneOf).find(item => item.type !== 'null'), name);
  switch (schema.type) {
    case 'object': return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([field, value]) => [field, sample(value, field)]));
    case 'array': return [sample(schema.items, name)];
    case 'boolean': return true;
    case 'integer': case 'number': return schema.minimum ?? 1;
    case 'string':
      if (schema.pattern === '^[a-f0-9]{24}$') return '{{' + name + '}}';
      if (schema.format === 'email') return 'resident@example.com';
      if (schema.format === 'date-time') return new Date(Date.UTC(2026, 11, 31, 10)).toISOString();
      return name === 'fullName' ? 'Demo Resident' : name === 'reason' ? 'Reason for the record' : 'text';
    default: return null;
  }
}

async function main() {
  const config = testConfig();
  const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, async () => true, pino({ level: 'silent' }));
  const spec = (await request(app).get('/api/openapi.json').expect(200)).body;
  const collection = JSON.parse(fs.readFileSync(target, 'utf8'));
  const operations = new Set(Object.entries(spec.paths).flatMap(([route, methods]) => Object.keys(methods).map(method => method.toUpperCase() + ' ' + route)));
  // Drop items for operations that no longer exist, keep the rest untouched.
  collection.item = collection.item.filter(item => operations.has(key(item.request.method, item.request.url.path)));
  const covered = new Set(collection.item.map(item => key(item.request.method, item.request.url.path)));
  for (const [route, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const verb = method.toUpperCase();
      if (covered.has(verb + ' ' + route)) continue;
      const segments = route.slice(1).split('/').map(segment => segment.replace(/^\{(\w+)\}$/, ':$1'));
      const query = (operation.parameters ?? []).filter(parameter => parameter.in === 'query')
        .map(parameter => ({ key: parameter.name, value: String(sample(parameter.schema, parameter.name) ?? ''), disabled: !parameter.required }));
      const variable = (operation.parameters ?? []).filter(parameter => parameter.in === 'path')
        .map(parameter => ({ key: parameter.name, value: '' }));
      const json = operation.requestBody?.content?.['application/json'];
      const binary = operation.requestBody && !json ? Object.keys(operation.requestBody.content)[0] : undefined;
      collection.item.push({
        name: verb + ' ' + route.slice(1),
        request: {
          method: verb,
          description: [operation.summary, operation.description].filter(Boolean).join('\n\n'),
          ...(operation.security?.length ? {} : { auth: { type: 'noauth' } }),
          header: json || binary ? [{ key: 'Content-Type', value: json ? 'application/json' : binary }] : [],
          ...(json && { body: { mode: 'raw', raw: JSON.stringify(json.example ?? sample(json.schema), null, 2) } }),
          ...(binary && { body: { mode: 'file', file: {} } }),
          url: { raw: '{{baseUrl}}/' + segments.join('/') + (query.length ? '?' + query.map(item => item.key + '=' + item.value).join('&') : ''),
            host: ['{{baseUrl}}'], path: segments, ...(query.length && { query }), ...(variable.length && { variable }) },
        },
      });
    }
  }
  // Every secured operation sends the saved access token; public ones send none. Repairs items that predate this rule.
  const bearer = { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] };
  const secured = new Map(Object.entries(spec.paths).flatMap(([route, methods]) =>
    Object.entries(methods).map(([method, operation]) => [method.toUpperCase() + ' ' + route, Boolean(operation.security?.length)])));
  for (const item of collection.item) {
    const isSecured = secured.get(key(item.request.method, item.request.url.path));
    if (isSecured && item.request.auth?.type !== 'bearer') item.request.auth = bearer;
    if (isSecured === false) item.request.auth = { type: 'noauth' };
  }
  // Requests that return credentials store them for the next request. Token values stay in the Postman environment.
  const capture = {
    'POST /resident/auth/login': ['accessToken', 'refreshToken', 'sessionId'],
    'POST /resident/auth/refresh': ['accessToken', 'refreshToken', 'sessionId'],
    'POST /resident/auth/forgot-password': ['challengeId'],
    'POST /resident/auth/forgot-password/verify-otp': ['resetToken'],
  };
  for (const item of collection.item) {
    const fields = capture[key(item.request.method, item.request.url.path)];
    if (!fields || item.event?.some(event => event.listen === 'test')) continue;
    item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: [
      'if (pm.response.code === 200) {',
      '  const data = pm.response.json().data;',
      ...fields.map(field => `  if (data.${field}) pm.environment.set('${field}', data.${field});`),
      '}',
    ] } }];
  }
  collection.info.name = 'MyEgate Resident API';
  fs.writeFileSync(target, JSON.stringify(collection, null, 2) + '\n');
  console.log('Postman collection: ' + collection.item.length + ' requests');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
