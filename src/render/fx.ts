import type { PersonSnapshot } from '../types';
import { RARITIES } from '../../shared/gen/generator.js';
import { randomFor } from '../../shared/gen/rng.js';
import { byId, mobileRender, motion, renderDpr, rgba, TAU } from './art';
import { sfx } from './audio';
import { MOUTH_COLORS } from './packArt';

interface StarPoint {
  x: number;
  y: number;
  r: number;
  a: number;
  speed: number;
  phase: number;
  warm: boolean;
}

interface MeteorState {
  start: number;
  span: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
}

let stars: StarPoint[] = [];
let skyDpr = 1;
let meteor: MeteorState | null = null;
let nextMeteor = 5000;

export function sizeSky(): void {
  const sky = byId<HTMLCanvasElement>('sky');
  skyDpr = Math.min(window.devicePixelRatio || 1, 2);
  sky.width = Math.round(innerWidth * skyDpr);
  sky.height = Math.round(innerHeight * skyDpr);
  const rng = randomFor(1000, 0x57a2);
  const count = Math.min(280, Math.round((innerWidth * innerHeight) / 2400));
  stars = Array.from({ length: count }, () => {
    const depth = rng();
    return {
      x: rng(),
      y: rng(),
      r: (0.35 + depth * depth * 1.15) * skyDpr,
      a: 0.18 + depth * 0.7,
      speed: 0.4 + rng() * 1.6,
      phase: rng() * TAU,
      warm: rng() < 0.22,
    };
  });
  drawSky(performance.now());
}

export function drawSky(now: number): void {
  const sky = byId<HTMLCanvasElement>('sky');
  const skyCtx = sky.getContext('2d')!;
  const w = sky.width;
  const h = sky.height;
  const t = now / 1000;
  skyCtx.clearRect(0, 0, w, h);
  for (const s of stars) {
    const twinkle = motion.matches ? 1 : 0.62 + 0.38 * Math.sin(t * s.speed + s.phase);
    skyCtx.globalAlpha = s.a * twinkle;
    skyCtx.fillStyle = s.warm ? '#ffe9c4' : '#dfe4ff';
    const y = ((s.y + (t * 0.0016 * s.r) / skyDpr) % 1) * h;
    skyCtx.beginPath();
    skyCtx.arc(s.x * w, y, s.r, 0, TAU);
    skyCtx.fill();
  }
  if (meteor) {
    const p = (now - meteor.start) / meteor.span;
    if (p >= 1) {
      meteor = null;
    } else {
      const x = meteor.x + meteor.dx * p;
      const y = meteor.y + meteor.dy * p;
      const tail = 0.16;
      const g = skyCtx.createLinearGradient(x, y, x - meteor.dx * tail, y - meteor.dy * tail);
      g.addColorStop(0, `rgba(255,246,222,${Math.sin(p * Math.PI) * 0.9})`);
      g.addColorStop(1, 'rgba(255,246,222,0)');
      skyCtx.globalAlpha = 1;
      skyCtx.strokeStyle = g;
      skyCtx.lineWidth = 1.2 * skyDpr;
      skyCtx.lineCap = 'round';
      skyCtx.beginPath();
      skyCtx.moveTo(x, y);
      skyCtx.lineTo(x - meteor.dx * tail, y - meteor.dy * tail);
      skyCtx.stroke();
    }
  }
  skyCtx.globalAlpha = 1;
}

let skyFrame = 0;
export function skyLoop(now: number): void {
  const sky = byId<HTMLCanvasElement>('sky');
  if (++skyFrame % 2 === 0) {
    if (!meteor && now > nextMeteor) {
      meteor = {
        start: now,
        span: 900,
        x: (0.15 + Math.random() * 0.7) * sky.width,
        y: Math.random() * 0.3 * sky.height,
        dx: (0.25 + Math.random() * 0.2) * sky.width * (Math.random() < 0.5 ? -1 : 1),
        dy: 0.22 * sky.height,
      };
      nextMeteor = now + 6000 + Math.random() * 9000;
    }
    drawSky(now);
  }
}

export const TIER_COLORS: string[][] = [
  ['#a9b6cc', '#c9d3e3', '#8e9bb3'],
  ['#2f7bff', '#6fb0ff', '#1d5fe0'],
  ['#8b4dff', '#b98cff', '#ff6fd0', '#6a35e0'],
  ['#ff9f0a', '#ffc93c', '#ff7a1a', '#ffd978'],
  ['#ff3d7f', '#ff9f0a', '#ffd60a', '#22d39a', '#2f9bff', '#a855f7'],
];

export const DOT_COLORS = MOUTH_COLORS;

export interface FxParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  gravity: number;
  drag: number;
  color: string;
  spin: number;
  star: boolean;
  confetti: boolean;
  owner: unknown;
  turn: number;
  flip: number;
}

export interface FxRing {
  x: number;
  y: number;
  color: string;
  radius: number;
  span: number;
  age: number;
  owner: unknown;
}

export interface FxBubble {
  x: number;
  y: number;
  r: number;
  vy: number;
  amp: number;
  freq: number;
  phase: number;
  age: number;
  life: number;
  color: string;
}

export interface FxBand {
  colors: string[];
  duration: number;
  thick: number;
  amp: number;
  alpha: number;
  age: number;
  phase: number;
}

export interface FxFlyer {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  rad: number;
  phase: number;
  turn: number;
  size: number;
  color: string;
  star: boolean;
  age: number;
  life: number;
}

export type FxHook = (dt: number) => boolean | void;

export interface FxRuntimeHooks {
  getScreen: () => string;
  hasRevealQueue: () => boolean;
  onCheckTrophies: () => void;
  onRecoverChargeFx: () => void;
}

export const fxRuntime: FxRuntimeHooks = {
  getScreen: () => 'home',
  hasRevealQueue: () => false,
  onCheckTrophies: () => {},
  onRecoverChargeFx: () => {},
};

let fxDpr = 1;
export let particles: FxParticle[] = [];
export let rings: FxRing[] = [];
export let bubbles: FxBubble[] = [];
export let bands: FxBand[] = [];
export let flyers: FxFlyer[] = [];
export let fxHooks: FxHook[] = [];

export const fxState = {
  running: false,
  last: 0,
  raf: 0,
};

const getFxCanvas = () => byId<HTMLCanvasElement>('fx');
const getFxCtx = () => getFxCanvas().getContext('2d')!;

export function sizeFx(): void {
  const fx = getFxCanvas();
  fxDpr = renderDpr();
  const cssW = fx.clientWidth || document.documentElement.clientWidth || innerWidth;
  const cssH = fx.clientHeight || document.documentElement.clientHeight || innerHeight;
  const w = Math.max(1, Math.round(cssW * fxDpr));
  const h = Math.max(1, Math.round(cssH * fxDpr));
  if (fx.width !== w || fx.height !== h) {
    fx.width = w;
    fx.height = h;
  }
}

export function clearFxSurface(): void {
  const fx = getFxCanvas();
  const fxCtx = getFxCtx();
  fxCtx.setTransform(1, 0, 0, 1, 0, 0);
  fxCtx.globalAlpha = 1;
  fxCtx.globalCompositeOperation = 'source-over';
  fxCtx.clearRect(0, 0, fx.width, fx.height);
}

export function clearTransientFx(): void {
  particles.length = 0;
  rings.length = 0;
  bubbles.length = 0;
  bands.length = 0;
  flyers.length = 0;
  clearFxSurface();
  byId('flash').classList.remove('go');
  if (!fxHooks.length) {
    if (fxState.raf) cancelAnimationFrame(fxState.raf);
    fxState.raf = 0;
    fxState.running = false;
    getFxCanvas().hidden = true;
  }
}

let chestEffectOwner: unknown = null;

export function withChestEffectOwner<T>(owner: unknown, fn: () => T): T {
  const previous = chestEffectOwner;
  chestEffectOwner = owner;
  try {
    return fn();
  } finally {
    chestEffectOwner = previous;
  }
}

export function removeChestFlightFx(owner: unknown): void {
  particles = particles.filter((p) => p.owner !== owner);
  rings = rings.filter((r) => r.owner !== owner);
}

export interface EmitOptions {
  colors: string[];
  angle?: number;
  spread?: number;
  speed?: [number, number];
  life?: [number, number];
  size?: [number, number];
  gravity?: number;
  drag?: number;
  delay?: number;
  jitter?: number;
  confetti?: boolean;
}

export function emit(
  x: number,
  y: number,
  count: number,
  {
    colors,
    angle = -Math.PI / 2,
    spread = Math.PI,
    speed = [80, 400],
    life = [0.5, 1.2],
    size = [1.5, 4],
    gravity = 420,
    drag = 2,
    delay = 0,
    jitter = 0,
    confetti = false,
  }: EmitOptions,
): void {
  if (motion.matches || document.hidden) return;
  if (mobileRender) count = Math.ceil(count * 0.6);
  for (let i = 0; i < count; i++) {
    const a = angle + (Math.random() - 0.5) * spread;
    const v = speed[0] + Math.random() * (speed[1] - speed[0]);
    particles.push({
      x: x + (Math.random() - 0.5) * jitter,
      y: y + (Math.random() - 0.5) * jitter * 0.3,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      age: -delay - Math.random() * 0.08,
      life: life[0] + Math.random() * (life[1] - life[0]),
      size: size[0] + Math.random() * (size[1] - size[0]),
      gravity,
      drag,
      color: colors[Math.floor(Math.random() * colors.length)]!,
      spin: Math.random() * TAU,
      star: Math.random() < 0.22,
      confetti,
      owner: chestEffectOwner,
      turn: (Math.random() - 0.5) * 14,
      flip: 6 + Math.random() * 10,
    });
  }
  const cap = mobileRender ? 240 : 600;
  if (particles.length > cap) particles.splice(0, particles.length - cap);
  startFx();
}

export function startFx(): void {
  if (!fxState.running) {
    fxState.running = true;
    fxState.last = performance.now();
    sizeFx();
    getFxCanvas().hidden = false;
    fxState.raf = requestAnimationFrame(fxLoop);
  }
}

export function ring(
  x: number,
  y: number,
  color: string,
  radius: number,
  span: number,
  delay = 0,
): void {
  if (motion.matches) return;
  rings.push({ x, y, color, radius, span, age: -delay, owner: chestEffectOwner });
  if (rings.length > (mobileRender ? 12 : 32)) rings.shift();
  startFx();
}

export function ripples(
  x: number,
  y: number,
  colors: string[],
  count: number,
  radius: number,
  span = 1.6,
  gap = 0.28,
): void {
  for (let i = 0; i < count; i++) {
    ring(x, y, colors[i % colors.length]!, radius * (1 - i * 0.07), span, i * gap);
  }
}

export interface BubbleOptions {
  colors: string[];
  spreadX?: number;
  spreadY?: number;
  size?: [number, number];
  rise?: [number, number];
  life?: [number, number];
  window?: number;
}

export function bubble(
  x: number,
  y: number,
  count: number,
  {
    colors,
    spreadX = 60,
    spreadY = 16,
    size = [3, 10],
    rise = [30, 90],
    life = [1.8, 3.2],
    window = 0.8,
  }: BubbleOptions,
): void {
  if (motion.matches) return;
  for (let i = 0; i < count; i++) {
    bubbles.push({
      x: x + (Math.random() - 0.5) * 2 * spreadX,
      y: y + (Math.random() - 0.5) * 2 * spreadY,
      r: size[0] + Math.random() * (size[1] - size[0]),
      vy: -(rise[0] + Math.random() * (rise[1] - rise[0])),
      amp: 3 + Math.random() * 9,
      freq: 0.8 + Math.random() * 1.4,
      phase: Math.random() * TAU,
      age: -Math.random() * window,
      life: life[0] + Math.random() * (life[1] - life[0]),
      color: colors[Math.floor(Math.random() * colors.length)]!,
    });
  }
  const cap = mobileRender ? 55 : 130;
  if (bubbles.length > cap) bubbles.splice(0, bubbles.length - cap);
  startFx();
}

export function band(
  colors: string[],
  {
    duration = 1.4,
    thick = 0.5,
    amp = 16,
    alpha = 0.8,
    delay = 0,
  }: {
    duration?: number;
    thick?: number;
    amp?: number;
    alpha?: number;
    delay?: number;
  } = {},
): void {
  if (motion.matches) return;
  bands.push({ colors, duration, thick, amp, alpha, age: -delay, phase: Math.random() * TAU });
  if (bands.length > (mobileRender ? 2 : 4)) bands.shift();
  startFx();
}

export function mote(
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
  star: boolean,
): void {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(r) ||
    !Number.isFinite(alpha) ||
    r <= 0 ||
    alpha <= 0
  ) {
    return;
  }
  const fxCtx = getFxCtx();
  fxCtx.globalAlpha = Math.min(1, alpha);
  fxCtx.fillStyle = color;
  fxCtx.beginPath();
  if (star) {
    const k = r * 2.2;
    fxCtx.moveTo(x, y - k);
    fxCtx.quadraticCurveTo(x, y, x + k, y);
    fxCtx.quadraticCurveTo(x, y, x, y + k);
    fxCtx.quadraticCurveTo(x, y, x - k, y);
    fxCtx.quadraticCurveTo(x, y, x, y - k);
  } else {
    fxCtx.arc(x, y, r, 0, TAU);
  }
  fxCtx.fill();
}

export const easeInOut = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function fxLoop(now: number): void {
  fxState.raf = 0;
  if (mobileRender && now - fxState.last < 30 && !document.hidden) {
    fxState.raf = requestAnimationFrame(fxLoop);
    return;
  }
  const ageDt = Math.max(0, (now - fxState.last) / 1000);
  const dt = Math.min(0.05, ageDt);
  fxState.last = now;
  const w = innerWidth;
  const h = innerHeight;
  const t = now / 1000;
  const fxCtx = getFxCtx();
  clearFxSurface();
  fxCtx.setTransform(fxDpr, 0, 0, fxDpr, 0, 0);

  bands = bands.filter((b) => (b.age += ageDt) < b.duration);
  for (const b of bands) {
    if (b.age < 0) continue;
    const u = easeInOut(b.age / b.duration);
    const th = b.thick * h;
    const lead = h + b.amp * 2 - u * (h + th + b.amp * 4);
    const leadY = (x: number) =>
      lead +
      b.amp * Math.sin(x * 0.012 + t * 2.2 + b.phase) +
      b.amp * 0.45 * Math.sin(x * 0.031 - t * 3.1 + b.phase * 2);
    const trailY = (x: number) =>
      lead +
      th +
      b.amp * Math.sin(x * 0.014 - t * 2 + b.phase + 1.3) +
      b.amp * 0.4 * Math.sin(x * 0.027 + t * 2.6);
    const g = fxCtx.createLinearGradient(0, lead, 0, lead + th);
    g.addColorStop(0, rgba(b.colors[0]!, 0));
    b.colors.forEach((c, i) =>
      g.addColorStop(0.2 + (0.6 * i) / Math.max(1, b.colors.length - 1), c),
    );
    g.addColorStop(1, rgba(b.colors[b.colors.length - 1]!, 0));
    fxCtx.globalAlpha = b.alpha;
    fxCtx.fillStyle = g;
    fxCtx.beginPath();
    for (let x = 0; x <= w + 8; x += 8) fxCtx.lineTo(x, leadY(x));
    for (let x = Math.ceil((w + 8) / 8) * 8; x >= 0; x -= 8) fxCtx.lineTo(x, trailY(x));
    fxCtx.closePath();
    fxCtx.fill();
  }

  rings = rings.filter((r) => (r.age += ageDt) < r.span);
  for (const r of rings) {
    if (r.age < 0) continue;
    const p = r.age / r.span;
    const e = 1 - Math.pow(1 - p, 4);
    const a = Math.pow(1 - p, 1.5);
    fxCtx.strokeStyle = r.color;
    fxCtx.globalAlpha = a * 0.5;
    fxCtx.lineWidth = 1.2;
    fxCtx.beginPath();
    fxCtx.arc(r.x, r.y, r.radius * e, 0, TAU);
    fxCtx.stroke();
  }

  bubbles = bubbles.filter((b) => (b.age += ageDt) < b.life);
  for (const b of bubbles) {
    if (b.age < 0) continue;
    const q = b.age / b.life;
    const y = b.y + b.vy * b.age;
    const x = b.x + Math.sin(b.age * b.freq * Math.PI + b.phase) * b.amp;
    const pop = q > 0.86 ? (q - 0.86) / 0.14 : 0;
    const r = b.r * Math.min(1, b.age * 3) * (1 + pop * 0.45);
    const a = (q < 0.12 ? q / 0.12 : 1) * (1 - pop);
    if (r <= 0.2) continue;
    mote(x, y, Math.min(r, 4.2), b.color, a * 0.9, b.r > 7.5);
  }

  particles = particles.filter((p) => (p.age += ageDt) < p.life);
  for (const p of particles) {
    if (p.age < 0) continue;
    const damp = Math.exp(-p.drag * dt);
    p.vx *= damp;
    p.vy = p.vy * damp + p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const t2 = p.age / p.life;
    const fade = t2 < 0.15 ? t2 / 0.15 : Math.pow(1 - t2, 1.3);
    const flicker = 0.8 + 0.2 * Math.sin(p.age * 9 + p.spin);
    mote(p.x, p.y, p.size * (1.15 - 0.45 * t2), p.color, fade * flicker, p.star);
  }

  flyers = flyers.filter((f) => (f.age += ageDt) < f.life);
  for (const f of flyers) {
    if (f.age < 0) continue;
    const k = f.age / f.life;
    const e = k * k * (3 - 2 * k);
    const r = f.rad * Math.sin(Math.PI * k) * (1 - k * 0.4);
    const a = f.phase + f.turn * TAU * e;
    mote(
      f.sx * (1 - e) + f.tx * e + Math.cos(a) * r,
      f.sy * (1 - e) + f.ty * e + Math.sin(a) * r * 0.7,
      f.size * (1.2 - 0.45 * k),
      f.color,
      Math.min(1, k * 6) * (k > 0.9 ? (1 - k) * 10 : 1) * (0.8 + 0.2 * Math.sin(f.age * 9 + f.phase)),
      f.star,
    );
  }

  fxHooks = fxHooks.filter((hook) => {
    try {
      return hook(dt) !== false;
    } catch (e) {
      console.warn('Effect interrupted', e);
      fxRuntime.onRecoverChargeFx();
      return false;
    }
  });

  fxCtx.globalAlpha = 1;
  if (
    particles.length ||
    rings.length ||
    bubbles.length ||
    bands.length ||
    flyers.length ||
    fxHooks.length
  ) {
    fxState.raf = requestAnimationFrame(fxLoop);
  } else {
    fxState.running = false;
    clearFxSurface();
    getFxCanvas().hidden = true;
  }
}

export function floatDots(
  x: number,
  y: number,
  tier: number,
  count: number,
  spread: number,
): void {
  emit(x, y, count, {
    colors: DOT_COLORS[tier]!,
    spread: TAU,
    speed: [20, 140],
    life: [1.4, 3],
    size: [1.4, 3.8],
    gravity: -34,
    drag: 1.4,
    jitter: spread,
  });
}

export function burstFx(rect: DOMRect, tier: number): void {
  const x = rect.x + rect.width * 0.5;
  const y = rect.y + rect.height * 0.14;
  const flash = byId('flash');
  flash.className = 'flash ' + RARITIES[tier]!.key;
  void flash.offsetWidth;
  flash.classList.add('go');
  ripples(
    x,
    y,
    TIER_COLORS[tier]!,
    2 + Math.min(tier, 2),
    Math.max(innerWidth, innerHeight) * (0.3 + tier * 0.08),
    1.4,
    0.22,
  );
  emit(x, y, 30 + tier * 22, {
    colors: DOT_COLORS[tier]!,
    spread: 2.2,
    speed: [90, 420 + tier * 60],
    life: [0.8, 1.6 + tier * 0.2],
    size: [1.2, 3.4],
    gravity: -40,
    drag: 2.2,
    jitter: rect.width * 0.6,
  });
}

/** Play scaled burst/ripple effects on a grid tile during batch card reveal. */
export function batchCardFx(rect: DOMRect, tier: number): void {
  if (motion.matches || document.hidden) return;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const span = Math.max(rect.width, rect.height);
  if (tier === 0) {
    emit(x, y, 10, {
      colors: DOT_COLORS[0]!,
      spread: TAU,
      speed: [30, 110],
      life: [0.35, 0.7],
      size: [1.2, 2.6],
      gravity: -20,
      drag: 2.2,
      jitter: rect.width * 0.45,
    });
    return;
  }
  if (tier === 1) {
    ring(x, y, TIER_COLORS[1]![0]!, span * 1.15, 0.75);
    floatDots(x, y, 1, 18, rect.width * 0.75);
    return;
  }
  if (tier === 2) {
    ripples(x, y, TIER_COLORS[2]!, 2, span * 1.45, 0.95, 0.14);
    floatDots(x, y, 2, 34, rect.width * 0.9);
    bubble(x, rect.bottom - 4, 8, {
      colors: TIER_COLORS[2]!,
      spreadX: rect.width * 0.6,
      size: [2, 5],
      rise: [35, 95],
      life: [0.9, 1.6],
      window: 0.25,
    });
    return;
  }
  ripples(x, y, TIER_COLORS[tier]!, 3, span * 1.65, 1.1, 0.14);
  floatDots(x, y, tier, 42, rect.width * 1.0);
}

export function dimTo(value: number): void {
  byId('dim').style.opacity = String(value);
}

let revealTimers: ReturnType<typeof setTimeout>[] = [];

export function endCeremony(): void {
  revealTimers.forEach(clearTimeout);
  revealTimers = [];
  document.querySelector('.cta-row')?.classList.remove('waiting');
  document.getElementById('revealAllButton')?.classList.remove('waiting');
  clearTransientFx();
  dimTo(0);
  byId('urSplash').classList.remove('go');
  byId('rays').classList.remove('go');
  byId('beat').classList.remove('go');
  byId('personCard')?.classList.remove('foil', 'dissolve');
}

function cardCenter(): [number, number, DOMRect] {
  const r = byId('personCard').getBoundingClientRect();
  return [r.x + r.width / 2, r.y + r.height / 2, r];
}

export const REVEAL_DONE = [650, 1250, 2600, 4700, 7000];

export function ceremony(person: PersonSnapshot): void {
  const tier = person.tier;
  const colors = TIER_COLORS[tier]!;
  const card = byId('personCard');
  const cardStage = byId('cardStage');
  const ctaRow = document.querySelector<HTMLElement>('.cta-row')!;
  const urSplash = byId('urSplash');
  const rays = byId('rays');
  const beat = byId('beat');
  const flash = byId('flash');

  const at = (ms: number, run: () => void) => revealTimers.push(setTimeout(run, ms));
  at(REVEAL_DONE[tier]!, () => {
    ctaRow.classList.remove('waiting');
    document.getElementById('revealAllButton')?.classList.remove('waiting');
    if (!fxRuntime.hasRevealQueue()) fxRuntime.onCheckTrophies();
  });

  const present = () => {
    cardStage.classList.remove('stack-pending');
    cardStage.classList.add('lit');
    card.classList.remove('hold');
    card.classList.add('reveal-' + tier);
  };
  const big = Math.max(innerWidth, innerHeight);
  if (tier === 0) {
    present();
    sfx('reveal', 0);
    return;
  }
  if (tier === 1) {
    present();
    sfx('flip');
    at(620, () => {
      sfx('reveal', 1);
      const [x, y, r] = cardCenter();
      ripples(x, y, colors, 2, big * 0.55, 1.7, 0.32);
      floatDots(x, y, 1, 24, r.width * 0.8);
    });
    return;
  }

  const rise = (bandColors: [string[], string[]], soft: boolean) => {
    dimTo(0.5);
    sfx('swell', tier);
    band(bandColors[0], { duration: 1.7, thick: 0.45, amp: 18, alpha: 0.55 });
    band(bandColors[1], { duration: 1.9, thick: 0.28, amp: 12, alpha: 0.42, delay: 0.2 });
    bubble(innerWidth / 2, innerHeight + 10, 30, {
      colors,
      spreadX: innerWidth * 0.5,
      size: [3, 12],
      rise: [120, 260],
      life: [2, 3.2],
      window: 1.2,
    });
    at(700, () => {
      present();
      sfx('flip');
    });
    at(2000, () => {
      sfx('reveal', soft ? 2 : 3);
      const [x, y, r] = cardCenter();
      ripples(x, y, colors, 4, big * 0.85, 2.1, 0.3);
      bubble(x, r.bottom - 10, 22, {
        colors,
        spreadX: r.width * 0.7,
        size: [2, 6],
        rise: [40, 130],
        window: 1.6,
      });
      floatDots(x, y, tier, 70, r.width * 1.2);
    });
    for (const d of [2100, 2300, 2520, 2800, 3080]) at(d, () => sfx('bloop', tier));
    at(5400, () => dimTo(0));
  };

  if (tier === 2) {
    rise(
      [
        ['#efe4ff', '#b98cff', '#8b4dff', '#efe4ff'],
        ['#fbf6ff', '#d9c2ff', '#fbf6ff'],
      ],
      true,
    );
    return;
  }

  const splash = (text: string, cls: string) => {
    urSplash.querySelector('b')!.textContent = text;
    urSplash.className = 'ur-splash ' + cls;
    void urSplash.offsetWidth;
    at(380, () => urSplash.classList.add('go'));
  };

  if (tier === 3) {
    dimTo(0.7);
    sfx('urIntro');
    const gold = ['#fff1cc', '#ffd36b', '#f5a623', '#ff7a1a', '#ffd36b', '#fff1cc'];
    band(gold, { duration: 2.7, thick: 1.35, amp: 26, alpha: 0.86 });
    band(gold.slice().reverse(), { duration: 2.9, thick: 0.6, amp: 18, alpha: 0.45, delay: 0.25 });
    bubble(innerWidth / 2, innerHeight + 10, 60, {
      colors,
      spreadX: innerWidth * 0.55,
      size: [4, 16],
      rise: [140, 320],
      life: [2.2, 3.4],
      window: 2,
    });
    splash('SSR', 'ssr');
    at(2600, () => {
      present();
      sfx('flip');
    });
    at(4100, () => {
      sfx('reveal', 4);
      const [x, y, r] = cardCenter();
      ripples(x, y, colors, 6, big, 2.5, 0.26);
      bubble(x, r.bottom, 22, {
        colors,
        spreadX: r.width * 0.8,
        size: [2, 6],
        rise: [40, 150],
        window: 2,
      });
      floatDots(x, y, 3, 80, r.width * 1.4);
    });
    for (const d of [4200, 4380, 4560, 4820, 5100, 5440]) at(d, () => sfx('bloop', 3));
    at(5600, () => {
      const end = performance.now() + 2400;
      const drift = () => {
        if (performance.now() > end || fxRuntime.getScreen() !== 'result') return;
        floatDots(Math.random() * innerWidth, innerHeight * (0.3 + Math.random() * 0.6), 3, 2, 40);
        revealTimers.push(setTimeout(drift, 140));
      };
      drift();
    });
    at(8400, () => dimTo(0));
    return;
  }

  dimTo(0.9);
  sfx('urBuild');
  const holo = ['#e8437f', '#f08a2c', '#e8c22a', '#2fc08c', '#3b82f6', '#8b5cf6', '#e8437f'];
  rays.classList.remove('go');
  void rays.offsetWidth;
  rays.classList.add('go');
  const cx = innerWidth / 2;
  const cy = innerHeight * 0.45;
  const pulse = (k: number, scale: number) => {
    ripples(cx, cy, [holo[k % 6]!], 1, big * scale, 0.9, 0);
    beat.classList.remove('go');
    void beat.offsetWidth;
    beat.classList.add('go');
  };
  [0, 750, 1350, 1800].forEach((d, i) => at(d + 450, () => pulse(i, 0.35 + i * 0.1)));
  for (let i = 0; i < 8; i++) {
    at(1000 + Math.pow(i / 8, 0.7) * 1000, () =>
      floatDots(
        cx + (Math.random() - 0.5) * innerWidth * 0.6,
        cy + (Math.random() - 0.5) * innerHeight * 0.4,
        4,
        3,
        30,
      ),
    );
  }
  at(2000, () => {
    sfx('urDrop');
    splash('UR', 'ur');
    flash.className = 'flash UR';
    void flash.offsetWidth;
    flash.classList.add('go');
    band(holo, { duration: 3, thick: 1.5, amp: 28, alpha: 0.9 });
    band(holo.slice().reverse(), { duration: 3.2, thick: 0.7, amp: 20, alpha: 0.5, delay: 0.3 });
    bubble(innerWidth / 2, innerHeight + 10, 50, {
      colors,
      spreadX: innerWidth * 0.55,
      size: [4, 16],
      rise: [140, 320],
      life: [2.2, 3.4],
      window: 2,
    });
  });
  for (let i = 0; i < 4; i++) at(2900 + i * 950 + 420, () => pulse(i + 4, 0.3));
  at(4000, () => {
    card.classList.add('foil');
    present();
  });
  at(5100, () => {
    sfx('urShimmer');
    card.classList.add('dissolve');
    const r = card.getBoundingClientRect();
    const start = performance.now();
    const dur = 1300;
    const shed = () => {
      const k = (performance.now() - start) / dur;
      if (k > 1 || fxRuntime.getScreen() !== 'result') return;
      const y = r.top + r.height * k;
      for (let i = 0; i < 7; i++) {
        emit(r.left + r.width * Math.random(), y, 1, {
          colors: holo,
          angle: -Math.PI / 2,
          spread: 1.4,
          speed: [40, 160],
          life: [0.7, 1.4],
          size: [1.2, 3],
          gravity: -60,
          drag: 1.6,
        });
      }
      revealTimers.push(setTimeout(shed, 30));
    };
    shed();
  });
  at(6400, () => {
    sfx('urLand');
    card.classList.remove('foil', 'dissolve');
    const [x, y, r] = cardCenter();
    ripples(x, y, colors, 6, big * 1.1, 2.4, 0.24);
    floatDots(x, y, 4, 80, r.width * 1.4);
    for (let k = 0; k < 3; k++) {
      at(k * 240, () =>
        emit(innerWidth / 2, -12, 30, {
          colors: holo,
          spread: TAU,
          speed: [30, 150],
          life: [2.6, 3.8],
          size: [2, 4.2],
          gravity: 150,
          drag: 1.1,
          jitter: innerWidth * 0.55,
        }),
      );
    }
  });
  at(7200, () => {
    const end = performance.now() + 2600;
    const drift = () => {
      if (performance.now() > end || fxRuntime.getScreen() !== 'result') return;
      floatDots(Math.random() * innerWidth, innerHeight * (0.3 + Math.random() * 0.6), 4, 2, 40);
      revealTimers.push(setTimeout(drift, 140));
    };
    drift();
  });
  at(10200, () => {
    dimTo(0);
    rays.classList.remove('go');
  });
}

export function setupTwinkles(): void {
  byId('personCard')
    .querySelectorAll<HTMLElement>('.twinkles i')
    .forEach((star) => {
      const place = () => {
        star.style.left = (6 + Math.random() * 88).toFixed(1) + '%';
        star.style.top = (4 + Math.random() * 92).toFixed(1) + '%';
        star.style.setProperty('--s', (9 + Math.random() * 13).toFixed(1) + 'px');
        star.style.setProperty('--d', (1.5 + Math.random() * 1.9).toFixed(2) + 's');
      };
      place();
      star.style.setProperty('--delay', (-Math.random() * 3).toFixed(2) + 's');
      star.addEventListener('animationiteration', place);
    });
}
