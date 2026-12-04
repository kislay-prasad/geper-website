/**
 * Favicon set: the tab icons show only the GEPER mark on a transparent background (no tile), at the sizes
 * browsers ask for, and the layout points at every file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url));

/** Width, height and PNG colour type from the IHDR chunk (6 = RGBA, 2 = RGB). */
function ihdr(buf: Buffer) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'is a PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), colourType: buf[25] };
}

test('tab icons are square RGBA PNGs at 32, 48 and 64 (transparent, not an opaque tile)', () => {
  for (const [name, size] of [['favicon-32.png', 32], ['favicon-48.png', 48], ['favicon.png', 64]] as const) {
    const { w, h, colourType } = ihdr(file(`public/${name}`));
    assert.deepEqual([w, h, colourType], [size, size, 6], name);
  }
});

test('favicon.ico holds 16, 32 and 48 px entries, each an RGBA PNG', () => {
  const ico = file('public/favicon.ico');
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1], 'ICO header');
  const n = ico.readUInt16LE(4);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) {
    const e = 6 + 16 * i;
    const size = ico[e] || 256;
    const len = ico.readUInt32LE(e + 8), off = ico.readUInt32LE(e + 12);
    const png = ihdr(ico.subarray(off, off + len));
    assert.deepEqual([png.w, png.h, png.colourType], [size, size, 6], `${size}px entry`);
    sizes.push(size);
  }
  assert.deepEqual(sizes, [16, 32, 48]);
});

test('favicon.svg is the mark only: transparent, no background rectangle, correct proportions', () => {
  const svg = file('public/favicon.svg').toString('utf8');
  assert.match(svg, /viewBox="0 0 298 184"/);
  assert.match(svg, /<image [^>]*href="data:image\/png;base64,/);
  assert.doesNotMatch(svg, /<rect|<circle|fill=|stroke=/);
});

test('the layout references every icon, and the apple touch icon is 180x180', () => {
  const layout = file('src/layouts/BaseLayout.astro').toString('utf8');
  for (const href of ['/favicon.svg', '/favicon.ico', '/favicon-32.png', '/favicon-48.png', '/favicon.png', '/apple-touch-icon.png']) {
    assert.ok(layout.includes(`href="${href}?v=2"`), href);
  }
  const apple = ihdr(file('public/apple-touch-icon.png'));
  assert.deepEqual([apple.w, apple.h], [180, 180]);
});
