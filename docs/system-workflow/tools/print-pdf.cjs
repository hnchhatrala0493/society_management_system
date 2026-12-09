/*
 * Prints a system-workflow print source (tools/build/<name>.html) to a PDF with headless Chrome (DevTools protocol):
 * A4, running header and footer with page numbers, selectable text, internal links and a PDF outline.
 * Adapted from docs/api-documentation/tools/print-pdf.cjs (that file is unchanged).
 *
 *   node docs/system-workflow/tools/print-pdf.cjs workflow     -> MyEgate_Complete_System_Workflow.pdf
 *   node docs/system-workflow/tools/print-pdf.cjs role-matrix  -> MyEgate_Role_Permission_Matrix.pdf
 *   (optional second argument: path to Chrome or Edge)
 *
 * Two passes: the first PDF is read back to find the page each contents link points to; those page numbers
 * are written into the contents page and the document is printed again (same layout, so the numbers stay right).
 */
const { spawn } = require('node:child_process');
const { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');

const docs = path.resolve(__dirname, '..');
const name = process.argv[2];
const outputs = { workflow: 'MyEgate_Complete_System_Workflow.pdf', 'role-matrix': 'MyEgate_Role_Permission_Matrix.pdf' };
if (!outputs[name]) throw new Error('Usage: print-pdf.cjs workflow|role-matrix [path-to-chrome]');
const htmlFile = path.join(__dirname, 'build', name + '.html');
const out = path.join(docs, outputs[name]);
const meta = JSON.parse(readFileSync(path.join(__dirname, 'build', name + '-meta.json'), 'utf8'));
const chrome = process.argv[3] ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => existsSync(p));
if (!chrome) throw new Error('Chrome or Edge not found; pass its path as the second argument.');
const escH = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const headerTemplate = `<div style="width:100%;font-size:7px;font-family:Segoe UI,Arial;color:#5b6577;padding:0 13mm;display:flex;justify-content:space-between;">
  <span>${escH(meta.title)}</span><span>Version ${meta.version} · ${meta.date}</span></div>`;
const footerTemplate = `<div style="width:100%;font-size:7px;font-family:Segoe UI,Arial;color:#5b6577;padding:0 13mm;display:flex;justify-content:space-between;">
  <span>Generated from repository commit ${meta.commit} · internal · no credentials or personal data</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;

async function main() {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'myegate-pdf-'));
  const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let text = '';
      const timer = setTimeout(() => reject(new Error('Chrome did not start: ' + text)), 30000);
      browser.stderr.on('data', chunk => { text += chunk; const m = text.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
      browser.on('exit', code => reject(new Error('Chrome exited ' + code + ': ' + text)));
    });
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map(), listeners = [];
    ws.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); }
      else for (const l of listeners) l(msg);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    await s('Page.enable');
    const loaded = new Promise(resolve => listeners.push(msg => { if (msg.method === 'Page.loadEventFired' && msg.sessionId === sessionId) resolve(); }));
    await s('Page.navigate', { url: 'file:///' + htmlFile.replace(/\\/g, '/') });
    await loaded;
    await s('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => true)', awaitPromise: true });

    const print = async () => {
      const { stream } = await s('Page.printToPDF', { landscape: !!meta.landscape, printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate, footerTemplate,
        generateDocumentOutline: true, generateTaggedPDF: true, transferMode: 'ReturnAsStream' });
      const parts = [];
      for (;;) {
        const chunk = await s('IO.read', { handle: stream, size: 4 * 1024 * 1024 });
        parts.push(Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8'));
        if (chunk.eof) break;
      }
      await s('IO.close', { handle: stream });
      return Buffer.concat(parts);
    };

    const first = await print();
    const pages = tocPages(first, meta.tocIds.length);
    console.log('pass 1:', pdfInfo(first).pages, 'pages; contents links resolved:', pages.filter(Boolean).length + '/' + meta.tocIds.length);
    const numbers = Object.fromEntries(meta.tocIds.map((tid, i) => [tid, pages[i] ?? '']));
    await s('Runtime.evaluate', { expression: `(() => { const n = ${JSON.stringify(numbers)}; for (const el of document.querySelectorAll('.toc .pg')) el.textContent = n[el.dataset.for] || ''; return true; })()` });
    const final = await print();
    const check = tocPages(final, meta.tocIds.length);
    const drift = check.filter((p, i) => p !== pages[i]).length;
    writeFileSync(out, final);
    const info = pdfInfo(final);
    console.log('pass 2:', info.pages, 'pages,', (final.length / 1048576).toFixed(1), 'MB; contents page numbers changed between passes:', drift);
    await send('Browser.close').catch(() => {});
    ws.close();
  } finally {
    browser.kill();
    await new Promise(r => setTimeout(r, 500));
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files briefly */ }
  }
}

// ------------------------------------------------------------------ minimal PDF reading (Chrome/Skia output)
/** Objects by number, from the plain and the compressed object streams. */
function objects(buf) {
  const text = buf.toString('latin1');
  const map = new Map();
  const re = /(\d+) 0 obj\s*([\s\S]*?)endobj/g;
  let m;
  while ((m = re.exec(text))) map.set(Number(m[1]), m[2]);
  for (const [, body] of [...map]) {
    if (!/\/Type\s*\/ObjStm/.test(body)) continue;
    const n = Number(body.match(/\/N (\d+)/)[1]), first = Number(body.match(/\/First (\d+)/)[1]);
    const start = body.indexOf('stream') + 6;
    const raw = Buffer.from(body.slice(start + (body[start] === '\r' ? 2 : 1), body.lastIndexOf('endstream')), 'latin1');
    let data;
    try { data = zlib.inflateSync(raw).toString('latin1'); } catch { continue; }
    const header = data.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = header[i * 2], off = header[i * 2 + 1], next = i + 1 < n ? header[(i + 1) * 2 + 1] : data.length - first;
      map.set(num, data.slice(first + off, first + next));
    }
  }
  return map;
}
function pageOrder(map) {
  const catalog = [...map.values()].find(v => /\/Type\s*\/Catalog/.test(v));
  const rootRef = Number(catalog.match(/\/Pages (\d+) 0 R/)[1]);
  const order = [];
  const walk = num => {
    const body = map.get(num);
    if (/\/Type\s*\/Pages/.test(body)) for (const k of body.match(/\/Kids\s*\[([^\]]*)\]/)[1].match(/\d+ 0 R/g) ?? []) walk(Number(k.split(' ')[0]));
    else order.push(num);
  };
  walk(rootRef);
  return order;
}
function pdfInfo(buf) {
  const map = objects(buf);
  return { pages: pageOrder(map).length, map };
}
/** Target page numbers (1-based) of the first `count` internal links, in the order they appear on the contents pages. */
function tocPages(buf, count) {
  const { map } = pdfInfo(buf);
  const order = pageOrder(map);
  const index = new Map(order.map((num, i) => [num, i + 1]));
  // Named destinations: /Dests dictionary or a /Names tree.
  const named = new Map();
  for (const body of map.values()) {
    for (const m of body.matchAll(/\/([^\s/<>[\]()]+)\s*\[\s*(\d+) 0 R\s*\/XYZ/g)) named.set(m[1], Number(m[2]));
    for (const m of body.matchAll(/\(([^)]*)\)\s*\[\s*(\d+) 0 R\s*\/XYZ/g)) named.set(m[1], Number(m[2]));
  }
  const result = [];
  for (const pageNum of order.slice(0, 8)) {
    const page = map.get(pageNum);
    const annots = page.match(/\/Annots\s*\[([^\]]*)\]/);
    if (!annots) continue;
    const links = (annots[1].match(/\d+ 0 R/g) ?? []).map(r => map.get(Number(r.split(' ')[0]))).filter(a => a && /\/Subtype\s*\/Link/.test(a));
    // Contents links run top to bottom, column by column: sort by x column, then by y (descending).
    const placed = links.map(a => {
      const rect = a.match(/\/Rect\s*\[([^\]]*)\]/)[1].trim().split(/\s+/).map(Number);
      let target;
      const direct = a.match(/\/Dest\s*\[\s*(\d+) 0 R/);
      const name = a.match(/\/Dest\s*\/([^\s/<>[\]()]+)/) ?? a.match(/\/Dest\s*\(([^)]*)\)/) ?? a.match(/\/D\s*\(([^)]*)\)/);
      if (direct) target = Number(direct[1]);
      else if (name) target = named.get(name[1]);
      return { x: rect[0], y: rect[1], page: target ? index.get(target) : undefined };
    });
    const colSplit = placed.length ? (Math.min(...placed.map(p => p.x)) + Math.max(...placed.map(p => p.x))) / 2 : 0;
    placed.sort((a, b) => (a.x > colSplit) - (b.x > colSplit) || b.y - a.y);
    for (const p of placed) result.push(p.page);
    if (result.length >= count) break;
  }
  return result.slice(0, count);
}

main().catch(error => { console.error(error); process.exit(1); });
