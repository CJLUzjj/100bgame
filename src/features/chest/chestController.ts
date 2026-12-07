import { RARITIES } from '../../../shared/gen/generator.js';
import { clamp } from '../../../shared/gen/rng.js';
import { MAX_CHEST_OPEN_COUNT } from '../../../shared/rules/constants.js';
import { save, SHELF_TIER, shelfOf } from '../../core/save';
import { GameClientError } from '../../net/gameClient';
import { byId, motion, TAU } from '../../render/art';
import {
  DOT_COLORS,
  emit,
  removeChestFlightFx,
  ripples,
  TIER_COLORS,
  withChestEffectOwner,
} from '../../render/fx';
import {
  bigPose,
  miniPack,
  miniPose,
  pack3d,
  swapLayer,
  swapShadow,
  uploadPackTexture,
  type PackPose,
  type Swap3dLayer,
  type SwapBox,
} from '../../render/pack3d';
import { packLabelPair, packSpin, packThumb } from '../../render/packArt';
import type { ScreenName } from '../../types';
import type { AuthorityTransport } from '../../ui/gameBridge';

interface ChestFlight {
  key: string;
  tier: number;
  halo: HTMLElement | null;
  img: HTMLImageElement | null;
  tex: WebGLTexture[] | null;
  start: number;
  from: SwapBox;
  mid: SwapBox;
  side: number;
  peak?: boolean;
}

interface ChestTargetInfo {
  rect: SwapBox;
  pose: (t: number) => PackPose;
  slot?: HTMLElement | null;
  big?: boolean;
}

export interface ChestControllerDeps {
  stage: HTMLElement;
  tray: HTMLElement;
  dialog: HTMLDialogElement;
  levelDialog: HTMLElement;
  getScreen: () => ScreenName;
  getLevelShownLv: () => number;
  isOpening: () => boolean;
  isGripped: () => boolean;
  isSwapping: () => boolean;
  isBusy: () => boolean;
  setBusy: (busy: boolean) => void;
  getAuthorityTransport: () => AuthorityTransport | null;
  sfx: (name: 'claim' | 'flip' | 'reveal', tier?: number) => void;
  packCountLabel: (key: string) => string;
  renderTray: () => void;
  renderPile: () => void;
  syncCurrentPack: () => void;
  showRpcNotice: (msg: string) => void;
}

export interface ChestController {
  getIncoming: (key: string) => number;
  renderChest: () => void;
  cancelChestFlights: () => void;
  resetTex: () => void;
  onContextLost: (canvas: HTMLCanvasElement) => void;
  resetOnSaveReload: () => void;
}

const CHEST_T = 1700;
const CHEST_GAP = 500;
const MAX_CHEST_FLIGHTS = 12;
const lerpBox = (a: SwapBox, b: SwapBox, e: number): SwapBox => ({
  x: a.x + (b.x - a.x) * e,
  y: a.y + (b.y - a.y) * e,
  w: a.w + (b.w - a.w) * e,
  h: a.h + (b.h - a.h) * e,
});
const chestEase = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const chestOut = (x: number) => 1 - Math.pow(1 - x, 3);
const chestTier = (key: string): number =>
  key === 'base:1' ? 0 : (SHELF_TIER[shelfOf(key)] ?? 0);

/** 批量开启大量宝箱时，只挑出最高稀有的若干包播放飞包动画，其余直接落账 */
function selectChestVisualPacks(openedPacks: string[]): string[] {
  if (openedPacks.length <= MAX_CHEST_FLIGHTS) return openedPacks;
  return openedPacks
    .map((key, idx) => ({ key, idx, tier: chestTier(key) }))
    .sort((a, b) => b.tier - a.tier || a.idx - b.idx)
    .slice(0, MAX_CHEST_FLIGHTS)
    .sort((a, b) => a.tier - b.tier || a.idx - b.idx)
    .map((item) => item.key);
}

export function createChestController(deps: ChestControllerDeps): ChestController {
  const { stage, tray, dialog, levelDialog } = deps;
  const levelChest = byId<HTMLButtonElement>('levelChest');
  const chestBadge = byId('chestBadge');

  let chestSeen: number | null = null;
  let chestUnlaunched = 0;
  let chestIncoming: Record<string, number> = {};
  let chestLidTimer: ReturnType<typeof setTimeout> | 0 = 0;

  const chestFx: {
    layer: Swap3dLayer | false | null;
    flights: ChestFlight[];
    raf: number;
    queue: { key: string; earliest: number }[];
    timer: ReturnType<typeof setTimeout> | 0;
    nextAt: number;
    gap: number;
  } = {
    layer: null,
    flights: [],
    raf: 0,
    queue: [],
    timer: 0,
    nextAt: 0,
    gap: CHEST_GAP,
  };

  const chestShown = (): number =>
    Math.max(0, (save.chests ?? 0) - Math.max(0, save.level.lv - deps.getLevelShownLv()));

  function renderChest(): void {
    if (!levelChest) return;
    const n = chestShown() + (chestUnlaunched || 0);
    if (n === chestSeen) return;
    levelChest.classList.toggle('has', n > 0);
    chestBadge.hidden = !n;
    chestBadge.textContent = String(n);
    if (chestSeen !== null && n > chestSeen) {
      levelChest.classList.remove('got');
      void levelChest.offsetWidth;
      levelChest.classList.add('got');
      setTimeout(() => levelChest.classList.remove('got'), 620);
    }
    chestSeen = n;
  }

  function chestLayer(): Swap3dLayer | null {
    if (chestFx.layer === null) {
      try {
        chestFx.layer = swapLayer(true) || false;
      } catch {
        chestFx.layer = false;
      }
    }
    return chestFx.layer || null;
  }

  function chestReleaseTex(f: ChestFlight): void {
    const L = chestFx.layer;
    if (f.tex && L) {
      const gl = L.gl;
      for (let i = 0; i < f.tex.length; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.deleteTexture(f.tex[i]!);
      }
    }
    f.tex = null;
  }

  function getChestTex(L: Swap3dLayer, f: ChestFlight): WebGLTexture[] {
    if (!f.tex) {
      const gl = L.gl;
      f.tex = [];
      try {
        packLabelPair(f.key).forEach((c, i) => {
          const t = gl.createTexture();
          if (!t) throw new Error('Chest texture unavailable');
          f.tex!.push(t);
          gl.activeTexture(gl.TEXTURE0 + i);
          uploadPackTexture(gl, t, c);
        });
      } catch (e) {
        chestReleaseTex(f);
        throw e;
      }
    }
    return f.tex;
  }

  function chestReleaseFlight(f: ChestFlight): void {
    chestReleaseTex(f);
    f.halo?.remove();
    f.img?.remove();
    f.halo = f.img = null;
    removeChestFlightFx(f);
  }

  function chestHideLayer(): void {
    const L = chestFx.layer;
    if (L) {
      L.canvas.hidden = true;
      L.canvas.width = L.canvas.height = 1;
    }
  }

  function chestDraw(
    L: Swap3dLayer,
    rect: SwapBox,
    aspect: number,
    pose: PackPose,
    f: ChestFlight,
  ): void {
    const { gl, u, canvas } = L;
    const lr = canvas.getBoundingClientRect();
    const cssW = lr.width || document.documentElement.clientWidth || innerWidth;
    const cssH = lr.height || document.documentElement.clientHeight || innerHeight;
    const scaleX = canvas.width / Math.max(1, cssW);
    const scaleY = canvas.height / Math.max(1, cssH);
    const pair = getChestTex(L, f);
    const key = f.key;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pair[0]!);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pair[1]!);
    const { yaw, pitch, roll } = pose;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cx = Math.cos(pitch);
    const sx = Math.sin(pitch);
    const cz = Math.cos(roll);
    const sz = Math.sin(roll);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.viewport(
      Math.round((rect.x - lr.left) * scaleX),
      Math.round(canvas.height - (rect.y - lr.top + rect.h) * scaleY),
      Math.max(1, Math.round(rect.w * scaleX)),
      Math.max(1, Math.round(rect.h * scaleY)),
    );
    gl.uniformMatrix3fv(u.uM, false, [
      cy * cz + sy * sx * sz,
      cx * sz,
      -sy * cz + cy * sx * sz,
      -cy * sz + sy * sx * cz,
      cx * cz,
      sy * sz + cy * sx * cz,
      sy * cx,
      -sx,
      cy * cx,
    ]);
    gl.uniform1f(u.uAspect, aspect);
    gl.uniform1f(u.uTear, 0);
    gl.uniform1f(u.uKappa, 0.55);
    gl.uniform1f(u.uScale, pose.scale);
    gl.uniform1f(u.uTime, pose.time % 628.3185);
    gl.uniform3f(u.uGlow, 0, 0, 0);
    gl.uniform1f(u.uPass, 0);
    gl.uniform1f(u.uFly, 0);
    gl.uniform1f(u.uAlpha, 1);
    gl.uniform1f(u.uSpin, packSpin(key));
    gl.drawArrays(gl.TRIANGLES, 0, L.count);
  }

  function chestTarget(key: string): ChestTargetInfo {
    if (key !== save.currentPack) {
      const canvas = tray.querySelector<HTMLCanvasElement>(`[data-pack="${CSS.escape(key)}"] canvas`);
      if (canvas) {
        const r = canvas.getBoundingClientRect();
        const tr = tray.getBoundingClientRect();
        const clampedX =
          tr.width > r.width
            ? clamp(r.x, tr.left + 4, Math.max(tr.left + 4, tr.right - r.width - 4))
            : r.x;
        const mini = [...miniPack.items].find((m) => m.canvas === canvas) || { phase: 0, roll: 0 };
        return {
          rect: { x: clampedX, y: r.y, w: r.width, h: r.height },
          pose: (t) => miniPose(t, mini, 0),
          slot: canvas.closest<HTMLElement>('[data-pack]'),
        };
      }
    }
    const r = (pack3d.canvas ?? byId('pack3d')).getBoundingClientRect();
    return {
      rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      pose: (t) => bigPose(t),
      big: true,
    };
  }

  function chestBurst(x: number, y: number, tier: number, big: boolean): void {
    const colors = DOT_COLORS[tier]!;
    if (!tier) {
      emit(x, y, big ? 18 : 14, {
        colors,
        spread: TAU,
        speed: [30, 150],
        life: [0.4, 0.9],
        size: [1, 2.6],
        gravity: 120,
        drag: 2,
      });
      return;
    }
    const k = big ? 1 : 0.7;
    emit(x, y, Math.round((30 + tier * 28) * k), {
      colors,
      spread: TAU,
      speed: [60, 220 + tier * 90],
      life: [0.6, 1.1 + tier * 0.25],
      size: [1.2, 3 + tier * 0.5],
      gravity: 60,
      drag: 1.8,
    });
    ripples(x, y, TIER_COLORS[tier]!, 1 + tier, (70 + tier * 40) * k, 1 + tier * 0.15, 0.12);
    if (tier >= 3) {
      emit(x, y, Math.round(40 * k), {
        colors: ['#fff6d0', '#ffe9a6', '#ffffff'],
        spread: TAU,
        speed: [160, 420],
        life: [0.4, 0.8],
        size: [0.8, 2],
        gravity: 0,
        drag: 2.6,
      });
    }
  }

  function setChestLock(on: boolean): void {
    deps.setBusy(on);
    document.body.classList.toggle('chest-collecting', on);
    if (on) levelChest.setAttribute('aria-busy', 'true');
    else levelChest.removeAttribute('aria-busy');
  }

  function chestIdle(): void {
    if (chestFx.flights.length || chestFx.queue.length || chestFx.timer) return;
    chestFx.nextAt = 0;
    chestFx.gap = CHEST_GAP;
    chestUnlaunched = 0;
    if (deps.isBusy()) {
      setChestLock(false);
      renderChest();
    }
  }

  function chestLand(key: string, to: ChestTargetInfo, tier: number): void {
    chestIncoming[key] = Math.max(0, (chestIncoming[key] ?? 0) - 1);
    if (to.slot) {
      const c = to.slot.querySelector('.tray-count')!;
      c.textContent = deps.packCountLabel(key);
      to.slot.style.visibility = '';
      to.slot.classList.remove('landed');
      void to.slot.offsetWidth;
      to.slot.classList.add('landed');
    } else {
      if (pack3d.packKey !== save.currentPack) deps.syncCurrentPack();
      else deps.renderPile();
    }
    chestBurst(to.rect.x + to.rect.w / 2, to.rect.y + to.rect.h / 2, tier, !!to.big);
    deps.sfx('flip');
  }

  function chestLoop(now: number): void {
    try {
      chestLoopFrame(now);
    } catch (e) {
      console.warn('Chest animation interrupted', e);
      cancelChestFlights();
    }
  }

  function chestLoopFrame(now: number): void {
    chestFx.raf = 0;
    const L = chestFx.layer || null;
    const t = now / 1000;
    if (document.hidden || deps.getScreen() !== 'home' || (L && L.gl.isContextLost())) {
      cancelChestFlights();
      return;
    }
    if (L) {
      const { gl, canvas } = L;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || document.documentElement.clientWidth || innerWidth;
      const cssH = canvas.clientHeight || document.documentElement.clientHeight || innerHeight;
      const w = Math.max(1, Math.round(cssW * dpr));
      const h = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    for (const f of chestFx.flights.slice()) {
      const p = Math.min(1, Math.max(0, (now - f.start) / CHEST_T));
      const to = chestTarget(f.key);
      const goal = to.pose(t);
      if (p >= 1) {
        chestFx.flights.splice(chestFx.flights.indexOf(f), 1);
        chestReleaseFlight(f);
        chestLand(f.key, to, f.tier);
        continue;
      }
      let r: SwapBox;
      let aspect = 0.75;
      if (p < 0.32) {
        r = lerpBox(f.from, f.mid, chestOut(p / 0.32));
      } else if (p < 0.5) {
        r = { ...f.mid, y: f.mid.y - Math.sin(((p - 0.32) / 0.18) * Math.PI) * 6 };
        if (!f.peak) {
          f.peak = true;
          if (f.tier) {
            withChestEffectOwner(f, () => chestBurst(r.x + r.w / 2, r.y + r.h / 2, f.tier, true));
            deps.sfx('reveal', Math.min(4, f.tier + 1));
            if (f.tier >= 3) {
              const flash = byId('flash');
              flash.className = 'flash ' + RARITIES[3]!.key;
              void flash.offsetWidth;
              flash.classList.add('go');
            }
          }
        }
      } else {
        const e = chestEase((p - 0.5) / 0.5);
        r = lerpBox(f.mid, to.rect, e);
        r.x += Math.sin(Math.PI * e) * Math.min(70, innerWidth * 0.15) * f.side;
        aspect = 0.75 + (to.rect.w / to.rect.h - 0.75) * e;
      }
      const k = Math.max(0, (p - 0.5) / 0.5);
      if (f.halo) {
        const s = r.w * (1.9 + f.tier * 0.25) * (p < 0.5 ? Math.min(1, p / 0.3) : 1 - 0.55 * k);
        f.halo.style.transform = `translate(${r.x + r.w / 2 - s / 2}px,${r.y + r.h / 2 - s / 2}px)`;
        f.halo.style.width = f.halo.style.height = s + 'px';
      }
      if (f.img) {
        const scale = 0.82 + 0.18 * Math.abs(Math.cos(TAU * chestOut(p)));
        f.img.style.width = r.w + 'px';
        f.img.style.height = r.h + 'px';
        f.img.style.transform = `translate(${r.x}px,${r.y}px) scaleX(${scale}) rotate(${Math.sin(p * Math.PI) * 10 * f.side}deg)`;
      } else if (L) {
        try {
          chestDraw(
            L,
            r,
            aspect,
            {
              yaw: goal.yaw * p + TAU * 3 * chestOut(p),
              pitch: goal.pitch * k,
              roll: goal.roll * k,
              scale: 1.32 + (goal.scale - 1.32) * k,
              time: goal.time,
            },
            f,
          );
        } catch {
          chestReleaseTex(f);
          const img = document.createElement('img');
          img.className = 'chest-flight';
          img.alt = '';
          img.src = packThumb(f.key);
          document.body.appendChild(img);
          f.img = img;
        }
      }
      if (f.tier && Math.random() < 0.35 + f.tier * 0.2) {
        withChestEffectOwner(f, () =>
          emit(r.x + r.w / 2, r.y + r.h * 0.5, 1 + f.tier, {
            colors: DOT_COLORS[f.tier]!,
            spread: TAU,
            speed: [10, 60],
            life: [0.4, 0.9],
            size: [1, 2.4 + f.tier * 0.4],
            gravity: -20,
            drag: 2,
            jitter: r.w * 0.3,
          }),
        );
      }
    }
    if (L) {
      if (chestFx.flights.length) L.canvas.hidden = false;
      else chestHideLayer();
    }
    if (chestFx.flights.length) chestFx.raf = requestAnimationFrame(chestLoop);
    else chestIdle();
  }

  function chestLaunch(key: string): void {
    if (deps.getScreen() !== 'home') {
      chestIncoming[key] = Math.max(0, (chestIncoming[key] ?? 0) - 1);
      deps.renderTray();
      deps.renderPile();
      chestIdle();
      return;
    }
    const tier = chestTier(key);
    const cr = levelChest.getBoundingClientRect();
    const cx = cr.x + cr.width / 2;
    const from: SwapBox = { x: cx - 11, y: cr.y + 2, w: 22, h: 29 };
    levelChest.classList.remove('pop');
    void levelChest.offsetWidth;
    levelChest.classList.add('pop');
    if (chestLidTimer) clearTimeout(chestLidTimer);
    chestLidTimer = setTimeout(() => levelChest.classList.remove('pop'), 500);
    deps.sfx('claim');

    const n = chestFx.flights.length;
    const stageRect = stage.getBoundingClientRect();
    const stageCenterX = stageRect.width > 0 ? stageRect.left + stageRect.width / 2 : innerWidth / 2;
    const mw = Math.min(170, innerWidth * 0.44);
    const off = ((n % 3) - 1) * mw * 0.35;
    const flight: ChestFlight = {
      key,
      tier,
      halo: null,
      img: null,
      tex: null,
      start: performance.now(),
      from,
      mid: { x: stageCenterX - mw / 2 + off, y: from.y + from.h + 18 + (n % 2) * 12, w: mw, h: mw / 0.75 },
      side: n % 2 ? -1 : 1,
    };

    withChestEffectOwner(flight, () => {
      emit(cx, cr.y + cr.height * 0.4, 20 + tier * 14, {
        colors: DOT_COLORS[tier]!,
        angle: -Math.PI / 2,
        spread: 1.6,
        speed: [60, 240 + tier * 60],
        life: [0.5, 1.1],
        size: [1.2, 3.2],
        gravity: 260,
        drag: 1.8,
      });
      if (tier) ripples(cx, cr.y + cr.height / 2, TIER_COLORS[tier]!, tier, 30 + tier * 12, 0.6, 0.1);
    });
    if (key !== save.currentPack) {
      if (!tray.querySelector(`[data-pack="${CSS.escape(key)}"]`)) deps.renderTray();
      const slot = tray.querySelector<HTMLElement>(`[data-pack="${CSS.escape(key)}"]`);
      if (slot && tray.scrollWidth > tray.clientWidth) {
        const sr = slot.getBoundingClientRect();
        const tr = tray.getBoundingClientRect();
        if (sr.left < tr.left || sr.right > tr.right) {
          const targetLeft =
            slot.offsetLeft - Math.max(0, (tray.clientWidth - slot.offsetWidth) / 2);
          tray.scrollTo({ left: Math.max(0, targetLeft), behavior: motion.matches ? 'auto' : 'smooth' });
        }
      }
    }
    const L = motion.matches ? null : chestLayer();
    if (motion.matches) {
      chestReleaseFlight(flight);
      chestLand(key, chestTarget(key), tier);
      chestIdle();
      return;
    }
    if (L) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = L.canvas.clientWidth || document.documentElement.clientWidth || innerWidth;
      const cssH = L.canvas.clientHeight || document.documentElement.clientHeight || innerHeight;
      const w = Math.max(1, Math.round(cssW * dpr));
      const h = Math.max(1, Math.round(cssH * dpr));
      if (L.canvas.width !== w || L.canvas.height !== h) {
        L.canvas.width = w;
        L.canvas.height = h;
      }
      L.canvas.style.filter = swapShadow(1);
      L.canvas.hidden = false;
    }
    if (!L) {
      const img = document.createElement('img');
      img.className = 'chest-flight';
      img.alt = '';
      img.src = packThumb(key);
      document.body.appendChild(img);
      flight.img = img;
    }
    if (tier) {
      const halo = document.createElement('i');
      halo.className = 'chest-halo t' + tier;
      document.body.appendChild(halo);
      flight.halo = halo;
    }
    chestFx.flights.push(flight);
    if (!chestFx.raf) chestFx.raf = requestAnimationFrame(chestLoop);
  }

  function chestSchedule(): void {
    if (chestFx.timer || !chestFx.queue.length) return;
    const next = chestFx.queue[0]!;
    const at = Math.max(next.earliest, chestFx.nextAt);
    const wait = at - performance.now();
    if (wait > 0) {
      chestFx.timer = setTimeout(() => {
        chestFx.timer = 0;
        chestSchedule();
      }, Math.ceil(wait));
      return;
    }
    chestFx.queue.shift();
    chestUnlaunched = Math.max(0, chestUnlaunched - 1);
    try {
      renderChest();
      chestLaunch(next.key);
    } catch (e) {
      console.warn('Chest launch interrupted', e);
      cancelChestFlights();
      return;
    }
    chestFx.nextAt = performance.now() + chestFx.gap;
    chestSchedule();
    chestIdle();
  }

  function cancelChestFlights(): void {
    if (!deps.isBusy() && !chestFx.flights.length && !chestFx.queue.length) return;
    if (chestFx.raf) cancelAnimationFrame(chestFx.raf);
    chestFx.raf = 0;
    if (chestFx.timer) clearTimeout(chestFx.timer);
    chestFx.timer = 0;
    chestFx.nextAt = 0;
    chestFx.gap = CHEST_GAP;
    for (const f of chestFx.flights) chestReleaseFlight(f);
    chestFx.flights.length = 0;
    chestFx.queue.length = 0;
    chestHideLayer();
    if (chestLidTimer) clearTimeout(chestLidTimer);
    levelChest.classList.remove('pop');
    chestIncoming = {};
    chestUnlaunched = 0;
    setChestLock(false);
    deps.renderTray();
    deps.renderPile();
    renderChest();
  }

  async function openChest(): Promise<void> {
    if (
      deps.isBusy() ||
      chestShown() < 1 ||
      deps.getScreen() !== 'home' ||
      deps.isOpening() ||
      deps.isGripped() ||
      deps.isSwapping() ||
      dialog.open ||
      !levelDialog.hidden
    ) {
      return;
    }
    const count = chestShown();
    const transport = deps.getAuthorityTransport();
    if (!transport?.isOnline()) return;
    setChestLock(true);
    levelChest.classList.add('is-loading');

    const allOpenedPacks: string[] = [];
    let remainingToOpen = count;
    let openErr: unknown = null;
    try {
      while (remainingToOpen > 0) {
        const batch = Math.min(remainingToOpen, MAX_CHEST_OPEN_COUNT);
        const res = await transport.openChests(batch);
        save.chests = res.chests;
        save.packs = { ...res.packs };
        save.currentPack = res.currentPack;
        if (res.openedPacks.length > 0) {
          allOpenedPacks.push(...res.openedPacks);
        }
        remainingToOpen -= res.openedPacks.length;
        if (res.openedPacks.length === 0 || res.chests <= 0) break;
      }
    } catch (err) {
      openErr = err;
    }

    levelChest.classList.remove('is-loading');
    if (allOpenedPacks.length === 0) {
      setChestLock(false);
      renderChest();
      if (openErr) {
        deps.showRpcNotice(openErr instanceof GameClientError ? openErr.message : '开启宝箱失败，请重试');
      }
      return;
    }

    if (openErr) {
      deps.showRpcNotice(openErr instanceof GameClientError ? openErr.message : '部分宝箱开启失败，请重试');
    }

    const requestedAt = performance.now();
    const visualPacks = selectChestVisualPacks(allOpenedPacks);
    chestFx.gap =
      visualPacks.length > 5
        ? Math.max(120, Math.round(2000 / visualPacks.length))
        : CHEST_GAP;
    chestUnlaunched = visualPacks.length;
    for (const key of visualPacks) {
      chestIncoming[key] = (chestIncoming[key] ?? 0) + 1;
      chestFx.queue.push({ key, earliest: requestedAt });
    }
    renderChest();
    if (visualPacks.length < allOpenedPacks.length) {
      deps.renderTray();
    }
    if (pack3d.packKey !== save.currentPack || !save.packs[save.currentPack]) deps.syncCurrentPack();
    else deps.renderPile();
    chestSchedule();
  }

  levelChest.addEventListener('click', () => {
    void openChest();
  });

  return {
    getIncoming: (key) => chestIncoming[key] ?? 0,
    renderChest,
    cancelChestFlights,
    resetTex: () => {
      for (const f of chestFx.flights) chestReleaseTex(f);
    },
    onContextLost: (canvas) => {
      cancelChestFlights();
      canvas.remove();
      chestFx.layer = null;
    },
    resetOnSaveReload: () => {
      chestSeen = null;
      chestUnlaunched = 0;
      chestIncoming = {};
    },
  };
}
