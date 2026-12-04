/**
 * The SOMA activation sequence (src/components/soma/soma-activation.ts). Its geometry is pure, so it is tested
 * here; what the browser draws is checked separately. The important guarantees: it covers the viewport, it stays
 * inside the 1–1.5 s budget, it never plays under reduced motion, and a second click cannot start a second one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TIMING, farthestCorner, panelCentre, particleField, helixDots, playActivation } from '../src/components/soma/soma-activation.ts';

test('timing: the sequence runs about 1.5 seconds and the notebook opens at 1 second', () => {
  assert.equal(TIMING.open, 1000);
  assert.equal(TIMING.end, 1500);
  assert.ok(TIMING.cleanup > TIMING.end && TIMING.cleanup <= 1700, 'overlay is removed just after the last animation');
  assert.ok(TIMING.waveStart === 200 && TIMING.waveEnd === 650 && TIMING.helixStart === 500);
});

test('wave radius reaches the farthest corner from the button', () => {
  assert.equal(farthestCorner(0, 0, 300, 400), 500); // 3-4-5 triangle
  assert.equal(farthestCorner(300, 400, 300, 400), 500);
  assert.equal(farthestCorner(150, 200, 300, 400), 250);
  const r = farthestCorner(1850, 1010, 1920, 1080);
  for (const [cx, cy] of [[0, 0], [1920, 0], [0, 1080], [1920, 1080]]) assert.ok(Math.hypot(1850 - cx, 1010 - cy) <= r + 1e-9);
});

test('the notebook target: bottom-right panel on desktop, whole screen on phones', () => {
  assert.deepEqual(panelCentre(390, 844), { x: 195, y: 422 });
  const d = panelCentre(1280, 800);
  assert.ok(d.x > 640 && d.y > 400 && d.x < 1280 && d.y < 800, 'in the bottom-right quadrant');
  assert.deepEqual(panelCentre(640, 800), { x: 320, y: 400 }); // the phone layout starts at 640 px
});

test('particles: bounded, deterministic for a given random source', () => {
  const seq = [0.1, 0.5, 0.9, 0.3, 0.7];
  let i = 0;
  const rand = () => seq[i++ % seq.length];
  const a = particleField(20, 1000, rand);
  i = 0;
  const b = particleField(20, 1000, rand);
  assert.deepEqual(a, b);
  assert.equal(a.length, 20);
  for (const p of a) {
    const d = Math.hypot(p.dx, p.dy);
    assert.ok(d >= 550 - 1e-9 && d <= 900 + 1e-9, `travel ${d}`);
    assert.ok(p.size >= 2 && p.size <= 4 && p.delay >= 0 && p.delay <= 70);
  }
});

test('helix: two strands, evenly spaced, centred, and fully formed before the notebook opens', () => {
  const dots = helixDots({ x: 400, y: 300 }, 16, 300);
  assert.equal(dots.length, 32);
  assert.equal(dots.filter((d) => d.strand === 0).length, 16);
  assert.equal(Math.min(...dots.map((d) => d.y)), 150);
  assert.equal(Math.max(...dots.map((d) => d.y)), 450);
  assert.ok(dots.every((d) => d.x === 400));
  const lastForm = TIMING.helixStart + Math.max(...dots.map((d) => d.stagger)) + 160;
  assert.ok(lastForm <= TIMING.open, `last dot fades in by ${lastForm} ms`);
});

test('reduced motion: no animation is created and the notebook is not delayed', () => {
  // Minimal browser stand-ins; the function must return before touching the document.
  const g = globalThis as any;
  const saved = { matchMedia: g.matchMedia, document: g.document };
  g.matchMedia = () => ({ matches: true });
  g.document = { createElement() { throw new Error('must not build anything'); } };
  try {
    assert.equal(playActivation({} as any), null);
  } finally {
    g.matchMedia = saved.matchMedia;
    g.document = saved.document;
  }
});

test('the launcher ignores a second click while the sequence runs, and never waits on the animation to load', () => {
  const src = readFileSync(new URL('../src/components/soma/Soma.astro', import.meta.url), 'utf8');
  assert.match(src, /if \(launcher\.dataset\.activating === 'true'\) return;/);
  // loading starts before (and independently of) the animation's wait
  const click = src.slice(src.indexOf("launcher.addEventListener('click'"));
  assert.ok(click.indexOf('playActivation(launcher)') < click.indexOf('await load()'));
  assert.ok(click.indexOf('await load()') < click.indexOf('await activation?.untilOpen'));
  assert.ok(click.indexOf('panel.warmSoma(launcher)') < click.indexOf('await activation?.untilOpen'));
  assert.ok(click.indexOf('await activation?.untilOpen') < click.indexOf('panel.openSoma(launcher)'));
  // the animation uses only transform and opacity (plus the box-shadow on the button itself)
  const css = src.slice(src.indexOf('<style is:global>'));
  assert.ok(!/\b(width|height|left|top)\s*:[^;]*var\(--(t|dx|dy)/.test(css));
  assert.match(css, /prefers-reduced-motion: reduce/);
});
