/*
 * Static trace of the API calls each client makes, matched to the OpenAPI operations of its backend.
 *
 *   node docs/api-documentation/tools/scan-clients.cjs     (after extract-specs.cjs)
 *
 * Uses the TypeScript compiler to read every source file of the Resident App, Guard App and Admin Web. A path is any
 * expression that evaluates to text starting with "/": string and template literals, `+` concatenation and constants of
 * the same file; other values become `{x}`. The HTTP method comes from the call (`method: 'POST'`, `.post(...)`, a
 * `post(...)` helper) and defaults to GET. Service functions are traced to the screens that import them (up to four
 * levels). Writes build/client-calls.json.
 */
const { readdirSync, readFileSync, statSync, writeFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const ts = require(path.resolve(__dirname, '..', '..', '..', 'app', 'node_modules', 'typescript'));

const root = path.resolve(__dirname, '..', '..', '..');
const build = path.join(__dirname, '..', 'build');
const rel = file => path.relative(root, file).replaceAll('\\', '/');

const apps = [
  { id: 'resident', name: 'Resident Mobile App', dir: 'app/src', spec: 'resident-api', prefix: '' },
  { id: 'guard', name: 'Guard Mobile App', dir: 'guard-app/src', spec: 'guard-api', prefix: '/guard' },
  { id: 'admin', name: 'Admin Web', dir: 'web/src', spec: 'admin-api', prefix: '' },
  // The landing page sends absolute paths: /api/v1/... (admin API) and /api/demo-requests.
  { id: 'landing', name: 'Landing Page', dir: 'landingPage', spec: 'admin-api', prefix: '', strip: /^\/api\/v1(?=\/)/ },
];
const METHODS = { post: 'POST', patch: 'PATCH', put: 'PUT', delete: 'DELETE', del: 'DELETE', get: 'GET' };
/** Calls that send GET unless an options object says otherwise. Any other callee leaves the method open. */
const GET_BY_DEFAULT = new Set(['apiRequest', 'request', 'publicRequest', 'fetch', 'useResource', 'loadImage', 'download', 'saveFile', 'bytes', 'useQuery', 'useList']);
/** Router navigation and string helpers: these paths are screens, not API calls. */
const NAVIGATION = new Set(['push', 'replace', 'dismissTo', 'navigate', 'href', 'startsWith', 'endsWith', 'includes', 'setParams', 'canDismiss', 'Redirect', 'Link', 'NavLink', 'Navigate']);

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) { if (!['node_modules', 'dist', '__tests__'].includes(name)) out.push(...files(full)); }
    else if (/\.(tsx?|jsx?)$/.test(name) && !/\.(test|spec)\.|\.d\.ts$/.test(name)) out.push(full);
  }
  return out;
}

/** Evaluates an expression to the text variants it can take; non-literal parts become {x}. */
function evaluate(node, consts, depth = 0) {
  if (depth > 6) return ['{x}'];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return evaluate(node.expression, consts, depth + 1);
  if (ts.isTemplateExpression(node)) {
    let variants = [node.head.text];
    for (const span of node.templateSpans) {
      const inner = evaluate(span.expression, consts, depth + 1);
      variants = variants.flatMap(v => inner.slice(0, 4).map(i => v + i + span.literal.text));
    }
    return variants.slice(0, 8);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evaluate(node.left, consts, depth + 1), right = evaluate(node.right, consts, depth + 1);
    return left.flatMap(l => right.map(r => l + r)).slice(0, 8);
  }
  if (ts.isConditionalExpression(node)) return [...evaluate(node.whenTrue, consts, depth + 1), ...evaluate(node.whenFalse, consts, depth + 1)].slice(0, 8);
  if (ts.isIdentifier(node) && consts.has(node.text)) return evaluate(consts.get(node.text), consts, depth + 1);
  return ['{x}'];
}

const isPathPart = node => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)
  || (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
  || (ts.isConditionalExpression(node) && (isPathPart(node.whenTrue) || isPathPart(node.whenFalse)));
const inPathChain = node => node.parent && ((ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
  || ts.isTemplateSpan(node.parent) || ts.isParenthesizedExpression(node.parent) || ts.isConditionalExpression(node.parent));

/** Drops a base-URL placeholder, query strings and query helpers appended to the last segment ("/notices" + query()). */
function normalise(text) {
  let v = text.replace(/^\{x\}(?=\/api\/)/, '').split('?')[0].split('#')[0];
  v = v.replace(/(\{x\}){2,}/g, '{x}');
  v = v.replace(/([^/])\{x\}$/, '$1');
  return v;
}

function calleeName(call) {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return '';
}
/**
 * Local wrapper functions (`const send = (path, method, body) => apiRequest(path, { method })`): which parameter is the
 * path, and the method they use, either fixed or taken from another parameter.
 */
function wrappersOf(source, consts = new Map()) {
  const wrappers = new Map();
  const visit = node => {
    let name, fn;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) { name = node.name.text; fn = node.initializer; }
    if (ts.isFunctionDeclaration(node) && node.name) { name = node.name.text; fn = node; }
    if (name && fn && fn.parameters.length) {
      const params = fn.parameters.map(p => p.name.getText());
      const inner = call => {
        if (!ts.isCallExpression(call)) return;
        const first = call.arguments[0];
        const pathIndex = first && ts.isIdentifier(first) ? params.indexOf(first.text) : first && ts.isBinaryExpression(first) && ts.isIdentifier(first.right) ? params.indexOf(first.right.text) : -1;
        if (pathIndex >= 0 && !wrappers.has(name)) {
          let fixed = METHODS[calleeName(call).toLowerCase()], fromParam;
          for (const arg of call.arguments) if (ts.isObjectLiteralExpression(arg)) for (const prop of arg.properties) {
            const key = ts.isPropertyAssignment(prop) ? prop.name.getText() : ts.isShorthandPropertyAssignment(prop) ? prop.name.text : '';
            if (key !== 'method') continue;
            const value = ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
            if (ts.isStringLiteral(value)) fixed = value.text.toUpperCase();
            else if (ts.isIdentifier(value) && params.includes(value.text)) fromParam = params.indexOf(value.text);
          }
          if (!fixed && fromParam === undefined && GET_BY_DEFAULT.has(calleeName(call))) fixed = 'GET';
          // `apiRequest(base + path)`: the wrapper adds a fixed prefix to the path it is given.
          const prefix = ts.isBinaryExpression(first) ? evaluate(first.left, consts) : undefined;
          wrappers.set(name, { pathIndex, fixed, fromParam, prefix });
        }
        ts.forEachChild(call, inner);
      };
      // An expression body (`(path) => apiRequest(base + path)`) is itself the call: look at it before the calls inside it.
      const body = fn.body ?? fn;
      if (ts.isCallExpression(body)) inner(body);
      ts.forEachChild(body, function walk(child) { inner(child); if (!ts.isCallExpression(child)) ts.forEachChild(child, walk); });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return wrappers;
}

function methodOf(call, wrappers) {
  for (const arg of call.arguments) {
    if (!ts.isObjectLiteralExpression(arg)) continue;
    for (const prop of arg.properties) {
      if (ts.isPropertyAssignment(prop) && prop.name.getText() === 'method' && (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer))) {
        return prop.initializer.text.toUpperCase();
      }
    }
  }
  const wrapper = wrappers?.get(calleeName(call));
  if (wrapper && ts.isIdentifier(call.expression)) {
    if (wrapper.fromParam !== undefined) {
      const arg = call.arguments[wrapper.fromParam];
      if (arg && ts.isStringLiteral(arg)) return arg.text.toUpperCase();
      // send(id ? 'PATCH' : 'POST', ...): either method, decided at run time.
      if (arg && ts.isConditionalExpression(arg) && ts.isStringLiteral(arg.whenTrue) && ts.isStringLiteral(arg.whenFalse)) return arg.whenTrue.text.toUpperCase() + '|' + arg.whenFalse.text.toUpperCase();
    }
    if (wrapper.fixed) return wrapper.fixed;
  }
  const name = calleeName(call);
  return METHODS[name.toLowerCase()] ?? (GET_BY_DEFAULT.has(name) ? 'GET' : undefined);
}
function enclosingFunction(node) {
  for (let n = node.parent; n; n = n.parent) if (ts.isFunctionLike(n) && n.body) return n;
  return undefined;
}
/** The top-level name a node belongs to (exported function or const), for import tracing. */
function topLevelName(node) {
  let top = node;
  while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent;
  if (ts.isFunctionDeclaration(top) || ts.isClassDeclaration(top)) return top.name?.text ?? 'default';
  if (ts.isVariableStatement(top)) return top.declarationList.declarations.map(d => d.name.getText()).join(',');
  if (ts.isExportAssignment(top)) return 'default';
  return undefined;
}
function nearestName(node) {
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return n.name.getText();
    if (ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer) || ts.isCallExpression(n.initializer))) return n.name.getText();
    if (ts.isPropertyAssignment(n) && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) return n.name.getText();
  }
  return topLevelName(node);
}

/** The call a path expression feeds: its own call, or the call that receives the variable it was stored in. */
function feedingCall(node) {
  let n = node;
  while (n.parent && (inPathChain(n) || ts.isAsExpression(n.parent))) n = n.parent;
  if (ts.isCallExpression(n.parent) && n.parent.arguments.includes(n)) return { call: n.parent, index: n.parent.arguments.indexOf(n) };
  if (ts.isJsxExpression(n.parent)) return { jsx: n.parent.parent?.name?.getText?.() };
  if (ts.isJsxAttribute(n.parent)) return { jsx: n.parent.parent?.parent?.tagName?.getText?.() ?? n.parent.name.getText() };
  if ((ts.isVariableDeclaration(n.parent) || ts.isPropertyAssignment(n.parent)) && n.parent.initializer === n) {
    const name = n.parent.name.getText();
    const scope = enclosingFunction(n) ?? n.getSourceFile();
    // Every call that receives the stored path (a GET for the list and a POST to the same address, for example).
    const found = [];
    const visit = child => {
      if (ts.isCallExpression(child)) {
        const index = child.arguments.findIndex(arg => arg.getText() === name || arg.getText().endsWith('.' + name));
        if (index >= 0) found.push({ call: child, index });
      }
      ts.forEachChild(child, visit);
    };
    ts.forEachChild(scope, visit);
    return found.length ? { ...found[0], calls: found } : { stored: name };
  }
  return {};
}

function resolveImport(from, spec) {
  if (!spec.startsWith('.')) return undefined;
  const base = path.resolve(path.dirname(from), spec);
  for (const candidate of [base, ...['.ts', '.tsx', '.js', '.jsx'].map(e => base + e), ...['.ts', '.tsx', '.js', '.jsx'].map(e => path.join(base, 'index' + e))]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

function scanApp(app) {
  const list = files(path.join(root, app.dir));
  const sources = new Map(list.map(file => [file, ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
    file.endsWith('x') ? ts.ScriptKind.TSX : file.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS)]));
  // "file#exportedName" -> [{ file: importing file, local: name used there, reexport: name it is exported under }]
  const importers = new Map();
  const link = (target, name, entry) => {
    const key = target + '#' + name;
    if (!importers.has(key)) importers.set(key, []);
    importers.get(key).push(entry);
  };
  for (const [file, source] of sources) {
    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement) && statement.importClause) {
        const target = resolveImport(file, statement.moduleSpecifier.text);
        if (!target) continue;
        if (statement.importClause.name) link(target, 'default', { file, local: statement.importClause.name.text });
        const bindings = statement.importClause.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) link(target, (e.propertyName ?? e.name).text, { file, local: e.name.text });
        if (bindings && ts.isNamespaceImport(bindings)) link(target, '*', { file, local: bindings.name.text });
      }
      // Route files: `export { Startup as default } from '../onboarding/screens'`.
      if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        const target = resolveImport(file, statement.moduleSpecifier.text);
        if (target) for (const e of statement.exportClause.elements) link(target, (e.propertyName ?? e.name).text, { file, reexport: e.name.text });
      }
    }
  }
  /** Top-level names of a module whose declarations mention `local` (the functions and components that use an import). */
  const usersWithin = (file, local) => {
    const source = sources.get(file);
    if (!source) return [];
    const word = new RegExp('\\b' + local.replace(/[$]/g, '\\$') + '\\b');
    return source.statements.flatMap(s => {
      if (ts.isImportDeclaration(s) || !word.test(s.getText())) return [];
      if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) return [s.name.text, ...(s.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ? ['default'] : [])];
      if (ts.isVariableStatement(s)) return s.declarationList.declarations.map(d => d.name.getText());
      if (ts.isExportAssignment(s)) return ['default'];
      return [];
    });
  };
  /** Screens and components that (directly or through hooks and services) use `names` of `file`. */
  const screensOf = (file, names) => {
    const found = new Set(), seen = new Set();
    const walk = (f, ns, depth) => {
      if (/\.(tsx|jsx)$/.test(f)) found.add(rel(f));
      if (depth > 5) return;
      for (const n of ns) for (const n2 of [n, '*']) for (const user of importers.get(f + '#' + n2) ?? []) {
        const key = user.file + '#' + n;
        if (seen.has(key)) continue;
        seen.add(key);
        if (user.reexport) { walk(user.file, [user.reexport], depth + 1); continue; }
        // Namespace imports are used as ns.name; named and default imports by their local name.
        const local = n2 === '*' ? user.local + '.' + n : user.local;
        const next = n2 === '*' ? usersWithin(user.file, user.local).filter(() => new RegExp('\\b' + user.local + '\\.' + n + '\\b').test(sources.get(user.file).text)) : usersWithin(user.file, local);
        if (/\.(tsx|jsx)$/.test(user.file)) found.add(rel(user.file));
        walk(user.file, next, depth + 1);
      }
    };
    walk(file, names, 0);
    return [...found].sort();
  };

  // Per-file constants and wrappers; exported wrappers (uploadPhoto, loadImage, ...) also apply in the files that import them.
  const constsOf = new Map(), wrappersByFile = new Map(), allWrappers = new Map(), pathHelpers = new Map();
  for (const [file, source] of sources) {
    const consts = new Map();
    const collect = node => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isPathPart(node.initializer)) consts.set(node.name.text, node.initializer);
      ts.forEachChild(node, collect);
    };
    collect(source);
    constsOf.set(file, consts);
    const wrappers = wrappersOf(source, consts);
    wrappersByFile.set(file, wrappers);
    for (const [name, info] of wrappers) if (!allWrappers.has(name)) allWrappers.set(name, info);
    // Path helpers: `const familyPhotoPath = (id) => family + '/' + id + '/photo'`, `function path(page) { return '/x?page=' + page }`.
    const helper = (name, body) => {
      const returned = body && (isPathPart(body) ? body : ts.isBlock(body) && body.statements.length === 1 && ts.isReturnStatement(body.statements[0]) && body.statements[0].expression && isPathPart(body.statements[0].expression) ? body.statements[0].expression : undefined);
      if (!returned) return;
      const variants = [...new Set(evaluate(returned, consts).map(normalise))].filter(v => /^\/[a-z]/i.test(v) && v.length > 2 && !/\s/.test(v));
      if (variants.length) (pathHelpers.get(name) ?? pathHelpers.set(name, []).get(name)).push({ file, variants });
    };
    const find = node => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isArrowFunction(node.initializer)) helper(node.name.text, node.initializer.body);
      if (ts.isFunctionDeclaration(node) && node.name && node.body) helper(node.name.text, node.body);
      ts.forEachChild(node, find);
    };
    find(source);
  }

  const calls = [];
  for (const [file, source] of sources) {
    const consts = constsOf.get(file);
    const wrappers = new Map([...allWrappers, ...wrappersByFile.get(file)]);
    const visit = node => {
      // A call of a path helper is a path: its method comes from the call it feeds; an image or file source otherwise (GET).
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && pathHelpers.has(node.expression.text)) {
        const name = node.expression.text, defined = pathHelpers.get(name);
        const helper = defined.find(h => h.file === file) ?? (defined.length === 1 ? defined[0] : undefined);
        if (helper) {
          const feed = feedingCall(node);
          const via = feed.call ? calleeName(feed.call) : feed.jsx ? '<' + feed.jsx + '>' : 'helper:' + name;
          if (!NAVIGATION.has(via)) {
            const method = feed.call ? methodOf(feed.call, wrappers) : 'GET';
            const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
            const top = topLevelName(node);
            for (const pattern of helper.variants) calls.push({ pattern, method, via, helper: name, file: rel(file), line, fn: nearestName(node), top,
              screens: top ? screensOf(file, top.split(',')) : (/\.(tsx|jsx)$/.test(file) ? [rel(file)] : []) });
          }
        }
      }
      if (isPathPart(node) && !inPathChain(node)) {
        const raw = evaluate(node, consts);
        const keep = list => [...new Set(list.map(normalise))]
          .filter(v => /^\/[a-z]/i.test(v) && v.length > 2 && !/\s/.test(v) && !/\.(png|jpe?g|svg|webp|css|html)$/.test(v));
        const first = feedingCall(node);
        const feeds = first.calls ?? [first];
        for (const feed of feeds) {
          // A stored path (`const family = '/resident/family-members'`) belongs to the function that sends it.
          const at = first.calls ? feed.call : node;
          const line = source.getLineAndCharacterOfPosition(at.getStart()).line + 1;
          const top = topLevelName(at);
          const screens = top ? screensOf(file, top.split(',')) : (/\.(tsx|jsx)$/.test(file) ? [rel(file)] : []);
          const via = feed.call ? calleeName(feed.call) : feed.jsx ? feed.jsx : '';
          if (NAVIGATION.has(via) || feed.stored === 'pathname' || feed.stored === 'href') continue;
          // A wrapper that prepends its own base (`send('PATCH', '/' + id)` with `apiRequest(base + path)`).
          const wrapper = feed.call && ts.isIdentifier(feed.call.expression) ? wrappers.get(calleeName(feed.call)) : undefined;
          const variants = keep(wrapper?.prefix && feed.index === wrapper.pathIndex ? wrapper.prefix.flatMap(p => raw.map(r => p + r)) : raw);
          if (!variants.length) continue;
          const method = feed.call ? methodOf(feed.call, wrappers) : feed.jsx ? 'GET' : undefined;
          for (const pattern of variants) calls.push({ pattern, method, via: feed.call ? calleeName(feed.call) : feed.jsx ? '<' + feed.jsx + '>' : feed.stored ? 'stored:' + feed.stored : 'literal',
            file: rel(file), line, fn: nearestName(at), top, screens });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return calls;
}

/** Matches a client path to an OpenAPI path: {x} and {param} match one segment; a trailing {x}/{x} matches the rest. */
function matcher(specPaths) {
  const compiled = specPaths.map(p => ({ path: p, segments: p.split('/').filter(Boolean) }));
  return pattern => {
    const segs = pattern.split('/').filter(Boolean);
    return compiled.filter(({ segments }) => segments.length === segs.length && segments.every((s, i) => {
      const c = segs[i];
      if (s.startsWith('{')) return c.length > 0 && !/^[a-z-]+$/.test(c) || c.includes('{x}');
      return c === s || c === '{x}';
    })).map(item => item.path);
  };
}

module.exports = { ts, evaluate, normalise, calleeName, methodOf, wrappersOf, isPathPart, inPathChain, feedingCall, matcher, files, rel, root, build, METHODS };
if (require.main === module) {
const result = { generatedAt: new Date().toISOString(), apps: {} };
for (const app of apps) {
  const spec = JSON.parse(readFileSync(path.join(build, app.spec + '.openapi.json'), 'utf8'));
  const operations = new Map(Object.entries(spec.paths).map(([p, ms]) => [p, Object.keys(ms).filter(m => METHODS[m]).map(m => m.toUpperCase())]));
  // Routes registered on Express but left out of the OpenAPI document (admin role and platform-settings routers).
  const base = app.id === 'guard' ? /^\/api(?:\/v1)?\/guard/ : /^\/api\/v1/;
  const registeredOnly = new Set();
  for (const entry of spec['x-registered-routes'] ?? []) {
    const [method, full] = entry.split(' ');
    if (!base.test(full)) continue;
    const p = full.replace(base, '').replace(/:(\w+)/g, '{$1}') || '/';
    const list = operations.get(p) ?? [];
    if (!list.includes(method)) { list.push(method); operations.set(p, list); registeredOnly.add(method + ' ' + p); }
  }
  const match = matcher([...operations.keys()]);
  const calls = scanApp(app);
  const matched = {}, unmatched = [];
  /** The operations a client path and method can reach, best-aligned first; or why there is none. */
  const resolve = (local, method) => {
    const paths = match(local);
    if (!paths.length) return { reason: 'no operation' };
    // Keep paths that have the call's method, then rank: a client literal must meet the same literal, a client {x} a
    // parameter. "/visitors/{x}" is "/visitors/{id}", not "/visitors/approved"; "/visitors/search" is not "/visitors/{id}".
    const segs = local.split('/').filter(Boolean);
    const withMethod = paths.filter(p => !method || method.split('|').some(m => operations.get(p).includes(m)));
    if (!withMethod.length) return { reason: 'method ' + method + ' not on ' + paths.join(', ') };
    const score = p => p.split('/').filter(Boolean).reduce((sum, s, i) => sum + ((segs[i] === '{x}') === s.startsWith('{') ? 1 : 0), 0);
    const top = Math.max(...withMethod.map(score));
    return { best: withMethod.filter(p => score(p) === top) };
  };
  // Path fragments ("/status", "/roles") that a component appends to a base path held elsewhere in the same file.
  const patternsByFile = new Map();
  for (const call of calls) { if (!patternsByFile.has(call.file)) patternsByFile.set(call.file, new Set()); patternsByFile.get(call.file).add(call.pattern); }
  for (const call of calls) {
    if (app.prefix && !call.pattern.startsWith(app.prefix + '/')) { if (call.via !== 'literal') unmatched.push({ ...call, reason: 'outside ' + app.prefix }); continue; }
    const local = app.prefix ? call.pattern.slice(app.prefix.length) : app.strip ? call.pattern.replace(app.strip, '') : call.pattern;
    let found = resolve(local, call.method), composed = false;
    // Only fragments that reach a call or a variable; bare literals and object keys ('/admin/visitors': '/visitors') are routes.
    if (!found.best && !app.prefix && call.via !== 'literal' && !call.via.startsWith("stored:'")) {
      const bases = [...patternsByFile.get(call.file)].filter(b => b !== call.pattern && !b.endsWith(call.pattern));
      const hits = new Set();
      for (const b of bases) {
        for (const candidate of [b + call.pattern, b + '/{x}' + call.pattern]) {
          const r = resolve(normalise(candidate), call.method);
          if (r.best) r.best.forEach(p => hits.add(p));
        }
      }
      if (hits.size) { found = { best: [...hits] }; composed = true; }
    }
    if (!found.best) { if (call.via !== 'literal' || /\{x\}/.test(call.pattern)) unmatched.push({ ...call, reason: found.reason }); continue; }
    const best = found.best;
    const dynamic = best.length > 1 || (composed && !call.method); // e.g. post('/guard/shifts/' + action): one of several operations, decided at run time
    for (const p of best) {
      const methods = operations.get(p);
      const chosen = call.method ? call.method.split('|').filter(m => methods.includes(m)) : methods;
      for (const m of chosen) {
        const key = m + ' ' + p;
        const entry = (matched[key] ??= { method: m, path: p, inSpec: !registeredOnly.has(key), certain: false, uses: [] });
        const certain = !dynamic && ((Boolean(call.method) && !call.method.includes('|')) || methods.length === 1);
        entry.certain = entry.certain || certain;
        entry.uses.push({ file: call.file, line: call.line, fn: call.fn, via: call.via, screens: call.screens, pattern: call.pattern, certain, ...(composed ? { composed: true } : {}) });
      }
    }
  }
  result.apps[app.id] = { name: app.name, spec: app.spec, prefix: app.prefix, scannedCalls: calls.length, registeredOnly: [...registeredOnly].sort(), matched, unmatched };
  console.log(app.id, 'calls', calls.length, 'operations used', Object.keys(matched).length, 'unmatched', unmatched.length);
}
writeFileSync(path.join(build, 'client-calls.json'), JSON.stringify(result, null, 1));

}