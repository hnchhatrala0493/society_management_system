/**
 * Generates docs/GUARD_API_LIST.md from the live route table, so the API
 * inventory cannot drift from the code. "Test status" is derived by searching
 * the test files for a request to each path; it says whether an automated test
 * calls the endpoint, not whether the suite last passed (see API_TEST_REPORT.md).
 *
 *   npm run docs:api
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { loadEnv } from '../config/env';
import { guardRoutes } from '../routes/guard.routes';
import { createServices } from '../services';
import type { RouteDef } from '../types';

/** Collections each module reads (r) or writes (w). Shared collections are owned by the central backend. */
const COLLECTIONS: Record<string, string> = {
  Authentication: 'users (r), securityguards (r), sessions (rw), guardotpchallenges (rw), guarddevices (rw), guardratelimits (rw), auditlogs (w)',
  Profile: 'users (rw: own name/photo), securityguards (r), guardshifts (r), gates (r), societies (r), guardpreferences (rw)',
  'Societies and gates': 'societies (r), societysettings (r), gates (r)',
  Directory: 'blocks (r), floors (r), wings (r), flats (r), societymemberships (r), users (r: display name only)',
  Dashboard: 'visitors (r), deliveries (r), staffattendances (r), vehiclevisits (r), guardattendances (r)',
  Visitors: 'visitors (rw), flats (r), societymemberships (r), notifications (w), auditlogs (rw), devicetokens (r)',
  'Resident approval': 'visitors (rw), societymemberships (r), notifications (w), admingrants (r), auditlogs (w)',
  'QR passes': 'visitorpasses (rw), visitorinvitations (rw), visitors (w), auditlogs (w)',
  'Deliveries and parcels': 'visitors (rw), deliveries (rw), societysettings (r)',
  'Cabs and vehicles': 'visitors (rw), vehicles (r), vehiclevisits (rw)',
  'Domestic staff': 'domesticstaff (r), staffattendances (rw), notifications (w), societysettings (r)',
  'Service providers': 'visitors (rw)',
  'Shifts and attendance': 'guardshifts (r), guardattendances (rw), shifthandovers (rw), visitors (r)',
  Notifications: 'notifications (rw), devicetokens (rw), guardpreferences (r), backgroundjobs (rw)',
  Incidents: 'securityincidents (rw), notifications (w), admingrants (r), guarduploads (r), societysettings (r)',
  Devices: 'guarddevices (rw), devicetokens (rw), sessions (rw), auditlogs (w)',
  Uploads: 'guarduploads (rw), visitors (rw); object storage (S3 or local in development)',
  'Offline sync': 'syncrecords (rw), visitors (rw), reference collections (r)',
  Reports: 'visitors (r), deliveries (r), staffattendances (r), vehiclevisits (r), guardattendances (r)',
  'Settings and system': 'none (configuration only)',
  'Internal (admin portal)': 'guarddevices (rw), sessions (rw), devicetokens (rw), visitors (r), auditlogs (rw)',
};

const ACCESS: Record<string, { auth: string; permission: string }> = {
  public: { auth: 'None', permission: 'Public (rate limited)' },
  guard: { auth: 'Guard access token', permission: 'Active guard; authorized device' },
  assignment: { auth: 'Guard access token', permission: 'Guard on a current shift; society and gate from the server' },
  internal: { auth: 'Service token', permission: 'Society Admin portal backend (server-to-server)' },
};

function keys(schema: unknown) {
  if (!schema || typeof schema !== 'object') return '';
  const shape = (schema as { shape?: Record<string, unknown> }).shape
    ?? ((schema as { def?: { in?: { shape?: Record<string, unknown> } } }).def?.in?.shape);
  return shape ? Object.keys(shape).join(', ') : 'see OpenAPI';
}

function testedPaths() {
  const dir = path.resolve(__dirname, '../../tests');
  const files = (function walk(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name))
      : /\.(test\.ts|spec\.cjs)$/.test(entry.name) ? [path.join(folder, entry.name)] : []);
  })(dir);
  return files.map(file => readFileSync(file, 'utf8')).join('\n');
}

/** Routes reached indirectly: the test calls a URL the API returned rather than a literal path. */
const INDIRECT: Record<string, string> = { 'get /files/:id': 'via signed URL from /uploads/:id/url (v1.test.ts)' };

function isTested(source: string, route: RouteDef) {
  if (INDIRECT[`${route.method} ${route.path}`]) return true;
  // Paths listed in an array and requested in a loop: for (const path of ['/a', '/b']) api().get(V1 + path)
  if (route.method === 'get' && !route.path.includes(':') && new RegExp(`['\`]${route.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['\`]`).test(source)) return true;
  // Match "/visitors/" + id + "/check-in", template literals and V1 + '/path' alike: compare the literal segments in order.
  const literals = route.path.split('/').filter(Boolean).filter(part => !part.startsWith(':'));
  if (!literals.length) return false;
  const pattern = literals.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`[^\n]{0,80}?`);
  const regex = new RegExp(String.raw`\.(${route.method})\(\s*[^\n]{0,40}?` + pattern + String.raw`(?![\w-])`, 'i');
  return regex.test(source);
}

function main() {
  const env = loadEnv({ NODE_ENV: 'development', MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27017/inventory', JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32), OTP_HMAC_SECRET: 'd'.repeat(32), OTP_PROVIDER: 'mock' });
  const routes = guardRoutes(createServices(env)) as RouteDef[];
  const source = testedPaths();
  const rows = routes.map(route => {
    const access = ACCESS[route.access] ?? { auth: route.access, permission: route.access };
    const request = [route.params && 'params: ' + keys(route.params), route.query && 'query: ' + keys(route.query),
      route.body && (route.upload ? 'multipart: file' : 'body: ' + keys(route.body))].filter(Boolean).join('; ') || '-';
    const response = route.response instanceof z.ZodType ? keys(route.response) || 'object' : 'envelope `data` (see OpenAPI)';
    return `| ${route.tag} | ${route.method.toUpperCase()} | \`/api/v1/guard${route.path}\` | ${request} | ${response} | ${access.auth} | ${access.permission}${route.module ? `; module \`${route.module}\`` : ''} | ${COLLECTIONS[route.tag] ?? '-'} | Implemented | ${isTested(source, route) ? 'Automated test' : 'Not directly tested'} |`;
  });
  const tested = rows.filter(row => row.endsWith('Automated test |')).length;
  const doc = `# Guard API inventory

Generated by \`npm run docs:api\` from the route table in \`src/routes\` (do not edit by hand).

- Base path: \`/api/v1/guard\`. Every route is also served at \`/api/guard\` (compatibility alias for app builds released before v1).
- Envelope: \`{ success, message, data }\`; errors \`{ success: false, message, error: { code, details } }\`. Lists return \`data.items\` and \`data.pagination\` (\`page, limit, total, totalPages, hasNextPage\`).
- Interactive reference: \`/api-docs\` (Swagger UI) and \`/api-docs.json\`.
- Routes: **${rows.length}**. Called by at least one automated test (Jest or the cross-service E2E): **${tested}**. "Test status" is derived by scanning the test sources; see API_TEST_REPORT.md for the last executed run.
- Guards never approve or reject visitors: those endpoints exist only in the Resident API (\`/api/v1/visitors/:id/approve|reject\`).

| Module | Method | Endpoint | Request | Response | Auth | Permissions | Collections | Implementation | Test status |
|---|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}
`;
  const out = path.resolve(__dirname, '../../docs/GUARD_API_LIST.md');
  writeFileSync(out, doc);
  process.stdout.write(`Wrote ${out}: ${rows.length} routes, ${tested} called by tests\n`);
}

main();
