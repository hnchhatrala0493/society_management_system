'use strict';
/*
 * Builds the MyEgate system-workflow documentation from tools/content/*.md:
 *   ../MyEgate_Complete_System_Workflow.md       (Markdown, diagrams as Mermaid)
 *   ../MyEgate_System_Flow_Diagrams.md           (Mermaid source of every diagram)
 *   build/workflow.html + build/workflow-meta.json        (print source for the workflow PDF)
 *   build/role-matrix.html + build/role-matrix-meta.json  (print source for the role matrix PDF)
 * Then run tools/print-pdf.cjs for each HTML file.
 *
 *   node docs/system-workflow/tools/build.cjs
 *
 * Documentation tooling only. It reads two role catalogues from the source tree (read-only) so the matrix
 * always matches the code; it writes only inside docs/system-workflow.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const D = require('./diagrams.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(__dirname, '..');
const BUILD = path.join(__dirname, 'build');
const CONTENT = path.join(__dirname, 'content');
const VERSION = '1.0';
const DATE = process.env.DOC_DATE || new Date().toISOString().slice(0, 10);
let COMMIT = 'unknown';
try { COMMIT = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim(); } catch { /* not a git checkout */ }
const AUDIENCE = 'Society operators, client stakeholders and new team members';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const imgData = rel => {
  const file = path.join(ROOT, rel);
  const ext = path.extname(file).slice(1).replace('jpg', 'jpeg');
  return `data:image/${ext};base64,` + fs.readFileSync(file).toString('base64');
};

// ------------------------------------------------------------------ minimal Markdown → HTML
function inline(text) {
  const parts = String(text).replace(/\\\|/g, '|').split(/(`[^`]*`)/);
  return parts.map(p => {
    if (p.startsWith('`') && p.endsWith('`') && p.length > 1) return `<code>${esc(p.slice(1, -1))}</code>`;
    return esc(p)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(“"'>])\*([^*\s][^*]*?)\*(?=[\s).,;:!?”"'<]|$)/g, '$1<em>$2</em>');
  }).join('');
}
const splitRow = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim());
const isListItem = l => /^\s*([-*]|\d+\.)\s+/.test(l);
const indentOf = l => l.match(/^\s*/)[0].length;

function blocks(lines, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const tok = line.trim().match(/^\{\{(.+)\}\}$/);
    if (tok) { out.push(ctx.token(tok[1])); i++; continue; }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { out.push(ctx.heading(h[1].length, h[2])); i++; continue; }
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const head = splitRow(line); i += 2; const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitRow(lines[i++]));
      out.push(`<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
        rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') + '</tbody></table>');
      continue;
    }
    if (line.startsWith('>')) {
      const q = [];
      while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${blocks(q, ctx)}</blockquote>`);
      continue;
    }
    if (isListItem(line)) {
      const base = indentOf(line); const ordered = /^\s*\d+\./.test(line); const items = [];
      while (i < lines.length) {
        const l = lines[i];
        if (isListItem(l) && indentOf(l) === base) { items.push([l.replace(/^\s*([-*]|\d+\.)\s+/, '')]); i++; continue; }
        if (!l.trim()) {
          let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
          if (j < lines.length && indentOf(lines[j]) > base) { items[items.length - 1].push(''); i++; continue; }
          break;
        }
        if (indentOf(l) > base) { items[items.length - 1].push(l.slice(Math.min(indentOf(l), base + (ordered ? 3 : 2)))); i++; continue; }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>` + items.map(([first, ...rest]) => {
        const restHtml = rest.some(r => r.trim()) ? blocks(rest, ctx) : '';
        return `<li>${inline(first)}${restHtml}</li>`;
      }).join('') + `</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s/.test(lines[i]) && !lines[i].trim().startsWith('|') && !isListItem(lines[i]) &&
      !lines[i].startsWith('>') && !/^\{\{.+\}\}$/.test(lines[i].trim())) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('\n');
}

// ------------------------------------------------------------------ shared pieces
const flowById = Object.fromEntries(D.FLOWS.map(f => [f.id, f]));
const content = fs.readdirSync(CONTENT).filter(f => f.endsWith('.md')).sort().map(f => fs.readFileSync(path.join(CONTENT, f), 'utf8').replace(/\r\n/g, '\n')).join('\n\n');
const flowNumber = id => D.FLOWS.findIndex(f => f.id === id) + 1;

const ARCH_MERMAID = ['flowchart TB',
  '  AP["Admin Portal (web)"] --> AA["Admin API · web/backend · /api/v1"]',
  '  LP["Landing website"] -. "demo requests, public configuration" .-> AA',
  '  RA["Resident App (Expo)"] --> RS["Resident API · backend · /api/v1"]',
  '  GA["Guard App (Expo)"] --> GS["Guard API · guard-app/backend · /api/v1/guard"]',
  '  AA --> DB[("MongoDB · one shared database")]', '  RS --> DB', '  GS --> DB',
  '  AA -.-> SMS["SMS providers (OTP, invitations)"]', '  RS -.-> SMS', '  GS -.-> PUSH["Expo push + Socket.IO"]', '  AA -.-> R[("Redis · OTP challenges, rate limits")]', '  RS -.-> R'].join('\n');
const mermaid = src => '```mermaid\n' + src + '\n```';

// ------------------------------------------------------------------ Markdown outputs
function markdownOut() {
  const legend = '**Reading the flowcharts.** Each column (lane) is an application or service: Admin Portal, Admin API, Resident App, Resident API, Guard App, Guard API, MongoDB, SMS / push provider, or the society office calling an API directly. Rounded boxes are start and end points, rectangles are steps (with the screen or API underneath), diamonds are checks, cylinders are data written, and red boxes are errors shown to the user.';
  const tokenMd = t => {
    if (t === 'pagebreak') return '';
    if (t === 'arch') return mermaid(ARCH_MERMAID);
    if (t === 'screens') return '![Resident App home](../../landingPage/resident-preview.png)\n\n*Resident App home (product preview image from the repository; development data, shown before a society is connected).*';
    if (t === 'er') return mermaid(D.erMermaid());
    if (t === 'diagram-legend') return legend;
    if (t === 'all-diagrams') return D.FLOWS.map((f, i) => `## 11.${i + 1} ${f.title}\n\nDescribed in Section ${f.section}.${f.note ? ' ' + f.note : ''}\n\n${mermaid(D.renderMermaid(f))}`).join('\n\n');
    if (t === 'diagram:structure') return mermaid(D.structureMermaid());
    if (t.startsWith('diagram:')) { const f = flowById[t.slice(8)]; return `*Flowchart ${'11.' + flowNumber(f.id)}: ${f.title}*\n\n${mermaid(D.renderMermaid(f))}`; }
    if (t.startsWith('screenshot:')) { const [p, cap] = t.slice(11).split('|'); return `![${cap}](../../${p})\n\n*${cap}*`; }
    throw new Error('unknown token ' + t);
  };
  const body = content.replace(/^\{\{(.+)\}\}$/gm, (_, t) => tokenMd(t)).replace(/\n{3,}/g, '\n\n');
  const toc = [...body.matchAll(/^(#{1,2}) (.+)$/gm)].map(m => (m[1] === '#' ? '- ' : '  - ') + m[2]).join('\n');
  const main = `# MyEgate – Complete System Workflow & Operational Documentation

| | |
|---|---|
| Version | ${VERSION} |
| Generated | ${DATE} |
| Source | Repository commit \`${COMMIT}\` |
| Audience | ${AUDIENCE} |
| Companion files | \`MyEgate_Complete_System_Workflow.pdf\`, \`MyEgate_Role_Permission_Matrix.pdf\`, \`MyEgate_System_Flow_Diagrams.md\` |

This document describes how MyEgate works **today**, traced from the source code. Diagrams are written in Mermaid (rendered by GitHub, GitLab, VS Code and most Markdown viewers). No credentials, tokens or personal data appear in it.

## Contents

${toc}

${body}
`;
  fs.writeFileSync(path.join(OUT, 'MyEgate_Complete_System_Workflow.md'), main);

  const lanes = Object.values(D.LANES).map(l => `| ${l.name} | \`${l.color}\` |`).join('\n');
  const flows = D.FLOWS.map((f, i) => `## ${i + 1}. ${f.title}\n\nWorkflow: Section ${f.section} of the system workflow document.${f.note ? '\n\n> ' + f.note : ''}\n\n${mermaid(D.renderMermaid(f))}`).join('\n\n');
  const diagrams = `# MyEgate – System Flow Diagrams

Version ${VERSION} · generated ${DATE} · repository commit \`${COMMIT}\`

The ten end-to-end flowcharts of the MyEgate platform, plus the society structure, the database relationships and the platform architecture, as Mermaid source. The same diagrams appear as drawings in \`MyEgate_Complete_System_Workflow.pdf\` (Section 11). Every step names the application that performs it and, where one is called, the API endpoint; every error box shows a code the server actually returns.

${legend}

| Lane | Colour in the PDF |
|---|---|
${lanes}

## Contents

${D.FLOWS.map((f, i) => `${i + 1}. ${f.title}`).join('\n')}
11. Society structure hierarchy
12. Database relationships
13. Platform architecture

${flows}

## 11. Society structure hierarchy

${mermaid(D.structureMermaid())}

## 12. Database relationships

${mermaid(D.erMermaid())}

## 13. Platform architecture

${mermaid(ARCH_MERMAID)}
`;
  fs.writeFileSync(path.join(OUT, 'MyEgate_System_Flow_Diagrams.md'), diagrams);
}

// ------------------------------------------------------------------ print HTML (shared style)
const CSS = (landscape) => `
@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 15mm 13mm 15mm 13mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 9.4pt; line-height: 1.42; color: #1f2328; margin: 0; }
h1 { font-size: 19pt; color: #0b2e6b; margin: 0 0 9pt; padding-bottom: 5pt; border-bottom: 2.5px solid #1f5fbf; break-before: page; break-after: avoid; }
h2 { font-size: 13pt; color: #0b2e6b; margin: 15pt 0 6pt; break-after: avoid; }
h3 { font-size: 11pt; color: #1f2328; margin: 12pt 0 5pt; break-after: avoid; }
h4 { font-size: 10pt; margin: 10pt 0 4pt; break-after: avoid; }
p { margin: 0 0 6pt; } ul, ol { margin: 0 0 6pt; padding-left: 17pt; } li { margin: 1.5pt 0; } li > ul, li > ol { margin: 2pt 0; }
code { font-family: Consolas, 'Courier New', monospace; font-size: 8.4pt; background: #f2f4f7; border-radius: 3px; padding: 0 2.5px; overflow-wrap: anywhere; }
table { width: 100%; border-collapse: collapse; margin: 4pt 0 9pt; font-size: 8.3pt; line-height: 1.35; }
thead { display: table-header-group; }
th { background: #1f3f73; color: #fff; text-align: left; font-weight: 600; padding: 4pt 5pt; border: 1px solid #1f3f73; }
td { padding: 3.5pt 5pt; border: 1px solid #d0d7de; vertical-align: top; overflow-wrap: anywhere; }
tbody tr:nth-child(even) td { background: #f6f8fa; }
tr { break-inside: avoid; }
td code { font-size: 7.8pt; }
blockquote { margin: 6pt 0 9pt; padding: 7pt 10pt; border-left: 4px solid #d1242f; background: #fff5f5; }
blockquote p:last-child { margin: 0; }
figure { margin: 8pt 0 10pt; text-align: center; break-inside: avoid; }
figure svg { width: 100%; height: auto; }
figure.flow { break-before: page; }
figure.flow svg { max-height: 226mm; }
figure.shot img { max-width: 100%; max-height: 105mm; border: 1px solid #d0d7de; border-radius: 6px; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
figure.shot.phone img { max-height: 120mm; }
figcaption { font-size: 8.2pt; color: #57606a; margin-top: 4pt; font-style: italic; }
.flowhead { break-before: page; }
.flowhead + .flowmeta + figure.flow { break-before: avoid; }
.flowmeta { font-size: 8.6pt; color: #57606a; margin-bottom: 4pt; }
.cover { height: 262mm; display: flex; flex-direction: column; justify-content: space-between; ${landscape ? 'height: 178mm;' : ''} }
.cover .brand { height: 18mm; }
.cover h1.title { break-before: avoid; border: 0; font-size: ${landscape ? 26 : 27}pt; line-height: 1.15; color: #0b2e6b; margin: 8mm 0 3mm; padding: 0; }
.cover .subtitle { font-size: 13pt; color: #3d4b5f; margin-bottom: 8mm; }
.cover .hero { width: 100%; max-height: ${landscape ? 62 : 92}mm; object-fit: cover; border-radius: 8px; }
.cover table.meta { width: auto; font-size: 9.5pt; }
.cover table.meta td { border: 0; padding: 2pt 12pt 2pt 0; background: none !important; }
.cover table.meta td:first-child { color: #57606a; }
.cover .band { height: 5px; background: linear-gradient(90deg, #1f5fbf, #1a7f37, #b4520f); border-radius: 3px; }
.toc h1 { break-before: page; }
.toc a { display: flex; align-items: baseline; color: #1f2328; text-decoration: none; padding: 1.6pt 0; }
.toc a .t { flex: 0 1 auto; } .toc a .dots { flex: 1; border-bottom: 1px dotted #9aa4b2; margin: 0 4pt; transform: translateY(-3pt); }
.toc a .pg { flex: 0 0 auto; min-width: 16pt; text-align: right; }
.toc a.l1 { font-weight: 600; margin-top: 4pt; font-size: 10pt; } .toc a.l2 .t { padding-left: 14pt; font-size: 9pt; }
.roles { font-size: 7.9pt; } .roles td:nth-child(2) code { white-space: nowrap; overflow-wrap: normal; font-size: 7.3pt; }
.m td:first-child, .m td:first-child code { white-space: nowrap; overflow-wrap: normal; }
.m td.c { text-align: center; font-size: 9.5pt; padding: 2pt 2pt; } .m th.c { text-align: center; }
.m td.y { color: #1a7f37; font-weight: 700; } .m td.g { color: #9a6700; font-weight: 700; } .m td.n { color: #c5ccd3; }
.m td.grp { background: #e7edf6 !important; font-weight: 700; color: #0b2e6b; }
.key { display: inline-block; margin-right: 14pt; }
`;

function buildDoc({ title, subtitle, landscape, bodyHtml, headings, cover }) {
  const tocIds = headings.map(h => h.id);
  const toc = `<section class="toc"><h1 id="contents">Contents</h1>${headings.map(h => `<a class="l${h.level}" href="#${h.id}"><span class="t">${esc(h.text)}</span><span class="dots"></span><span class="pg" data-for="${h.id}"></span></a>`).join('')}</section>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS(landscape)}</style></head><body>${cover}${toc}${bodyHtml}</body></html>`;
  return { html, meta: { title, subtitle, date: DATE, commit: COMMIT, version: VERSION, landscape, tocIds } };
}

function coverHtml({ title, subtitle, landscape, extra }) {
  return `<section class="cover"><div><img class="brand" src="${imgData('landingPage/myegate-brand.png')}" alt="MyEgate"><div class="band" style="margin-top:6mm"></div>
<h1 class="title">${esc(title)}</h1><div class="subtitle">${esc(subtitle)}</div>
<img class="hero" src="${imgData('landingPage/gate-preview.webp')}" alt=""></div>
<div><table class="meta"><tr><td>Version</td><td><strong>${VERSION}</strong></td></tr><tr><td>Generated</td><td>${DATE}</td></tr>
<tr><td>Source</td><td>Repository commit <code>${COMMIT}</code> (documents the code as implemented at that commit)</td></tr>
<tr><td>Prepared for</td><td>${AUDIENCE}</td></tr>${extra || ''}
<tr><td>Classification</td><td>Internal. Contains no credentials, tokens or personal data.</td></tr></table><div class="band" style="margin-top:5mm"></div></div></section>`;
}

// ------------------------------------------------------------------ workflow PDF source
function workflowHtml() {
  const headings = [];
  const seen = new Set();
  const mkId = text => {
    const m = text.match(/^(\d+(?:\.\d+)*)\.?\s/);
    let id = m ? 's' + m[1].replace(/\./g, '-') : 'h-' + text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    while (seen.has(id)) id += '-x';
    seen.add(id); return id;
  };
  const ctx = {
    heading(level, text) {
      const id = mkId(text);
      if (level <= 2) headings.push({ level, text, id });
      return `<h${level} id="${id}">${inline(text)}</h${level}>`;
    },
    token(t) {
      if (t === 'pagebreak') return '';
      if (t === 'arch') return `<figure>${D.archSvg()}<figcaption>Platform architecture: four applications, three backend services, one shared MongoDB database.</figcaption></figure>`;
      if (t === 'screens') return `<figure class="shot phone"><img src="${imgData('landingPage/resident-preview.png')}" alt="Resident App home"><figcaption>Resident App home (product preview image from the repository; development data, shown before a society is connected).</figcaption></figure>`;
      if (t === 'er') return `<figure>${D.erSvg()}<figcaption>Main collections and how they reference each other.</figcaption></figure>`;
      if (t === 'diagram-legend') return `<figure>${D.LEGEND_SVG}<figcaption>Legend. Lane colours: blue = Admin Portal and Admin API, green = Resident App and Resident API, orange = Guard App and Guard API, purple = society office calling an API directly or an SMS / push provider, grey = MongoDB.</figcaption></figure>`;
      if (t === 'all-diagrams') return D.FLOWS.map((f, i) => {
        const text = `11.${i + 1} ${f.title}`; const id = mkId(text); headings.push({ level: 2, text, id });
        return `<h2 class="flowhead" id="${id}">${esc(text)}</h2><div class="flowmeta">Described in Section ${esc(f.section)}.${f.note ? ' <strong>' + esc(f.note) + '</strong>' : ''}</div><figure class="flow" style="break-before:avoid">${D.renderSvg(f)}</figure>`;
      }).join('\n');
      if (t === 'diagram:structure') return `<figure>${D.structureSvg()}<figcaption>Society structure: records owned by a society, and who uses them.</figcaption></figure>`;
      if (t.startsWith('diagram:')) { const f = flowById[t.slice(8)]; return `<figure class="flow">${D.renderSvg(f)}<figcaption>Flowchart 11.${flowNumber(f.id)}: ${esc(f.title)}. Legend in Section 11.</figcaption></figure>`; }
      if (t.startsWith('screenshot:')) { const [p, cap] = t.slice(11).split('|'); return `<figure class="shot"><img src="${imgData(p)}" alt="${esc(cap)}"><figcaption>${esc(cap)}</figcaption></figure>`; }
      throw new Error('unknown token ' + t);
    },
  };
  const body = blocks(content.split('\n'), ctx);
  const title = 'MyEgate – Complete System Workflow & Operational Documentation';
  const subtitle = 'How the Admin Portal, Resident App and Guard App work together today: set-up, onboarding, roles, daily operations, flowcharts, API and data reference, troubleshooting and an implemented-vs-missing audit.';
  return buildDoc({ title, subtitle, landscape: false, bodyHtml: body, headings, cover: coverHtml({ title, subtitle, landscape: false }) });
}

// ------------------------------------------------------------------ role matrix PDF source
async function roleMatrixHtml() {
  const portal = await import('file:///' + path.join(ROOT, 'web/backend/src/role-catalog.ts').replace(/\\/g, '/'));
  const central = await import('file:///' + path.join(ROOT, 'backend/src/access/catalog.ts').replace(/\\/g, '/'));
  const headings = []; const parts = [];
  const H = (level, text, id) => { headings.push({ level, text, id }); parts.push(`<h${level} id="${id}">${esc(text)}</h${level}>`); };
  const P = html => parts.push(html);

  H(1, '1. How to read this matrix', 'r1');
  P(`<p>MyEgate enforces two role systems on the server. Both matrices below are generated directly from the source code at commit <code>${COMMIT}</code>:</p><ul>
<li><strong>Portal roles</strong> (<code>web/backend/src/role-catalog.ts</code>): what an office user may do in the <strong>Admin Portal</strong> for one society (Section 3).</li>
<li><strong>API roles</strong> (<code>backend/src/access/catalog.ts</code>): what an account may do in the <strong>Resident API</strong> and <strong>Guard API</strong>, with a scope (Section 5). Residents and guards get these roles from their membership or guard record; office users get them from their portal grant.</li></ul>
<p>Permissions actually available are further reduced by the platform feature switches, the society's module configuration and society settings (for example maintenance, amenities, parking, billing and daily help can be switched off). Disabling a module removes all of its permissions, including write actions.</p>`);

  H(1, '2. Roles at a glance', 'r2');
  P(`<p>There is no separate <strong>Secretary</strong> base role: Chairman and Secretary are custom-role templates based on Committee Member; Treasurer is based on Accountant; Helpdesk Executive on Facility Manager (<code>customTemplates</code>). Custom roles can hold at most the base role's permissions plus its grantable ones.</p><table class="roles"><thead><tr><th>Role</th><th>Code</th><th>How the role is assigned</th><th>Sign-in</th><th>Application</th><th>Key rights and limits</th></tr></thead><tbody>
<tr><td><strong>Super Admin</strong></td><td><code>SUPER_ADMIN</code></td><td>Platform operator: user id in <code>PORTAL_PLATFORM_ADMIN_IDS</code>, or <code>platformRoles: SUPER_ADMIN</code> on the user. No screen or API assigns it.</td><td>Mobile OTP</td><td>Admin Portal (platform area)</td><td>Registers and manages societies, Society Admins, roles and platform settings. Not a society member: society-office actions need a society grant.</td></tr>
<tr><td><strong>Society Admin</strong></td><td><code>SOCIETY_ADMIN</code></td><td>Super Admin assigns by mobile number (approved or pending), or committee invitation with position ADMINISTRATOR</td><td>Mobile OTP</td><td>Admin Portal; Resident App society settings if also a resident</td><td>All portal permissions of the society. Only role that may approve or reject residents, manage the service directory, write society settings and set-up records.</td></tr>
<tr><td><strong>Society Manager</strong></td><td><code>SOCIETY_MANAGER</code></td><td>Committee invitation with position MANAGER, or Super Admin (Roles and Permissions)</td><td>Mobile OTP</td><td>Admin Portal</td><td>Society operations except resident decisions, service directory management, billing management and daily help (the last two grantable).</td></tr>
<tr><td><strong>Committee Member</strong> (custom: Chairman, Secretary)</td><td><code>COMMITTEE_MEMBER</code></td><td>Committee invitation (CHAIRMAN, SECRETARY, TREASURER, MEMBER), or Super Admin</td><td>Mobile OTP</td><td>Admin Portal</td><td>Dashboard, notices and events (read). Notice and event management only when granted to the role or a custom role.</td></tr>
<tr><td><strong>Accountant</strong> (custom: Treasurer)</td><td><code>ACCOUNTANT</code></td><td>Super Admin (Roles and Permissions)</td><td>Mobile OTP</td><td>Admin Portal</td><td>Dashboard; billing only when granted.</td></tr>
<tr><td><strong>Security Supervisor</strong></td><td><code>SECURITY_SUPERVISOR</code></td><td>Super Admin (Roles and Permissions)</td><td>Mobile OTP</td><td>Admin Portal</td><td>Visitors, deliveries, parking (read), guard management, pre-approved passes, delivery logging; daily help when granted. Notified on visitor escalations.</td></tr>
<tr><td><strong>Facility Manager</strong> (custom: Helpdesk Executive)</td><td><code>MAINTENANCE_MANAGER</code></td><td>Super Admin (Roles and Permissions)</td><td>Mobile OTP</td><td>Admin Portal</td><td>Maintenance requests (read, create). Mapped to API role MAINTENANCE_STAFF.</td></tr>
<tr><td><strong>Flat Owner</strong></td><td><code>RESIDENT_OWNER</code></td><td>Office approves a membership as OWNER, or a Society Admin adds the resident</td><td>Password / MPIN (first: SMS OTP or office code)</td><td>Resident App</td><td>Flat-scoped: approve visitors, invitations, deliveries, family, vehicles, daily help; society notices.</td></tr>
<tr><td><strong>Tenant</strong></td><td><code>RESIDENT_TENANT</code></td><td>Office approves a membership as TENANT, or adds the resident</td><td>Same as owner</td><td>Resident App</td><td>Same grants as owner.</td></tr>
<tr><td><strong>Family Member</strong></td><td><code>FAMILY_MEMBER</code></td><td><strong>No implemented flow creates this membership.</strong> Family members in the app are household records without sign-in.</td><td>—</td><td>—</td><td>Role and grants exist in the catalogue only.</td></tr>
<tr><td><strong>Security Guard</strong></td><td><code>SECURITY_GUARD</code></td><td>Office enrols the guard through the API (no portal screen)</td><td>First: SMS OTP or office code; then password / MPIN</td><td>Guard App</td><td>Gate operations at authorized gates during a shift. Never approves visitors.</td></tr>
</tbody></table>`);

  H(1, '3. Admin Portal permission matrix', 'r3');
  const roles = portal.roles;
  const names = { SUPER_ADMIN: 'Super Admin', ...portal.templateNames };
  P(`<p><span class="key"><strong style="color:#1a7f37">●</strong> held by default</span><span class="key"><strong style="color:#9a6700">◐</strong> grantable by Super Admin (to the role or to a custom role based on it)</span><span class="key"><span style="color:#c5ccd3">–</span> never</span><span class="key"><strong>SA-only</strong>: the server also requires the Society Admin role</span></p>`);
  const cats = [...new Set(portal.permissionCatalog.map(p => p.category))];
  let rows = '';
  for (const cat of cats) {
    rows += `<tr><td class="grp" colspan="${roles.length + 3}">${esc(cat)}</td></tr>`;
    for (const p of portal.permissionCatalog.filter(x => x.category === cat)) {
      const saOnly = /requires Society Admin access/.test(p.description);
      rows += `<tr><td><code>${esc(p.code)}</code>${saOnly ? ' <strong>SA-only</strong>' : ''}</td><td>${esc(p.module)} · ${esc(p.action)}</td>` + roles.map(r => {
        const has = portal.rolePermissions[r].includes(p.code); const can = (portal.grantablePermissions[r] || []).includes(p.code);
        return has ? '<td class="c y">●</td>' : can ? '<td class="c g">◐</td>' : '<td class="c n">–</td>';
      }).join('') + `<td>${esc(p.description)}</td></tr>`;
    }
  }
  P(`<table class="m"><thead><tr><th>Permission</th><th>Module · action</th>${roles.map(r => `<th class="c">${esc(names[r])}</th>`).join('')}<th style="width:30%">What it allows</th></tr></thead><tbody>${rows}</tbody></table>`);

  H(2, '3.1 Custom role templates', 'r3-1');
  P(`<table><thead><tr><th>Template</th><th>Based on</th><th>Default permissions</th><th>May also be given</th></tr></thead><tbody>${portal.customTemplates.map(t =>
    `<tr><td><strong>${esc(t.name)}</strong></td><td>${esc(names[t.base])} (<code>${t.base}</code>)</td><td>${portal.rolePermissions[t.base].map(c => `<code>${c}</code>`).join(' ')}</td><td>${(portal.grantablePermissions[t.base] || []).map(c => `<code>${c}</code>`).join(' ') || '—'}</td></tr>`).join('')}</tbody></table>
<p>Custom roles are created and assigned by Super Admin in <em>Roles and Permissions</em> (<code>/api/v1/societies/{societyId}/roles…</code>, <code>POST /api/v1/societies/{societyId}/users/{userId}/roles</code>). Other users receive <code>403 PLATFORM_ACCESS_REQUIRED</code>.</p>`);

  H(1, '4. Screens and approval rights', 'r4');
  P(`<table><thead><tr><th>Decision or screen</th><th>Who may do it</th><th>Enforced by</th></tr></thead><tbody>
<tr><td>Register a society, change its status, assign Society Admins</td><td>Super Admin</td><td><code>/super-admin/*</code> routes return <code>ADMIN_ACCESS_REQUIRED</code> to others</td></tr>
<tr><td>Configure structure (blocks, floors, flats, gates, parking, amenities, emergency contacts)</td><td>Super Admin (any society); Society Admin (active society only)</td><td><code>writableIds</code>, <code>web/backend/src/setup/service.ts</code></td></tr>
<tr><td>Approve, reject or ask for information on a membership request</td><td>Society Admin with <code>residents:approve</code> / <code>residents:reject</code>; never for their own request</td><td><code>web/backend/src/resident-onboarding-admin.ts</code> (<code>SELF_REVIEW</code>)</td></tr>
<tr><td>Add a resident to a flat</td><td><code>residents:create</code>: approved at once if the creator is a Society Admin, otherwise pending</td><td><code>POST /api/v1/admin/residents</code></td></tr>
<tr><td>Enrol a guard, authorize gates, schedule shifts</td><td><code>security:manage</code> (Admin API) or <code>guards:manage</code> (Resident API): Society Admin, Society Manager, Security Supervisor. <strong>API only; no screen.</strong></td><td><code>web/backend/src/guard-management.ts</code></td></tr>
<tr><td>Issue a one-time activation or reset code</td><td><code>residents:approve</code> or <code>security:manage</code></td><td><code>POST /api/v1/admin/users/{id}/credential-codes</code></td></tr>
<tr><td>Approve or reject a visitor at the gate</td><td>An approved, current member of <strong>that flat</strong> (owner, tenant, family member) with <code>visitors:approve</code>. Society staff and guards cannot.</td><td><code>backend/src/visitors/visits.ts</code> (<code>FORBIDDEN</code>: "Only a member of this flat can decide")</td></tr>
<tr><td>Receive visitor escalations</td><td>Society Admin, Society Manager, Security Supervisor, the guard's supervisor; residents get a reminder</td><td>Guard API escalation service</td></tr>
<tr><td>Gate operations (entry, check-in, check-out, scanning, deliveries)</td><td>Security Guard on duty at an authorized gate</td><td>Guard API (<code>GUARD_SHIFT_REQUIRED</code>, <code>GATE_NOT_ASSIGNED</code>)</td></tr>
</tbody></table>`);

  H(1, '5. Resident and Guard API permission matrix', 'r5');
  const codes = central.roleCodes;
  P(`<p>Cells show the <strong>scope</strong> of each default grant: <strong>F</strong> = the caller's flat, <strong>S</strong> = the society, <strong>P</strong> = the whole platform; <span style="color:#c5ccd3">–</span> = not granted. A society may narrow or extend a role through a role document, never above the role's maximum scope. ${'Rank'} decides who may assign whom (Section 6).</p>`);
  let crow = '';
  for (const code of central.permissionCodes) {
    crow += `<tr><td><code>${esc(code)}</code></td><td>${esc(central.permissionCatalog[code])}</td>` + codes.map(r => {
      const g = central.roleCatalog[r].grants.find(x => x.code === code);
      return g ? `<td class="c y">${g.scope[0]}</td>` : '<td class="c n">–</td>';
    }).join('') + '</tr>';
  }
  P(`<table class="m"><thead><tr><th>Permission</th><th>Meaning</th>${codes.map(r => `<th class="c" style="font-size:7pt">${esc(central.roleCatalog[r].name)}${r === 'FAMILY_MEMBER' ? ' *' : ''}</th>`).join('')}</tr></thead><tbody>${crow}
<tr><td colspan="2"><strong>Rank</strong> · maximum scope</td>${codes.map(r => `<td class="c" style="font-size:7.5pt">${central.roleCatalog[r].rank}<br>${central.roleCatalog[r].maxScope[0]}</td>`).join('')}</tr></tbody></table>
<p>* No implemented flow creates a <code>FAMILY_MEMBER</code> membership (Section 2).</p><p>These are catalogue defaults. Some services add checks on top: a visitor decision also requires the caller to be a member of that flat (<code>backend/src/visitors/visits.ts:110</code>), so the platform-wide <code>visitors:approve</code> grant of Super Admin does not let anyone outside the household approve a visitor. Portal-only roles (Accountant, Facility Manager) reach these APIs only through the mapping in Section 6.1.</p>`);

  H(1, '6. Role assignment rules', 'r6');
  P(`<table><thead><tr><th>Assigner (API role)</th><th>May assign</th></tr></thead><tbody>${Object.entries(central.assignable).map(([k, v]) => `<tr><td><strong>${esc(central.roleCatalog[k].name)}</strong> (<code>${k}</code>)</td><td>${v.map(c => `<code>${c}</code>`).join(' ')}</td></tr>`).join('')}</tbody></table>
<ul><li>Resident roles come only from membership approval; Super Admin only from the platform operator. Neither is assignable through the API.</li><li>Nobody can assign a role at or above their own rank.</li></ul>`);
  H(2, '6.1 Portal grant → API role mapping', 'r6-1');
  P(`<table><thead><tr><th>Portal grant role</th><th>API role used by the Resident and Guard APIs</th></tr></thead><tbody>${Object.entries(central.grantRoleMap).map(([k, v]) => `<tr><td><code>${k}</code></td><td>${v ? `<code>${v}</code>` : '— (no API role)'}</td></tr>`).join('')}</tbody></table>`);

  const title = 'MyEgate – Role & Permission Matrix';
  const subtitle = 'Who can do what in the Admin Portal, Resident App and Guard App, generated from the role catalogues in the source code.';
  return buildDoc({ title, subtitle, landscape: true, bodyHtml: parts.join('\n'), headings, cover: coverHtml({ title, subtitle, landscape: true }) });
}

// ------------------------------------------------------------------ main
(async () => {
  fs.mkdirSync(BUILD, { recursive: true });
  markdownOut();
  const w = workflowHtml();
  fs.writeFileSync(path.join(BUILD, 'workflow.html'), w.html);
  fs.writeFileSync(path.join(BUILD, 'workflow-meta.json'), JSON.stringify(w.meta, null, 1));
  const r = await roleMatrixHtml();
  fs.writeFileSync(path.join(BUILD, 'role-matrix.html'), r.html);
  fs.writeFileSync(path.join(BUILD, 'role-matrix-meta.json'), JSON.stringify(r.meta, null, 1));
  console.log('built: workflow headings', w.meta.tocIds.length, '· role matrix headings', r.meta.tocIds.length, '· commit', COMMIT, '· date', DATE);
})().catch(e => { console.error(e); process.exit(1); });
