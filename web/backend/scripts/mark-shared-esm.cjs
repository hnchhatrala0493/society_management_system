/**
 * The portal compiles shared modules from ../../backend/src. backend/package.json declares "type": "module", but this
 * package's tsconfig emits CommonJS for every file, shared ones included: the portal require()s them, and Vercel's
 * Node runtime refuses require() of an ES module (ERR_REQUIRE_ESM), even on Node versions that allow it locally.
 * This post-build step scopes the emitted shared tree as CommonJS so Node does not read it as ESM through the
 * nearest package.json.
 */
const fs = require('node:fs');
const path = require('node:path');

const shared = path.join(__dirname, '..', 'dist', 'backend');
if (!fs.existsSync(shared)) throw new Error('Build output dist/backend is missing; run tsc first');
fs.writeFileSync(path.join(shared, 'package.json'), JSON.stringify({ type: 'commonjs' }) + '\n');
