import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const site = 'https://geper.in';
const key = readFileSync(new URL('../public/7b3f9d2e-8c41-4a6f-b205-6e91c7d4a830.txt', import.meta.url), 'utf8').trim();
const before = process.env.GITHUB_EVENT_BEFORE;
const current = process.env.GITHUB_SHA;

const pages = {
  'src/pages/index.astro': '/',
  'src/pages/technology.astro': '/technology',
  'src/pages/research.astro': '/research',
  'src/pages/platform.astro': '/platform',
  'src/pages/about.astro': '/about',
  'src/pages/contact.astro': '/contact',
};

let changed = [];
if (!before || /^0+$/.test(before)) {
  changed = Object.values(pages);
} else {
  const files = execFileSync('git', ['diff', '--name-only', before, current], { encoding: 'utf8' })
    .split(String.fromCharCode(10)).filter(Boolean);
  const allPagesChanged = files.some((file) =>
    file.startsWith('src/layouts/') ||
    file.startsWith('src/components/') ||
    file.startsWith('src/data/') ||
    file.startsWith('src/styles/') ||
    file === 'astro.config.mjs'
  );
  changed = allPagesChanged
    ? Object.values(pages)
    : [...new Set(files.map((file) => pages[file]).filter(Boolean))];
}

if (changed.length === 0) {
  console.log('No public page changes detected; skipping IndexNow.');
  process.exit(0);
}

const urlList = changed.map((path) => new URL(path, site).toString());
const response = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: 'geper.in', key, urlList }),
});

if (!response.ok) {
  const body = await response.text();
  throw new Error(`IndexNow submission failed: HTTP ${response.status} ${body}`);
}

console.log(`IndexNow accepted ${urlList.length} changed URL(s):`);
for (const url of urlList) console.log(`- ${url}`);
