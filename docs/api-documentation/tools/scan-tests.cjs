/*
 * Static trace of the HTTP requests the backend test suites send, matched to the OpenAPI operations.
 *
 *   node docs/api-documentation/tools/scan-tests.cjs     (after extract-specs.cjs)
 *
 * Reads every *.test.* and *.spec.* file of backend/tests, guard-app/backend/tests and web/backend/tests. A request is
 * a path that evaluates to text starting with "/api/", either directly (`.get('/api/v1/x')`) or through a local helper
 * that prepends a fixed prefix (`const call = (method, path) => h.as(u)[method]('/api/v1/resident' + path)`). Each
 * request records the test (`test('name')` / `it('name')`) it runs in, so test results can be joined per test.
 * Writes build/test-calls.json.
 */
const { readdirSync, readFileSync, statSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { ts, evaluate, isPathPart, inPathChain, matcher, rel, root, build, METHODS } = require('./scan-clients.cjs');

const suites = [
  { id: 'central', dir: 'backend/tests', own: 'resident' },
  { id: 'guard', dir: 'guard-app/backend/tests', own: 'guard' },
  { id: 'admin', dir: 'web/backend/tests', own: 'admin' },
];

function testFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) { if (name !== 'node_modules') out.push(...testFiles(full)); }
    else if (/\.(test|spec)\.(c?js|ts)$/.test(name)) out.push(full);
  }
  return out;
}

const methodName = text => METHODS[String(text).toLowerCase()];
const calleeOf = call => {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return '';
};
/** The enclosing test('name') / it('name'), with the describe() names around it. */
function testOf(node) {
  const names = [];
  let title;
  for (let n = node.parent; n; n = n.parent) {
    if (!ts.isCallExpression(n)) continue;
    const callee = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) ? n.expression.expression.text : '';
    const first = n.arguments[0];
    if (!first || !(ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) continue;
    if ((callee === 'test' || callee === 'it') && !title) title = first.text;
    else if (callee === 'describe') names.unshift(first.text);
  }
  return title ? { title, describe: names } : undefined;
}

/**
 * Helpers that send a request with a fixed prefix plus one of their parameters, and whose method is either another
 * parameter (`x[method](...)`, `request(method, ...)`) or fixed (`x.post(...)`).
 */
function helpersOf(source, consts) {
  const helpers = new Map();
  const visit = node => {
    let name, fn;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) { name = node.name.text; fn = node.initializer; }
    if (ts.isFunctionDeclaration(node) && node.name) { name = node.name.text; fn = node; }
    if (name && fn && fn.parameters.length && !helpers.has(name)) {
      const params = fn.parameters.map(p => p.name.getText());
      const walk = child => {
        if (helpers.has(name)) return;
        if (ts.isCallExpression(child)) {
          for (const arg of child.arguments) {
            let pathIndex = -1, prefix = [''];
            if (ts.isIdentifier(arg)) pathIndex = params.indexOf(arg.text);
            else if (ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.PlusToken && ts.isIdentifier(arg.right)) {
              pathIndex = params.indexOf(arg.right.text);
              prefix = evaluate(arg.left, consts);
            } else if (ts.isTemplateExpression(arg) && arg.templateSpans.length === 1 && ts.isIdentifier(arg.templateSpans[0].expression) && !arg.templateSpans[0].literal.text) {
              pathIndex = params.indexOf(arg.templateSpans[0].expression.text);
              prefix = [arg.head.text];
            }
            if (pathIndex < 0) continue;
            let methodIndex = -1, fixed;
            const e = child.expression;
            if (ts.isElementAccessExpression(e) && ts.isIdentifier(e.argumentExpression)) methodIndex = params.indexOf(e.argumentExpression.text);
            else if (ts.isPropertyAccessExpression(e) && methodName(e.name.text)) fixed = methodName(e.name.text);
            for (const other of child.arguments) if (ts.isIdentifier(other) && other !== arg && params.includes(other.text) && /method/i.test(other.text)) methodIndex = params.indexOf(other.text);
            helpers.set(name, { pathIndex, prefix, methodIndex, fixed });
            return;
          }
        }
        ts.forEachChild(child, walk);
      };
      ts.forEachChild(fn.body ?? fn, walk);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return helpers;
}

function scanFile(file) {
  const kind = file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind);
  const consts = new Map();
  const collect = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isPathPart(node.initializer)) consts.set(node.name.text, node.initializer);
    ts.forEachChild(node, collect);
  };
  collect(source);
  const helpers = helpersOf(source, consts);
  const requests = [];
  const add = (node, variants, method) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    for (const v of new Set(variants)) {
      const p = v.split('?')[0].replace(/(\{x\}){2,}/g, '{x}').replace(/([^/])\{x\}$/, '$1');
      if (/^\/api\//.test(p)) requests.push({ path: p, method, line, test: testOf(node) });
    }
  };
  const visit = node => {
    if (ts.isCallExpression(node)) {
      const callee = calleeOf(node);
      const helper = ts.isIdentifier(node.expression) ? helpers.get(callee) : undefined;
      if (helper && node.arguments[helper.pathIndex]) {
        const tails = evaluate(node.arguments[helper.pathIndex], consts);
        const methodArg = helper.methodIndex >= 0 ? node.arguments[helper.methodIndex] : undefined;
        const method = helper.fixed ?? (methodArg && (ts.isStringLiteral(methodArg) || ts.isNoSubstitutionTemplateLiteral(methodArg)) ? methodName(methodArg.text) : undefined);
        add(node, helper.prefix.flatMap(pre => tails.map(t => pre + t)), method);
      } else if (methodName(callee) && node.arguments[0] && isPathPart(node.arguments[0])) {
        add(node, evaluate(node.arguments[0], consts), methodName(callee));
      } else if (ts.isElementAccessExpression(node.expression) && node.arguments[0] && isPathPart(node.arguments[0])) {
        const key = node.expression.argumentExpression;
        add(node, evaluate(node.arguments[0], consts), ts.isStringLiteral(key) ? methodName(key.text) : undefined);
      }
    }
    // Paths built elsewhere (`const url = '/api/v1/x/' + id; await api.get(url)`) still count, with an open method.
    if (isPathPart(node) && !inPathChain(node) && !(ts.isCallExpression(node.parent) && node.parent.arguments[0] === node)) {
      const variants = evaluate(node, consts).filter(v => v.startsWith('/api/'));
      if (variants.length && !(ts.isBinaryExpression(node) && helpers.size && false)) add(node, variants, undefined);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return requests;
}

const specs = Object.fromEntries(['resident', 'guard', 'admin'].map(id => {
  const spec = JSON.parse(readFileSync(path.join(build, id + '-api.openapi.json'), 'utf8'));
  const operations = new Map(Object.entries(spec.paths).map(([p, ms]) => [p, Object.keys(ms).filter(m => METHODS[m]).map(m => m.toUpperCase())]));
  const base = id === 'guard' ? /^\/api(?:\/v1)?\/guard/ : /^\/api\/v1/;
  for (const entry of spec['x-registered-routes'] ?? []) {
    const [method, full] = entry.split(' ');
    const p = full.startsWith('/api/demo-requests') ? full.replace(/:(\w+)/g, '{$1}') : base.test(full) ? full.replace(base, '').replace(/:(\w+)/g, '{$1}') || '/' : undefined;
    if (!p) continue;
    const list = operations.get(p) ?? [];
    if (!list.includes(method)) { list.push(method); operations.set(p, list); }
  }
  return [id, { operations, match: matcher([...operations.keys()]) }];
}));

/** Which backend a test request reaches, and the operation path within it. */
function target(suite, full) {
  if (/^\/api(?:\/v1)?\/guard\//.test(full)) return { spec: 'guard', local: full.replace(/^\/api(?:\/v1)?\/guard/, '') };
  if (full.startsWith('/api/demo-requests')) return { spec: 'admin', local: full };
  if (!full.startsWith('/api/v1/')) return undefined;
  // Guard cross-service E2E drives the central backend for everything outside /guard.
  return { spec: suite.own === 'guard' ? 'resident' : suite.own, local: full.slice('/api/v1'.length) };
}

const out = { generatedAt: new Date().toISOString(), suites: {}, operations: { resident: {}, guard: {}, admin: {} } };
for (const suite of suites) {
  const list = testFiles(path.join(root, suite.dir));
  let count = 0, unmatched = [];
  for (const file of list) {
    for (const request of scanFile(file)) {
      count++;
      const t = target(suite, request.path);
      if (!t) { unmatched.push({ file: rel(file), ...request, reason: 'not an API path' }); continue; }
      const { operations, match } = specs[t.spec];
      let paths = match(t.local);
      // Tests often send literal values where a parameter goes ("/settings/category/general"): retry with one literal as {x}.
      if (!paths.length) {
        const parts = t.local.split('/');
        for (let i = parts.length - 1; i > 1 && !paths.length; i--) paths = match([...parts.slice(0, i), '{x}', ...parts.slice(i + 1)].join('/'));
      }
      const withMethod = paths.filter(p => !request.method || operations.get(p).includes(request.method));
      if (!withMethod.length) { unmatched.push({ file: rel(file), ...request, reason: paths.length ? 'method' : 'no operation' }); continue; }
      const segs = t.local.split('/').filter(Boolean);
      const score = p => p.split('/').filter(Boolean).reduce((sum, s, i) => sum + ((segs[i] === '{x}') === s.startsWith('{') ? 1 : 0), 0);
      const top = Math.max(...withMethod.map(score));
      const best = withMethod.filter(p => score(p) === top);
      for (const p of best) {
        for (const m of request.method ? [request.method] : operations.get(p)) {
          const key = m + ' ' + p;
          (out.operations[t.spec][key] ??= []).push({ suite: suite.id, file: rel(file), line: request.line, test: request.test, exact: Boolean(request.method) && best.length === 1 });
        }
      }
    }
  }
  out.suites[suite.id] = { files: list.map(rel), requests: count, unmatched };
  console.log(suite.id, 'files', list.length, 'requests', count, 'unmatched', unmatched.length);
}
for (const [id, ops] of Object.entries(out.operations)) console.log(id, 'operations reached by tests', Object.keys(ops).length, 'exactly', Object.values(ops).filter(u => u.some(x => x.exact)).length);
writeFileSync(path.join(build, 'test-calls.json'), JSON.stringify(out, null, 1));
