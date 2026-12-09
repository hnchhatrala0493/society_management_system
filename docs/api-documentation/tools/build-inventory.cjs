/*
 * Joins the OpenAPI documents, the client trace and the test trace into one inventory.
 *
 *   node docs/api-documentation/tools/build-inventory.cjs [test-results-dir]
 *
 * Inputs (build/): resident-api, guard-api and admin-api .openapi.json (extract-specs.cjs), client-calls.json
 * (scan-clients.cjs), test-calls.json (scan-tests.cjs), and the JUnit XML / Jest JSON results of one test run, read from
 * the given directory and summarised into build/test-results.json (only names and outcomes are kept).
 * Output: docs/api-documentation/api-inventory.json.
 *
 * Statuses are kept in two independent dimensions, as required by the audit:
 *   integration  NOT IMPLEMENTED (a client calls it, no backend has it) | NOT INTEGRATED | APP INTEGRATED | UI AVAILABLE
 *   runtime      WORKING VERIFIED | PARTIALLY WORKING | NOT VERIFIED
 */
const { readFileSync, writeFileSync, existsSync, readdirSync, statSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', '..');
const docs = path.join(root, 'docs', 'api-documentation');
const build = path.join(docs, 'build');
const read = file => JSON.parse(readFileSync(path.join(build, file), 'utf8'));
const relPath = file => path.relative(root, file).replaceAll('\\', '/');
const VERBS = ['get', 'post', 'put', 'patch', 'delete'];

// ---------------------------------------------------------------- backends
const backends = {
  resident: { name: 'Resident Backend', short: 'Resident API', base: '/api/v1', src: 'backend/src', port: 5000,
    note: 'Central API used by the Resident App (also hosts society, guard-legacy and onboarding routes).' },
  guard: { name: 'Guard Backend', short: 'Guard API', base: '/api/v1/guard', alias: '/api/guard', src: 'guard-app/backend/src',
    note: 'Guard App API. Every route is served at /api/v1/guard and, for older app builds, at /api/guard.' },
  admin: { name: 'Admin Backend', short: 'Admin API', base: '/api/v1', src: 'web/backend/src', port: 5001,
    note: 'Admin Web and Super Admin portal API; also serves the landing page (demo requests, public config).' },
};
const clientsOf = { resident: ['resident'], guard: ['guard'], admin: ['admin', 'landing'] };
const appNames = { resident: 'Resident App', guard: 'Guard App', admin: 'Admin Web', superAdmin: 'Super Admin', landing: 'Landing Page' };

// ---------------------------------------------------------------- route definitions in source (backend file:line)
function walk(dir, test) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) { if (!['node_modules', 'dist'].includes(name)) out.push(...walk(full, test)); }
    else if (test(name)) out.push(full);
  }
  return out;
}
function routeDefinitions(src) {
  const defs = [], texts = [];
  for (const file of walk(path.join(root, src), n => /\.ts$/.test(n) && !/\.d\.ts$/.test(n))) {
    const text = readFileSync(file, 'utf8');
    texts.push({ file: relPath(file), text });
    const lineOf = index => text.slice(0, index).split('\n').length;
    // String constants of the file (`const base = '/resident/family-members'`), to evaluate `base + '/:id'` and `${base}/x`.
    const consts = new Map();
    for (const m of text.matchAll(/\bconst\s+(\w+)\s*=\s*'([^'\n]*)'\s*;/g)) consts.set(m[1], m[2]);
    const value = expr => {
      expr = expr.trim();
      if (/^`[^`]*`$/.test(expr)) return expr.slice(1, -1).replace(/\$\{(\w+)\}/g, (_, n) => consts.get(n) ?? '{x}');
      return expr.split('+').map(part => {
        part = part.trim();
        if (/^'[^']*'$/.test(part)) return part.slice(1, -1);
        return consts.get(part);
      }).reduce((a, b) => a === undefined || b === undefined ? undefined : a + b, '');
    };
    const EXPR = "((?:'[^'\\n]*'|`[^`\\n]*`|\\w+)(?:\\s*\\+\\s*(?:'[^'\\n]*'|\\w+))*)";
    const patterns = [
      new RegExp("method:\\s*'(get|post|put|patch|delete)'(?:\\s+as\\s+const)?\\s*,(?:[^{}]{0,240}?,)?\\s*path:\\s*" + EXPR, 'g'),
      new RegExp("\\b(?:router|app|r)\\.(get|post|put|patch|delete)\\(\\s*" + EXPR, 'g'),
      new RegExp("\\b(?:admin|route)\\(\\s*'(get|post|put|patch|delete)'\\s*,\\s*" + EXPR, 'g'),
    ];
    for (const re of patterns) {
      for (const m of text.matchAll(re)) {
        const p = value(m[2]);
        if (p && p.startsWith('/')) defs.push({ method: m[1].toUpperCase(), path: p.replace(/:(\w+)/g, '{$1}'), at: relPath(file) + ':' + lineOf(m.index) });
      }
    }
  }
  defs.texts = texts;
  return defs;
}
function sourceOf(defs, method, p) {
  const exact = defs.filter(d => d.method === method && d.path === p);
  if (exact.length) return exact[0].at;
  const suffix = defs.filter(d => d.method === method && d.path.length > 1 && p.endsWith(d.path)).sort((a, b) => b.path.length - a.path.length);
  if (suffix.length) return suffix[0].at;
  // Routes generated in a loop or from a table: the file that holds the base path and the final literal segment.
  const literals = p.split('/').filter(s => s && !s.startsWith('{'));
  if (!literals.length) return undefined;
  const head = '/' + literals.slice(0, 2).join('/'), last = literals[literals.length - 1];
  const hit = defs.texts.find(t => t.text.includes("'" + head) && t.text.includes(last)) ?? defs.texts.find(t => t.text.includes("'/" + literals[0]) && t.text.includes("'" + last + "'"));
  if (!hit) return undefined;
  const index = hit.text.indexOf("'" + head) >= 0 ? hit.text.indexOf("'" + head) : hit.text.indexOf("'/" + literals[0]);
  return hit.file + ':' + hit.text.slice(0, index).split('\n').length + ' (base path)';
}

// ---------------------------------------------------------------- schema helpers
function deref(schema, spec, seen = 0) {
  if (!schema || seen > 8) return schema;
  if (schema.$ref) return deref(schema.$ref.split('/').slice(1).reduce((o, k) => o?.[k], spec), spec, seen + 1);
  return schema;
}
const SECRET = /pass(word)?|token|secret|mpin|otp|^code$|credential|signature|apiKey/i;
const OBJECT_ID = '64a1b2c3d4e5f60718293a4b';
function typeOf(s) {
  if (!s) return 'any';
  if (s.const !== undefined) return 'const ' + JSON.stringify(s.const);
  if (s.enum) return 'enum';
  if (s.anyOf || s.oneOf) return (s.anyOf ?? s.oneOf).map(x => typeOf(x)).filter((v, i, a) => a.indexOf(v) === i).join(' | ');
  if (Array.isArray(s.type)) return s.type.join(' | ');
  if (s.type === 'array') return (typeOf(s.items) || 'any') + '[]';
  return s.type ?? (s.properties ? 'object' : 'any');
}
function constraints(s) {
  if (!s) return '';
  const out = [];
  if (s.enum) out.push('one of ' + s.enum.slice(0, 12).map(v => JSON.stringify(v)).join(', ') + (s.enum.length > 12 ? ', …' : ''));
  if (s.format) out.push('format ' + s.format);
  if (s.minLength !== undefined) out.push('min length ' + s.minLength);
  if (s.maxLength !== undefined) out.push('max length ' + s.maxLength);
  if (s.minimum !== undefined) out.push('≥ ' + s.minimum);
  if (s.exclusiveMinimum !== undefined) out.push('> ' + s.exclusiveMinimum);
  if (s.maximum !== undefined) out.push('≤ ' + s.maximum);
  if (s.minItems !== undefined) out.push('min items ' + s.minItems);
  if (s.maxItems !== undefined) out.push('max items ' + s.maxItems);
  if (s.pattern && s.format !== 'uuid') out.push('pattern ' + (/^\^\[[0-9a-fA-F-]+\]\{24\}\$$/.test(s.pattern) ? 'ObjectId (24 hex)' : s.pattern.length > 60 ? s.pattern.slice(0, 57) + '…' : s.pattern));
  if (s.default !== undefined) out.push('default ' + JSON.stringify(s.default));
  if (s.anyOf || s.oneOf) for (const x of s.anyOf ?? s.oneOf) { const c = constraints(x); if (c) out.push(c); }
  return out.join('; ');
}
/** Flattens an object schema into field rows (name, type, required, rules), nested objects as a.b, arrays as a[]. */
function fieldRows(schema, spec, prefix = '', depth = 0, rows = []) {
  const s = deref(schema, spec);
  if (!s || depth > 3 || rows.length > 60) return rows;
  const variants = s.anyOf ?? s.oneOf;
  if (variants && !s.properties) { const obj = variants.map(v => deref(v, spec)).find(v => v?.properties); if (obj) return fieldRows(obj, spec, prefix, depth, rows); }
  if (!s.properties) return rows;
  const required = new Set(s.required ?? []);
  for (const [name, raw] of Object.entries(s.properties)) {
    const f = deref(raw, spec);
    const full = prefix + name;
    rows.push({ name: full, type: typeOf(f), required: required.has(name), rules: constraints(f) });
    const obj = f?.type === 'object' || f?.properties ? f : f?.type === 'array' ? deref(f.items, spec) : undefined;
    if (obj?.properties) fieldRows(obj, spec, full + (f.type === 'array' ? '[].' : '.'), depth + 1, rows);
  }
  return rows;
}
function sampleString(name, s) {
  if (SECRET.test(name)) return '<redacted>';
  if (s.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (s.format === 'date-time') return '2026-12-09T10:00:00.000Z';
  if (s.format === 'date') return '2026-12-09';
  if (s.format === 'email' || /email/i.test(name)) return 'user@example.com';
  if (s.format === 'uri' || /url$/i.test(name)) return 'https://example.com/resource';
  if (s.pattern && /\{24\}/.test(s.pattern)) return OBJECT_ID;
  if (/countryCode/i.test(name)) return '+91';
  if (/mobile|phone/i.test(name)) return '9876543210';
  if (/^(id|.*Id)$/.test(name)) return OBJECT_ID;
  if (/date/i.test(name)) return '2026-12-09';
  if (/time$/i.test(name)) return '10:00';
  if (/name$/i.test(name)) return 'Example ' + name.replace(/Name$/, '').replace(/^./, c => c.toUpperCase()).trim() || 'Example';
  if (/vehicleNumber|registration/i.test(name)) return 'GJ01AB1234';
  if (s.minLength && s.minLength > 6) return 'x'.repeat(s.minLength);
  return 'string';
}
function sample(schema, spec, name = '', depth = 0, budget = { n: 0 }) {
  const s = deref(schema, spec);
  if (!s || budget.n++ > 80) return null;
  if (s.example !== undefined) return SECRET.test(name) ? '<redacted>' : s.example;
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  if (s.default !== undefined && typeof s.default !== 'object') return s.default;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) { const v = variants.map(x => deref(x, spec)).find(x => x && x.type !== 'null') ?? variants[0]; return sample(v, spec, name, depth, budget); }
  const type = Array.isArray(s.type) ? s.type.find(t => t !== 'null') : s.type ?? (s.properties ? 'object' : undefined);
  if (type === 'object') {
    if (depth > 3) return {};
    const out = {};
    const entries = Object.entries(s.properties ?? {});
    for (const [key, value] of entries.slice(0, depth ? 10 : 16)) out[key] = sample(value, spec, key, depth + 1, budget);
    if (entries.length > (depth ? 10 : 16)) out['…'] = (entries.length - (depth ? 10 : 16)) + ' more fields';
    return out;
  }
  if (type === 'array') return depth > 3 ? [] : [sample(s.items, spec, name, depth + 1, budget)];
  if (type === 'string') return sampleString(name, s);
  if (type === 'integer' || type === 'number') return s.minimum ?? (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : 1);
  if (type === 'boolean') return true;
  return null;
}
function scrub(value, name = '') {
  if (Array.isArray(value)) return value.map(v => scrub(v, name));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, k)]));
  if (typeof value === 'string' && SECRET.test(name)) return '<redacted>';
  if (typeof value === 'string' && /^\+?\d{10,13}$/.test(value.replace(/[ -]/g, ''))) return '9876543210';
  return value;
}

// ---------------------------------------------------------------- auth and roles
function authOf(op, backend, registered) {
  if (registered) return registered.auth;
  const schemes = (op.security ?? []).flatMap(s => Object.keys(s));
  // Health probes and the public demo form declare no security at all.
  if (!schemes.length) return op.security || /^Public/.test(op.description ?? '') || !Object.keys(op).length || !op.description ? 'Public' : 'Not declared';
  return schemes.map(s => ({ bearerAuth: 'Bearer access token', portalCookie: 'Portal session cookie (myegate-admin)', internalToken: 'Service token (INTERNAL_SERVICE_TOKEN)' })[s] ?? s)
    .filter((v, i, a) => a.indexOf(v) === i).join(' or ');
}
function rolesOf(op, backend, registered) {
  if (registered) return registered.roles;
  const text = (op.description ?? '').replace(/\s+/g, ' ');
  const roles = text.match(/Roles?: ([^.]+(?:\.[^ ][^.]*)*)(?:\.|$)/)?.[1];
  if (roles) return roles.trim();
  const requires = text.match(/Requires ([^.]+)(?:\.|$)/)?.[1];
  if (requires) {
    const value = requires.replace(/^a live account session \(Bearer access token\)$/, 'Any signed-in account').trim();
    // "Requires dashboard:read" is a society permission of the signed-in portal user.
    return /^[a-zA-Z]+:[a-z]+$/.test(value) ? 'Society user with permission ' + value : value.replace(/^./, c => c.toUpperCase());
  }
  const schemes = (op.security ?? []).flatMap(s => Object.keys(s));
  if (!schemes.length) return 'Anyone (public)';
  if (schemes.includes('internalToken')) return 'Other MyEgate services only (server to server)';
  if (schemes.includes('portalCookie')) return 'Signed-in portal user (own session)';
  if (/\(Super Admin\)/.test((op.tags ?? []).join())) return 'Super Admin (platform)';
  return 'Any signed-in account';
}
/** Auth for routes registered outside the OpenAPI route lists, read from web/backend/src/settings-routes.ts and society-role-routes.ts. */
function registeredMeta(p, method) {
  const write = method !== 'GET' ? ' Writes also need an allowed Origin, X-MyEgate-Portal: 1 and Content-Type: application/json.' : '';
  if (p.startsWith('/public/')) return { auth: 'Public', roles: 'Anyone (public)', file: 'web/backend/src/settings-routes.ts' };
  if (p.startsWith('/platform-settings') || p.startsWith('/feature-flags')) {
    const permission = p.includes('history') ? 'platform_settings.audit.view' : /rollback|reset-category/.test(p) ? 'platform_settings.rollback'
      : p.startsWith('/feature-flags') && method === 'PATCH' ? 'platform_settings.feature_flags.manage' : p.includes('branding') ? 'platform_settings.branding.manage'
      : method === 'GET' ? 'platform_settings.view' : 'platform_settings.update';
    return { auth: 'Portal session cookie or Bearer access token', roles: 'Super Admin (platform) with ' + permission + '.' + write, file: 'web/backend/src/settings-routes.ts' };
  }
  if (p === '/societies') return { auth: 'Portal session cookie or Bearer access token', roles: 'Any portal user: Super Admin sees every society, others their assigned societies', file: 'web/backend/src/society-role-routes.ts' };
  if (p === '/modules' || p.endsWith('/modules')) return { auth: 'Portal session cookie or Bearer access token', roles: 'Super Admin, or a society user (permissions of that society)', file: 'web/backend/src/society-role-routes.ts' };
  if (p === '/auth/me/permissions') return { auth: 'Portal session cookie or Bearer access token', roles: 'Society user with an active society', file: 'web/backend/src/society-role-routes.ts' };
  return { auth: 'Portal session cookie or Bearer access token', roles: 'Super Admin (platform); 403 PLATFORM_ACCESS_REQUIRED otherwise.' + write + (method !== 'GET' ? ' Archived societies are read-only (409).' : ''), file: 'web/backend/src/society-role-routes.ts' };
}
const superAdminPath = p => /^\/(super-admin|platform-settings|feature-flags|permissions|modules)\b/.test(p) || /^\/societies\/\{societyId\}\//.test(p);

// ---------------------------------------------------------------- test results
function testResults(dir) {
  const results = new Map(); // "file::title" -> passed | failed | skipped
  const files = new Map();   // file -> { passed, failed, skipped }
  const add = (file, title, status) => {
    results.set(file + '::' + title, results.get(file + '::' + title) === 'failed' ? 'failed' : status);
    const f = files.get(file) ?? { passed: 0, failed: 0, skipped: 0 };
    f[status]++; files.set(file, f);
  };
  const suites = [];
  if (dir && existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (name.endsWith('.xml')) {
        const xml = readFileSync(full, 'utf8');
        const re = /<testcase name="([^"]*)"[^>]*?file="([^"]*)"\s*(\/>|>([\s\S]*?)<\/testcase>)/g;
        let m, n = 0;
        while ((m = re.exec(xml))) {
          const body = m[4] ?? '';
          const status = /<failure/.test(body) ? 'failed' : /<skipped/.test(body) ? 'skipped' : 'passed';
          add(relPath(m[2]), decode(m[1]), status); n++;
        }
        suites.push({ source: name, kind: 'node:test', tests: n });
      } else if (name.endsWith('.json')) {
        const json = JSON.parse(readFileSync(full, 'utf8'));
        for (const file of json.testResults ?? []) for (const a of file.assertionResults ?? []) add(relPath(file.name), a.title, a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped');
        suites.push({ source: name, kind: 'jest', tests: json.numTotalTests, passed: json.numPassedTests, failed: json.numFailedTests });
      }
    }
  }
  return { results, files, suites };
}
const decode = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// ---------------------------------------------------------------- main
const resultsDir = process.argv[2];
const tests = testResults(resultsDir);
const clientCalls = read('client-calls.json');
const testCalls = read('test-calls.json');
const endpoints = [];
const systemRoutes = [];

for (const [id, backend] of Object.entries(backends)) {
  const spec = read(id + '-api.openapi.json');
  const defs = routeDefinitions(backend.src);
  const operations = [];
  for (const [p, item] of Object.entries(spec.paths)) for (const verb of VERBS) if (item[verb]) operations.push({ method: verb.toUpperCase(), path: p, op: item[verb], inSpec: true });
  // Routes registered on Express but missing from the OpenAPI document.
  const inSpec = new Set(operations.map(o => o.method + ' ' + o.path));
  const base = id === 'guard' ? /^\/api(?:\/v1)?\/guard/ : /^\/api\/v1/;
  for (const entry of spec['x-registered-routes'] ?? []) {
    const [method, full] = entry.split(' ');
    if (full.includes('<mounted>')) continue;
    if (!base.test(full) && !full.startsWith('/api/demo-requests')) {
      if (!(id === 'guard' && /^\/api\/guard\//.test(full))) systemRoutes.push({ backend: backend.name, method, path: full });
      continue;
    }
    const p = full.startsWith('/api/demo-requests') ? full.replace(/:(\w+)/g, '{$1}') : full.replace(base, '').replace(/:(\w+)/g, '{$1}');
    if (inSpec.has(method + ' ' + p)) continue;
    inSpec.add(method + ' ' + p);
    operations.push({ method, path: p, op: {}, inSpec: false, registered: registeredMeta(p, method) });
  }
  if (id === 'admin') {
    // Mounted only when ENABLE_DEV_LOGIN=true on a loopback database (web/backend/src/app.ts), so absent from the test build.
    for (const [method, p, line] of [['GET', '/auth/dev/status', 295], ['POST', '/auth/dev/login', 296]]) {
      operations.push({ method, path: p, op: {}, inSpec: false, devOnly: true,
        registered: { auth: 'Public (development only)', roles: 'Seeded development accounts; mounted only with ENABLE_DEV_LOGIN=true and a loopback MongoDB', file: 'web/backend/src/app.ts:' + line } });
    }
  }

  for (const { method, path: p, op, inSpec: documented, registered, devOnly } of operations) {
    const key = method + ' ' + p;
    const full = p.startsWith('/api/') ? p : backend.base + p;
    const params = (op.parameters ?? []).map(x => deref(x, spec)).filter(Boolean);
    const pathParams = [...p.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
    const paramRows = params.map(x => ({ name: x.name, in: x.in, required: Boolean(x.required) || x.in === 'path', type: typeOf(deref(x.schema, spec)), rules: constraints(deref(x.schema, spec)), description: x.description ?? '' }));
    for (const name of pathParams) if (!paramRows.some(r => r.name === name && r.in === 'path')) paramRows.push({ name, in: 'path', required: true, type: 'string', rules: '', description: '' });
    const auth = authOf(op, id, registered);
    const headers = [];
    if (/Bearer/.test(auth)) headers.push('Authorization: Bearer <access token>');
    if (/cookie/i.test(auth)) headers.push('Cookie: myegate-admin=<session> (portal)');
    if (/Service token/.test(auth)) headers.push('Authorization: Bearer <INTERNAL_SERVICE_TOKEN>');
    for (const h of paramRows.filter(r => r.in === 'header')) headers.push(h.name + ': ' + (h.rules.match(/const "?([^";]+)"?/)?.[1] ?? '<' + h.name + '>') + (h.required ? '' : ' (optional)'));
    if (registered && method !== 'GET' && !registered.auth.startsWith('Public')) headers.push('X-MyEgate-Portal: 1', 'Origin: <allowed portal origin>');
    const content = op.requestBody?.content ?? {};
    const mediaType = Object.keys(content)[0];
    if (mediaType) headers.push('Content-Type: ' + mediaType);
    const bodySchema = mediaType ? content[mediaType].schema : undefined;
    const bodyFields = bodySchema ? fieldRows(bodySchema, spec) : [];
    const bodyExample = mediaType ? scrub(content[mediaType].example ?? sample(bodySchema, spec)) : undefined;

    const responses = [];
    for (const [status, raw] of Object.entries(op.responses ?? {})) {
      const r = deref(raw, spec);
      const media = r?.content ? Object.keys(r.content)[0] : undefined;
      const schema = media ? r.content[media].schema : undefined;
      const codes = /^[45]/.test(status) ? (r?.description ?? '').match(/\b[A-Z][A-Z0-9_]{3,}\b/g) ?? [] : [];
      responses.push({ status, description: r?.description ?? '', media, codes: [...new Set(codes)], schema: schema ? deref(schema, spec) : undefined });
    }
    const success = responses.find(r => /^2/.test(r.status));
    const successExample = success?.schema ? scrub(sample(success.schema, spec)) : undefined;
    const responseFields = success?.schema ? fieldRows(deref(success.schema, spec)?.properties?.data ?? success.schema, spec) : [];
    const firstError = responses.find(r => /^4/.test(r.status) && r.status !== '401');
    const errorExample = firstError ? { success: false, message: 'Human-readable message', requestId: '00000000-0000-4000-8000-000000000000', error: { code: firstError.codes[0] ?? 'ERROR_CODE' } } : undefined;

    // Client integration.
    const uses = [];
    for (const app of clientsOf[id]) {
      const entry = clientCalls.apps[app]?.matched?.[key];
      for (const use of entry?.uses ?? []) {
        if (use.via === 'literal') continue;
        let confirmed = use.certain;
        if (!confirmed) {
          // A path built at run time ("/guard/shifts/" + action): accept when the distinguishing literals are in that file.
          const segs = p.split('/').filter(Boolean), pat = use.pattern.replace(/^\/guard/, id === 'guard' ? '' : '/guard').split('/').filter(Boolean);
          const needed = segs.filter((s, i) => !s.startsWith('{') && (pat[i] === '{x}' || pat[i] === undefined));
          const text = readFileSync(path.join(root, use.file), 'utf8');
          confirmed = needed.every(s => new RegExp('[\'"`/]' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\'"`/]').test(text));
          // Society settings: the section in PUT .../settings/{section} is the `path` of a category returned by the
          // server (backend/src/society-settings/config.ts), and the screen renders every category it receives.
          if (!confirmed && /^\/(society\/settings|admin\/society-settings)\/[a-z-]+$/.test(p) && /\/\{x\}$/.test(use.pattern)) confirmed = 'server-driven';
        }
        const appId = app === 'admin' && (superAdminPath(p) || /SuperAdmin|LocationMaster|PlatformSettings|SocietyRoles/.test(use.file + (use.screens ?? []).join(' '))) ? 'superAdmin' : app;
        uses.push({ app: appId, file: use.file, line: use.line, fn: use.fn, screens: (use.screens ?? []).filter(s => /\.(tsx|jsx)$/.test(s)), confirmed, dynamic: !use.certain });
      }
    }
    const confirmedUses = uses.filter(u => u.confirmed);
    const screens = [...new Set(confirmedUses.flatMap(u => u.screens.length ? u.screens : /\.(tsx|jsx)$/.test(u.file) ? [u.file] : []))].sort();
    const integration = confirmedUses.length ? (screens.length ? 'UI AVAILABLE' : 'APP INTEGRATED') : 'NOT INTEGRATED';

    // Runtime evidence.
    const evidence = (testCalls.operations[id]?.[key] ?? []).map(t => {
      const title = t.test?.title;
      const status = title ? tests.results.get(t.file + '::' + title) : (() => { const f = tests.files.get(t.file); return f ? (f.failed ? 'failed' : f.passed ? 'passed' : 'skipped') : undefined; })();
      return { suite: t.suite, file: t.file, line: t.line, test: title ? [...(t.test.describe ?? []), title].join(' › ') : '(setup or helper)', exact: t.exact, result: status ?? 'not run' };
    });
    const exactPassed = evidence.filter(e => e.exact && e.result === 'passed');
    const anyFailed = evidence.filter(e => e.result === 'failed');
    const runtime = exactPassed.length ? 'WORKING VERIFIED' : anyFailed.length ? 'PARTIALLY WORKING' : 'NOT VERIFIED';
    const runtimeNote = exactPassed.length ? exactPassed.length + ' passing test request(s)'
      : anyFailed.length ? 'covered only by failing test(s)'
      : evidence.some(e => e.result === 'passed') ? 'path reached by a passing test, but the HTTP method could not be confirmed statically'
      : evidence.length ? 'test request(s) found, test not run or skipped' : 'no automated HTTP test found';

    endpoints.push({
      id: id + ':' + key, backend: backend.name, backendId: id, method, path: full, aliasPath: backend.alias ? backend.alias + p : undefined,
      specPath: p, documentedInOpenApi: documented, devOnly: Boolean(devOnly),
      tag: op.tags?.[0] ?? (registered ? (p.startsWith('/public') ? 'Public configuration' : p.startsWith('/platform-settings') || p.startsWith('/feature-flags') ? 'Platform settings' : p === '/societies' || p.startsWith('/societies/') ? 'Society roles' : 'Access catalog') : tagFromPath(p)),
      // Some generated summaries are just the path ("admin/daily help/:id/photo"): describe those from method and path.
      summary: op.summary && !/^[\w:{}/ .-]+$/.test(op.summary.includes('/') ? op.summary : '') ? op.summary : humanSummary(method, p),
      description: (op.description ?? '').trim(),
      auth, roles: rolesOf(op, id, registered), headers,
      parameters: paramRows, requestBody: mediaType ? { mediaType, required: Boolean(op.requestBody?.required), fields: bodyFields, example: bodyExample } : undefined,
      responses: responses.map(({ schema, ...r }) => r), responseFields, successExample, errorExample,
      backendFile: (registered?.file?.includes(':') ? registered.file : undefined) ?? sourceOf(defs, method, p) ?? registered?.file ?? '—',
      clients: uses, screens, integration, runtime, runtimeNote, tests: evidence,
    });
  }
}

function tagFromPath(p) {
  const segs = p.split('/').filter(Boolean).filter(s => !s.startsWith('{') && s !== 'api' && s !== 'v1');
  const word = s => (s ?? 'root').replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
  // Admin routes carry no OpenAPI tags: group /admin/<module> and /super-admin/<module> by module.
  if (segs[0] === 'admin' && segs[1]) return 'Admin · ' + word(segs[1]);
  if (segs[0] === 'super-admin' && segs[1]) return 'Super Admin · ' + word(segs[1]);
  return word(segs[0]);
}
function humanSummary(method, p) {
  const words = p.split('/').filter(Boolean).filter(s => s !== 'api' && s !== 'v1').map(s => s.startsWith('{') ? 'by ' + s.slice(1, -1) : s.replace(/-/g, ' '));
  // POST paths usually end in an action ("auth/otp/send"), so they read as they are.
  const text = words.join(' ');
  if (method === 'POST') return text.replace(/^./, c => c.toUpperCase());
  return { GET: 'Get', PUT: 'Replace', PATCH: 'Update', DELETE: 'Delete' }[method] + ' ' + text;
}

// ---------------------------------------------------------------- client calls with no backend
const notImplemented = [
  ...['brochure-config', 'product-features', 'subscription-plans'].map(name => ({ app: 'Landing Page', method: 'GET', path: '/api/public/' + name, file: 'landingPage/brochure-api.ts:41', fn: 'loadBrochureOptions', screen: 'landingPage/brochure-form.tsx' })),
  { app: 'Landing Page', method: 'POST', path: '/api/public/brochure-requests', file: 'landingPage/brochure-api.ts:56', fn: 'submitBrochure', screen: 'landingPage/brochure-form.tsx' },
  { app: 'Landing Page', method: 'GET', path: '/api/public/brochure-download/{token}', file: 'landingPage/brochure-api.ts:64', fn: 'brochureDownload', screen: 'landingPage/brochure-form.tsx' },
].map(item => ({ ...item, note: 'No backend registers /api/public/*. The routes are described only in landingPage/README.md and the database plan.' }));

// Calls the scanner could not place, for the record (route paths, socket.io, composed fragments).
const unresolved = Object.entries(clientCalls.apps).flatMap(([app, a]) => a.unmatched.map(u => ({ app: appNames[app] ?? app, method: u.method ?? '?', pattern: u.pattern, file: u.file + ':' + u.line, via: u.via, reason: u.reason })));

const mock = [
  { app: 'Guard App', screen: 'guard-app/src/guard/workspace.tsx', where: 'Development preview (preview = true)', what: 'Sample visitors, flats, shift timer, attendance, handover and incident notes held in component state; banner "Development preview · Sample records only". Signed-in guards never see it.', severity: 'Development only' },
  { app: 'Guard App', screen: 'guard-app/src/guard/workspace.tsx:311', where: 'AI Guard Assistant', what: 'Static "Coming Soon" card. No backend API exists for it.', severity: 'Placeholder' },
  { app: 'Guard App', screen: 'guard-app/src/guard/workspace.tsx:308-310', where: 'Help & Support, About', what: 'Static text (contact your society office; app version). No API by design.', severity: 'Static content' },
  { app: 'Guard App', screen: 'guard-app/src/guard/workspace.tsx:221', where: 'Operational screens without a live screen', what: '"This workflow is not connected" empty state when a screen in the operational list has no live implementation for the current category or module.', severity: 'Guard rail' },
  { app: 'Resident App', screen: 'app/src/resident.jsx:20,111-141', where: 'Deliveries (/resident/deliveries)', what: 'Renders the "Deliveries unavailable" placeholder with All / Pending / Collected tabs. The Resident Backend has no delivery or parcel endpoint; parcels exist only in the Guard Backend.', severity: 'Placeholder, API missing' },
  { app: 'Resident App', screen: 'app/src/resident.jsx:23,129-141', where: 'Repair Requests (/resident/maintenance-requests)', what: 'Category grid and request form with a permanently disabled "Submit Request" button. No resident maintenance-request endpoint exists (the Admin Backend has /admin/maintenance/requests for staff).', severity: 'Placeholder, API missing' },
  { app: 'Resident App', screen: 'app/src/resident.jsx:29', where: 'Helpdesk (/resident/helpdesk)', what: '"Helpdesk unavailable" placeholder. No complaint or helpdesk endpoint exists in any backend.', severity: 'Placeholder, API missing' },
  { app: 'Resident App', screen: 'app/src/resident.jsx:30', where: 'Contact Security (/resident/security)', what: '"Contact Security unavailable" placeholder. Emergency contacts are served to guards only (Guard Backend).', severity: 'Placeholder, API missing' },
  { app: 'Resident App', screen: 'app/src/app/pass.jsx → resident.jsx:32', where: 'Visitor Pass (/pass)', what: '"Visitor Pass unavailable" placeholder. The pass API exists (GET /api/v1/visitors/invitations/{id}/pass, …/qr) and is used from the invitation detail screen, but this route is not wired to it.', severity: 'Placeholder, API available' },
  { app: 'Resident App', screen: 'app/src/screens.jsx, app/src/visits.jsx, app/src/registration.jsx', where: 'Sample-data demo (development builds without EXPO_PUBLIC_API_URL)', what: 'Locally stored demo visits, demo profile ("Profile updated for this session"), demo QR lookup ("No approved demo visit matches this code"). demoAvailable = __DEV__ && !apiConfigured, so release builds never show it. Only /profile still routes to it when signed out in development.', severity: 'Development only' },
  { app: 'Admin Web', screen: 'web/src/mpin/preview.tsx', where: 'MPIN component preview page', what: 'Separate preview entry with fixture trusted devices ("Example laptop") and a 250 ms simulated wait. Not part of the portal routes.', severity: 'Development only' },
  { app: 'Landing Page', screen: 'landingPage/brochure-form.tsx', where: 'Brochure request form', what: 'Calls /api/public/brochure-config, product-features, subscription-plans, brochure-requests and brochure-download, none of which exist in any backend. The form shows "The brochure service is unavailable".', severity: 'Broken integration' },
];

// ---------------------------------------------------------------- metrics
const app = endpoints.filter(e => !e.devOnly);
const count = f => endpoints.filter(f).length;
const metrics = {
  totalEndpoints: endpoints.length + notImplemented.length,
  backendImplemented: endpoints.length,
  documentedInOpenApi: count(e => e.documentedInOpenApi),
  missingFromOpenApi: count(e => !e.documentedInOpenApi),
  appIntegrated: count(e => e.integration !== 'NOT INTEGRATED'),
  uiAvailable: count(e => e.integration === 'UI AVAILABLE'),
  notIntegrated: count(e => e.integration === 'NOT INTEGRATED'),
  notImplemented: notImplemented.length,
  workingVerified: count(e => e.runtime === 'WORKING VERIFIED'),
  partiallyWorking: count(e => e.runtime === 'PARTIALLY WORKING'),
  notVerified: count(e => e.runtime === 'NOT VERIFIED'),
  integratedAndVerified: count(e => e.integration !== 'NOT INTEGRATED' && e.runtime === 'WORKING VERIFIED'),
  systemRoutes: systemRoutes.length,
  byBackend: Object.fromEntries(Object.values(backends).map(b => {
    const list = endpoints.filter(e => e.backend === b.name);
    return [b.name, { total: list.length, integrated: list.filter(e => e.integration !== 'NOT INTEGRATED').length, ui: list.filter(e => e.integration === 'UI AVAILABLE').length,
      notIntegrated: list.filter(e => e.integration === 'NOT INTEGRATED').length, verified: list.filter(e => e.runtime === 'WORKING VERIFIED').length,
      partial: list.filter(e => e.runtime === 'PARTIALLY WORKING').length, notVerified: list.filter(e => e.runtime === 'NOT VERIFIED').length, missingFromOpenApi: list.filter(e => !e.documentedInOpenApi).length }];
  })),
  byApp: Object.fromEntries(Object.entries(appNames).map(([k, name]) => [name, endpoints.filter(e => e.clients.some(u => u.app === k && u.confirmed)).length])),
};
metrics.byApp['Landing Page'] += 0;
void app;

const inventory = {
  title: 'MyEgate Complete API Documentation & Integration Audit',
  generatedAt: new Date().toISOString(),
  method: {
    backends: 'OpenAPI documents generated by each backend from its own route definitions (GET /api/openapi.json on an in-process build), plus every route registered on the Express app.',
    clients: 'TypeScript compiler scan of app/src, guard-app/src, web/src and landingPage: request paths, HTTP methods, wrapper functions, and import tracing from services to screens (four levels).',
    runtime: 'Automated HTTP tests of the three backends run on ' + new Date().toISOString().slice(0, 10) + ' against an isolated in-memory MongoDB replica set and a local Redis test database. WORKING VERIFIED means at least one request with a statically confirmed method and path ran inside a test that passed in that run. Tests assert the documented status codes, including refusals (401/403/404/409), so a pass shows the endpoint behaves as specified, not that every success path was exercised. No production or staging data was read or written by the tests.',
  },
  testRun: { suites: tests.suites, files: Object.fromEntries(tests.files) },
  backends: Object.fromEntries(Object.entries(backends).map(([k, b]) => [k, { name: b.name, base: b.base, alias: b.alias, source: b.src, note: b.note }])),
  metrics, endpoints, notImplemented, unresolvedClientCalls: unresolved, mockOrPlaceholderScreens: mock, systemRoutes,
};
writeFileSync(path.join(docs, 'api-inventory.json'), JSON.stringify(inventory, null, 1));
writeFileSync(path.join(build, 'test-results.json'), JSON.stringify({ suites: tests.suites, files: Object.fromEntries(tests.files) }, null, 1));
console.log(JSON.stringify(metrics, null, 1));
