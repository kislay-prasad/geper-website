/**
 * verify-dist.mjs — fails the build if the built site contains:
 *   1. Temporary Stitch/prototype dependencies (CDN Tailwind, googleusercontent images, template tokens, Google icon font)
 *   2. Placeholder/broken navigation (href="#" in nav/footer, links to pages that were not built)
 *   3. Missing local assets referenced by <img>, <script>, <link>
 *   4. Unsupported claims that must never appear in production copy (rules in claims.ts), in page text
 *      and in SOMA's lazy-loaded FAQ data (with only GEPER's approved terminology set aside there)
 *   5. Canonical URLs that are not the served URL, missing social image, sitemap, robots.txt,
 *      favicon.ico, or a dist/_headers without a Content-Security-Policy
 * Run automatically by `npm run build`.
 */
import { scanClaims, SOMA_APPROVED_TERMS, PAGE_APPROVED_TERMS } from './claims.ts';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname, resolve } from 'node:path';

const DIST = resolve(process.cwd(), 'dist');
if (!existsSync(DIST)) { console.error('verify-dist: dist/ not found — run astro build first'); process.exit(1); }

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(DIST);
const html = files.filter((f) => extname(f) === '.html');
const textFiles = files.filter((f) => ['.html', '.css', '.js', '.mjs', '.txt', '.xml'].includes(extname(f)));

const failures = [];
const fail = (file, msg) => failures.push(`${relative(DIST, file)}: ${msg}`);

/* 1 ─ Stitch / prototype remnants (any text asset) */
const FORBIDDEN_SOURCES = [
  [/cdn\.tailwindcss\.com/i, 'Tailwind CDN script'],
  [/googleusercontent\.com/i, 'hotlinked Stitch image (googleusercontent)'],
  [/\{\{DATA:[A-Z_]+:[A-Z0-9_]+\}\}/, 'Stitch template token'],
  [/STITCH_THREEJS_(START|END)/, 'Stitch Three.js marker'],
  [/Material\+Symbols/i, 'Material Symbols icon font'],
  [/fonts\.googleapis\.com/i, 'Google Fonts request (fonts must be self-hosted)'],
  [/ajax\.googleapis\.com\/ajax\/libs\/threejs/i, 'Three.js from CDN'],
  [/aida-public/i, 'Stitch asset path'],
];
for (const f of textFiles) {
  const s = readFileSync(f, 'utf8');
  for (const [re, label] of FORBIDDEN_SOURCES) if (re.test(s)) fail(f, `forbidden: ${label}`);
}

/* 2 ─ Claims that must not exist in production copy (HTML text only; rules live in claims.ts) */
const textOf = (h) => h
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[a-z]+;/g, ' ')
  .replace(/\s+/g, ' ');
for (const f of html) {
  // Pages are checked against every rule. The only exceptions are the exact terms approved for that one page (PAGE_APPROVED_TERMS).
  const pageTerms = PAGE_APPROVED_TERMS[f.split(/[\\/]/).pop()];
  for (const hit of scanClaims(textOf(readFileSync(f, 'utf8')), pageTerms ? { approvedTerms: pageTerms } : {})) fail(f, `forbidden claim: ${hit.label} — "${hit.match}"`);
}

/* 2b ─ SOMA's FAQ. Its text is delivered in a lazy-loaded script, so the page scan above never sees
   it; the same rules are applied to the data it is built from, with only GEPER's approved terminology
   set aside (SOMA_APPROVED_TERMS in claims.ts). What ships is then checked against what was checked. */
{
  const { somaEntries, somaTopics, somaCopy } = await import('../src/data/soma-faq.ts');
  const visible = [];
  for (const e of somaEntries) {
    visible.push([`SOMA ${e.id} (question)`, e.question]);
    visible.push([`SOMA ${e.id} (answer)`, e.answer.join(' ')]);
    for (const l of e.links ?? []) visible.push([`SOMA ${e.id} (link)`, l.label]);
  }
  for (const t of somaTopics) visible.push([`SOMA topic ${t.id}`, `${t.title} ${t.hint}`]);
  for (const [k, v] of Object.entries(somaCopy)) visible.push([`SOMA copy.${k}`, typeof v === 'function' ? v('Topic') : [].concat(v).join(' ')]);
  for (const [where, text] of visible) {
    for (const hit of scanClaims(text, { approvedTerms: SOMA_APPROVED_TERMS })) failures.push(`${where}: forbidden claim: ${hit.label} — "${hit.match}"`);
  }
  for (const e of somaEntries) {
    if (e.draft) failures.push(`SOMA ${e.id}: still marked draft`);
  }
  const chunks = files.filter((f) => /soma-panel\.[^/\\]+\.js$/.test(f));
  if (chunks.length !== 1) failures.push(`SOMA: expected one built notebook chunk, found ${chunks.length}`);
  else {
    const built = readFileSync(chunks[0], 'utf8');
    // Compare the opening ASCII run of each answer: the build may escape the typographic apostrophes.
    for (const e of somaEntries) {
      const probe = e.answer[0].match(/^[\x20-\x7e]+/)[0].slice(0, 40);
      if (!built.includes(probe)) failures.push(`SOMA ${e.id}: the built notebook does not contain the answer that was validated`);
    }
  }
  console.log(`verify-dist: SOMA FAQ checked — ${somaEntries.length} entries, ${visible.length} visible strings, approved terms: ${SOMA_APPROVED_TERMS.map((t) => t.term).join(', ')}`);
}

/* 3 ─ Links and assets */
const builtRoutes = new Set(html.map((f) => '/' + relative(DIST, f).replace(/\\/g, '/').replace(/index\.html$/, '').replace(/\.html$/, '')).map((r) => (r === '/' ? '/' : r.replace(/\/$/, ''))));
const assetPaths = new Set(files.map((f) => '/' + relative(DIST, f).replace(/\\/g, '/')));

for (const f of html) {
  const s = readFileSync(f, 'utf8');
  // href="#" is only tolerated on the form's fallback link, which is set by script before it is shown.
  for (const m of s.matchAll(/<a\b[^>]*href="#"[^>]*>/g)) {
    if (!/data-fallback-link/.test(m[0])) fail(f, `placeholder link: ${m[0].slice(0, 80)}`);
  }
  for (const m of s.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    const url = m[1];
    if (/^(https?:|mailto:|tel:|#|data:)/.test(url)) continue;
    const [pathOnly] = url.split(/[?#]/);
    if (!pathOnly) continue; // pure "?topic=..."
    const clean = pathOnly.replace(/\/$/, '') || '/';
    if (/\.[a-z0-9]+$/i.test(clean)) {
      if (!assetPaths.has(clean)) fail(f, `missing asset: ${url}`);
    } else if (!builtRoutes.has(clean)) {
      fail(f, `broken internal link: ${url}`);
    }
  }
  // srcset
  for (const m of s.matchAll(/srcset="([^"]+)"/g)) {
    for (const part of m[1].split(',')) { const p = part.trim().split(/\s+/)[0]; if (p && !assetPaths.has(p)) fail(f, `missing srcset asset: ${p}`); }
  }
}

/* 4 ─ Required routes */
for (const r of ['/', '/technology', '/research', '/platform', '/about', '/contact', '/privacy', '/terms', '/404', '/message-sent']) {
  if (!builtRoutes.has(r)) failures.push(`required route not built: ${r}`);
}

/* 5 ─ Canonical URLs, social metadata and generated files */
for (const f of html) {
  const s = readFileSync(f, 'utf8');
  const rel = relative(DIST, f).replace(/\\/g, '/');
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(s)?.[1];
  if (rel === '404.html') {
    if (canonical) fail(f, 'the 404 page must not declare a canonical URL');
  } else if (!canonical) {
    fail(f, 'missing canonical URL');
  } else if (/\.html$|\/index$/.test(canonical)) {
    fail(f, `canonical URL is not the URL the page is served at: ${canonical}`);
  }
  const ogImage = /<meta property="og:image" content="([^"]+)"/.exec(s)?.[1];
  if (!ogImage) fail(f, 'missing og:image');
  else if (!assetPaths.has(new URL(ogImage).pathname)) fail(f, `og:image file not built: ${ogImage}`);
}
for (const required of ['/sitemap.xml', '/robots.txt', '/favicon.ico']) {
  if (!assetPaths.has(required)) failures.push(`required file not built: ${required}`);
}
/* robots.txt and sitemap.xml come from src/pages/*.ts (one source each). The sitemap lists exactly the indexable
   pages, none of the noindex ones, and robots.txt keeps the API out of the crawl and points at the sitemap. */
{
  const robots = existsSync(join(DIST, 'robots.txt')) ? readFileSync(join(DIST, 'robots.txt'), 'utf8') : '';
  if (!/^User-agent: \*$/m.test(robots) || !/^Allow: \/$/m.test(robots)) failures.push('robots.txt must allow all crawlers');
  if (!/^Disallow: \/api\/$/m.test(robots)) failures.push('robots.txt must keep "Disallow: /api/"');
  if (!/^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/m.test(robots)) failures.push('robots.txt must point at /sitemap.xml');
  const sitemap = existsSync(join(DIST, 'sitemap.xml')) ? readFileSync(join(DIST, 'sitemap.xml'), 'utf8') : '';
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname).sort();
  const want = ['/', '/about', '/contact', '/platform', '/research', '/technology'];
  if (JSON.stringify(locs) !== JSON.stringify(want)) failures.push(`sitemap.xml must list exactly ${want.join(', ')}; found ${locs.join(', ')}`);
}
/* Structured data: the home page carries one JSON-LD graph. Every @id is unique and every {"@id"} reference
   points at a node in the graph; no other page carries JSON-LD. */
for (const f of html) {
  const s = readFileSync(f, 'utf8');
  const blocks = [...s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const isHome = f === join(DIST, 'index.html');
  if (!isHome) { if (blocks.length) fail(f, 'unexpected JSON-LD (structured data is home-page only)'); continue; }
  if (blocks.length !== 1) { fail(f, `expected exactly one JSON-LD block, found ${blocks.length}`); continue; }
  let ld;
  try { ld = JSON.parse(blocks[0]); } catch (e) { fail(f, `JSON-LD is not valid JSON: ${e.message}`); continue; }
  const nodes = ld['@graph'] ?? [];
  const ids = nodes.map((n) => n['@id']);
  if (ld['@context'] !== 'https://schema.org') fail(f, 'JSON-LD @context must be https://schema.org');
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) fail(f, 'every JSON-LD node needs a unique @id');
  const org = nodes.find((n) => n['@type'] === 'Organization');
  const site = nodes.find((n) => n['@type'] === 'WebSite');
  if (!org || !site) { fail(f, 'JSON-LD needs an Organization and a WebSite'); continue; }
  if (site.publisher?.['@id'] !== org['@id']) fail(f, 'WebSite.publisher must reference the Organization @id');
  const refs = JSON.stringify(nodes).match(/"@id":"[^"]+"/g)?.length ?? 0;
  if (refs !== ids.length + 1) fail(f, 'unexpected @id reference in JSON-LD');
}

const headersFile = join(DIST, '_headers');
if (!existsSync(headersFile) || !/Content-Security-Policy:/.test(readFileSync(headersFile, 'utf8'))) {
  failures.push('dist/_headers missing or has no Content-Security-Policy (scripts/gen-headers.mjs must run first)');
}
const generatedHeaders = existsSync(headersFile) ? readFileSync(headersFile, 'utf8') : '';
if (!generatedHeaders.includes('/sitemap.xml\n  Content-Type: application/xml; charset=utf-8')) {
  failures.push('dist/_headers must explicitly serve /sitemap.xml as application/xml; charset=utf-8');
}

/* 6 ─ Analytics: Google Tag Manager is loaded only after a visitor accepts, so NO page may mention Google.
   Guards against a Google script or address in any page (a request before consent), a second or direct
   gtag.js, a loader that is not in exactly one bundled file, a missing banner, and a CSP that would block
   (or over-allow) Google once a visitor has accepted. All or none: banner and loader on every page, or neither. */
{
  const GTM_ATTR = /id="consent-banner"[^>]*\bdata-gtm="(GTM-[A-Z0-9]{4,10})"/;
  const withBanner = [];
  for (const f of html) {
    const s = readFileSync(f, 'utf8');
    if (/googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net|gtag\(|dataLayer/i.test(s)) {
      fail(f, 'the page mentions Google Tag Manager/Analytics; nothing from Google may be in a page before the visitor accepts');
    }
    if (/<script\b[^>]*\bsrc\s*=\s*["'][^"']*google/i.test(s)) fail(f, 'a Google script is loaded directly from a <script src>');
    if (/<noscript>[\s\S]*googletagmanager/i.test(s)) fail(f, 'Tag Manager <noscript> iframe must not be used (it would measure visitors who cannot consent)');
    if (GTM_ATTR.test(s)) withBanner.push(f);
    else if (/id="consent-banner"/.test(s)) fail(f, 'consent banner has no valid data-gtm container ID');
  }
  if (withBanner.length && withBanner.length !== html.length) {
    failures.push(`the consent banner is on ${withBanner.length} of ${html.length} pages; it must be on all of them or none`);
  }
  // The privacy notice must match the behaviour: no invented Google location or retention period, and a pointer to Google's own pages.
  if (withBanner.length) {
    const priv = html.find((f) => /(^|[\\/])privacy\.html$/.test(f));
    if (!priv) failures.push('privacy.html not built');
    else {
      const t = readFileSync(priv, 'utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      if (!/Nothing is loaded from Google/.test(t)) fail(priv, 'privacy notice must say nothing is loaded from Google until the visitor accepts');
      if (!/https:\/\/support\.google\.com\/analytics\/answer\/7667196/.test(readFileSync(priv, 'utf8'))) fail(priv, 'privacy notice must link to Google Analytics data retention');
      if (!/Cloudflare Turnstile, the check that a submission comes from a person, stores a small entry in your browser/.test(t)) fail(priv, 'privacy notice must disclose the local-storage entry Cloudflare Turnstile stores on the contact page');
      if (/outside India|\bdata cent(er|re)s?\b/i.test(t)) fail(priv, 'privacy notice states a Google data location that has not been verified');
    }
  }
  // The loader lives in exactly one bundled script, and sets every consent type to denied before loading.
  const jsFiles = files.filter((f) => extname(f) === '.js');
  const loaderFiles = jsFiles.filter((f) => readFileSync(f, 'utf8').includes('googletagmanager.com/gtm.js'));
  if (withBanner.length) {
    if (loaderFiles.length !== 1) failures.push(`the Tag Manager loader must be in exactly one bundled script (found ${loaderFiles.length})`);
    for (const f of loaderFiles) {
      const js = readFileSync(f, 'utf8');
      const Q = "[\"'`]"; // the minifier writes strings with backticks, quotes or double quotes
      // Inspect the consent *default* object itself (not just any "denied" in the file): all four signals denied.
      const def = new RegExp(Q + "consent" + Q + ",\\s*" + Q + "default" + Q + ",\\s*\\{([^}]*)\\}").exec(js)?.[1] ?? '';
      for (const key of ['ad_storage', 'ad_user_data', 'ad_personalization', 'analytics_storage']) {
        if (!new RegExp(key + ":\\s*" + Q + "denied" + Q).test(def)) fail(f, `the loader's consent default must set ${key} to denied`);
      }
      if (/ad_(storage|user_data|personalization):\s*["'`]granted["'`]/.test(js)) fail(f, 'the loader must never grant advertising signals');
      if (/gtag\/js\?id=/.test(js)) fail(f, 'gtag.js must not be loaded directly; GA4 is configured inside the container');
    }
  } else if (loaderFiles.length) {
    failures.push('a bundled script contains the Tag Manager loader but no page has the consent banner');
  }
  if (existsSync(headersFile)) {
    const csp = /Content-Security-Policy: (.*)/.exec(readFileSync(headersFile, 'utf8'))?.[1] ?? '';
    const has = (directive, origin) => new RegExp(`(?:^|; )${directive}[^;]*${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(csp);
    if (withBanner.length) {
      if (!has('script-src', 'https://www.googletagmanager.com')) failures.push('CSP script-src does not allow https://www.googletagmanager.com');
      if (!has('connect-src', 'https://*.google-analytics.com')) failures.push('CSP connect-src does not allow GA4 reporting');
      if (/script-src[^;]*'unsafe-inline'/.test(csp) || /script-src[^;]*'unsafe-eval'/.test(csp)) failures.push("CSP script-src must not contain 'unsafe-inline' or 'unsafe-eval'");
      if (/(doubleclick\.net|googleadservices|googlesyndication)/.test(csp)) failures.push('CSP allows Google advertising origins; GEPER runs no ads');
    } else if (/googletagmanager|google-analytics/.test(csp)) {
      failures.push('CSP allows Google analytics origins although Tag Manager is not used');
    }
  }
}

if (failures.length) {
  console.error(`\nverify-dist: ${failures.length} problem(s)\n` + failures.map((x) => '  ✗ ' + x).join('\n') + '\n');
  process.exit(1);
}
console.log(`verify-dist: OK — ${html.length} pages, ${files.length} files, no Stitch remnants, no forbidden claims, no broken links, canonical URLs, analytics and headers in place.`);
