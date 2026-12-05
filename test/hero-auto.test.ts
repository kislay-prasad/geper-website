/**
 * TV hero progression: the timer-driven controller (fake clock, no browser) and TV detection.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutoProgress, detectTvMode, type AutoEnv } from '../src/components/hero/auto-progress.ts';

/** A virtual clock. advance() runs due timers and 16 ms animation frames in time order. */
function fakeEnv() {
  let clock = 0, nextId = 1;
  const timers = new Map<number, { at: number; cb: () => void }>();
  const frames = new Map<number, { at: number; cb: () => void }>();
  const env: AutoEnv = {
    now: () => clock,
    setTimeout: (cb, ms) => { const id = nextId++; timers.set(id, { at: clock + ms, cb }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    raf: (cb) => { const id = nextId++; frames.set(id, { at: clock + 16, cb }); return id; },
    caf: (id) => { frames.delete(id); },
  };
  const advance = (ms: number) => {
    const end = clock + ms;
    for (;;) {
      const due = [...timers, ...frames].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, v] = due; timers.delete(id); frames.delete(id);
      clock = Math.max(clock, v.at); v.cb();
    }
    clock = end;
  };
  return { env, advance, pending: () => timers.size + frames.size };
}

const OPTS = { stages: 5, holdMs: 5000, lastHoldMs: 6000, tweenMs: 1400, rewindMs: 2400 };
const make = () => {
  const f = fakeEnv();
  const seen: number[] = [];
  const c = createAutoProgress({ ...OPTS, env: f.env, onFrame: (t) => seen.push(t) });
  return { ...f, c, seen, stageAt: () => Math.round(c.t) };
};

test('auto: every stage is reached in order, each held long enough to read', () => {
  const { c, advance, seen } = make();
  c.start();
  const held: number[] = [];
  // Walk the whole cycle one second at a time; record each distinct integer stage once progress rests on it.
  for (let s = 0; s < 40; s++) { advance(1000); if (Number.isInteger(c.t) && held.at(-1) !== c.t) held.push(c.t); }
  assert.deepEqual(held.slice(0, 6), [0, 1, 2, 3, 4, 0], 'visits 0,1,2,3,4 then loops to 0');
  assert.ok(seen.every((t) => t >= 0 && t <= 4), 'progress never leaves 0..4');
  c.destroy();
});

test('auto: holds a stage for holdMs before moving, and the move is eased over tweenMs', () => {
  const { c, advance } = make();
  c.start();
  advance(OPTS.holdMs - 1); assert.equal(c.t, 0, 'still on stage 0 just before the hold ends');
  advance(OPTS.tweenMs / 2 + 1); assert.ok(c.t > 0.3 && c.t < 0.7, `mid-tween, got ${c.t}`);
  advance(OPTS.tweenMs); assert.equal(c.t, 1, 'settles exactly on stage 1');
  c.destroy();
});

test('auto: the last stage is held, then it rewinds smoothly and starts over', () => {
  const { c, advance } = make();
  c.start();
  const reachStage4 = 4 * (OPTS.holdMs + OPTS.tweenMs); // four holds and four eases
  advance(reachStage4 + 100);
  assert.equal(c.t, 4, 'on the last stage');
  advance(OPTS.lastHoldMs - 200); assert.equal(c.t, 4, 'still held just before the last-stage hold ends');
  advance(200 + OPTS.rewindMs / 2); // hold over, half way through the rewind
  assert.ok(c.t < 4 && c.t > 0, `rewinding, got ${c.t}`);
  advance(OPTS.rewindMs / 2 + 50);
  assert.equal(c.t, 0, 'back on stage 0');
  advance(OPTS.holdMs - 200); assert.equal(c.t, 0, 'and it holds there again');
  c.destroy();
});

test('start() twice never creates a second loop', () => {
  const { c, pending, advance } = make();
  c.start(); c.start(); c.start();
  assert.equal(pending(), 1, 'exactly one timer pending');
  advance(OPTS.holdMs + 5); // now tweening
  c.start();
  assert.equal(pending(), 1, 'exactly one frame pending');
  c.destroy();
});

test('stop() cancels everything; start() resumes where it left off with the time that was left', () => {
  const { c, pending, advance } = make();
  c.start();
  advance(3000); c.stop();
  assert.equal(pending(), 0, 'nothing pending while stopped');
  advance(60_000); assert.equal(c.t, 0, 'no progress while stopped (hidden tab or off-screen)');
  c.start();
  advance(1999); assert.equal(c.t, 0, 'only 2000 ms of the 5000 ms hold were left');
  advance(1 + OPTS.tweenMs + 20); assert.equal(c.t, 1);
  c.destroy();
});

test('stop() during a tween resumes the tween instead of restarting or skipping it', () => {
  const { c, advance } = make();
  c.start();
  advance(OPTS.holdMs + OPTS.tweenMs / 2); const mid = c.t; assert.ok(mid > 0 && mid < 1);
  c.stop(); advance(30_000); assert.equal(c.t, mid);
  c.start(); advance(OPTS.tweenMs / 2 + 40);
  assert.equal(c.t, 1);
  c.destroy();
});

test('repeated stop/start (rapid visibility changes) keeps a single loop and still progresses', () => {
  const { c, pending, advance } = make();
  for (let i = 0; i < 50; i++) { c.start(); advance(7); c.stop(); assert.equal(pending(), 0); }
  c.start(); assert.equal(pending(), 1);
  advance(OPTS.holdMs + OPTS.tweenMs + 50);
  assert.ok(c.t >= 1, 'progress continues after the churn');
  c.destroy();
});

test('destroy() releases every timer and frame, and the controller cannot be restarted', () => {
  const { c, pending, advance, seen } = make();
  c.start(); advance(OPTS.holdMs + 100);
  c.destroy();
  assert.equal(pending(), 0);
  const n = seen.length;
  c.start(); advance(60_000);
  assert.equal(pending(), 0); assert.equal(seen.length, n, 'no callbacks after destroy');
});

test('a long run does not accumulate pending work (no leak across many cycles)', () => {
  const { c, pending, advance } = make();
  c.start();
  for (let i = 0; i < 200; i++) { advance(1000); assert.ok(pending() <= 1, `pending=${pending()} at ${i}s`); }
  c.destroy();
});

/* ----------------------------------------------------------------- detection */

const BRAVIA = 'Mozilla/5.0 (Linux; Android 11; BRAVIA 4K GB ATV3 Build/RTT2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const FIRETV = 'Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7233) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.0 like Chrome/120.0.0.0 Safari/537.36';
const GOOGLETV = 'Mozilla/5.0 (Linux; Android 12; Chromecast Build/STTE.230608.001) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
const GENERIC_ATV = 'Mozilla/5.0 (Linux; Android 10; TV BOX) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36';
const PIXEL = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const TABLET = 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

test('detectTvMode: TV and set-top browsers are recognised', () => {
  for (const ua of [BRAVIA, FIRETV, GOOGLETV, 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 TV Safari/537.36', 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36']) {
    assert.equal(detectTvMode(ua, 0), true, ua);
  }
});

test('detectTvMode: an Android browser with no touch points is a TV even when the UA does not say so', () => {
  assert.equal(detectTvMode(GENERIC_ATV, 0), true);
});

test('detectTvMode: phones, tablets, desktops and iPhones keep scroll-linked behaviour', () => {
  assert.equal(detectTvMode(PIXEL, 5), false);
  assert.equal(detectTvMode(TABLET, 10), false);
  assert.equal(detectTvMode(DESKTOP, 0), false);
  assert.equal(detectTvMode(DESKTOP, 10), false, 'touch laptop');
  assert.equal(detectTvMode(IPHONE, 5), false);
});

test('detectTvMode: ?hero=auto and ?hero=scroll override the heuristics', () => {
  assert.equal(detectTvMode(DESKTOP, 0, '?hero=auto'), true);
  assert.equal(detectTvMode(BRAVIA, 0, '?hero=scroll'), false);
  assert.equal(detectTvMode(DESKTOP, 0, '?x=1&hero=nonsense'), false);
});

test('rewind: the animation unwinds smoothly but the text jumps straight to stage 0 (no flicker through 4,3,2,1)', () => {
  const f = fakeEnv();
  const log: Array<[number, number]> = [];
  const c = createAutoProgress({ ...OPTS, env: f.env, onFrame: (t, stage) => log.push([t, stage]) });
  c.start();
  f.advance(4 * (OPTS.holdMs + OPTS.tweenMs) + OPTS.lastHoldMs + 100); // just into the rewind
  const at = log.length;
  f.advance(OPTS.rewindMs + 50);
  const rewind = log.slice(at);
  assert.ok(rewind.length > 20, 'many smooth frames');
  assert.ok(rewind.some(([t]) => t > 0.5 && t < 3.5), 'the scene passes through intermediate states');
  assert.ok(rewind.every(([, stage]) => stage === 0), 'the text is already stage 0 throughout');
  c.destroy();
});

test('forward ease: the text switches at the half-way point, never to a stage that is not adjacent', () => {
  const f = fakeEnv();
  const log: Array<[number, number]> = [];
  const c = createAutoProgress({ ...OPTS, env: f.env, onFrame: (t, stage) => log.push([t, stage]) });
  c.start();
  f.advance(OPTS.holdMs + OPTS.tweenMs + 100);
  const tween = log.filter(([t]) => t > 0 && t < 1);
  assert.ok(tween.every(([t, s]) => s === (t < 0.5 ? 0 : 1)), 'stage follows the nearer end of the ease');
  c.destroy();
});
