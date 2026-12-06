import { loadPerson, personKey, RARITIES } from '../../shared/gen/generator.js';
import {
  applyForgeConvert,
  applyForgeCraft,
  applyForgeInherit,
  applyForgeSpark,
  applyForgeStrike,
  ensureForgeState,
  FORGE_CONVERT_YIELD,
  FORGE_FRENZY_TARGET,
  FORGE_ITEM_DEFS,
  forgeCumulativeRefund,
  forgeEffectivePool,
  forgeStrikeCost,
  getCardLockReason,
  getForgeLevel,
  type ForgeOutcome,
} from '../../shared/rules/forge.js';
import { loadCollectedPerson, save, storeSave } from '../core/save';
import type { ForgeItemId, PersonSnapshot } from '../types';
import type { AuthorityTransport } from './gameBridge';

export interface ForgeControllerDeps {
  container: HTMLElement;
  sfx: (name: 'nav' | 'tick' | 'flip') => void;
  nameOf: (p: PersonSnapshot) => string;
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

export function createForgeController(deps: ForgeControllerDeps): ForgeController {
  let transport: AuthorityTransport | null = null;
  let activeTab: 'strike' | 'convert' = 'strike';
  let selectedKey = '';
  let useLucky = false;
  let useSteady = false;
  let useProtect = false;
  let inheritMode = false;
  let inheritTargetKey = '';
  let convertTierFilter: number | null = null;
  const convertSelected = new Set<string>();
  let busy = false;
  let statusText = '';
  let statusKind: 'ok' | 'warn' | 'err' | '' = '';

  function isVisible(): boolean {
    return !deps.container.hidden;
  }

  function setStatus(text: string, kind: 'ok' | 'warn' | 'err' | '' = ''): void {
    statusText = text;
    statusKind = kind;
  }

  function sortedOwnedKeys(): string[] {
    const forge = ensureForgeState(save);
    return save.keys.slice().sort((a, b) => {
      const lvDiff = (forge.levels[b] ?? 0) - (forge.levels[a] ?? 0);
      if (lvDiff !== 0) return lvDiff;
      const pa = loadPerson(a);
      const pb = loadPerson(b);
      if (pb.tier !== pa.tier) return pb.tier - pa.tier;
      return a.localeCompare(b);
    });
  }

  function ensureValidSelection(): void {
    const owned = new Set(save.keys);
    if (!selectedKey || !owned.has(selectedKey)) {
      selectedKey = sortedOwnedKeys()[0] ?? '';
      inheritMode = false;
      inheritTargetKey = '';
    }
    for (const k of Array.from(convertSelected)) {
      if (!owned.has(k) || getCardLockReason(save, k)) {
        convertSelected.delete(k);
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
    render();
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

    const opts = {
      lucky: useLucky && forge.items.lucky > 0,
      steady: useSteady && forge.items.steady > 0,
      protect: useProtect && forge.items.protect > 0,
    };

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
          return;
        }
        resData = res.data;
      }

      if ((save.forge?.items.lucky ?? 0) <= 0) useLucky = false;
      if ((save.forge?.items.steady ?? 0) <= 0) useSteady = false;
      if ((save.forge?.items.protect ?? 0) <= 0) useProtect = false;

      deps.sfx(resData.outcome === 'great' || resData.outcome === 'success' ? 'flip' : 'tick');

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
          msg = `${tag} 稳固钉生效，免除掉级！当前 +${resData.newLevel}`;
          kind = 'warn';
        } else {
          msg = `${tag} 等级 -1，当前 +${resData.newLevel}`;
          kind = 'err';
        }
      } else if (resData.protectedBreak) {
        msg = `${tag} 防碎符生效，完全免疫崩解！等级维持 +${resData.newLevel}`;
        kind = 'warn';
      } else {
        msg = `${tag} 强化归零！等级重置为 +0`;
        kind = 'err';
      }
      if (resData.triggeredFrenzy) {
        msg += ' 🔥 已触发 5 次狂热免碎窗口！';
      }
      setStatus(msg, kind);
      syncAfterMutation();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '强化失败', 'err');
    } finally {
      busy = false;
      render();
    }
  }

  async function doSpark(): Promise<void> {
    if (busy || !selectedKey) return;
    busy = true;
    render();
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
      deps.sfx('flip');
      setStatus(
        triggered ? '已注入狂热火种，成功激活 5 次狂热免碎窗口！' : `已注入狂热火种，当前充能 ${streak} / ${FORGE_FRENZY_TARGET}`,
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
      deps.sfx('flip');
      const targetName = deps.nameOf(loadCollectedPerson(inheritTargetKey));
      selectedKey = inheritTargetKey;
      inheritMode = false;
      inheritTargetKey = '';
      setStatus(`传承成功！${targetName} 已继承强化等级 +${lv}`, 'ok');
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
    const hasUr = keys.some((k) => loadPerson(k).tier === 4);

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
    try {
      let gained = 0;
      let refund = 0;
      if (transport?.isOnline()) {
        const res = await transport.forgeConvert(keys, hasForged);
        const removed = new Set(res.removedKeys);
        save.keys = save.keys.filter((k) => !removed.has(k));
        save.forge = res.forge;
        gained = res.gainedMaterials;
        refund = res.refundMaterials;
      } else {
        const res = applyForgeConvert(save, keys, (k) => loadPerson(k).tier, { allowForged: hasForged });
        if (!res.ok) {
          setStatus(res.message, 'err');
          return;
        }
        gained = res.data.gainedMaterials;
        refund = res.data.refundMaterials;
      }
      convertSelected.clear();
      deps.sfx('flip');
      setStatus(
        refund > 0
          ? `分解成功！获得 ${gained} 淬火石（含已强化返还 +${refund}）`
          : `分解成功！获得 +${gained} 淬火石`,
        'ok',
      );
      syncAfterMutation();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '分解失败', 'err');
    } finally {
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

  function renderStrikeTab(): string {
    const forge = ensureForgeState(save);
    const keys = sortedOwnedKeys();
    if (!keys.length) {
      return '<div class="forge-card"><p class="empty">背包中暂无可强化卡片，先去开包获取卡片吧。</p></div>';
    }

    const person = loadCollectedPerson(selectedKey);
    const rarity = RARITIES[person.tier] ?? RARITIES[0]!;
    const lv = getForgeLevel(save, selectedKey);
    const cost = forgeStrikeCost(lv);
    const streak = forge.streaks[selectedKey] ?? 0;
    const frenzyLeft = forge.frenzyLeft[selectedKey] ?? 0;
    const isFrenzy = frenzyLeft > 0;

    const effPool = forgeEffectivePool(lv, {
      frenzy: isFrenzy,
      lucky: useLucky && forge.items.lucky > 0,
    });

    const pct = (n: number) => `${(n / 10).toFixed(1).replace(/\.0$/, '')}%`;

    const cardOptions = keys
      .map((k) => {
        const p = loadCollectedPerson(k);
        const r = RARITIES[p.tier] ?? RARITIES[0]!;
        const kLv = getForgeLevel(save, k);
        const lvStr = kLv > 0 ? ` +${kLv}` : '';
        return `<option value="${esc(k)}"${k === selectedKey ? ' selected' : ''}>[${r.label}] ${esc(deps.nameOf(p))}${lvStr}</option>`;
      })
      .join('');

    const inheritOptions = keys
      .filter((k) => k !== selectedKey)
      .map((k) => {
        const p = loadCollectedPerson(k);
        const r = RARITIES[p.tier] ?? RARITIES[0]!;
        const kLv = getForgeLevel(save, k);
        const lvStr = kLv > 0 ? ` +${kLv}` : '';
        return `<option value="${esc(k)}"${k === inheritTargetKey ? ' selected' : ''}>[${r.label}] ${esc(deps.nameOf(p))}${lvStr}</option>`;
      })
      .join('');

    const frenzyPercent = isFrenzy ? 100 : Math.min(100, Math.round((streak / FORGE_FRENZY_TARGET) * 100));

    return `
      <div class="forge-card">
        <div class="forge-row">
          <label class="forge-label" for="forgeCardSelect">目标卡片</label>
          <select id="forgeCardSelect" class="forge-select">${cardOptions}</select>
        </div>
        <div class="forge-target-summary">
          <span class="forge-rarity badge-${rarity.key}">${rarity.label}</span>
          <strong class="forge-target-name">${esc(deps.nameOf(person))}</strong>
          <span class="forge-lv-pill">+${lv}</span>
        </div>
      </div>

      <div class="forge-card">
        <div class="forge-frenzy-head">
          ${
            isFrenzy
              ? `<span class="forge-frenzy-hot">🔥 狂热生效中：剩余 ${frenzyLeft} 锤 0% 崩解/掉级！</span>`
              : `<span>狂热充能：<strong>${streak} / ${FORGE_FRENZY_TARGET}</strong></span>`
          }
        </div>
        <div class="forge-progress-track">
          <div class="forge-progress-fill${isFrenzy ? ' is-frenzy' : ''}" style="width:${frenzyPercent}%"></div>
        </div>
      </div>

      <div class="forge-card">
        <div class="forge-pool-bar" aria-label="签池概率分布">
          <span class="seg-great" style="width:${effPool.great / 10}%"></span>
          <span class="seg-success" style="width:${effPool.success / 10}%"></span>
          <span class="seg-hold" style="width:${effPool.hold / 10}%"></span>
          <span class="seg-damage" style="width:${effPool.damage / 10}%"></span>
          <span class="seg-break" style="width:${effPool.break / 10}%"></span>
        </div>
        <div class="forge-pool-grid">
          <div class="pool-cell seg-great"><span>大成 (+2)</span><b>${pct(effPool.great)}</b></div>
          <div class="pool-cell seg-success"><span>精进 (+1)</span><b>${pct(effPool.success)}</b></div>
          <div class="pool-cell seg-hold"><span>守恒 (0)</span><b>${pct(effPool.hold)}</b></div>
          <div class="pool-cell seg-damage"><span>磨损 (-1)</span><b>${pct(effPool.damage)}</b></div>
          <div class="pool-cell seg-break"><span>崩解 (归零)</span><b>${pct(effPool.break)}</b></div>
        </div>
      </div>

      <div class="forge-card">
        <div class="forge-checks">
          <label class="forge-check${forge.items.lucky <= 0 ? ' is-disabled' : ''}">
            <input type="checkbox" data-forge-opt="lucky" ${useLucky && forge.items.lucky > 0 ? 'checked' : ''} ${forge.items.lucky <= 0 ? 'disabled' : ''}>
            <span>改签符 <em>(${forge.items.lucky})</em></span>
          </label>
          <label class="forge-check${forge.items.steady <= 0 ? ' is-disabled' : ''}">
            <input type="checkbox" data-forge-opt="steady" ${useSteady && forge.items.steady > 0 ? 'checked' : ''} ${forge.items.steady <= 0 ? 'disabled' : ''}>
            <span>稳固钉 <em>(${forge.items.steady})</em></span>
          </label>
          <label class="forge-check${forge.items.protect <= 0 ? ' is-disabled' : ''}">
            <input type="checkbox" data-forge-opt="protect" ${useProtect && forge.items.protect > 0 ? 'checked' : ''} ${forge.items.protect <= 0 ? 'disabled' : ''}>
            <span>防碎符 <em>(${forge.items.protect})</em></span>
          </label>
        </div>
        <div class="forge-quick-actions">
          <button type="button" class="forge-sub-btn" data-forge-action="spark" ${busy || forge.items.spark <= 0 || isFrenzy ? 'disabled' : ''}>
            使用狂热火种 (${forge.items.spark})
          </button>
          <button type="button" class="forge-sub-btn" data-forge-action="toggle-inherit" ${busy || forge.items.inherit <= 0 || lv <= 0 || keys.length < 2 ? 'disabled' : ''}>
            等级传承 (${forge.items.inherit})
          </button>
        </div>
        ${
          inheritMode
            ? `<div class="forge-inherit-box">
                <select id="forgeInheritTarget" class="forge-select">
                  <option value="">选择接收 +${lv} 等级的目标卡...</option>
                  ${inheritOptions}
                </select>
                <button type="button" class="forge-primary-btn" data-forge-action="confirm-inherit" ${busy || !inheritTargetKey ? 'disabled' : ''}>确认传承</button>
              </div>`
            : ''
        }
      </div>

      <div class="forge-action-footer">
        <button type="button" class="forge-primary-btn" data-forge-action="strike" ${busy || forge.materials < cost ? 'disabled' : ''}>
          ${busy ? '锻造中...' : `强化（消耗 ${cost} 淬火石）`}
        </button>
      </div>
    `;
  }

  function renderConvertTab(): string {
    const forge = ensureForgeState(save);
    const keys = save.keys.slice().reverse();
    const filtered = convertTierFilter === null ? keys : keys.filter((k) => loadPerson(k).tier === convertTierFilter);

    let expectedGain = 0;
    let expectedRefund = 0;
    for (const k of convertSelected) {
      const p = loadPerson(k);
      expectedGain += FORGE_CONVERT_YIELD[p.tier] ?? 10;
      const kLv = getForgeLevel(save, k);
      if (kLv > 0) expectedRefund += forgeCumulativeRefund(kLv);
    }

    const filterBtns = [
      { label: '全部', tier: null },
      ...RARITIES.map((r, idx) => ({ label: r.label, tier: idx })),
    ]
      .map(
        (b) =>
          `<button type="button" class="forge-filter-btn${convertTierFilter === b.tier ? ' is-active' : ''}" data-convert-tier="${b.tier === null ? 'all' : b.tier}">${b.label}</button>`,
      )
      .join('');

    const listHtml = filtered.length
      ? filtered
          .slice(0, 120)
          .map((k) => {
            const p = loadCollectedPerson(k);
            const r = RARITIES[p.tier] ?? RARITIES[0]!;
            const lock = getCardLockReason(save, k);
            const kLv = getForgeLevel(save, k);
            const checked = convertSelected.has(k);
            const yieldVal = FORGE_CONVERT_YIELD[p.tier] ?? 10;
            return `
              <button type="button" class="forge-convert-item${checked ? ' is-selected' : ''}${lock ? ' is-locked' : ''}" data-convert-pick="${esc(k)}" ${lock ? 'disabled' : ''}>
                <span class="forge-rarity badge-${r.key}">${r.label}</span>
                <span class="forge-convert-name">${esc(deps.nameOf(p))}${kLv > 0 ? ` <em>+${kLv}</em>` : ''}</span>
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

  function render(): void {
    if (!isVisible()) return;
    ensureValidSelection();
    const forge = ensureForgeState(save);
    const statusHtml = statusText
      ? `<div class="forge-status${statusKind ? ` is-${statusKind}` : ''}">${esc(statusText)}</div>`
      : '';

    deps.container.innerHTML = `
      <div class="forge-shell">
        <div class="forge-header">
          <h2 id="forgeTitle">强化工坊</h2>
          <div class="forge-tabs">
            <button type="button" class="forge-tab${activeTab === 'strike' ? ' is-active' : ''}" data-forge-tab="strike">卡片强化</button>
            <button type="button" class="forge-tab${activeTab === 'convert' ? ' is-active' : ''}" data-forge-tab="convert">卡牌转化</button>
          </div>
        </div>

        <div class="forge-res-bar">
          <span>淬火石: <b>${forge.materials.toLocaleString()}</b></span>
          <span>防碎符: <b>${forge.items.protect}</b></span>
          <span>改签符: <b>${forge.items.lucky}</b></span>
          <span>稳固钉: <b>${forge.items.steady}</b></span>
          <span>火种: <b>${forge.items.spark}</b></span>
          <span>传承石: <b>${forge.items.inherit}</b></span>
        </div>

        ${statusHtml}
        ${activeTab === 'strike' ? renderStrikeTab() : renderConvertTab()}
      </div>
    `;
  }

  deps.container.addEventListener('change', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.id === 'forgeCardSelect') {
      selectedKey = (target as HTMLSelectElement).value;
      inheritMode = false;
      inheritTargetKey = '';
      setStatus('');
      deps.sfx('tick');
      render();
      return;
    }
    if (target.id === 'forgeInheritTarget') {
      inheritTargetKey = (target as HTMLSelectElement).value;
      render();
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.forgeOpt) {
      const opt = target.dataset.forgeOpt;
      if (opt === 'lucky') useLucky = target.checked;
      else if (opt === 'steady') useSteady = target.checked;
      else if (opt === 'protect') useProtect = target.checked;
      deps.sfx('tick');
      render();
    }
  });

  deps.container.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (!target) return;

    const tabBtn = target.closest<HTMLButtonElement>('[data-forge-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.forgeTab as 'strike' | 'convert';
      if (next !== activeTab) {
        activeTab = next;
        setStatus('');
        deps.sfx('tick');
        render();
      }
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
      if (convertSelected.has(key)) convertSelected.delete(key);
      else convertSelected.add(key);
      deps.sfx('tick');
      render();
      return;
    }

    const craftBtn = target.closest<HTMLButtonElement>('[data-craft-id]');
    if (craftBtn) {
      const id = craftBtn.dataset.craftId as ForgeItemId;
      const count = Number(craftBtn.dataset.craftCount ?? 1);
      void doCraft(id, count);
      return;
    }

    const actionBtn = target.closest<HTMLButtonElement>('[data-forge-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.forgeAction;
    if (action === 'strike') {
      void doStrike();
    } else if (action === 'spark') {
      void doSpark();
    } else if (action === 'toggle-inherit') {
      inheritMode = !inheritMode;
      inheritTargetKey = '';
      deps.sfx('tick');
      render();
    } else if (action === 'confirm-inherit') {
      void doInherit();
    } else if (action === 'pick-nr') {
      for (const k of save.keys) {
        if (getCardLockReason(save, k)) continue;
        if (getForgeLevel(save, k) > 0) continue;
        if (loadPerson(k).tier <= 1) convertSelected.add(k);
      }
      deps.sfx('tick');
      render();
    } else if (action === 'clear-pick') {
      convertSelected.clear();
      deps.sfx('tick');
      render();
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
