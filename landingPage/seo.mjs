import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { loadEnv } from 'vite';

const pages = JSON.parse(await readFile(new URL('./page-metadata.json', import.meta.url), 'utf8'));
const env = { ...loadEnv('production', process.cwd()), ...process.env };
const site = env.VITE_SITE_URL?.trim() ? new URL(env.VITE_SITE_URL).origin : '';
const template = await readFile('dist/index.html', 'utf8');
const escape = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
if (site) await copyFile('social-preview.png', 'dist/social-preview.png');
for (const [route, [title, description]] of Object.entries(pages)) {
  const url = site && site + route;
  const schema = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'MyEgate',
    applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Android, iOS', description, ...(site ? { url: site } : {}) };
  const tags = [
    '<meta name="twitter:title" content="' + escape(title + ' | MyEgate') + '">',
    '<meta name="twitter:description" content="' + escape(description) + '">',
    ...(url ? ['<link rel="canonical" href="' + escape(url) + '">', '<meta property="og:url" content="' + escape(url) + '">',
      '<meta property="og:image" content="' + escape(site) + '/social-preview.png">',
      '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">',
      '<meta property="og:image:alt" content="MyEgate. Smart Living. Secure Community.">',
      '<meta name="twitter:image" content="' + escape(site) + '/social-preview.png">'] : []),
    ...(route === '/' ? ['<script type="application/ld+json">' + JSON.stringify(schema).replaceAll('<', '\\u003c') + '</script>'] : []),
  ];
  const html = template.replace(/<title>.*?<\/title>/, '<title>' + escape(title + ' | MyEgate') + '</title>')
    .replace(/(<meta property="og:title" content=")[^"]*/, '$1' + escape(title + ' | MyEgate'))
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*/g, '$1' + escape(description))
    .replace('</head>', tags.join('\n') + '\n</head>');
  const target = 'dist' + (route === '/' ? '' : route);
  await mkdir(target, { recursive: true });
  await writeFile(target + '/index.html', html);
}
await writeFile('dist/robots.txt', site ? 'User-agent: *\nAllow: /\nSitemap: ' + site + '/sitemap.xml\n' : 'User-agent: *\nDisallow: /\n');
await writeFile('dist/sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  (site ? Object.keys(pages).map(route => '<url><loc>' + escape(site + route) + '</loc></url>').join('') : '') + '</urlset>\n');
