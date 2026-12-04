/**
 * Phase 5C/5D accessibility guards. The measured 44x44 targets and the keyboard behaviour are checked in a real
 * browser; these tests stop the source changes that produce them from being quietly undone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the .hit-44 helper grows the clickable area to at least 44px without resizing the element', () => {
  const css = read('src/styles/global.css');
  assert.match(css, /\.hit-44::after\s*{[^}]*width:\s*max\(100%,\s*44px\)[^}]*height:\s*max\(100%,\s*44px\)/s);
});

test('short targets use it: header nav, footer links, analytics settings, contact email, research rows', () => {
  for (const f of [
    'src/components/nav/Header.astro',
    'src/components/nav/Footer.astro',
    'src/pages/contact.astro',
    'src/components/research/ResearchDirections.astro',
  ]) assert.match(read(f), /hit-44 relative/, f);
  assert.match(read('src/components/nav/Footer.astro'), /hit-44 relative -my-\[3px\][^"]*underline/, 'Analytics settings button');
});

test('footer social icons keep their 36px layout box and reach 44x44 by growing outward', () => {
  const footer = read('src/components/nav/Footer.astro');
  assert.match(footer, /h-9 w-9/);
  assert.doesNotMatch(footer, /h-11 w-11/, 'a 44px layout box would overlap its neighbour at the 36px pitch');
  assert.match(footer, /after:-left-2 after:right-0/);
  assert.match(footer, /after:left-0 after:-right-2/);
  assert.match(footer, /after:-inset-y-1/);
});

test('contact form fields keep the site-wide focus ring', () => {
  assert.doesNotMatch(read('src/components/forms/ContactForm.astro'), /focus:outline-none/);
});

test('inactive About principle titles recede by colour, not opacity (AA contrast)', () => {
  const css = read('src/components/about/StandFor.astro');
  const rule = css.match(/\.sf-title\s*{[^}]*}/)?.[0] ?? '';
  assert.match(rule, /color:\s*var\(--color-ink-muted\)/);
  assert.doesNotMatch(rule, /opacity/);
});

test('SOMA label is deep navy (AA on the whole gradient), and the gradient itself is unchanged', () => {
  const soma = read('src/components/soma/Soma.astro');
  const label = soma.match(/\.soma-launcher__label\s*{[^}]*}/)?.[0] ?? '';
  assert.match(label, /color:\s*#04122a/);
  assert.match(soma, /linear-gradient\(135deg,\s*#86c3ef 0%,\s*#3d85c8 100%\)/);
});
