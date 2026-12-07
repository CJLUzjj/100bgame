import { loadPerson, RARITIES } from '../../shared/gen/generator.js';
import {
  applyForgeConvert,
  applyForgeCraft,
  applyForgeInherit,
  applyForgeSpark,
  applyForgeStrike,
  buildCardLockMap,
  ensureForgeState,
  FORGE_CONVERT_BATCH_SIZE,
  FORGE_CONVERT_YIELD,
  FORGE_FRENZY_TARGET,
  FORGE_ITEM_DEFS,
  FORGE_POOL_TOTAL,
  forgeCumulativeRefund,
  forgeEffectivePool,
  forgeStrikeCost,
  getCardLockReason,
  getForgeLevel,
  type ForgeOutcome,
  type ForgeTicketPool,
} from '../../shared/rules/forge.js';
import { loadCollectedPerson, save, storeSave } from '../core/save';
import { forgeChargeStart, forgeChargeStop, forgeHaptic, forgeSfx } from '../render/audio';
import type { ForgeItemId, PersonSnapshot } from '../types';
import type { AuthorityTransport } from './gameBridge';

export interface ForgeControllerDeps {
  container: HTMLElement;
  sfx: (name: 'nav' | 'tick' | 'flip') => void;
  nameOf: (p: PersonSnapshot) => string;
  renderCard: (targetEl: HTMLElement, person: PersonSnapshot) => void;
  onSaveChanged?: () => void;
}

export interface ForgeController {
  attachTransport: (transport: AuthorityTransport | null) => void;
  open: () => void;
  renderIfVisible: () => void;
}

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function lockLabel(reason: 'favorite' | 'pvp' | 'tower'): string {
  if (reason === 'favorite') return '已收藏';
  if (reason === 'pvp') return '竞技场中';
  return '爬塔中';
}

const OUTCOME_LABEL: Record<ForgeOutcome, string> = {
  great: '大成',
  success: '精进',
  hold: '守恒',
  damage: '磨损',
  break: '崩解',
};

function sealTierClass(lv: number): string {
  if (lv <= 0) return 'seal-tier-0';
  if (lv <= 3) return 'seal-tier-1';
  if (lv <= 6) return 'seal-tier-2';
  if (lv <= 9) return 'seal-tier-3';
  return 'seal-tier-4';
}

function cubicEaseOut(t: number): number {
  const inv = 1 - t;
  return 1 - inv * inv * inv * inv;
}

function segmentBounds(pool: ForgeTicketPool, outcome: ForgeOutcome): [number, number] {
  const ranges: Record<ForgeOutcome, [number, number]> = {
    great: [0, pool.great],
    success: [pool.great, pool.great + pool.success],
    hold: [pool.great + pool.success, pool.great + pool.success + pool.hold],
    damage: [
      pool.great + pool.success + pool.hold,
      pool.great + pool.success + pool.hold + pool.damage,
    ],
    break: [FORGE_POOL_TOTAL - pool.break, FORGE_POOL_TOTAL],
  };
  const [s, e] = ranges[outcome];
  return [s / 10, e / 10];
}

export function createForgeController(deps: ForgeControllerDeps): ForgeController {
  let transport: AuthorityTransport | null = null;
  let activeTab: 'strike' | 'convert' = 'strike';
  let selectedKey = '';

  let useLucky = false;
  let useSteady = false;
  let useProtect = false;
  let resExpanded = false;

  let pickerOpen = false;
  let inheritDrawerOpen = false;
  let zoomOpen = false;
  let inheritTargetKey = '';

  let convertTierFilter: number | null = null;
  const convertSelected = new Set<string>();

  let busy = false;
  let rolling = false;
  let skipRollRequested = false;
  let winCombo = 0;

  let statusText = '';
  let statusKind: 'ok' | 'warn' | 'err' | '' = '';
  let statusTimer: number | null = null;
  let luckyFlipAnim = false;
  let attachPinAnim = false;
  let attachProtectAnim = false;

  // Hold-to-charge state
  let holdTimer: number | null = null;
  let holdStartAt = 0;
  let isHolding = false;
  let holdProgress = 0;

  // Per-card static metadata cache (tier & base display name are deterministic per key)
  interface CardMeta {
    tier: number;
    baseDisplayName: string;
  }
  const cardMetaCache = new Map<string, CardMeta>();
  let cardMetaLang = '';

  // Reuse painted #forgeRealCard DOM node & 672x352 canvas when card/level is unchanged
  let cachedRealCardEl: HTMLElement | null = null;
  let cachedRealCardSig = '';

  // rAF-throttled 3D tilt hover state
  let tiltRaf = 0;
  let pendingTilt: { cardEl: HTMLElement; clientX: number; clientY: number } | null = null;

  function getCardMeta(key: string): CardMeta {
    const lang = document.documentElement.lang || '';
    if (lang !== cardMetaLang) {
      cardMetaCache.clear();
      cardMetaLang = lang;
    }
    let meta = cardMetaCache.get(key);
    if (!meta) {
      const p = loadPerson(key);
      meta = { tier: p.tier, baseDisplayName: deps.nameOf(p) };
      cardMetaCache.set(key, meta);
    }
    return meta;
  }

  function getCardDisplayName(key: string): string {
    return save.nameOverrides?.[key] || getCardMeta(key).baseDisplayName;
  }

  function buildLockMap(): Map<string, 'favorite' | 'pvp' | 'tower'> {
    return buildCardLockMap(save);
  }

  function isVisible(): boolean {
    return !deps.container.hidden;
  }

  function setStatus(text: string, kind: 'ok' | 'warn' | 'err' | '' = ''): void {
    if (statusTimer !== null) {
      window.clearTimeout(statusTimer);
      statusTimer = null;
    }
    statusText = text;
    statusKind = kind;
    if (text) {
      statusTimer = window.setTimeout(() => {
        statusTimer = null;
        statusText = '';
        const el = deps.container.querySelector<HTMLElement>('.forge-status');
        if (el) {
          el.classList.add('is-hiding');
          window.setTimeout(() => {
            if (!statusText) el.remove();
          }, 260);
        }
      }, 2200);
    }
  }

  function pickDefaultSelectedKey(owned: Set<string>): string {
    if (save.keys.length === 0) return '';
    const forge = ensureForgeState(save);

    // 优先检查已强化卡片（通常数量极少，避免首次打开全量扫描）
    let maxForgedLv = 0;
    const topForged: string[] = [];
    for (const [k, lv] of Object.entries(forge.levels)) {
      if (!lv || lv <= 0 || !owned.has(k)) continue;
      if (lv > maxForgedLv) {
        maxForgedLv = lv;
        topForged.length = 0;
        topForged.push(k);
      } else if (lv === maxForgedLv) {
        topForged.push(k);
      }
    }
    if (topForged.length === 1) return topForged[0]!;
    if (topForged.length > 1) {
      return topForged.sort((a, b) => {
        const tierDiff = getCardMeta(b).tier - getCardMeta(a).tier;
        return tierDiff !== 0 ? tierDiff : a.localeCompare(b);
      })[0]!;
    }

    // 无已强化卡片时单趟 O(N) 查找最高稀有度且 key 最小的一张（避免 O(N log N) 全排序）
    let bestKey = save.keys[0]!;
    let bestTier = getCardMeta(bestKey).tier;
    for (let i = 1; i < save.keys.length; i++) {
      const k = save.keys[i]!;
      const tier = getCardMeta(k).tier;
      if (tier > bestTier || (tier === bestTier && k.localeCompare(bestKey) < 0)) {
        bestKey = k;
        bestTier = tier;
      }
    }
    return bestKey;
  }

  function sortedOwnedKeys(): string[] {
    const forge = ensureForgeState(save);
    const levels = forge.levels;
    return save.keys.slice().sort((a, b) => {
      const lvDiff = (levels[b] ?? 0) - (levels[a] ?? 0);
      if (lvDiff !== 0) return lvDiff;
      const tierDiff = getCardMeta(b).tier - getCardMeta(a).tier;
      if (tierDiff !== 0) return tierDiff;
      return a.localeCompare(b);
    });
  }

  function calcConvertPreview(): { expectedGain: number; expectedRefund: number } {
    let expectedGain = 0;
    let expectedRefund = 0;
    for (const k of convertSelected) {
      const tier = getCardMeta(k).tier;
      expectedGain += FORGE_CONVERT_YIELD[tier] ?? 10;
      const kLv = getForgeLevel(save, k);
      if (kLv > 0) expectedRefund += forgeCumulativeRefund(kLv);
    }
    return { expectedGain, expectedRefund };
  }

  function ensureValidSelection(lockMap?: Map<string, 'favorite' | 'pvp' | 'tower'>): void {
    const owned = new Set(save.keys);
    if (!selectedKey || !owned.has(selectedKey)) {
      selectedKey = pickDefaultSelectedKey(owned);
      inheritDrawerOpen = false;
      inheritTargetKey = '';
    }
    if (convertSelected.size > 0) {
      const locks = lockMap ?? buildLockMap();
      for (const k of Array.from(convertSelected)) {
        if (!owned.has(k) || locks.has(k)) {
          convertSelected.delete(k);
        }
      }
    }
    if (inheritTargetKey && (!owned.has(inheritTargetKey) || inheritTargetKey === selectedKey)) {
      inheritTargetKey = '';
    }
  }

  function syncAfterMutation(): void {
    if (!transport?.isOnline()) {
      storeSave();
    }
    deps.onSaveChanged?.();
  }

  function waitMs(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (skipRollRequested) {
        resolve();
        return;
      }
      const start = performance.now();
      const check = () => {
        if (skipRollRequested || performance.now() - start >= ms) {
          resolve();
        } else {
          requestAnimationFrame(check);
        }
      };
      requestAnimationFrame(check);
    });
  }

  function triggerGachaFlash(glow: string, glow2: string): void {
    const flashEl = document.getElementById('flash');
    if (!flashEl) return;
    flashEl.style.setProperty('--glow', glow);
    flashEl.style.setProperty('--glow2', glow2);
    flashEl.classList.remove('go');
    void flashEl.offsetWidth;
    flashEl.classList.add('go');
  }

  function spawnEmberBurst(fromEl: HTMLElement | null, toEl: HTMLElement | null, count = 1): void {
    const shell = deps.container.querySelector<HTMLElement>('.forge-shell');
    if (!shell || !fromEl || !toEl) return;
    const sr = shell.getBoundingClientRect();
    const fr = fromEl.getBoundingClientRect();
    const tr = toEl.getBoundingClientRect();
    const sx = fr.left - sr.left + fr.width / 2;
    const sy = fr.top - sr.top + fr.height / 2;
    const dx = tr.left - sr.left + tr.width * 0.5 - sx;
    const dy = tr.top - sr.top + tr.height * 0.5 - sy;

    for (let i = 0; i < count; i++) {
      const ember = document.createElement('i');
      ember.className = 'forge-fly-ember';
      ember.style.left = `${sx + (Math.random() - 0.5) * 18}px`;
      ember.style.top = `${sy + (Math.random() - 0.5) * 18}px`;
      ember.style.setProperty('--tx', `${dx}px`);
      ember.style.setProperty('--ty', `${dy}px`);
      ember.style.animationDelay = `${i * 75}ms`;
      shell.appendChild(ember);
      setTimeout(() => ember.remove(), 650 + i * 75);
    }
  }

  async function animateDestinyCursor(
    pool: ForgeTicketPool,
    outcome: ForgeOutcome,
    isSafeZone: boolean,
  ): Promise<void> {
    const cursorEl = deps.container.querySelector<HTMLElement>('.forge-cursor');
    if (!cursorEl) return;

    const [segStart, segEnd] = segmentBounds(pool, outcome);
    const segSpan = Math.max(0.8, segEnd - segStart);
    const targetPct = segStart + segSpan * (0.25 + Math.random() * 0.5);

    const hasRiskZone = pool.damage + pool.break > 0;
    const useNearMiss =
      hasRiskZone && (outcome === 'great' || outcome === 'success') && Math.random() < 0.25;

    const duration = isSafeZone ? 560 : 950;
    const start = performance.now();
    let lastTickPct = -10;

    rolling = true;
    skipRollRequested = false;

    await new Promise<void>((resolve) => {
      const frame = (now: number) => {
        if (skipRollRequested || !deps.container.contains(cursorEl)) {
          cursorEl.style.left = `${targetPct}%`;
          resolve();
          return;
        }
        const elapsed = now - start;
        const t = Math.min(1, elapsed / duration);
        let pct: number;

        if (useNearMiss) {
          const dangerEdge = Math.min(96, (pool.great + pool.success + pool.hold) / 10 + 4);
          if (t < 0.82) {
            pct = cubicEaseOut(t / 0.82) * dangerEdge;
          } else {
            const backT = (t - 0.82) / 0.18;
            pct = dangerEdge + (targetPct - dangerEdge) * cubicEaseOut(backT);
          }
        } else {
          pct = cubicEaseOut(t) * targetPct;
        }

        cursorEl.style.left = `${Math.max(0, Math.min(100, pct))}%`;
        if (Math.abs(pct - lastTickPct) >= 9) {
          lastTickPct = pct;
          forgeSfx('cursorTick');
        }

        if (t >= 1) {
          resolve();
        } else {
          requestAnimationFrame(frame);
        }
      };
      requestAnimationFrame(frame);
    });
    rolling = false;
  }

  async function playOutcomeJuice(resData: {
    outcome: ForgeOutcome;
    prevLevel: number;
    newLevel: number;
    triggeredFrenzy: boolean;
    protectedBreak: boolean;
    steadiedDamage: boolean;
  }): Promise<void> {
    const stageEl = deps.container.querySelector<HTMLElement>('.forge-card-stage');
    const cardEl = deps.container.querySelector<HTMLElement>('.forge-tcg-card');
    const realCardEl = deps.container.querySelector<HTMLElement>('#forgeRealCard');
    const sealEl = deps.container.querySelector<HTMLElement>('.forge-seal');
    const frenzyBarEl = deps.container.querySelector<HTMLElement>('.forge-frenzy-conduit');

    if (resData.protectedBreak) {
      await waitMs(400);
      stageEl?.classList.add('vfx-protect-block');
      realCardEl?.classList.add('foil');
      triggerGachaFlash('#7ac8ff', '#eef8ff');
      forgeSfx('protectBlock');
      forgeHaptic([35, 30, 20]);
      spawnEmberBurst(cardEl, frenzyBarEl, 1);
      await waitMs(520);
      stageEl?.classList.remove('vfx-protect-block');
      realCardEl?.classList.remove('foil');
      return;
    }

    if (resData.steadiedDamage) {
      await waitMs(350);
      stageEl?.classList.add('vfx-steady-block');
      realCardEl?.classList.add('foil');
      triggerGachaFlash('#f2c56a', '#fff6d6');
      forgeSfx('steadyBlock');
      forgeHaptic([45, 40, 45]);
      spawnEmberBurst(cardEl, frenzyBarEl, 1);
      await waitMs(480);
      stageEl?.classList.remove('vfx-steady-block');
      realCardEl?.classList.remove('foil');
      return;
    }

    if (resData.outcome === 'great') {
      winCombo += 1;
      await waitMs(120);
      stageEl?.classList.add('vfx-halo-great');
      cardEl?.classList.add('vfx-great');
      realCardEl?.classList.add('foil');
      sealEl?.classList.add('vfx-seal-great');
      triggerGachaFlash('#ffb833', '#fff7d4');
      forgeSfx('great');
      forgeHaptic([45, 40, 25, 30, 25]);
      await waitMs(650);
      stageEl?.classList.remove('vfx-halo-great');
      cardEl?.classList.remove('vfx-great');
      realCardEl?.classList.remove('foil');
      sealEl?.classList.remove('vfx-seal-great');
    } else if (resData.outcome === 'success') {
      winCombo += 1;
      stageEl?.classList.add('vfx-halo-success');
      cardEl?.classList.add('vfx-success');
      realCardEl?.classList.add('foil');
      sealEl?.classList.add('vfx-seal-bounce');
      triggerGachaFlash('#57d694', '#e8fff2');
      forgeSfx('success', winCombo);
      forgeHaptic(30);
      await waitMs(520);
      stageEl?.classList.remove('vfx-halo-success');
      cardEl?.classList.remove('vfx-success');
      realCardEl?.classList.remove('foil');
      sealEl?.classList.remove('vfx-seal-bounce');
    } else if (resData.outcome === 'hold') {
      cardEl?.classList.add('vfx-hold');
      forgeSfx('hold');
      forgeHaptic(15);
      spawnEmberBurst(cardEl, frenzyBarEl, 1);
      await waitMs(320);
      cardEl?.classList.remove('vfx-hold');
    } else if (resData.outcome === 'damage') {
      winCombo = 0;
      cardEl?.classList.add('vfx-damage');
      forgeSfx('damage');
      forgeHaptic(40);
      spawnEmberBurst(cardEl, frenzyBarEl, 1);
      await waitMs(380);
      cardEl?.classList.remove('vfx-damage');
    } else if (resData.outcome === 'break') {
      winCombo = 0;
      cardEl?.classList.add('vfx-break');
      sealEl?.classList.add('vfx-seal-shatter');
      forgeSfx('break');
      forgeHaptic([30, 20, 40, 20, 90]);
      await waitMs(560);
      cardEl?.classList.remove('vfx-break');
      sealEl?.classList.remove('vfx-seal-shatter');
    }
  }

  async function doStrike(): Promise<void> {
    if (busy || !selectedKey) return;
    const forge = ensureForgeState(save);
    const lv = getForgeLevel(save, selectedKey);
    const cost = forgeStrikeCost(lv);
    if (forge.materials < cost) {
      setStatus(`淬火石不足（需要 ${cost}）`, 'err');
      render();
      return;
    }

    const isFrenzy = (forge.frenzyLeft[selectedKey] ?? 0) > 0;
    const opts = {
      lucky: useLucky && forge.items.lucky > 0,
      steady: useSteady && forge.items.steady > 0,
      protect: useProtect && forge.items.protect > 0,
    };
    const rollPool = forgeEffectivePool(lv, { frenzy: isFrenzy, lucky: opts.lucky });
    const isSafeZone = rollPool.damage === 0 && rollPool.break === 0;

    busy = true;
    render();
    try {
      let resData: {
        outcome: ForgeOutcome;
        prevLevel: number;
        newLevel: number;
        triggeredFrenzy: boolean;
        protectedBreak: boolean;
        steadiedDamage: boolean;
      };
      if (transport?.isOnline()) {
        const res = await transport.forgeStrike(selectedKey, opts);
        save.forge = res.forge;
        resData = res;
      } else {
        const res = applyForgeStrike(save, selectedKey, opts);
        if (!res.ok) {
          setStatus(res.message, 'err');
          busy = false;
          render();
          return;
        }
        resData = res.data;
      }

      const displayOutcome: ForgeOutcome = resData.protectedBreak
        ? 'break'
        : resData.steadiedDamage
          ? 'damage'
          : resData.outcome;

      await animateDestinyCursor(rollPool, displayOutcome, isSafeZone);
      await playOutcomeJuice(resData);

      const latestForge = ensureForgeState(save);
      if ((latestForge.items.lucky ?? 0) <= 0) useLucky = false;
      if ((latestForge.items.steady ?? 0) <= 0) useSteady = false;
      if ((latestForge.items.protect ?? 0) <= 0) useProtect = false;

      const tag = `[${OUTCOME_LABEL[resData.outcome]}]`;
      let msg = '';
      let kind: 'ok' | 'warn' | 'err' = 'ok';
      if (resData.outcome === 'great' || resData.outcome === 'success') {
        const diff = resData.newLevel - resData.prevLevel;
        msg = `${tag} 等级 +${diff}！当前 +${resData.newLevel}`;
        kind = 'ok';
      } else if (resData.outcome === 'hold') {
        msg = `${tag} 等级维持 +${resData.newLevel}`;
        kind = 'warn';
      } else if (resData.outcome === 'damage') {
        if (resData.steadiedDamage) {
          msg = `${tag} 稳固钉格挡生效，免除掉级！当前 +${resData.newLevel}`;
          kind = 'warn';
        } else {
          msg = `${tag} 等级 -1，当前 +${resData.newLevel}`;
          kind = 'err';
        }
      } else if (resData.protectedBreak) {
        msg = `${tag} 防碎符替身挡灾！等级维持 +${resData.newLevel}`;
        kind = 'warn';
      } else {
        msg = `${tag} 印章碎裂归零！等级重置为 +0`;
        kind = 'err';
      }
      if (resData.triggeredFrenzy) {
        msg += ' 🔥 狂热窗口开启（5 锤免碎）！';
      }
      setStatus(msg, kind);
      syncAfterMutation();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '强化失败', 'err');
    } finally {
      busy = false;
      rolling = false;
      render();
    }
  }

  async function doSpark(): Promise<void> {
    if (busy || !selectedKey) return;
    const forge = ensureForgeState(save);
    if ((forge.frenzyLeft[selectedKey] ?? 0) > 0 || (forge.items.spark ?? 0) <= 0) return;

    busy = true;
    const sparkBtn = deps.container.querySelector<HTMLElement>('[data-forge-action="spark"]');
    const conduitEl = deps.container.querySelector<HTMLElement>('.forge-frenzy-conduit');
    spawnEmberBurst(sparkBtn, conduitEl, 4);
    forgeSfx('spark');
    forgeHaptic([25, 35, 25, 35, 25, 35, 40]);

    try {
      let triggered = false;
      let streak = 0;
      if (transport?.isOnline()) {
        const res = await transport.forgeSpark(selectedKey);
        save.forge = res.forge;
        triggered = res.triggeredFrenzy;
        streak = res.streak;
      } else {
        const res = applyForgeSpark(save, selectedKey);
        if (!res.ok) {
          setStatus(res.message, 'err');
          return;
        }
        triggered = res.data.triggeredFrenzy;
        streak = res.data.streak;
      }
      setStatus(
        triggered
          ? '🔥 4 团流火注入，狂热免碎窗口激活！'
          : `🔥 狂热火种注入 +4，当前充能 ${streak} / ${FORGE_FRENZY_TARGET}`,
        'ok',
      );
      syncAfterMutation();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '使用火种失败', 'err');
    } finally {
      busy = false;
      render();
    }
  }

  async function doInherit(): Promise<void> {
    if (busy || !selectedKey || !inheritTargetKey) return;
    busy = true;
    render();
    try {
      let lv = 0;
      if (transport?.isOnline()) {
        const res = await transport.forgeInherit(selectedKey, inheritTargetKey);
        save.forge = res.forge;
        lv = res.transferredLevel;
      } else {
        const res = applyForgeInherit(save, selectedKey, inheritTargetKey);
        if (!res.ok) {
          setStatus(res.message, 'err');
          return;
        }
        lv = res.data.transferredLevel;
      }
      forgeSfx('inherit');
      forgeHaptic([30, 40, 60]);
      const targetName = deps.nameOf(loadCollectedPerson(inheritTargetKey));
      selectedKey = inheritTargetKey;
      inheritDrawerOpen = false;
      inheritTargetKey = '';
      setStatus(`✨ 虹彩传承完成！${targetName} 已继承强化等级 +${lv}`, 'ok');
      syncAfterMutation();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '等级传承失败', 'err');
    } finally {
      busy = false;
      render();
    }
  }

  async function doConvert(): Promise<void> {
    if (busy || convertSelected.size === 0) return;
    const keys = Array.from(convertSelected);
    const hasForged = keys.some((k) => getForgeLevel(save, k) > 0);
    const hasUr = keys.some((k) => getCardMeta(k).tier === 4);

    if (hasForged) {
      if (!window.confirm('选中的卡片包含已强化卡片，分解后将清除其等级并返还 50% 累计消耗淬火石，确认分解？')) {
        return;
      }
    }
    if (hasUr) {
      if (!window.confirm('选中的卡片包含 UR 稀有度卡片，确认分解为淬火石？')) {
        return;
      }
    }

    busy = true;
    render();
    let gained = 0;
    let refund = 0;
    let convertedCount = 0;
    let convertErr: unknown = null;
    try {
      if (transport?.isOnline()) {
        const convertBtn = deps.container.querySelector<HTMLButtonElement>('[data-forge-action="convert"]');
        for (let offset = 0; offset < keys.length; offset += FORGE_CONVERT_BATCH_SIZE) {
          const chunk = keys.slice(offset, offset + FORGE_CONVERT_BATCH_SIZE);
          if (convertBtn && keys.length > FORGE_CONVERT_BATCH_SIZE) {
            convertBtn.textContent = `分解中 (${convertedCount}/${keys.length})...`;
          }
          const chunkHasForged = hasForged && chunk.some((k) => getForgeLevel(save, k) > 0);
          const res = await transport.forgeConvert(chunk, chunkHasForged);
          const removed = new Set(res.removedKeys);
          save.keys = save.keys.filter((k) => !removed.has(k));
          for (const k of removed) convertSelected.delete(k);
          save.forge = res.forge;
          gained += res.gainedMaterials;
          refund += res.refundMaterials;
          convertedCount += res.removedKeys.length;
        }
      } else {
        const res = applyForgeConvert(save, keys, (k) => getCardMeta(k).tier, { allowForged: hasForged });
        if (!res.ok) {
          setStatus(res.message, 'err');
          return;
        }
        gained = res.data.gainedMaterials;
        refund = res.data.refundMaterials;
        convertedCount = res.data.removedKeys.length;
        convertSelected.clear();
      }
    } catch (err) {
      convertErr = err;
    } finally {
      if (convertedCount > 0) {
        deps.sfx('flip');
        syncAfterMutation();
      }
      if (convertErr) {
        const errMsg = convertErr instanceof Error ? convertErr.message : '分解失败';
        setStatus(
          convertedCount > 0
            ? `已分解 ${convertedCount} 张（+${gained + refund} 淬火石），剩余部分失败：${errMsg}`
            : errMsg,
          'err',
        );
      } else if (convertedCount > 0) {
        setStatus(
          refund > 0
            ? `分解成功！获得 ${gained} 淬火石（含已强化返还 +${refund}）`
            : `分解成功！获得 +${gained} 淬火石`,
          'ok',
        );
      }
      busy = false;
      render();
    }
  }

  async function doCraft(itemId: ForgeItemId, count = 1): Promise<void> {
    if (busy) return;
    busy = true;
    render();
    try {
      if (transport?.isOnline()) {
        const res = await transport.forgeCraft(itemId, count);
        save.forge = res.forge;
      } else {
        const res = applyForgeCraft(save, itemId, count);
        if (!res.ok) {
          setStatus(res.message, 'err');
          return;
        }
      }
      const def = FORGE_ITEM_DEFS.find((d) => d.id === itemId)!;
      deps.sfx('tick');
      setStatus(`兑换成功：${def.name} ×${count}`, 'ok');
      syncAfterMutation();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '兑换失败', 'err');
    } finally {
      busy = false;
      render();
    }
  }

  function clearHoldCharge(): void {
    if (holdTimer !== null) {
      cancelAnimationFrame(holdTimer);
      holdTimer = null;
    }
    forgeChargeStop();
    isHolding = false;
    holdProgress = 0;
    const btn = deps.container.querySelector<HTMLElement>('[data-forge-action="strike"]');
    const stageEl = deps.container.querySelector<HTMLElement>('.forge-card-stage');
    const realCardEl = deps.container.querySelector<HTMLElement>('#forgeRealCard');
    btn?.classList.remove('is-charging');
    btn?.style.removeProperty('--charge');
    stageEl?.classList.remove('is-charging');
    realCardEl?.classList.remove('foil');
  }

  function startHoldCharge(): void {
    if (busy || !selectedKey) return;
    const forge = ensureForgeState(save);
    const lv = getForgeLevel(save, selectedKey);
    const cost = forgeStrikeCost(lv);
    if (forge.materials < cost) {
      setStatus(`淬火石不足（需要 ${cost}）`, 'err');
      render();
      return;
    }

    const isFrenzy = (forge.frenzyLeft[selectedKey] ?? 0) > 0;
    const effPool = forgeEffectivePool(lv, {
      frenzy: isFrenzy,
      lucky: useLucky && forge.items.lucky > 0,
    });
    const isSafeZone = effPool.damage === 0 && effPool.break === 0;

    if (isSafeZone) {
      void doStrike();
      return;
    }

    isHolding = true;
    holdStartAt = performance.now();
    holdProgress = 0;
    forgeChargeStart();

    const btn = deps.container.querySelector<HTMLElement>('[data-forge-action="strike"]');
    const stageEl = deps.container.querySelector<HTMLElement>('.forge-card-stage');
    const realCardEl = deps.container.querySelector<HTMLElement>('#forgeRealCard');
    btn?.classList.add('is-charging');
    stageEl?.classList.add('is-charging');
    realCardEl?.classList.add('foil');

    const tick = (now: number) => {
      if (!isHolding) return;
      const elapsed = now - holdStartAt;
      holdProgress = Math.min(1, elapsed / 750);
      btn?.style.setProperty('--charge', `${Math.round(holdProgress * 100)}%`);
      if (holdProgress >= 1) {
        clearHoldCharge();
        void doStrike();
      } else {
        holdTimer = requestAnimationFrame(tick);
      }
    };
    holdTimer = requestAnimationFrame(tick);
  }

  function releaseHoldCharge(): void {
    if (!isHolding) return;
    clearHoldCharge();
    void doStrike();
  }

  function renderStrikeTab(): string {
    const forge = ensureForgeState(save);
    const totalOwned = save.keys.length;
    if (!totalOwned || !selectedKey) {
      return '<div class="forge-card"><p class="empty">背包中暂无可强化卡片，先去开包获取卡片吧。</p></div>';
    }

    const tier = getCardMeta(selectedKey).tier;
    const rarity = RARITIES[tier] ?? RARITIES[0]!;
    const lv = getForgeLevel(save, selectedKey);
    const cost = forgeStrikeCost(lv);
    const streak = forge.streaks[selectedKey] ?? 0;
    const frenzyLeft = forge.frenzyLeft[selectedKey] ?? 0;
    const isFrenzy = frenzyLeft > 0;

    const luckyOn = useLucky && forge.items.lucky > 0;
    const steadyOn = useSteady && forge.items.steady > 0;
    const protectOn = useProtect && forge.items.protect > 0;

    const effPool = forgeEffectivePool(lv, {
      frenzy: isFrenzy,
      lucky: luckyOn,
    });

    const pct = (n: number) => `${(n / 10).toFixed(1).replace(/\.0$/, '')}%`;

    const segments = Array.from({ length: FORGE_FRENZY_TARGET }, (_, i) => {
      const filled = isFrenzy || i < streak;
      return `<i class="conduit-seg${filled ? ' is-filled' : ''}${isFrenzy ? ' is-fever' : ''}"></i>`;
    }).join('');

    const unprotectedRisk = !isFrenzy && effPool.break > 0 && !protectOn;
    let strikeMainLabel = `强化 · ${cost.toLocaleString()} 💎`;
    let strikeSubLabel = '长按蓄力 · 轻点即发';
    if (busy) {
      strikeMainLabel = '命运轮转中...';
      strikeSubLabel = '点击空白处可跳过动画';
    } else if (isFrenzy) {
      strikeMainLabel = `🔥 狂热强化 · 免碎 · ${cost.toLocaleString()} 💎`;
      strikeSubLabel = `免碎窗口剩余 ${frenzyLeft} 锤`;
    } else if (unprotectedRisk) {
      strikeMainLabel = `强化 · 无防护 · ${cost.toLocaleString()} 💎`;
      strikeSubLabel = '⚠️ 存在崩解风险 · 长按蓄力';
    } else if (effPool.damage === 0 && effPool.break === 0) {
      strikeSubLabel = '安全区 · 轻点即发';
    }

    return `
      <div class="forge-split-workspace${isFrenzy ? ' is-fever' : ''}">
        <!-- LEFT COLUMN: Scaled Full Detailed TCG Card -->
        <div class="forge-card-stage" data-forge-action="open-zoom" title="点击放大查看 1:1 卡面">
          <div class="forge-tcg-card forge-real-card-shell rarity-${rarity.key}${protectOn ? ' has-protect' : ''}${steadyOn ? ' has-steady' : ''}${lv >= 10 ? ' has-stars' : ''}">
            <div class="forge-real-card-scale">
              <article class="card" id="forgeRealCard"></article>
            </div>
            ${protectOn ? `<span class="forge-attach-protect${attachProtectAnim ? ' anim-in' : ''}" title="防碎符护膜已贴合">🛡</span>` : ''}
            ${steadyOn ? `<span class="forge-attach-pin${attachPinAnim ? ' anim-in' : ''}" title="稳固钉已铆入">📌</span>` : ''}
            <div class="forge-seal ${sealTierClass(lv)}" title="当前强化等级 +${lv}">
              <span class="forge-seal-inner">+${lv}</span>
            </div>
            <div class="forge-crack-overlay" aria-hidden="true"></div>
          </div>
        </div>

        <!-- RIGHT COLUMN: Vertical Control Console -->
        <div class="forge-right-console">
          <div class="forge-util-row">
            <button type="button" class="forge-util-btn" data-forge-action="open-picker" ${busy ? 'disabled' : ''}>
              <span>换卡</span><small>▾</small>
            </button>
            <button type="button" class="forge-util-btn" data-forge-action="open-inherit" ${busy || lv <= 0 || totalOwned < 2 ? 'disabled' : ''}>
              <span>⇄传承</span>${forge.items.inherit > 0 ? `<em>${forge.items.inherit}</em>` : ''}
            </button>
          </div>

          <div class="forge-right-items">
            <button type="button" class="forge-item-row-btn${luckyOn ? ' is-equipped' : ''}" data-forge-slot="lucky" ${busy || forge.items.lucky <= 0 ? 'disabled' : ''}>
              <span class="item-row-l"><i class="slot-ico">🏷</i><span>改签符</span></span>
              <span class="slot-cnt">×${forge.items.lucky}</span>
            </button>
            <button type="button" class="forge-item-row-btn${steadyOn ? ' is-equipped' : ''}" data-forge-slot="steady" ${busy || forge.items.steady <= 0 ? 'disabled' : ''}>
              <span class="item-row-l"><i class="slot-ico">📌</i><span>稳固钉</span></span>
              <span class="slot-cnt">×${forge.items.steady}</span>
            </button>
            <button type="button" class="forge-item-row-btn${protectOn ? ' is-equipped' : ''}" data-forge-slot="protect" ${busy || forge.items.protect <= 0 ? 'disabled' : ''}>
              <span class="item-row-l"><i class="slot-ico">🛡</i><span>防碎符</span></span>
              <span class="slot-cnt">×${forge.items.protect}</span>
            </button>
            <button type="button" class="forge-item-row-btn is-spark" data-forge-action="spark" ${busy || forge.items.spark <= 0 || isFrenzy ? 'disabled' : ''}>
              <span class="item-row-l"><i class="slot-ico">🔥</i><span>火种</span></span>
              <span class="slot-cnt is-amber">×${forge.items.spark}</span>
            </button>
          </div>

          <div class="forge-frenzy-conduit${isFrenzy ? ' is-fever' : ''}">
            <div class="forge-frenzy-label">
              ${
                isFrenzy
                  ? `<span class="forge-frenzy-hot">🔥 狂热免碎</span><strong>${frenzyLeft} 锤</strong>`
                  : `<span>⚡ 狂热</span><strong>${streak}/${FORGE_FRENZY_TARGET}</strong>`
              }
            </div>
            <div class="conduit-track">${segments}</div>
          </div>
        </div>
      </div>

      <!-- Bottom Full-Width Control Deck -->
      <div class="forge-bottom-deck">
        <div class="forge-track-card">
          <div class="forge-destiny-track${luckyFlipAnim ? ' is-flipped' : ''}${isFrenzy ? ' is-fever' : ''}">
            <span class="seg-great" style="width:${effPool.great / 10}%"></span>
            <span class="seg-success" style="width:${effPool.success / 10}%"></span>
            <span class="seg-hold" style="width:${effPool.hold / 10}%"></span>
            <span class="seg-damage" style="width:${effPool.damage / 10}%"></span>
            <span class="seg-break${isFrenzy ? ' is-burned' : ''}" style="width:${effPool.break / 10}%"></span>
            <i class="forge-cursor" style="left:0%"></i>
          </div>
          <div class="forge-odds-row">
            <span class="odd-great">大成 <b>${pct(effPool.great)}</b></span>
            <span class="odd-success">精进 <b>${pct(effPool.success)}</b></span>
            <span class="odd-hold">守恒 <b>${pct(effPool.hold)}</b></span>
            <span class="odd-damage">磨损 <b>${pct(effPool.damage)}</b></span>
            <span class="odd-break">${isFrenzy ? '免疫' : '崩解'} <b>${pct(effPool.break)}</b></span>
          </div>
        </div>

        <button
          type="button"
          class="forge-primary-btn forge-enhance-pill${isFrenzy ? ' is-fever' : ''}${unprotectedRisk ? ' is-risk' : ''}"
          data-forge-action="strike"
          ${busy || forge.materials < cost ? 'disabled' : ''}
        >
          <span class="enhance-main">${strikeMainLabel}</span>
          <span class="enhance-sub">${strikeSubLabel}</span>
        </button>
      </div>
    `;
  }

  function renderConvertTab(lockMap: Map<string, 'favorite' | 'pvp' | 'tower'>): string {
    const forge = ensureForgeState(save);
    const pageKeys: string[] = [];
    for (let i = save.keys.length - 1; i >= 0 && pageKeys.length < 120; i--) {
      const k = save.keys[i]!;
      if (convertTierFilter === null || getCardMeta(k).tier === convertTierFilter) {
        pageKeys.push(k);
      }
    }

    const { expectedGain, expectedRefund } = calcConvertPreview();

    const filterBtns = [
      { label: '全部', tier: null },
      ...RARITIES.map((r, idx) => ({ label: r.key, tier: idx })),
    ]
      .map(
        (b) =>
          `<button type="button" class="forge-filter-btn${convertTierFilter === b.tier ? ' is-active' : ''}" data-convert-tier="${b.tier === null ? 'all' : b.tier}">${b.label}</button>`,
      )
      .join('');

    const listHtml = pageKeys.length
      ? pageKeys
          .map((k) => {
            const meta = getCardMeta(k);
            const r = RARITIES[meta.tier] ?? RARITIES[0]!;
            const lock = lockMap.get(k) ?? null;
            const kLv = getForgeLevel(save, k);
            const checked = convertSelected.has(k);
            const yieldVal = FORGE_CONVERT_YIELD[meta.tier] ?? 10;
            return `
              <button type="button" class="forge-convert-item${checked ? ' is-selected' : ''}${lock ? ' is-locked' : ''}" data-convert-pick="${esc(k)}" ${lock ? 'disabled' : ''}>
                <span class="forge-rarity badge-${r.key}">${r.key}</span>
                <span class="forge-convert-name">${esc(getCardDisplayName(k))}${kLv > 0 ? ` <em>+${kLv}</em>` : ''}</span>
                <span class="forge-convert-right">${lock ? lockLabel(lock) : `+${yieldVal} 淬火石`}</span>
              </button>
            `;
          })
          .join('')
      : '<p class="empty">当前筛选下暂无卡片</p>';

    const craftRows = FORGE_ITEM_DEFS.map(
      (def) => `
        <div class="forge-craft-row">
          <div class="forge-craft-info">
            <div class="forge-craft-title">
              <strong>${def.name}</strong>
              <span class="forge-craft-own">持有 ${forge.items[def.id] ?? 0}</span>
            </div>
            <p class="forge-craft-desc">${def.desc}</p>
          </div>
          <div class="forge-craft-actions">
            <button type="button" class="forge-sub-btn" data-craft-id="${def.id}" data-craft-count="1" ${busy || forge.materials < def.cost ? 'disabled' : ''}>
              ${def.cost} 石兑换
            </button>
            <button type="button" class="forge-sub-btn" data-craft-id="${def.id}" data-craft-count="5" ${busy || forge.materials < def.cost * 5 ? 'disabled' : ''}>
              ×5
            </button>
          </div>
        </div>
      `,
    ).join('');

    return `
      <div class="forge-card">
        <div class="forge-section-head">
          <h3>分解闲置卡 → 淬火石</h3>
          <div class="forge-quick-actions">
            <button type="button" class="forge-sub-btn" data-forge-action="pick-nr">一键勾选闲置 N/R 卡</button>
            <button type="button" class="forge-sub-btn" data-forge-action="clear-pick" ${convertSelected.size === 0 ? 'disabled' : ''}>清空 (${convertSelected.size})</button>
          </div>
        </div>
        <div class="forge-filters">${filterBtns}</div>
        <div class="forge-convert-list">${listHtml}</div>
        <div class="forge-action-footer">
          <button type="button" class="forge-primary-btn" data-forge-action="convert" ${busy || convertSelected.size === 0 ? 'disabled' : ''}>
            ${busy ? '分解中...' : `确认分解（预计获得 +${expectedGain + expectedRefund} 淬火石）`}
          </button>
        </div>
      </div>

      <div class="forge-card">
        <div class="forge-section-head">
          <h3>淬火石兑换特殊道具</h3>
        </div>
        <div class="forge-craft-list">${craftRows}</div>
      </div>
    `;
  }

  function renderDrawers(): string {
    if (!pickerOpen && !inheritDrawerOpen && !zoomOpen) {
      return '';
    }

    if (zoomOpen && selectedKey) {
      return `
        <div class="forge-zoom-backdrop" data-forge-action="close-drawers">
          <div class="forge-zoom-mount">
            <article class="card" id="forgeZoomCard"></article>
          </div>
          <div class="forge-zoom-hint">轻点空白处返回强化工坊</div>
        </div>
      `;
    }

    if (pickerOpen) {
      const keys = sortedOwnedKeys();
      const itemsHtml = keys
        .slice(0, 150)
        .map((k) => {
          const meta = getCardMeta(k);
          const r = RARITIES[meta.tier] ?? RARITIES[0]!;
          const kLv = getForgeLevel(save, k);
          return `
            <button type="button" class="forge-picker-item${k === selectedKey ? ' is-active' : ''}" data-pick-card="${esc(k)}">
              <span class="forge-rarity badge-${r.key}">${r.key}</span>
              <span class="forge-convert-name">${esc(getCardDisplayName(k))}</span>
              <span class="forge-seal-mini ${sealTierClass(kLv)}">+${kLv}</span>
            </button>
          `;
        })
        .join('');
      return `
        <div class="forge-drawer-backdrop" data-forge-action="close-drawers">
          <div class="forge-drawer">
            <div class="forge-drawer-head">
              <h3>选择强化卡片</h3>
              <button type="button" class="forge-sub-btn" data-forge-action="close-drawers">关闭</button>
            </div>
            <div class="forge-picker-list">${itemsHtml}</div>
          </div>
        </div>
      `;
    }

    if (inheritDrawerOpen && selectedKey) {
      const forge = ensureForgeState(save);
      const keys = sortedOwnedKeys();
      const sourceR = RARITIES[getCardMeta(selectedKey).tier] ?? RARITIES[0]!;
      const sourceLv = getForgeLevel(save, selectedKey);
      const targetR = inheritTargetKey ? (RARITIES[getCardMeta(inheritTargetKey).tier] ?? RARITIES[0]!) : null;
      const targetListHtml = keys
        .filter((k) => k !== selectedKey)
        .slice(0, 120)
        .map((k) => {
          const meta = getCardMeta(k);
          const r = RARITIES[meta.tier] ?? RARITIES[0]!;
          const kLv = getForgeLevel(save, k);
          return `
            <button type="button" class="forge-picker-item${k === inheritTargetKey ? ' is-active' : ''}" data-pick-inherit="${esc(k)}">
              <span class="forge-rarity badge-${r.key}">${r.key}</span>
              <span class="forge-convert-name">${esc(getCardDisplayName(k))}</span>
              <span class="forge-seal-mini ${sealTierClass(kLv)}">+${kLv}</span>
            </button>
          `;
        })
        .join('');

      return `
        <div class="forge-drawer-backdrop" data-forge-action="close-drawers">
          <div class="forge-drawer">
            <div class="forge-drawer-head">
              <h3>⇄ 等级传承（消耗 1 枚传承铭石 · 余 ${forge.items.inherit}）</h3>
              <button type="button" class="forge-sub-btn" data-forge-action="close-drawers">关闭</button>
            </div>
            <div class="forge-inherit-stage">
              <div class="forge-mini-card">
                <span class="forge-rarity badge-${sourceR.key}">${sourceR.key}</span>
                <strong>${esc(getCardDisplayName(selectedKey))}</strong>
                <span class="forge-seal-mini ${sealTierClass(sourceLv)}">+${sourceLv} → +0</span>
              </div>
              <span class="forge-inherit-arrow">━━▶</span>
              <div class="forge-mini-card${inheritTargetKey ? '' : ' is-empty'}">
                ${
                  inheritTargetKey && targetR
                    ? `<span class="forge-rarity badge-${targetR.key}">${targetR.key}</span>
                       <strong>${esc(getCardDisplayName(inheritTargetKey))}</strong>
                       <span class="forge-seal-mini ${sealTierClass(sourceLv)}">继承 +${sourceLv}</span>`
                    : '<span>从下方点选目标卡</span>'
                }
              </div>
            </div>
            <div class="forge-picker-list forge-inherit-list">${targetListHtml}</div>
            <button type="button" class="forge-primary-btn" data-forge-action="confirm-inherit" ${busy || forge.items.inherit <= 0 || !inheritTargetKey ? 'disabled' : ''}>
              ${forge.items.inherit <= 0 ? '传承铭石不足（需在转化台兑换）' : inheritTargetKey ? `确认无损传承 (+${sourceLv})` : '请先在上方列表点选目标卡'}
            </button>
          </div>
        </div>
      `;
    }

    return '';
  }

  function render(): void {
    if (!isVisible()) return;
    const lockMap = activeTab === 'convert' || convertSelected.size > 0 ? buildLockMap() : undefined;
    ensureValidSelection(lockMap);
    const forge = ensureForgeState(save);
    const statusHtml = statusText
      ? `<div class="forge-status${statusKind ? ` is-${statusKind}` : ''}">${esc(statusText)}</div>`
      : '';

    deps.container.innerHTML = `
      <div class="forge-shell">
        <div class="forge-compact-topbar">
          <div class="forge-seg-tabs">
            <button type="button" class="forge-seg-tab${activeTab === 'strike' ? ' is-active' : ''}" data-forge-tab="strike">卡片强化</button>
            <button type="button" class="forge-seg-tab${activeTab === 'convert' ? ' is-active' : ''}" data-forge-tab="convert">卡牌转化</button>
          </div>
          <button type="button" class="forge-stone-pill" data-forge-tab="convert" title="点击前往卡牌转化">
            <span>💎</span>
            <b>${forge.materials.toLocaleString()}</b>
            <i>+</i>
          </button>
        </div>

        ${statusHtml}
        ${activeTab === 'strike' ? renderStrikeTab() : renderConvertTab(lockMap ?? buildLockMap())}
        ${renderDrawers()}
      </div>
    `;

    const realCardEl = deps.container.querySelector<HTMLElement>('#forgeRealCard');
    if (realCardEl && selectedKey) {
      const lv = getForgeLevel(save, selectedKey);
      const sig = `${selectedKey}|${lv}|${save.nameOverrides?.[selectedKey] ?? ''}|${save.cardWishes?.[selectedKey] ?? ''}|${document.documentElement.lang || ''}`;
      if (cachedRealCardEl && cachedRealCardSig === sig) {
        cachedRealCardEl.classList.remove('foil');
        realCardEl.replaceWith(cachedRealCardEl);
      } else {
        deps.renderCard(realCardEl, loadCollectedPerson(selectedKey));
        cachedRealCardEl = realCardEl;
        cachedRealCardSig = sig;
      }
    }
    const zoomCardEl = deps.container.querySelector<HTMLElement>('#forgeZoomCard');
    if (zoomCardEl && selectedKey) {
      deps.renderCard(zoomCardEl, loadCollectedPerson(selectedKey));
    }

    luckyFlipAnim = false;
    attachPinAnim = false;
    attachProtectAnim = false;
  }

  deps.container.addEventListener('pointermove', (event) => {
    if (rolling || isHolding) return;
    const cardEl = (event.target as Element | null)?.closest<HTMLElement>('.forge-tcg-card');
    if (!cardEl) return;
    pendingTilt = { cardEl, clientX: event.clientX, clientY: event.clientY };
    if (tiltRaf) return;
    tiltRaf = requestAnimationFrame(() => {
      tiltRaf = 0;
      const cur = pendingTilt;
      pendingTilt = null;
      if (!cur || !deps.container.contains(cur.cardEl)) return;
      const rect = cur.cardEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const rx = ((cur.clientY - rect.top) / rect.height - 0.5) * -14;
      const ry = ((cur.clientX - rect.left) / rect.width - 0.5) * 14;
      const mx = ((cur.clientX - rect.left) / rect.width) * 100;
      const my = ((cur.clientY - rect.top) / rect.height) * 100;
      cur.cardEl.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      cur.cardEl.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
      cur.cardEl.style.setProperty('--mx', `${mx.toFixed(1)}%`);
      cur.cardEl.style.setProperty('--my', `${my.toFixed(1)}%`);
    });
  });

  deps.container.addEventListener(
    'pointerleave',
    (event) => {
      const cardEl = (event.target as Element | null)?.closest<HTMLElement>('.forge-tcg-card');
      if (!cardEl) return;
      if (pendingTilt?.cardEl === cardEl) pendingTilt = null;
      cardEl.style.setProperty('--rx', '0deg');
      cardEl.style.setProperty('--ry', '0deg');
    },
    true,
  );

  deps.container.addEventListener('pointerdown', (event) => {
    const btn = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-forge-action="strike"]');
    if (btn && !btn.disabled && !rolling) {
      event.preventDefault();
      startHoldCharge();
      return;
    }
    if (rolling) {
      skipRollRequested = true;
    }
  });

  deps.container.addEventListener('pointerup', () => {
    if (isHolding) releaseHoldCharge();
  });

  deps.container.addEventListener('pointercancel', () => {
    if (isHolding) clearHoldCharge();
  });

  deps.container.addEventListener('change', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.id === 'forgeInheritTarget') {
      inheritTargetKey = (target as HTMLSelectElement).value;
      render();
    }
  });

  function updateConvertSelectionDom(): void {
    const { expectedGain, expectedRefund } = calcConvertPreview();
    const clearBtn = deps.container.querySelector<HTMLButtonElement>('[data-forge-action="clear-pick"]');
    if (clearBtn) {
      clearBtn.disabled = convertSelected.size === 0;
      clearBtn.textContent = `清空 (${convertSelected.size})`;
    }
    const convertBtn = deps.container.querySelector<HTMLButtonElement>('[data-forge-action="convert"]');
    if (convertBtn) {
      convertBtn.disabled = busy || convertSelected.size === 0;
      convertBtn.textContent = busy
        ? '分解中...'
        : `确认分解（预计获得 +${expectedGain + expectedRefund} 淬火石）`;
    }
  }

  deps.container.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (!target) return;

    const tabBtn = target.closest<HTMLElement>('[data-forge-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.forgeTab as 'strike' | 'convert';
      if (next !== activeTab) {
        activeTab = next;
        resExpanded = false;
        setStatus('');
        deps.sfx('tick');
        render();
      }
      return;
    }

    const slotBtn = target.closest<HTMLButtonElement>('[data-forge-slot]');
    if (slotBtn && !slotBtn.disabled) {
      const slot = slotBtn.dataset.forgeSlot as 'lucky' | 'steady' | 'protect';
      if (slot === 'lucky') {
        useLucky = !useLucky;
        if (useLucky) {
          luckyFlipAnim = true;
          forgeSfx('attachLucky');
        } else {
          deps.sfx('tick');
        }
      } else if (slot === 'steady') {
        useSteady = !useSteady;
        if (useSteady) {
          attachPinAnim = true;
          forgeSfx('attachPin');
          forgeHaptic(20);
        } else {
          deps.sfx('tick');
        }
      } else if (slot === 'protect') {
        useProtect = !useProtect;
        if (useProtect) {
          attachProtectAnim = true;
          forgeSfx('attachProtect');
        } else {
          deps.sfx('tick');
        }
      }
      render();
      return;
    }

    const pickCardBtn = target.closest<HTMLButtonElement>('[data-pick-card]');
    if (pickCardBtn) {
      selectedKey = pickCardBtn.dataset.pickCard!;
      pickerOpen = false;
      inheritTargetKey = '';
      setStatus('');
      deps.sfx('tick');
      render();
      return;
    }

    const pickInheritBtn = target.closest<HTMLButtonElement>('[data-pick-inherit]');
    if (pickInheritBtn) {
      inheritTargetKey = pickInheritBtn.dataset.pickInherit!;
      deps.sfx('tick');
      render();
      return;
    }

    const tierBtn = target.closest<HTMLButtonElement>('[data-convert-tier]');
    if (tierBtn) {
      const val = tierBtn.dataset.convertTier;
      convertTierFilter = val === 'all' ? null : Number(val);
      deps.sfx('tick');
      render();
      return;
    }

    const pickBtn = target.closest<HTMLButtonElement>('[data-convert-pick]');
    if (pickBtn) {
      const key = pickBtn.dataset.convertPick!;
      if (getCardLockReason(save, key)) return;
      if (convertSelected.has(key)) {
        convertSelected.delete(key);
        pickBtn.classList.remove('is-selected');
      } else {
        convertSelected.add(key);
        pickBtn.classList.add('is-selected');
      }
      deps.sfx('tick');
      updateConvertSelectionDom();
      return;
    }

    const craftBtn = target.closest<HTMLButtonElement>('[data-craft-id]');
    if (craftBtn) {
      const id = craftBtn.dataset.craftId as ForgeItemId;
      const count = Number(craftBtn.dataset.craftCount ?? 1);
      void doCraft(id, count);
      return;
    }

    const actionBtn = target.closest<HTMLElement>('[data-forge-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.forgeAction;
    if (action === 'toggle-res') {
      resExpanded = !resExpanded;
      deps.sfx('tick');
      render();
    } else if (action === 'open-picker') {
      pickerOpen = true;
      deps.sfx('tick');
      render();
    } else if (action === 'open-inherit') {
      inheritDrawerOpen = true;
      inheritTargetKey = '';
      deps.sfx('tick');
      render();
    } else if (action === 'open-zoom') {
      if (rolling || isHolding) return;
      zoomOpen = true;
      deps.sfx('tick');
      render();
    } else if (action === 'close-drawers') {
      if (
        (actionBtn.classList.contains('forge-drawer-backdrop') ||
          actionBtn.classList.contains('forge-zoom-backdrop')) &&
        event.target !== actionBtn
      ) {
        return;
      }
      pickerOpen = false;
      inheritDrawerOpen = false;
      zoomOpen = false;
      render();
    } else if (action === 'spark') {
      void doSpark();
    } else if (action === 'confirm-inherit') {
      void doInherit();
    } else if (action === 'pick-nr') {
      const lockMap = buildLockMap();
      for (const k of save.keys) {
        if (lockMap.has(k)) continue;
        if (getForgeLevel(save, k) > 0) continue;
        if (getCardMeta(k).tier <= 1) convertSelected.add(k);
      }
      deps.sfx('tick');
      for (const btn of deps.container.querySelectorAll<HTMLButtonElement>('[data-convert-pick]')) {
        const key = btn.dataset.convertPick;
        if (key && convertSelected.has(key)) btn.classList.add('is-selected');
      }
      updateConvertSelectionDom();
    } else if (action === 'clear-pick') {
      convertSelected.clear();
      deps.sfx('tick');
      for (const btn of deps.container.querySelectorAll<HTMLButtonElement>('[data-convert-pick].is-selected')) {
        btn.classList.remove('is-selected');
      }
      updateConvertSelectionDom();
    } else if (action === 'convert') {
      void doConvert();
    }
  });

  return {
    attachTransport(nextTransport) {
      transport = nextTransport;
    },
    open() {
      setStatus('');
      render();
    },
    renderIfVisible() {
      if (isVisible()) render();
    },
  };
}
