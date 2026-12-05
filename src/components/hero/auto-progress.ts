/**
 * Time-driven stage progression for TV browsers.
 *
 * The "How the system works" visual is normally driven by scroll position. A TV remote cannot scroll
 * continuously (the D-pad moves focus, or scrolls in coarse jumps), so the visual would sit on Stage 01.
 * On TV the five stages advance on a timer instead: hold, ease to the next stage, hold, … then ease back
 * to the start and repeat.
 *
 * One controller owns exactly one pending timer or animation frame at a time, so starting twice, resizing
 * or toggling visibility can never stack loops. The clock, timers and frame scheduler are injectable so
 * the behaviour is unit-tested without a browser.
 */

export interface AutoEnv {
  now(): number;
  raf(cb: () => void): number;
  caf(id: number): void;
  setTimeout(cb: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

export interface AutoOptions {
  /** Number of stages (the progress value runs 0 … stages-1). */
  stages: number;
  /** Pause on each stage so its text can be read. */
  holdMs: number;
  /** Pause on the last stage before the loop restarts. */
  lastHoldMs: number;
  /** Ease from one stage to the next. */
  tweenMs: number;
  /** Ease from the last stage back to the first. */
  rewindMs: number;
  /**
   * Called whenever the progress changes: `t` is continuous (0 … stages-1) and drives the animation;
   * `stage` is the stage whose text should be shown. On the way back to the start the text jumps straight
   * to stage 0 instead of flickering through every stage in between.
   */
  onFrame(t: number, stage: number): void;
  env?: AutoEnv;
}

export interface AutoProgress {
  /** Begin or resume. A second call while running does nothing. */
  start(): void;
  /** Pause, keeping the position and the time left in the current phase. */
  stop(): void;
  /** Stop and release everything. The controller cannot be started again. */
  destroy(): void;
  readonly running: boolean;
  /** Current continuous progress. */
  readonly t: number;
}

type Phase = 'hold' | 'tween';

const browserEnv = (): AutoEnv => ({
  now: () => performance.now(),
  raf: (cb) => requestAnimationFrame(cb),
  caf: (id) => cancelAnimationFrame(id),
  setTimeout: (cb, ms) => window.setTimeout(cb, ms),
  clearTimeout: (id) => window.clearTimeout(id),
});

export function createAutoProgress(o: AutoOptions): AutoProgress {
  const env = o.env ?? browserEnv();
  const last = o.stages - 1;

  let running = false;
  let destroyed = false;
  let t = 0;
  let stage = 0; // the stage most recently held
  let phase: Phase = 'hold';
  let length = o.holdMs; // total length of the current phase
  let elapsed = 0; // time already spent in the current phase (kept across stop/start)
  let from = 0, to = 0; // tween endpoints
  let phaseStart = 0; // clock value that corresponds to elapsed = 0 while running
  let timer: number | null = null;
  let frame: number | null = null;

  const clear = () => {
    if (timer !== null) { env.clearTimeout(timer); timer = null; }
    if (frame !== null) { env.caf(frame); frame = null; }
  };

  /** The stage whose text belongs to the current position. */
  const textStage = () => {
    if (phase === 'hold') return stage;
    if (to === 0 && from === last && last > 0) return 0; // rewinding
    return Math.round(t);
  };

  /** Arm exactly one timer (hold) or frame (tween) for the rest of the current phase. */
  const arm = () => {
    phaseStart = env.now() - elapsed;
    if (phase === 'hold') timer = env.setTimeout(next, Math.max(0, length - elapsed));
    else frame = env.raf(tick);
  };

  const enter = (p: Phase, len: number) => {
    phase = p; length = len; elapsed = 0;
    if (running) arm();
  };

  /** The current phase is over: move to the next one. */
  function next() {
    timer = null; frame = null;
    if (phase === 'tween') {
      stage = to; t = to; o.onFrame(t, stage);
      enter('hold', stage === last ? o.lastHoldMs : o.holdMs);
    } else if (stage === last) {
      from = last; to = 0; enter('tween', o.rewindMs);
    } else {
      from = stage; to = stage + 1; enter('tween', o.tweenMs);
    }
  }

  function tick() {
    frame = null;
    if (!running) return;
    elapsed = env.now() - phaseStart;
    const p = Math.min(1, elapsed / length);
    t = from + (to - from) * p;
    o.onFrame(t, textStage());
    if (p >= 1) next(); else frame = env.raf(tick);
  }

  return {
    start() {
      if (running || destroyed) return;
      running = true;
      o.onFrame(t, textStage());
      arm();
    },
    stop() {
      if (!running) return;
      running = false;
      elapsed = Math.min(length, env.now() - phaseStart);
      clear();
    },
    destroy() {
      running = false; destroyed = true; clear();
    },
    get running() { return running; },
    get t() { return t; },
  };
}

/* ------------------------------------------------------------------ detection */

// Android TV / Google TV / Fire TV / Chromecast / Tizen / webOS / HbbTV and similar set-top and TV browsers.
const TV_UA = /\b(?:Android ?TV|Google ?TV|AndroidTV|BRAVIA|AFT[A-Z0-9]{1,4}|SHIELD Android TV|MIBOX|MiTV|Chromecast|CrKey|SMART-?TV|SmartTV|Tizen|Web0S|WebOS|HbbTV|NetCast|Roku|AquosBrowser|PHILIPSTV|VIDAA|Fire ?TV)\b/i;

/**
 * True for TV browsers, where scrolling cannot drive the visual.
 * Besides the user-agent list, an Android browser that reports no touch points is a TV or set-top box
 * (phones and tablets always report touch). `?hero=auto` / `?hero=scroll` force either mode, so a TV
 * the heuristics miss can be switched by hand and a desktop can preview TV behaviour.
 */
export function detectTvMode(ua: string, maxTouchPoints: number, search = ''): boolean {
  const forced = new URLSearchParams(search).get('hero');
  if (forced === 'auto') return true;
  if (forced === 'scroll') return false;
  if (TV_UA.test(ua)) return true;
  return /\bAndroid\b/i.test(ua) && maxTouchPoints === 0;
}
