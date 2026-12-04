/**
 * SOMA activation sequence: the short animation played when the floating SOMA button is clicked.
 *
 *   0 – 200 ms    the button compresses and glows cyan; a bright pulse leaves the button
 *   200 – 650 ms  a cyan shockwave crosses the viewport with luminous particles in its wake, and the
 *                 page takes a soft blue glow
 *   500 – 1000 ms a small double helix forms from particles and turns
 *   1000 – 1500 ms the helix dissolves and its particles converge on the notebook, which opens at 1000 ms
 *
 * It is decoration only. It never delays loading SOMA, never touches the notebook's own code, and never
 * holds anything back except the moment the notebook appears (about one second). The pieces are plain
 * elements moved with transform and opacity, so the browser can run them on the GPU. Nothing here reads
 * visitor input, and the overlay is aria-hidden and ignores the pointer.
 *
 * With `prefers-reduced-motion` it does not run at all and the notebook opens at once, as before.
 * The geometry lives in pure functions at the top so it can be tested in Node.
 */

/** Milliseconds from the click. The CSS in Soma.astro uses the same numbers (see the `--t-*` rules there). */
export const TIMING = {
  pulse: 260,
  waveStart: 200,
  waveEnd: 650,
  helixStart: 500,
  /** The notebook opens, and the helix starts to converge. */
  open: 1000,
  end: 1500,
  /** The overlay is removed once every animation has finished. */
  cleanup: 1600,
} as const;

export interface Point { x: number; y: number }

/** Distance from (x, y) to the farthest corner of a w × h viewport: the radius that makes a circle cover it all. */
export function farthestCorner(x: number, y: number, w: number, h: number): number {
  return Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y));
}

/** Where the notebook will sit, as a centre point: bottom-right panel on desktop, the whole screen on phones.
    Mirrors the rules in soma.css (.soma-panel); an estimate is enough, because the particles only converge on it. */
export function panelCentre(w: number, h: number): Point {
  if (w <= 640) return { x: w / 2, y: h / 2 };
  const pw = Math.min(416, w - 40);
  const ph = Math.min(640, h - 112);
  return { x: w - 20 - pw / 2, y: h - 20 - ph / 2 };
}

export interface Particle { dx: number; dy: number; delay: number; size: number }

/** Particles that follow the wave: random directions, each travelling 55–90% of the way to the far corner. */
export function particleField(count: number, radius: number, rand: () => number): Particle[] {
  return Array.from({ length: count }, () => {
    const a = rand() * Math.PI * 2;
    const d = radius * (0.55 + rand() * 0.35);
    return { dx: Math.cos(a) * d, dy: Math.sin(a) * d, delay: Math.round(rand() * 70), size: 2 + Math.round(rand() * 2) };
  });
}

export interface HelixDot { x: number; y: number; strand: 0 | 1; twist: number; stagger: number }

/** Two strands of `rows` dots down a column of `height` px centred on `centre`, twisting about 1.3 turns. */
export function helixDots(centre: Point, rows: number, height: number): HelixDot[] {
  const dots: HelixDot[] = [];
  const step = height / (rows - 1);
  for (let r = 0; r < rows; r++) {
    for (const strand of [0, 1] as const) {
      dots.push({ x: centre.x, y: centre.y - height / 2 + r * step, strand, twist: r * 0.5, stagger: r * 14 });
    }
  }
  return dots;
}

/** What the activation needs from the page; injectable so the logic can be exercised without a browser. */
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface Activation {
  /** Resolves when the notebook should open: at 1000 ms, or at once if the visitor skips with Escape. */
  untilOpen: Promise<void>;
  /** Removes everything immediately (a failed load, or the visitor skipping). Safe to call more than once. */
  cancel: () => void;
}

let running = false;

/** Starts the sequence from the launcher. Returns null when it should not play: reduced motion, or one is already running. */
export function playActivation(launcher: HTMLElement): Activation | null {
  if (running || reduced()) return null;
  running = true;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = launcher.getBoundingClientRect();
  const origin: Point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const radius = farthestCorner(origin.x, origin.y, vw, vh);
  const small = vw <= 640;

  const overlay = document.createElement('div');
  overlay.className = 'soma-act';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.setProperty('--ox', `${origin.x}px`);
  overlay.style.setProperty('--oy', `${origin.y}px`);

  const make = (cls: string, parent: HTMLElement = overlay) => {
    const n = document.createElement('span');
    n.className = cls;
    parent.append(n);
    return n;
  };

  // The button's own part: compress, and glow cyan.
  launcher.dataset.activating = 'true';

  make('soma-act__ambient');
  const pulse = make('soma-act__pulse');
  pulse.style.left = `${origin.x}px`;
  pulse.style.top = `${origin.y}px`;

  // The wave is a fixed 800 px ring scaled up to cover the viewport, so its texture stays small however big the screen is.
  const WAVE = 800;
  const wave = make('soma-act__wave');
  wave.style.left = `${origin.x - WAVE / 2}px`;
  wave.style.top = `${origin.y - WAVE / 2}px`;
  wave.style.setProperty('--wave-scale', String((radius * 2) / WAVE));

  for (const p of particleField(small ? 16 : 24, radius, Math.random)) {
    const dot = make('soma-act__spark');
    dot.style.left = `${origin.x}px`;
    dot.style.top = `${origin.y}px`;
    dot.style.width = dot.style.height = `${p.size}px`;
    dot.style.setProperty('--dx', `${Math.round(p.dx)}px`);
    dot.style.setProperty('--dy', `${Math.round(p.dy)}px`);
    dot.style.setProperty('--delay', `${TIMING.waveStart + p.delay}ms`);
  }

  // The helix: centred on the viewport, converging on where the notebook will be.
  const centre: Point = { x: vw / 2, y: vh / 2 };
  const target = panelCentre(vw, vh);
  const amp = Math.min(48, vw * 0.12);
  const spread = small ? Math.min(vw, vh) * 0.3 : 110;
  const rows = small ? 12 : 16;
  const height = Math.min(vh * 0.44, small ? 220 : 290);
  const HALF_SWING = 420; // ms for the dot to cross from one side of the helix to the other
  for (const d of helixDots(centre, rows, height)) {
    const outer = make('soma-act__dot');
    outer.style.left = `${d.x}px`;
    outer.style.top = `${d.y}px`;
    const jitter = (Math.random() - 0.5) * 2 * spread;
    outer.style.setProperty('--tx', `${Math.round(target.x - d.x + jitter * 0.6)}px`);
    outer.style.setProperty('--ty', `${Math.round(target.y - d.y + (Math.random() - 0.5) * spread)}px`);
    outer.style.setProperty('--conv-delay', `${TIMING.open + Math.round(Math.random() * 70)}ms`);
    // A thin rung joins the two strands on every other row; it shrinks and grows with the swing, so the
    // strands read as a helix rather than as two loose columns of dots.
    if (d.strand === 0 && Math.round(d.twist / 0.5) % 2 === 0) {
      const rung = make('soma-act__rung', outer);
      rung.style.setProperty('--amp', `${amp}px`);
      rung.style.setProperty('--form-delay', `${TIMING.helixStart + d.stagger}ms`);
      rung.style.setProperty('--swing', `${HALF_SWING}ms`);
      rung.style.setProperty('--swing-delay', `${-Math.round((d.twist / Math.PI) * HALF_SWING)}ms`);
    }
    const inner = make('soma-act__dot-i', outer);
    inner.style.setProperty('--amp', `${amp}px`);
    inner.style.setProperty('--form-delay', `${TIMING.helixStart + d.stagger}ms`);
    inner.style.setProperty('--swing', `${HALF_SWING}ms`);
    inner.style.setProperty('--swing-delay', `${-Math.round((d.twist / Math.PI) * HALF_SWING)}ms`);
    if (d.strand === 1) inner.dataset.strand = 'b';
  }

  document.body.append(overlay);
  // Start on the next frame so the first paint has every piece in place.
  requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('is-playing')));

  let open!: () => void;
  const untilOpen = new Promise<void>((resolve) => (open = resolve));
  const timers: number[] = [];
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    timers.forEach(clearTimeout);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    launcher.removeAttribute('data-activating');
    running = false;
    open(); // never leave the opening waiting on an animation that is gone
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish(); // skip straight to the notebook
  };
  document.addEventListener('keydown', onKey, true);

  timers.push(window.setTimeout(open, TIMING.open));
  timers.push(window.setTimeout(finish, TIMING.cleanup));

  return { untilOpen, cancel: finish };
}
