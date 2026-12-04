/**
 * The portal compiles shared modules from ../../backend/src. backend/package.json declares "type": "module",
 * so tsc (module NodeNext) emits those files as ES modules into dist/backend. At runtime the nearest package.json
 * would be this package's (no "type"), and Node would warn MODULE_TYPELESS_PACKAGE_JSON and re-parse each file.
 * This post-build step scopes the module type to the emitted shared tree, mirroring the source layout.
 * The portal's own output (dist/web) stays CommonJS, which its extensionless imports require.
 */
const fs = require('node:fs');
const path = require('node:path');

const shared = path.join(__dirname, '..', 'dist', 'backend');
const source = path.join(__dirname, '..', '..', '..', 'backend', 'package.json');
const { type } = JSON.parse(fs.readFileSync(source, 'utf8'));
if (!fs.existsSync(shared)) throw new Error('Build output dist/backend is missing; run tsc first');
fs.writeFileSync(path.join(shared, 'package.json'), JSON.stringify({ type: type ?? 'commonjs' }) + '\n');
