/*
 * Renders api-inventory.json as Markdown (MyEgate_Complete_API_Documentation.md) and as print HTML (build/api-doc.html,
 * turned into the PDF by print-pdf.cjs).
 *
 *   node docs/api-documentation/tools/render-docs.cjs
 */
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const docs = path.resolve(__dirname, '..');
const root = path.resolve(docs, '..', '..');
const inv = JSON.parse(readFileSync(path.join(docs, 'api-inventory.json'), 'utf8'));
const m = inv.metrics;
const date = inv.generatedAt.slice(0, 10);
let commit = 'unknown';
try { commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); } catch { /* not a git checkout */ }
const BACKENDS = ['Resident Backend', 'Guard Backend', 'Admin Backend'];
const APP = { resident: 'Resident App', guard: 'Guard App', admin: 'Admin Web', superAdmin: 'Super Admin', landing: 'Landing Page' };
const ep = inv.endpoints;
const byBackend = name => ep.filter(e => e.backend === name);
const groups = list => {
  const map = new Map();
  for (const e of list) { if (!map.has(e.tag)) map.set(e.tag, []); map.get(e.tag).push(e); }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};
const anchor = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const appsOf = e => [...new Set(e.clients.filter(c => c.confirmed).map(c => APP[c.app] ?? c.app))];
const pct = (a, b) => b ? Math.round(a * 1000 / b) / 10 + '%' : '—';
const shortJson = (value, lines = 22) => {
  if (value === undefined) return '';
  const text = JSON.stringify(value, null, 2);
  const all = text.split('\n');
  return all.length > lines ? all.slice(0, lines).join('\n') + '\n  … (' + (all.length - lines) + ' more lines)' : text;
};

// ------------------------------------------------------------------ shared content
const statusDefinitions = [
  ['BACKEND IMPLEMENTED', 'The route is registered by a backend (OpenAPI document or Express route table). True for every endpoint in the catalogue.'],
  ['APP INTEGRATED', 'Client code (a service, hook or component) sends this method and path; found by static analysis. A path assembled at run time counts only when the distinguishing literal is present in the calling file, or the value comes from server-provided configuration.'],
  ['UI AVAILABLE', 'APP INTEGRATED, and the calling code is reachable from at least one screen or component file (import trace).'],
  ['WORKING VERIFIED', 'Runtime evidence: a request with a statically confirmed method and path runs inside an automated HTTP test that passed in the recorded test run. Tests use an isolated in-memory database.'],
  ['PARTIALLY WORKING', 'Test requests exist, but only inside tests that failed in the recorded run.'],
  ['NOT VERIFIED', 'No passing automated HTTP test was found for the method and path. This says nothing about whether it works.'],
  ['NOT INTEGRATED', 'Backend implemented, but no client code calls it.'],
  ['NOT IMPLEMENTED', 'A client calls the path, but no backend registers it.'],
];
const conventions = [
  ['Resident Backend', 'https://<resident-host>/api/v1', 'Bearer access token (JWT) from /auth or /resident/auth login; refresh with POST /resident/auth/refresh. Society scope comes from the session (switch with /auth/switch-society).'],
  ['Guard Backend', 'https://<guard-host>/api/v1/guard (also /api/guard)', 'Bearer guard access token from /auth/login/*; most routes also need an active society/gate assignment, taken from the session. Server-to-server routes under /internal use INTERNAL_SERVICE_TOKEN.'],
  ['Admin Backend', 'https://<admin-host>/api/v1', 'Bearer access token, kept in memory by the portal. The HttpOnly session cookie (myegate-admin) is used only by /auth/refresh and /auth/logout to renew or end the session. Portal requests send X-MyEgate-Portal: 1; writes also need an allowed Origin. Platform routes require a Super Admin account; society routes check the permission named per endpoint.'],
];
const envelope = { success: true, message: 'OK', data: { '…': 'endpoint-specific' }, meta: { pagination: { page: 1, limit: 20, total: 42, hasMore: true } } };
const errorEnvelope = { success: false, message: 'Human-readable message', requestId: '00000000-0000-4000-8000-000000000000', error: { code: 'VALIDATION_ERROR', details: [{ path: 'mobileNumber', message: 'Invalid' }] } };
const realtime = [
  ['visitor:created', 'visitor.request.created', 'gate, society', 'guard registers a visitor, delivery, cab or service visit'],
  ['visitor:approval-updated', 'visitor.approval.updated', 'gate, society', 'resident decided, guard cancelled, or escalation'],
  ['visitor:expired', 'visitor.request.expired', 'gate, society', 'a pending request passed approvalExpiresAt'],
  ['visitor:checked-in', 'visitor.checked_in', 'gate, society', 'check-in (gate or QR pass)'],
  ['visitor:checked-out', 'visitor.checked_out', 'gate, society', 'check-out'],
  ['pass:redeemed', 'visitor.pass.redeemed', 'gate, society', 'a QR pass or entry code was redeemed'],
  ['shift:updated', 'guard.shift.updated', 'gate, user', 'shift start/end/break, handover submitted or acknowledged'],
  ['notification:new', 'notification.created', 'user', 'a notification was written to the guard inbox'],
  ['incident:updated', 'incident.updated', 'society', 'incident reported or updated'],
  ['delivery:updated', '—', 'society', 'parcel logged or handed over'],
  ['parcel:collected', '—', 'society', 'parcel collected'],
  ['dashboard:updated', '—', 'gate', 'counts changed (refetch /dashboard/summary)'],
];
const notIntegrated = ep.filter(e => e.integration === 'NOT INTEGRATED');
const missingFromSpec = ep.filter(e => !e.documentedInOpenApi);
const findings = [
  `${m.backendImplemented} backend endpoints across three backends; ${m.appIntegrated} (${pct(m.appIntegrated, m.backendImplemented)}) are called by a client app and ${m.uiAvailable} are reachable from a screen.`,
  `${m.workingVerified} endpoints (${pct(m.workingVerified, m.backendImplemented)}) are WORKING VERIFIED by passing automated HTTP tests; ${m.notVerified} have no passing HTTP test. ${m.integratedAndVerified} endpoints are both integrated and verified.`,
  `${m.notIntegrated} endpoints are implemented but unused by any app (section 7). Many are intentional: staff/admin routes in the central API that the Admin Backend re-implements, server-to-server routes, legacy aliases.`,
  `${m.notImplemented} client calls have no backend: the landing page brochure flow (/api/public/brochure-*). The form always reports "The brochure service is unavailable".`,
  `${m.missingFromOpenApi} Admin Backend routes are registered on Express but absent from its OpenAPI document (platform settings, society roles, public branding/config, feature flags, dev login). Their contracts are documented here from source.`,
  'Resident App placeholders: Deliveries, Repair Requests, Helpdesk and Contact Security have no resident API; the /pass route shows a placeholder although the pass API exists (section 8).',
  'The only failing test in the recorded run is the Admin Backend Postman-collection sync check (the collection lacks 59 documented routes); it checks documentation, not endpoint behaviour.',
];
const testSuites = inv.testRun.suites.map(s => {
  const label = { 'central-jest.json': 'Resident Backend · Jest', 'central-specs.xml': 'Resident Backend · integration specs (node:test)', 'guard-jest.json': 'Guard Backend · Jest',
    'guard-e2e.xml': 'Guard Backend · cross-service E2E (node:test)', 'web-jest.json': 'Admin Backend · Jest', 'web-specs.xml': 'Admin Backend · integration specs (node:test)' }[s.source] ?? s.source;
  const files = Object.entries(inv.testRun.files).filter(([f]) => s.kind === 'jest' ? true : true);
  void files;
  return { label, tests: s.tests, passed: s.passed ?? s.tests, failed: s.failed ?? 0 };
});
const finalMetrics = [
  ['Total unique endpoints (method + path)', m.totalEndpoints, 'Backend endpoints plus client calls with no backend'],
  ['Backend implemented', m.backendImplemented, `Resident ${m.byBackend['Resident Backend'].total} · Guard ${m.byBackend['Guard Backend'].total} · Admin ${m.byBackend['Admin Backend'].total}`],
  ['Documented in OpenAPI', m.documentedInOpenApi, ''],
  ['Registered but missing from OpenAPI', m.missingFromOpenApi, 'Admin Backend'],
  ['App integrated (any client)', m.appIntegrated, pct(m.appIntegrated, m.backendImplemented) + ' of backend endpoints'],
  ['UI available', m.uiAvailable, pct(m.uiAvailable, m.backendImplemented)],
  ['Not integrated', m.notIntegrated, pct(m.notIntegrated, m.backendImplemented)],
  ['Not implemented (client calls without backend)', m.notImplemented, 'Landing page brochure flow'],
  ['Working verified (passing HTTP test)', m.workingVerified, pct(m.workingVerified, m.backendImplemented)],
  ['Partially working (failing tests only)', m.partiallyWorking, ''],
  ['Not verified', m.notVerified, pct(m.notVerified, m.backendImplemented)],
  ['Integrated and verified', m.integratedAndVerified, pct(m.integratedAndVerified, m.appIntegrated) + ' of integrated endpoints'],
  ['System routes (health, readiness, OpenAPI)', m.systemRoutes, 'Listed in section 9, not counted above'],
];

// ------------------------------------------------------------------ Markdown
const mdCell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const mdTable = (head, rows) => '| ' + head.map(mdCell).join(' | ') + ' |\n|' + head.map(() => '---').join('|') + '|\n' + rows.map(r => '| ' + r.map(mdCell).join(' | ') + ' |').join('\n') + '\n';
const md = [];
md.push(`# ${inv.title}`, '', `Generated ${date} from commit \`${commit}\`. Internal document.`, '',
  '> Sources: each backend\'s own OpenAPI document and Express route table, a static analysis of the four client code bases, and one recorded run of the backend test suites on an isolated in-memory database. No production or staging data was read or changed, and the examples contain placeholders only.', '');
md.push('## Contents', '', ['1. Executive summary', '2. Scope, method and status definitions', '3. Conventions: base URLs, authentication, envelopes, realtime', '4. Test run evidence',
  '5. Endpoint catalogue', '6. Endpoint reference', '7. Backend APIs available but missing from apps', '8. Frontend screens without working API integration', '9. OpenAPI gaps and system routes', '10. Final metrics'].join('\n'), '');
md.push('## 1. Executive summary', '', ...findings.map(f => '- ' + f), '', mdTable(['Metric', 'Count', 'Note'], finalMetrics.slice(0, 12)), '');
md.push(mdTable(['Backend', 'Endpoints', 'Integrated', 'UI available', 'Not integrated', 'Working verified', 'Not verified', 'Missing from OpenAPI'],
  BACKENDS.map(b => { const x = m.byBackend[b]; return [b, x.total, x.integrated, x.ui, x.notIntegrated, x.verified, x.notVerified, x.missingFromOpenApi]; })), '');
md.push(mdTable(['Client application', 'Backend endpoints called'], Object.entries(m.byApp).map(([k, v]) => [k, v])), '');
md.push('## 2. Scope, method and status definitions', '', '- **Backends:** ' + inv.method.backends, '- **Clients:** ' + inv.method.clients, '- **Runtime:** ' + inv.method.runtime, '',
  'Code-level integration and runtime verification are reported separately: every endpoint has an *Integration* status and a *Runtime* status.', '', mdTable(['Status', 'Meaning'], statusDefinitions), '',
  '**Limitations.** Static analysis cannot follow every value: when several endpoints fit one dynamic call the call is credited only when its distinguishing literal is in the calling file. Screens are found by import tracing (up to five levels) and may include a parent screen that hosts the component. Runtime verification covers the HTTP layer of each backend in isolation (plus the Guard cross-service E2E suite); mobile and web UIs were not driven end to end for this audit.', '');
md.push('## 3. Conventions', '', mdTable(['Backend', 'Base URL', 'Authentication'], conventions), '',
  'Successful responses use one envelope (the `meta` object is present on list endpoints):', '', '```json', JSON.stringify(envelope, null, 2), '```', '',
  'Errors use one envelope; `error.code` is stable and listed per endpoint, `requestId` matches the `X-Request-Id` response header:', '', '```json', JSON.stringify(errorEnvelope, null, 2), '```', '',
  'Common error statuses: 400 validation, 401 missing or expired token, 403 role/permission/origin, 404 not found or outside scope, 409 state conflict, 413 body too large, 415 unsupported content type, 429 rate limited, 503 dependency unavailable.', '',
  '**Realtime (Guard Backend).** Socket.IO at `/socket.io` on the Guard API host, authenticated with the guard access token (`auth: { token }`). Rooms are chosen by the server (user, society, gate of the current assignment). Events are emitted after commit under their original and v1 names:', '',
  mdTable(['Event', 'v1 name', 'Rooms', 'Emitted when'], realtime), '');
md.push('## 4. Test run evidence', '', `Recorded on ${date}; isolated in-memory MongoDB replica set and a local Redis test database.`, '',
  mdTable(['Suite', 'Tests', 'Passed', 'Failed'], testSuites.map(s => [s.label, s.tests, s.passed, s.failed])), '',
  'The single failure is `web/backend/tests/foundation.test.cjs` › "administration requires a bearer and the documentation describes cookie security": the Postman collection is missing 59 routes that the OpenAPI document lists. It is a documentation-sync check, not an endpoint failure.', '');
md.push('## 5. Endpoint catalogue', '');
for (const b of BACKENDS) {
  md.push(`### 5.${BACKENDS.indexOf(b) + 1} ${b}`, '', inv.backends[Object.keys(inv.backends).find(k => inv.backends[k].name === b)].note, '');
  md.push(mdTable(['Method', 'Path', 'Summary', 'Auth / role', 'Integration', 'Runtime', 'Used by'],
    groups(byBackend(b)).flatMap(([, list]) => list.map(e => [e.method, e.path, e.summary, e.auth + ' · ' + e.roles, e.integration, e.runtime, appsOf(e).join(', ') || '—']))), '');
}
md.push('## 6. Endpoint reference', '');
for (const b of BACKENDS) {
  md.push(`### 6.${BACKENDS.indexOf(b) + 1} ${b}`, '');
  for (const [tag, list] of groups(byBackend(b))) {
    md.push(`#### ${tag}`, '');
    for (const e of list) {
      md.push(`##### ${e.method} ${e.path}`, '', e.summary + (e.documentedInOpenApi ? '' : ' *(not in the OpenAPI document)*') + (e.devOnly ? ' *(development only)*' : ''), '');
      const rows = [['Authentication', e.auth], ['Role / permission', e.roles], ['Headers', e.headers.join('; ') || '—'], ['Backend file', e.backendFile],
        ['Client code', e.clients.filter(c => c.confirmed).map(c => APP[c.app] + ': ' + c.file + ':' + c.line + (c.fn ? ' (' + c.fn + ')' : '')).filter((v, i, a) => a.indexOf(v) === i).slice(0, 6).join('; ') || '—'],
        ['Screens', e.screens.slice(0, 8).join(', ') + (e.screens.length > 8 ? ' … +' + (e.screens.length - 8) : '') || '—'],
        ['Integration', e.integration], ['Runtime', e.runtime + ' — ' + e.runtimeNote],
        ['Tests', e.tests.filter(t => t.result === 'passed' && t.exact).slice(0, 3).map(t => t.file + ':' + t.line).join('; ') || '—']];
      if (e.aliasPath) rows.splice(1, 0, ['Alias path', e.aliasPath]);
      md.push(mdTable(['Field', 'Value'], rows));
      if (e.parameters.length) md.push('**Parameters**', '', mdTable(['Name', 'In', 'Required', 'Type', 'Rules'], e.parameters.map(p => [p.name, p.in, p.required ? 'yes' : 'no', p.type, p.rules || p.description])));
      if (e.requestBody) {
        md.push(`**Request body** (${e.requestBody.mediaType}${e.requestBody.required ? ', required' : ''})`, '');
        if (e.requestBody.fields.length) md.push(mdTable(['Field', 'Type', 'Required', 'Validation'], e.requestBody.fields.slice(0, 30).map(f => [f.name, f.type, f.required ? 'yes' : 'no', f.rules])));
        if (e.requestBody.example !== undefined && e.requestBody.mediaType.includes('json')) md.push('```json', shortJson(e.requestBody.example), '```', '');
      }
      if (e.responses.length) md.push('**Responses**: ' + e.responses.map(r => '`' + r.status + '`' + (r.codes.length ? ' ' + r.codes.join(', ') : /^2/.test(r.status) ? ' ' + r.description : '')).join(' · '), '');
      if (e.successExample !== undefined) md.push('Success example:', '', '```json', shortJson(e.successExample, 18), '```', '');
      if (e.errorExample) md.push('Error example: `' + JSON.stringify(e.errorExample) + '`', '');
    }
  }
}
md.push('## 7. Backend APIs available but missing from apps', '', `${notIntegrated.length} endpoints are implemented but not called by any client. Grouped by backend and module.`, '');
for (const b of BACKENDS) {
  const list = notIntegrated.filter(e => e.backend === b);
  md.push(`### ${b} (${list.length})`, '', mdTable(['Method', 'Path', 'Summary', 'Role', 'Runtime'], list.map(e => [e.method, e.path, e.summary, e.roles, e.runtime])), '');
}
md.push('## 8. Frontend screens without working API integration', '', '### 8.1 Mock, placeholder and development-only screens', '',
  mdTable(['App', 'Screen / file', 'Area', 'What it shows', 'Class'], inv.mockOrPlaceholderScreens.map(x => [x.app, x.screen, x.where, x.what, x.severity])), '',
  '### 8.2 Client calls with no backend (NOT IMPLEMENTED)', '', mdTable(['App', 'Method', 'Path', 'Caller', 'Screen'], inv.notImplemented.map(x => [x.app, x.method, x.path, x.file + ' (' + x.fn + ')', x.screen])), '',
  inv.notImplemented[0].note, '',
  '### 8.3 Client paths the analysis could not place', '', 'Route paths, socket.io and path fragments are expected here; none of them is an API call without a backend except the entries in 8.2.', '',
  mdTable(['App', 'Method', 'Pattern', 'Where', 'Reason'], inv.unresolvedClientCalls.map(u => [u.app, u.method, u.pattern, u.file, u.reason])), '');
md.push('## 9. OpenAPI gaps and system routes', '', `### 9.1 Registered routes missing from the OpenAPI document (${missingFromSpec.length})`, '',
  mdTable(['Method', 'Path', 'Auth / role', 'Backend file', 'Integration'], missingFromSpec.map(e => [e.method, e.path, e.auth + ' · ' + e.roles, e.backendFile, e.integration])), '',
  '### 9.2 System routes', '', mdTable(['Backend', 'Method', 'Path'], inv.systemRoutes.map(s => [s.backend, s.method, s.path])), '');
md.push('## 10. Final metrics', '', mdTable(['Metric', 'Count', 'Note'], finalMetrics), '');
writeFileSync(path.join(docs, 'MyEgate_Complete_API_Documentation.md'), md.join('\n'));

// ------------------------------------------------------------------ HTML
const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const badge = s => `<span class="st st-${anchor(s)}">${esc(s)}</span>`;
const methodBadge = mth => `<span class="mt mt-${mth.toLowerCase()}">${mth}</span>`;
const table = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c && c.html !== undefined ? c.html : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const raw = html => ({ html });
const toc = [];
const h = (level, text, id) => { toc.push({ level, text, id }); return `<h${level} id="${id}">${esc(text)}</h${level}>`; };
const body = [];
body.push(`<section class="cover"><div class="brand">MyEgate</div><h1 class="title">Complete API Documentation<br>&amp; Integration Audit</h1>
<p class="subtitle">Resident App · Guard App · Admin Web · Super Admin · Landing Page<br>Resident Backend · Guard Backend · Admin Backend</p>
<table class="cover-meta"><tr><td>Generated</td><td>${date}</td></tr><tr><td>Source revision</td><td>${esc(commit)}</td></tr><tr><td>Endpoints</td><td>${m.backendImplemented} implemented · ${m.notImplemented} missing · ${m.systemRoutes} system routes</td></tr>
<tr><td>Evidence</td><td>OpenAPI and Express route tables, static client analysis, recorded test run (${testSuites.reduce((a, s) => a + s.tests, 0)} tests)</td></tr><tr><td>Classification</td><td>Internal. Examples contain placeholders only; no credentials or personal data.</td></tr></table></section>`);
body.push('<section class="toc-page"><h1 class="toc-title">Contents</h1><div id="toc"></div></section>');
body.push('<section>' + h(1, '1. Executive summary', 'summary') + '<ul class="findings">' + findings.map(f => `<li>${esc(f)}</li>`).join('') + '</ul>'
  + '<div class="kpis">' + [['Backend endpoints', m.backendImplemented], ['App integrated', m.appIntegrated], ['UI available', m.uiAvailable], ['Working verified', m.workingVerified], ['Not integrated', m.notIntegrated], ['Not implemented', m.notImplemented]]
    .map(([k, v]) => `<div class="kpi"><div class="kpi-v">${v}</div><div class="kpi-k">${esc(k)}</div></div>`).join('') + '</div>'
  + table(['Backend', 'Endpoints', 'Integrated', 'UI available', 'Not integrated', 'Working verified', 'Not verified', 'Missing from OpenAPI'], BACKENDS.map(b => { const x = m.byBackend[b]; return [b, x.total, x.integrated, x.ui, x.notIntegrated, x.verified, x.notVerified, x.missingFromOpenApi]; }), 'num')
  + table(['Client application', 'Backend endpoints called'], Object.entries(m.byApp), 'num narrow') + '</section>');
body.push('<section class="break">' + h(1, '2. Scope, method and status definitions', 'method')
  + `<p><b>Backends.</b> ${esc(inv.method.backends)}</p><p><b>Clients.</b> ${esc(inv.method.clients)}</p><p><b>Runtime.</b> ${esc(inv.method.runtime)}</p>`
  + '<p>Code-level integration and runtime verification are reported separately: every endpoint has an <i>Integration</i> status and a <i>Runtime</i> status.</p>'
  + table(['Status', 'Meaning'], statusDefinitions.map(([s, d]) => [raw(badge(s)), d]))
  + '<p><b>Limitations.</b> Static analysis cannot follow every value: when several endpoints fit one dynamic call, the call is credited only when its distinguishing literal is in the calling file. Screens come from import tracing (up to five levels) and can include a parent screen that hosts the component. Runtime verification covers the HTTP layer of each backend (plus the Guard cross-service E2E suite); the mobile and web UIs were not driven end to end for this audit.</p></section>');
body.push('<section class="break">' + h(1, '3. Conventions', 'conventions') + table(['Backend', 'Base URL', 'Authentication'], conventions)
  + '<div class="two"><div><h4>Success envelope</h4><pre>' + esc(JSON.stringify(envelope, null, 2)) + '</pre></div><div><h4>Error envelope</h4><pre>' + esc(JSON.stringify(errorEnvelope, null, 2)) + '</pre></div></div>'
  + '<p>Common error statuses: 400 validation · 401 missing or expired token · 403 role, permission or origin · 404 not found or outside scope · 409 state conflict · 413 body too large · 415 unsupported content type · 429 rate limited · 503 dependency unavailable. <code>requestId</code> equals the <code>X-Request-Id</code> response header. The error codes shown per endpoint are those its OpenAPI document declares for each status; the Resident and Admin documents declare the backend-wide set, so not every code applies to every endpoint.</p>'
  + h(2, 'Realtime events (Guard Backend)', 'realtime') + '<p>Socket.IO at <code>/socket.io</code> on the Guard API host, authenticated with the guard access token (<code>auth: { token }</code>). The server chooses the rooms (user, and the society and gate of the current assignment). Events are emitted after commit, under the original and the v1 name.</p>'
  + table(['Event', 'v1 name', 'Rooms', 'Emitted when'], realtime) + '</section>');
body.push('<section class="break">' + h(1, '4. Test run evidence', 'tests') + `<p>Recorded on ${date} against an isolated in-memory MongoDB replica set and a local Redis test database.</p>`
  + table(['Suite', 'Tests', 'Passed', 'Failed'], testSuites.map(s => [s.label, s.tests, s.passed, s.failed]), 'num')
  + '<p>The single failure is <code>web/backend/tests/foundation.test.cjs</code> › “administration requires a bearer and the documentation describes cookie security”: the Postman collection is missing 59 routes listed in the OpenAPI document. It is a documentation-sync check, not an endpoint failure.</p></section>');
body.push('<section class="break">' + h(1, '5. Endpoint catalogue', 'catalogue'));
for (const b of BACKENDS) {
  const key = Object.keys(inv.backends).find(k => inv.backends[k].name === b);
  body.push(h(2, `5.${BACKENDS.indexOf(b) + 1} ${b}`, 'cat-' + key) + `<p>${esc(inv.backends[key].note)}</p>`);
  body.push(table(['Method', 'Path', 'Summary', 'Auth / role', 'Integration', 'Runtime', 'Used by'],
    groups(byBackend(b)).flatMap(([tag, list]) => [[raw(`<b>${esc(tag)}</b>`), '', '', '', '', '', ''], ...list.map(e => [raw(methodBadge(e.method)), raw(`<a href="#${anchor(e.id)}">${esc(e.path)}</a>`), e.summary,
      e.roles.length > 90 ? e.roles.slice(0, 88) + '…' : e.roles, raw(badge(e.integration)), raw(badge(e.runtime)), appsOf(e).join(', ') || '—'])]), 'catalogue'));
}
body.push('</section>');
body.push('<section class="break">' + h(1, '6. Endpoint reference', 'reference'));
for (const b of BACKENDS) {
  const key = Object.keys(inv.backends).find(k => inv.backends[k].name === b);
  body.push(h(2, `6.${BACKENDS.indexOf(b) + 1} ${b}`, 'ref-' + key));
  for (const [tag, list] of groups(byBackend(b))) {
    body.push(h(3, tag, 'ref-' + key + '-' + anchor(tag)));
    for (const e of list) {
      const clients = e.clients.filter(c => c.confirmed).map(c => APP[c.app] + ': ' + c.file + ':' + c.line + (c.fn ? ' (' + c.fn + ')' : '')).filter((v, i, a) => a.indexOf(v) === i);
      const passed = e.tests.filter(t => t.result === 'passed' && t.exact);
      const meta = [['Authentication', e.auth], ['Role / permission', e.roles], ['Headers', e.headers.join('\n') || '—'], ['Backend file', e.backendFile],
        ['Client code', clients.slice(0, 5).join('\n') + (clients.length > 5 ? '\n… +' + (clients.length - 5) : '') || '—'],
        ['Screens', e.screens.slice(0, 6).join('\n') + (e.screens.length > 6 ? '\n… +' + (e.screens.length - 6) : '') || '—'],
        ['Tests', passed.slice(0, 2).map(t => t.file + ':' + t.line + ' — ' + t.test).join('\n') + (passed.length > 2 ? '\n… +' + (passed.length - 2) + ' more' : '') || e.runtimeNote]];
      if (e.aliasPath) meta.unshift(['Alias path', e.aliasPath]);
      let card = `<div class="ep" id="${anchor(e.id)}"><div class="ep-head">${methodBadge(e.method)}<span class="ep-path">${esc(e.path)}</span>${badge(e.integration)}${badge(e.runtime)}</div>`
        + `<div class="ep-sum">${esc(e.summary)}${e.documentedInOpenApi ? '' : ' <i>(not in the OpenAPI document)</i>'}${e.devOnly ? ' <i>(development only)</i>' : ''}</div>`
        + '<table class="kv">' + meta.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('') + '</table>';
      if (e.parameters.length) card += '<div class="lbl">Parameters</div>' + table(['Name', 'In', 'Required', 'Type', 'Rules'], e.parameters.map(p => [p.name, p.in, p.required ? 'yes' : 'no', p.type, p.rules || p.description]), 'small');
      if (e.requestBody) {
        card += `<div class="lbl">Request body · ${esc(e.requestBody.mediaType)}${e.requestBody.required ? ' · required' : ''}</div>`;
        const fields = e.requestBody.fields;
        const exampleHtml = e.requestBody.example !== undefined && e.requestBody.mediaType.includes('json') ? '<pre>' + esc(shortJson(e.requestBody.example, 20)) + '</pre>' : '';
        card += '<div class="two">' + (fields.length ? '<div>' + table(['Field', 'Type', 'Req.', 'Validation'], fields.slice(0, 24).map(f => [f.name, f.type, f.required ? 'yes' : '', f.rules]), 'small') + (fields.length > 24 ? `<div class="more">… ${fields.length - 24} more fields</div>` : '') + '</div>' : '<div><i>No JSON schema (binary or form upload).</i></div>')
          + (exampleHtml ? '<div>' + exampleHtml + '</div>' : '') + '</div>';
      }
      if (e.responses.length) card += '<div class="lbl">Responses</div><div class="resp">' + e.responses.map(r => `<span class="rc rc-${r.status[0]}">${r.status}</span> ${esc(r.codes.length ? r.codes.join(', ') : r.description)}`).join(' &nbsp;·&nbsp; ') + '</div>';
      if (e.successExample !== undefined || e.errorExample) {
        card += '<div class="two">' + (e.successExample !== undefined ? '<div><div class="lbl">Success example</div><pre>' + esc(shortJson(e.successExample, 16)) + '</pre></div>' : '<div></div>')
          + (e.errorExample ? '<div><div class="lbl">Error example</div><pre>' + esc(JSON.stringify(e.errorExample, null, 2)) + '</pre></div>' : '') + '</div>';
      }
      body.push(card + '</div>');
    }
  }
}
body.push('</section>');
body.push('<section class="break">' + h(1, '7. Backend APIs available but missing from apps', 'not-integrated') + `<p>${notIntegrated.length} endpoints are implemented but not called by any client. Typical reasons: staff and admin routes of the central API that the Admin Backend implements again, server-to-server routes, alternative login paths, and features without a screen yet.</p>`);
for (const b of BACKENDS) {
  const key = Object.keys(inv.backends).find(k => inv.backends[k].name === b);
  const list = notIntegrated.filter(e => e.backend === b);
  body.push(h(2, `${b} (${list.length})`, 'ni-' + key) + table(['Method', 'Path', 'Summary', 'Role', 'Runtime'], list.map(e => [raw(methodBadge(e.method)), raw(`<a href="#${anchor(e.id)}">${esc(e.path)}</a>`), e.summary, e.roles.length > 110 ? e.roles.slice(0, 108) + '…' : e.roles, raw(badge(e.runtime))]), 'catalogue'));
}
body.push('</section>');
body.push('<section class="break">' + h(1, '8. Frontend screens without working API integration', 'screens')
  + h(2, '8.1 Mock, placeholder and development-only screens', 'mock') + table(['App', 'Screen / file', 'Area', 'What it shows', 'Class'], inv.mockOrPlaceholderScreens.map(x => [x.app, x.screen, x.where, x.what, x.severity]), 'wrap')
  + h(2, '8.2 Client calls with no backend (NOT IMPLEMENTED)', 'missing') + table(['App', 'Method', 'Path', 'Caller', 'Screen'], inv.notImplemented.map(x => [x.app, raw(methodBadge(x.method)), x.path, x.file + ' (' + x.fn + ')', x.screen]))
  + `<p>${esc(inv.notImplemented[0].note)}</p>`
  + h(2, '8.3 Client paths the analysis could not place', 'unresolved') + '<p>Route paths, socket.io and path fragments are expected here; none of them is an API call without a backend except the entries in 8.2.</p>'
  + table(['App', 'Method', 'Pattern', 'Where', 'Reason'], inv.unresolvedClientCalls.map(u => [u.app, u.method, u.pattern, u.file, u.reason]), 'small') + '</section>');
body.push('<section class="break">' + h(1, '9. OpenAPI gaps and system routes', 'gaps')
  + h(2, `9.1 Registered routes missing from the OpenAPI document (${missingFromSpec.length})`, 'gaps-spec') + table(['Method', 'Path', 'Auth / role', 'Backend file', 'Integration'], missingFromSpec.map(e => [raw(methodBadge(e.method)), e.path, e.auth + ' · ' + e.roles, e.backendFile, raw(badge(e.integration))]), 'wrap')
  + h(2, '9.2 System routes', 'system') + table(['Backend', 'Method', 'Path'], inv.systemRoutes.map(s => [s.backend, s.method, s.path]), 'narrow') + '</section>');
body.push('<section class="break">' + h(1, '10. Final metrics', 'metrics') + table(['Metric', 'Count', 'Note'], finalMetrics, 'num') + '</section>');

const inToc = t => t.level <= 2 || (t.level === 3 && t.id.startsWith('ref-'));
const tocHtml = '<ol class="toc">' + toc.filter(inToc).map(t => `<li class="l${t.level}"><a href="#${t.id}"><span class="tt">${esc(t.text)}</span><span class="dots"></span><span class="pg" data-for="${t.id}">&nbsp;</span></a></li>`).join('') + '</ol>';
const css = `
@page { size: A4 landscape; margin: 15mm 11mm 13mm 11mm; }
@page :first { margin: 0; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 8.4pt; color: #1b2433; line-height: 1.35; margin: 0; }
h1 { font-size: 17pt; color: #0b3d91; margin: 0 0 8pt; padding-bottom: 4pt; border-bottom: 2px solid #0b3d91; }
h2 { font-size: 12.5pt; color: #0b3d91; margin: 12pt 0 6pt; break-after: avoid; }
h3 { font-size: 10.5pt; color: #24324a; margin: 10pt 0 5pt; padding: 3pt 6pt; background: #eef3fb; border-left: 3px solid #0b3d91; break-after: avoid; }
h4 { margin: 6pt 0 3pt; font-size: 9pt; }
p { margin: 4pt 0 6pt; }
a { color: inherit; text-decoration: none; }
.break { break-before: page; }
.cover { height: 210mm; padding: 34mm 26mm; background: linear-gradient(135deg, #0b3d91 0%, #1559c9 62%, #2b7de9 100%); color: #fff; break-after: page; }
.cover .brand { font-size: 15pt; letter-spacing: 3px; text-transform: uppercase; opacity: .9; }
.cover .title { font-size: 34pt; border: 0; color: #fff; margin: 16mm 0 6mm; line-height: 1.12; }
.cover .subtitle { font-size: 12pt; opacity: .92; margin-bottom: 14mm; }
.cover-meta { width: auto; border: 0; font-size: 10pt; }
.cover-meta td { border: 0; padding: 2pt 14pt 2pt 0; color: #fff; background: transparent !important; }
.cover-meta td:first-child { opacity: .75; }
.toc-page { break-after: page; }
.toc { list-style: none; padding: 0 3mm 0 0; margin: 0; columns: 2; column-gap: 16mm; }
.toc li { break-inside: avoid; }
.toc a { display: flex; align-items: baseline; gap: 4pt; padding: 1.4pt 0; }
.toc .l1 { font-weight: 600; margin-top: 5pt; font-size: 9.5pt; }
.toc .l2 { padding-left: 12pt; font-size: 8.6pt; }
.toc .l3 { padding-left: 24pt; font-size: 7.8pt; color: #374151; }
.toc .tt { flex: 0 1 auto; }
.toc .dots { flex: 1 1 auto; border-bottom: 1px dotted #9aa5b8; transform: translateY(-2pt); min-width: 10pt; }
.toc .pg { flex: 0 0 28pt; padding-right: 2pt; text-align: right; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; margin: 4pt 0 8pt; }
th, td { border: 1px solid #d5dce8; padding: 2.2pt 4pt; text-align: left; vertical-align: top; }
th { background: #e9eff9; font-weight: 600; }
tr:nth-child(even) td { background: #fafbfe; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
table.num td:not(:first-child), table.num th:not(:first-child) { text-align: right; }
table.narrow { width: 55%; }
table.small { font-size: 7.6pt; }
table.catalogue { font-size: 7.6pt; }
table.catalogue td:nth-child(2) { font-family: Consolas, monospace; word-break: break-all; width: 26%; }
table.catalogue td:nth-child(3) { width: 22%; }
table.catalogue td:nth-child(4) { width: 22%; }
table.wrap td { word-break: break-word; }
code, pre, .ep-path { font-family: Consolas, "Courier New", monospace; }
pre { background: #f5f7fb; border: 1px solid #dde3ee; padding: 4pt 6pt; margin: 2pt 0 6pt; font-size: 7.2pt; white-space: pre-wrap; word-break: break-all; }
.findings li { margin-bottom: 3pt; }
.kpis { display: flex; gap: 6pt; margin: 8pt 0 10pt; }
.kpi { flex: 1; border: 1px solid #d5dce8; border-top: 3px solid #0b3d91; padding: 6pt 8pt; border-radius: 3pt; }
.kpi-v { font-size: 17pt; font-weight: 700; color: #0b3d91; }
.kpi-k { color: #4a5568; }
.two { display: flex; gap: 8pt; }
.two > div { flex: 1; min-width: 0; }
.mt { display: inline-block; min-width: 38pt; text-align: center; font-weight: 700; font-size: 7.2pt; padding: 1pt 3pt; border-radius: 2pt; color: #fff; font-family: Consolas, monospace; }
.mt-get { background: #1f7a4d; } .mt-post { background: #1559c9; } .mt-put { background: #8a5a00; } .mt-patch { background: #7b3fb5; } .mt-delete { background: #b42318; }
.st { display: inline-block; font-size: 6.6pt; font-weight: 700; padding: 0.6pt 4pt; border-radius: 8pt; white-space: nowrap; margin-left: 3pt; }
.st-ui-available, .st-working-verified { background: #dcf3e6; color: #11663a; }
.st-app-integrated { background: #e1ecff; color: #1747a6; }
.st-not-integrated, .st-not-verified { background: #eef0f4; color: #4a5568; }
.st-partially-working { background: #fff1d6; color: #8a5a00; }
.st-not-implemented { background: #fde2e1; color: #b42318; }
.st-backend-implemented { background: #e8eef9; color: #24324a; }
.ep { border: 1px solid #d5dce8; border-radius: 3pt; padding: 5pt 7pt 3pt; margin: 0 0 7pt; }
.ep-head { display: flex; align-items: center; gap: 6pt; font-size: 9.4pt; font-weight: 600; break-after: avoid; }
.ep-path { flex: 1; word-break: break-all; }
.ep-sum { margin: 2pt 0 4pt; color: #24324a; }
table.kv { font-size: 7.6pt; margin: 2pt 0 4pt; }
table.kv th { width: 15%; background: #f2f5fa; font-weight: 600; }
table.kv td { word-break: break-word; }
.lbl { font-weight: 700; color: #24324a; margin: 3pt 0 1pt; font-size: 7.8pt; }
.resp { font-size: 7.6pt; margin-bottom: 4pt; }
.rc { font-family: Consolas, monospace; font-weight: 700; padding: 0 2pt; border-radius: 2pt; }
.rc-2 { background: #dcf3e6; } .rc-4 { background: #fff1d6; } .rc-5 { background: #fde2e1; }
.more { font-size: 7.2pt; color: #6b7280; }
`;
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(inv.title)}</title><style>${css}</style></head><body>${body.join('\n').replace('<div id="toc"></div>', tocHtml)}</body></html>`;
writeFileSync(path.join(docs, 'build', 'api-doc.html'), html);
writeFileSync(path.join(docs, 'build', 'doc-meta.json'), JSON.stringify({ title: inv.title, date, commit, tocIds: toc.filter(inToc).map(t => t.id) }, null, 1));
console.log('markdown', md.join('\n').length, 'chars; html', html.length, 'chars; toc entries', toc.filter(t => t.level <= 2).length);
