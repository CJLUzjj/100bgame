import type { TowerLeaderboardEntryDTO, TowerLeaderboardPayload } from '../../server/protocol.ts';
import type { PersonSnapshot } from '../types';
import type { PvpTransport } from './gameBridge';
import {
  autoBuildLineup,
  cardCost,
  formatRarityKey,
  pickTacticChoices,
  resolveSlotPerson,
  type BattleReport,
  type BattleTacticId,
} from '../core/battle';
import { loadCollectedPerson, save, storeSave } from '../core/save';
import {
  advanceTowerFloor,
  applyCampChoice,
  applyEventChoice,
  applyRewardChoice,
  buyShopItem,
  enterNonBattleNode,
  freshTowerState,
  getActiveLineupCost,
  getEventById,
  getRelicById,
  resolveTowerBattleNode,
  startTowerRun,
  toggleRosterUnitInLineup,
  TOWER_FATIGUE_THRESHOLD,
  TOWER_START_BUDGET,
  type TowerNode,
  type TowerRunState,
  type TowerSaveState,
} from '../core/tower';
import { portrait } from '../render/portrait';
import { mountBattlePlayer, type BattlePlayerHandle } from './battlePlayer';

export interface TowerControllerDeps {
  container: HTMLElement;
  onPreviewCard: (person: PersonSnapshot) => void;
  sfx: (name: 'nav' | 'tick' | 'flip') => void;
  nameOf: (p: PersonSnapshot) => string;
}

export interface TowerController {
  attachTransport: (transport: PvpTransport) => void;
  open: () => void;
  reopen: () => void;
  isActive: () => boolean;
  renderIfVisible: () => void;
}

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function nodeIcon(type: TowerNode['type']): string {
  switch (type) {
    case 'boss':
      return '👑';
    case 'elite':
      return '💀';
    case 'camp':
      return '🏕️';
    case 'event':
      return '🎲';
    case 'shop':
      return '🛒';
    default:
      return '⚔️';
  }
}

export function createTowerController(deps: TowerControllerDeps): TowerController {
  const { container, onPreviewCard, sfx, nameOf } = deps;
  let visible = false;
  let lobbyTab: 'lobby' | 'rank' = 'lobby';
  let draftingSquad = false;
  let draftSelectedKeys: string[] = [];
  let draftSearch = '';
  let draftSort: 'score' | 'tier' | 'cost_asc' = 'score';
  let transport: PvpTransport | null = null;
  let rankLoading = false;
  let rankData: TowerLeaderboardPayload | null = null;
  let rankError = '';
  let selectedTactic: BattleTacticId = 'focus_fame';
  let pendingReport: { report: BattleReport; won: boolean; coinsGained: number; nodeTitle: string } | null = null;
  let battlePlayer: BattlePlayerHandle | null = null;
  let climbAnim: { from: number; to: number } | null = null;
  let climbTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let noticeText = '';

  function destroyBattlePlayer(): void {
    if (battlePlayer) {
      battlePlayer.destroy();
      battlePlayer = null;
    }
  }

  function triggerClimbAnimation(fromFloor: number, toFloor: number): void {
    if (toFloor <= fromFloor) return;
    if (climbTimer) clearTimeout(climbTimer);
    climbAnim = { from: fromFloor, to: toFloor };
    climbTimer = setTimeout(() => {
      climbTimer = 0;
      climbAnim = null;
      const el = container.querySelector('.tower-climb-banner');
      el?.classList.add('is-done');
    }, 950);
  }

  const OFFLINE_CLIMBERS: Omit<TowerLeaderboardEntryDTO, 'rank'>[] = [
    { uid: 0, name: '星海观测者', lv: 18, bestFloor: 35, totalWins: 42, bossesDefeated: 3 },
    { uid: 0, name: '巴比伦守望者', lv: 15, bestFloor: 28, totalWins: 31, bossesDefeated: 2 },
    { uid: 0, name: '丝路行商团', lv: 12, bestFloor: 21, totalWins: 24, bossesDefeated: 2 },
    { uid: 0, name: '古典学派', lv: 9, bestFloor: 14, totalWins: 16, bossesDefeated: 1 },
    { uid: 0, name: '市井旅人', lv: 5, bestFloor: 7, totalWins: 8, bossesDefeated: 0 },
  ];

  function buildOfflineLeaderboard(ts: TowerSaveState): TowerLeaderboardPayload {
    const me: Omit<TowerLeaderboardEntryDTO, 'rank'> = {
      uid: -1,
      name: '我（单机）',
      lv: save.level.lv,
      bestFloor: ts.bestFloor,
      totalWins: ts.totalWins,
      bossesDefeated: ts.bossesDefeated,
    };
    const merged = [...OFFLINE_CLIMBERS, me].sort(
      (a, b) =>
        b.bestFloor - a.bestFloor ||
        b.bossesDefeated - a.bossesDefeated ||
        b.totalWins - a.totalWins,
    );
    const entries: TowerLeaderboardEntryDTO[] = merged.map((e, i) => ({ rank: i + 1, ...e }));
    const myRank = entries.find((e) => e.uid === -1) ?? null;
    return { entries, myRank };
  }

  async function refreshLeaderboard(): Promise<void> {
    const ts = ensureTowerSave();
    if (!transport?.isOnline() || !transport.getTowerLeaderboard) {
      rankData = buildOfflineLeaderboard(ts);
      rankError = '';
      if (visible) render();
      return;
    }
    rankLoading = true;
    rankError = '';
    if (visible) render();
    try {
      rankData = await transport.getTowerLeaderboard();
    } catch {
      rankError = '排行榜加载失败，已显示本地数据';
      rankData = buildOfflineLeaderboard(ts);
    } finally {
      rankLoading = false;
      if (visible) render();
    }
  }

  function ensureTowerSave(): TowerSaveState {
    if (!save.tower) {
      save.tower = freshTowerState();
    }
    return save.tower;
  }

  function persist(): void {
    storeSave();
  }

  function fillRecommendedDraft(): void {
    const auto = autoBuildLineup(save.keys, save.cardWishes, save.nameOverrides, TOWER_START_BUDGET);
    const out: string[] = auto.map((c) => c.key);
    const seen = new Set(out);
    for (const k of save.keys) {
      if (out.length >= 8) break;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
    draftSelectedKeys = out;
  }

  function mountPortraits(): void {
    const run = ensureTowerSave().activeRun;
    container.querySelectorAll<HTMLCanvasElement>('canvas[data-tower-portrait]').forEach((canvas) => {
      const key = canvas.dataset.towerPortrait;
      if (!key) return;
      const unit = run?.roster.find((u) => u.card.key === key);
      const person = unit ? resolveSlotPerson(unit.card) : loadCollectedPerson(key);
      portrait(canvas, person);
    });
  }

  function renderLeaderboard(ts: TowerSaveState): string {
    const isOnline = !!transport?.isOnline();
    const data = rankData ?? buildOfflineLeaderboard(ts);
    const myUid = transport?.getMe()?.uid ?? -1;
    const rows = data.entries
      .map((e) => {
        const isMe = e.uid === myUid;
        const medal = e.rank === 1 ? '🥇' : e.rank === 2 ? '🥈' : e.rank === 3 ? '🥉' : `#${e.rank}`;
        return `
          <div class="tower-rank-row ${isMe ? 'me' : ''}">
            <span class="tower-rank-pos">${medal}</span>
            <div class="tower-rank-user">
              <strong>${esc(e.name)}${isMe ? ' (我)' : ''}</strong>
              <span>Lv.${e.lv} · 胜场 ${e.totalWins} · Boss ${e.bossesDefeated}</span>
            </div>
            <strong class="tower-rank-floor">${e.bestFloor}F</strong>
          </div>
        `;
      })
      .join('');

    return `
      <div class="tower-panel">
        <div class="tower-section-head">
          <h3>🏆 高塔攀登榜 ${isOnline ? '· 全服 Top 20' : '· 单机模拟榜'}</h3>
          <button type="button" class="pvp-btn" data-tower-action="refresh-rank" ${rankLoading ? 'disabled' : ''}>${rankLoading ? '刷新中...' : '刷新'}</button>
        </div>
        ${!isOnline ? '<p class="tower-hint" style="margin:0 0 10px">当前为单机模式；登录账号并攀登至少 1 层后即可参与全服真人排行榜。</p>' : ''}
        ${rankError ? `<div class="tower-notice" style="margin-bottom:10px">${esc(rankError)}</div>` : ''}
        ${
          data.myRank
            ? `<div class="tower-rank-mine">我的排名：<strong>${data.myRank.rank > 0 ? `第 ${data.myRank.rank} 名` : '未上榜（需通关至少 1 层）'}</strong> · 最高 <strong>${data.myRank.bestFloor}F</strong></div>`
            : ''
        }
        <div class="tower-rank-list">
          ${rows || '<p class="tower-hint">暂无上榜玩家，快来抢占榜首！</p>'}
        </div>
      </div>
    `;
  }

  function renderDraftSquad(): string {
    const q = draftSearch.trim().toLowerCase();
    const selectedSet = new Set(draftSelectedKeys);

    const allCards = save.keys.map((key) => {
      const p = loadCollectedPerson(key);
      return { key, p, cost: cardCost(p) };
    });

    const filtered = allCards
      .filter(({ p }) => {
        if (!q) return true;
        return (
          nameOf(p).toLowerCase().includes(q) ||
          (p.role || '').toLowerCase().includes(q) ||
          (p.nation || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (draftSort === 'cost_asc') return a.cost - b.cost || b.p.score - a.p.score;
        if (draftSort === 'tier') return b.p.tier - a.p.tier || b.p.score - a.p.score;
        return b.p.score - a.p.score;
      })
      .slice(0, 60);

    const selectedChips = draftSelectedKeys
      .map((key) => {
        const p = loadCollectedPerson(key);
        return `<button type="button" class="tower-draft-chip" data-tower-draft-toggle="${esc(key)}" title="点击移除">${formatRarityKey(p.tier)} · ${esc(nameOf(p))} (${cardCost(p)}费) ×</button>`;
      })
      .join('');

    const gridHtml = filtered
      .map(({ key, p, cost }) => {
        const picked = selectedSet.has(key);
        const disabled = !picked && draftSelectedKeys.length >= 8;
        return `
          <div class="tower-draft-card ${picked ? 'picked' : ''}">
            <button type="button" class="tower-unit-preview" data-tower-preview="${esc(key)}" title="查看人物详情">
              <canvas class="tower-portrait" width="84" height="44" data-tower-portrait="${esc(key)}"></canvas>
            </button>
            <div class="tower-unit-info">
              <div class="tower-unit-top">
                <span class="tower-tier tier-${p.tier}">${formatRarityKey(p.tier)}</span>
                <strong class="tower-unit-name">${esc(nameOf(p))}</strong>
                <span class="tower-unit-cost">${cost}费</span>
              </div>
              <div class="tower-unit-meta">
                <span>评分 ${p.score}</span>
                <span>${esc(p.role || '旅人')}</span>
              </div>
            </div>
            <button type="button" class="tower-slot-btn ${picked ? 'on' : ''}" data-tower-draft-toggle="${esc(key)}" ${disabled ? 'disabled' : ''}>${picked ? '已选' : '选择'}</button>
          </div>
        `;
      })
      .join('');

    return `
      <div class="tower-wrap">
        <div class="pvp-head">
          <div>
            <h2 id="towerTitle">集结远征小队 (${draftSelectedKeys.length}/8)</h2>
            <p class="pvp-sub">从图鉴中自选最多 8 人出征（不足 6 人将自动补充临时时空旅人）</p>
          </div>
          <button type="button" class="pvp-btn" data-tower-action="draft-cancel">返回</button>
        </div>
        <div class="tower-panel">
          <div class="tower-section-head">
            <h3>已选出征成员 (${draftSelectedKeys.length}/8)</h3>
            <div class="tower-draft-tools">
              <button type="button" class="tower-tactic-btn" data-tower-action="draft-auto">智能推荐</button>
              <button type="button" class="tower-tactic-btn" data-tower-action="draft-clear">清空</button>
            </div>
          </div>
          <div class="tower-draft-chips">${selectedChips || '<span class="tower-hint">尚未选择任何图鉴角色（直接出发将由系统生成 6 名时空旅人）</span>'}</div>
          <div class="tower-actions-center" style="margin-top:12px">
            <button type="button" class="pvp-btn primary" data-tower-action="launch-run">确认出发 → 第 1 层</button>
          </div>
        </div>
        <div class="tower-section">
          <div class="tower-draft-filters">
            <input type="search" class="tower-search-input" id="towerDraftSearch" placeholder="搜索姓名 / 职业 / 国家..." value="${esc(draftSearch)}" />
            <select class="tower-sort-select" id="towerDraftSort">
              <option value="score" ${draftSort === 'score' ? 'selected' : ''}>按评分降序</option>
              <option value="tier" ${draftSort === 'tier' ? 'selected' : ''}>按稀有度</option>
              <option value="cost_asc" ${draftSort === 'cost_asc' ? 'selected' : ''}>按费用升序 (找低费N/R)</option>
            </select>
          </div>
          <div class="tower-roster-grid">${gridHtml || '<p class="tower-hint">图鉴中暂无匹配人物</p>'}</div>
        </div>
      </div>
    `;
  }

  function renderLobby(ts: TowerSaveState): string {
    const tabBar = `
      <div class="tower-tabs">
        <button type="button" class="tower-tactic-btn ${lobbyTab === 'lobby' ? 'selected' : ''}" data-tower-tab="lobby">远征大厅</button>
        <button type="button" class="tower-tactic-btn ${lobbyTab === 'rank' ? 'selected' : ''}" data-tower-tab="rank">🏆 排行榜</button>
      </div>
    `;

    if (lobbyTab === 'rank') {
      return `
        <div class="tower-wrap">
          <div class="pvp-head">
            <div>
              <h2 id="towerTitle">时空之塔</h2>
              <p class="pvp-sub">最高通关层数实时竞逐</p>
            </div>
          </div>
          ${tabBar}
          ${renderLeaderboard(ts)}
        </div>
      `;
    }

    return `
      <div class="tower-wrap">
        <div class="pvp-head">
          <div>
            <h2 id="towerTitle">时空之塔</h2>
            <p class="pvp-sub">肉鸽文明试炼 · 跨层血量继承 · 平民与名流的轮换协奏</p>
          </div>
        </div>
        ${tabBar}
        <div class="tower-stats-grid">
          <div class="tower-stat-box"><span>历史最高层</span><strong>${ts.bestFloor}F</strong></div>
          <div class="tower-stat-box"><span>累计远征</span><strong>${ts.totalRuns}</strong></div>
          <div class="tower-stat-box"><span>累计胜场</span><strong>${ts.totalWins}</strong></div>
          <div class="tower-stat-box"><span>击败守关Boss</span><strong>${ts.bossesDefeated}</strong></div>
        </div>
        <div class="tower-rules-card">
          <h3>远征法则</h3>
          <ul>
            <li><strong>跨层继承</strong>：每战结束存活单位保留剩余生命进入下一层，善用「医护」与「坚韧」阵容或营地休整。</li>
            <li><strong>名流疲惫</strong>：SSR/UR 连续出战 3 场会陷入疲惫（全属性下降），放入替补席休息 1 层即可恢复；<strong>N/R 普通人永不疲惫</strong>。</li>
            <li><strong>动态编制</strong>：初始费用上限 380，随层数与遗物不断扩容；塔内可随时征召随机时空旅人补充战力。</li>
          </ul>
        </div>
        <div class="tower-actions-center">
          <button type="button" class="pvp-btn primary" data-tower-action="start-run">开启时空远征</button>
        </div>
      </div>
    `;
  }

  function renderRelicBar(run: TowerRunState): string {
    if (!run.relicIds.length) return '';
    return `
      <div class="tower-relics">
        <span class="tower-relics-label">遗物 (${run.relicIds.length})：</span>
        ${run.relicIds
          .map((id) => {
            const r = getRelicById(id);
            if (!r) return '';
            return `<span class="tower-relic-chip" title="${esc(r.desc)}">[${esc(r.badge)}] ${esc(r.name)}</span>`;
          })
          .join('')}
      </div>
    `;
  }

  function renderRosterSection(run: TowerRunState, interactive: boolean): string {
    const activeSet = new Set(run.activeSlots);
    const usedCost = getActiveLineupCost(run);
    const items = run.roster
      .map((u) => {
        const p = resolveSlotPerson(u.card);
        const cost = cardCost(p);
        const isActive = activeSet.has(u.card.key);
        const dead = u.hpRatio <= 0;
        const fatigued = p.tier >= 3 && u.fatigue >= TOWER_FATIGUE_THRESHOLD;
        const hpPct = Math.round(u.hpRatio * 100);
        return `
          <div class="tower-unit-card ${isActive ? 'active' : ''} ${dead ? 'dead' : ''}" data-tower-key="${esc(u.card.key)}">
            <button type="button" class="tower-unit-preview" data-tower-preview="${esc(u.card.key)}" title="查看人物详情">
              <canvas class="tower-portrait" width="84" height="44" data-tower-portrait="${esc(u.card.key)}"></canvas>
            </button>
            <div class="tower-unit-info">
              <div class="tower-unit-top">
                <span class="tower-tier tier-${p.tier}">${formatRarityKey(p.tier)}</span>
                <strong class="tower-unit-name">${esc(nameOf(p))}</strong>
                <span class="tower-unit-cost">${cost}费</span>
              </div>
              <div class="tower-hp-bar"><i style="width:${hpPct}%"></i></div>
              <div class="tower-unit-meta">
                <span>HP ${hpPct}%</span>
                ${
                  dead
                    ? '<span class="tower-tag danger">已阵亡</span>'
                    : fatigued
                      ? `<span class="tower-tag warn">疲惫 ${u.fatigue}</span>`
                      : p.tier >= 3
                        ? `<span class="tower-tag">疲惫 ${u.fatigue}/${TOWER_FATIGUE_THRESHOLD}</span>`
                        : '<span class="tower-tag ok">永不疲惫</span>'
                }
                ${u.isTemp ? '<span class="tower-tag">旅人</span>' : ''}
              </div>
            </div>
            ${
              interactive && !dead
                ? `<button type="button" class="tower-slot-btn ${isActive ? 'on' : ''}" data-tower-toggle="${esc(u.card.key)}">${isActive ? '出战中' : '替补'}</button>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    return `
      <div class="tower-section">
        <div class="tower-section-head">
          <h3>远征小队 (${run.activeSlots.length}/5 出战 · 费用 ${usedCost}/${run.budget})</h3>
          ${interactive ? '<span class="tower-hint">点击「出战中/替补」调整当前上阵阵容</span>' : ''}
        </div>
        <div class="tower-roster-grid">${items}</div>
      </div>
    `;
  }

  function renderMapPhase(run: TowerRunState): string {
    const tactics = pickTacticChoices(run.runSeed + run.floor);
    if (!tactics.some((t) => t.id === selectedTactic)) {
      selectedTactic = tactics[0]?.id ?? 'focus_fame';
    }

    return `
      <div class="tower-panel">
        <div class="tower-tactic-bar">
          <span>战前战术：</span>
          ${tactics
            .map(
              (t) =>
                `<button type="button" class="tower-tactic-btn ${t.id === selectedTactic ? 'selected' : ''}" data-tower-tactic="${t.id}" title="${esc(t.desc)}">${esc(t.name)}</button>`,
            )
            .join('')}
        </div>
        <div class="tower-nodes-grid">
          ${run.nodeChoices
            .map(
              (n) => `
            <button type="button" class="tower-node-card type-${n.type}" data-tower-node="${esc(n.id)}">
              <div class="tower-node-icon">${nodeIcon(n.type)}</div>
              <div class="tower-node-body">
                <strong>${esc(n.title)}</strong>
                <p>${esc(n.subtitle)}</p>
              </div>
              <span class="tower-node-go">前往 →</span>
            </button>
          `,
            )
            .join('')}
        </div>
      </div>
      ${renderRosterSection(run, true)}
    `;
  }

  function renderRewardPhase(run: TowerRunState): string {
    const choices = run.rewardChoices ?? [];
    return `
      <div class="tower-panel">
        <h3>✨ 战后抉择（三选一）</h3>
        <div class="tower-choices-grid">
          ${choices
            .map(
              (c) => `
            <button type="button" class="tower-choice-card" data-tower-reward="${esc(c.id)}">
              <strong>${esc(c.title)}</strong>
              <p>${esc(c.subtitle)}</p>
            </button>
          `,
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderCampPhase(run: TowerRunState): string {
    const hasDead = run.roster.some((u) => u.hpRatio <= 0);
    return `
      <div class="tower-panel">
        <h3>🏕️ 时空篝火营地</h3>
        <p class="pvp-sub">在继续攀登前，选择一项休整方案：</p>
        <div class="tower-choices-grid">
          <button type="button" class="tower-choice-card" data-tower-camp="heal_all">
            <strong>包扎与休整</strong>
            <p>所有存活队友恢复 45% 生命</p>
          </button>
          <button type="button" class="tower-choice-card" data-tower-camp="revive_one">
            <strong>时空唤醒</strong>
            <p>${hasDead ? '复活 1 名阵亡队友（恢复 50% 生命）' : '无阵亡队友，改为全队恢复 30% 生命'}</p>
          </button>
          <button type="button" class="tower-choice-card" data-tower-camp="rest_fatigue">
            <strong>篝火冥想</strong>
            <p>清除全队所有疲惫值，并恢复 20% 生命</p>
          </button>
        </div>
      </div>
      ${renderRosterSection(run, false)}
    `;
  }

  function renderEventPhase(run: TowerRunState): string {
    const ev = getEventById(run.activeEventId ?? '');
    if (!ev) return '';
    return `
      <div class="tower-panel">
        <h3>🎲 ${esc(ev.title)}</h3>
        <p class="tower-event-body">${esc(ev.body)}</p>
        <div class="tower-choices-grid">
          ${ev.choices
            .map(
              (c) => `
            <button type="button" class="tower-choice-card" data-tower-event="${esc(c.id)}">
              <strong>${esc(c.label)}</strong>
              <p>${esc(c.desc)}</p>
            </button>
          `,
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderShopPhase(run: TowerRunState): string {
    const items = run.shopItems ?? [];
    return `
      <div class="tower-panel">
        <div class="tower-section-head">
          <h3>🛒 黑市行商（持有时空币：${run.coins}）</h3>
          <button type="button" class="pvp-btn" data-tower-action="leave-shop">离开黑市 → 下一层</button>
        </div>
        <div class="tower-choices-grid">
          ${items
            .map(
              (i) => `
            <button type="button" class="tower-choice-card ${i.sold ? 'sold' : ''}" data-tower-buy="${esc(i.id)}" ${i.sold || run.coins < i.cost ? 'disabled' : ''}>
              <strong>${esc(i.title)}</strong>
              <p>${esc(i.subtitle)}</p>
              <span class="tower-price">${i.sold ? '已售罄' : `💰 ${i.cost}`}</span>
            </button>
          `,
            )
            .join('')}
        </div>
      </div>
      ${renderRosterSection(run, false)}
    `;
  }

  function renderGameOverPhase(ts: TowerSaveState, run: TowerRunState): string {
    return `
      <div class="tower-panel tower-gameover">
        <h3>🏁 本轮远征结束</h3>
        <p>最终抵达：<strong>第 ${run.floor} 层</strong> · 最高通关：<strong>第 ${run.maxClearedFloor} 层</strong>（历史最高：${ts.bestFloor}F）</p>
        <div class="tower-battle-log">
          ${run.log.slice(0, 8).map((l) => `<div>• ${esc(l)}</div>`).join('')}
        </div>
        <div class="tower-actions-center">
          <button type="button" class="pvp-btn primary" data-tower-action="finish-run">结算并返回大厅</button>
        </div>
      </div>
    `;
  }

  function render(): void {
    destroyBattlePlayer();
    const ts = ensureTowerSave();
    const run = ts.activeRun;

    if (!run) {
      if (draftingSquad) {
        container.innerHTML = renderDraftSquad();
        mountPortraits();
        return;
      }
      container.innerHTML = renderLobby(ts);
      return;
    }

    let bodyHtml = '';
    if (pendingReport) {
      bodyHtml = '<div id="towerBattleHost"></div>';
    } else if (run.pendingPhase === 'reward') {
      bodyHtml = renderRewardPhase(run);
    } else if (run.pendingPhase === 'camp') {
      bodyHtml = renderCampPhase(run);
    } else if (run.pendingPhase === 'event') {
      bodyHtml = renderEventPhase(run);
    } else if (run.pendingPhase === 'shop') {
      bodyHtml = renderShopPhase(run);
    } else if (run.pendingPhase === 'gameover') {
      bodyHtml = renderGameOverPhase(ts, run);
    } else {
      bodyHtml = renderMapPhase(run);
    }

    const climbHtml = climbAnim
      ? `<div class="tower-climb-banner">
           <span class="tower-climb-step">第 ${climbAnim.from} 层</span>
           <span class="tower-climb-arrow">▲ 攀登中 ▲</span>
           <span class="tower-climb-step is-next">第 ${climbAnim.to} 层</span>
           <div class="tower-climb-bar"><i></i></div>
         </div>`
      : '';

    container.innerHTML = `
      <div class="tower-wrap">
        <div class="pvp-head">
          <div>
            <h2 id="towerTitle">时空之塔 · 第 ${run.floor} 层</h2>
            <p class="pvp-sub">💰 时空币 ${run.coins} · 预算上限 ${run.budget} · 遗物 ${run.relicIds.length}</p>
          </div>
          <button type="button" class="pvp-btn" data-tower-action="abandon-run">放弃本轮</button>
        </div>
        ${climbHtml}
        ${noticeText ? `<div class="tower-notice">${esc(noticeText)}</div>` : ''}
        ${renderRelicBar(run)}
        ${bodyHtml}
      </div>
    `;

    if (pendingReport) {
      const host = container.querySelector<HTMLElement>('#towerBattleHost');
      if (host) {
        const rep = pendingReport;
        battlePlayer = mountBattlePlayer({
          container: host,
          report: rep.report,
          sideALabel: '远征小队（我方）',
          sideBLabel: `第 ${run.floor} 层 · ${rep.nodeTitle}`,
          titleText: rep.won ? `🏆 第 ${run.floor} 层【${rep.nodeTitle}】胜利！` : `💀 止步于第 ${run.floor} 层`,
          subtitleText: rep.won ? `获得 ${rep.coinsGained} 时空币` : '挑战失败',
          continueLabel: rep.won ? '选择战后奖励 →' : '查看结算',
          sfx,
          nameOf,
          onContinue() {
            pendingReport = null;
            persist();
            render();
          },
        });
      }
      return;
    }

    mountPortraits();
  }

  container.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const ts = ensureTowerSave();
    const run = ts.activeRun;

    const tabBtn = target.closest<HTMLElement>('[data-tower-tab]');
    if (tabBtn) {
      sfx('tick');
      lobbyTab = tabBtn.dataset.towerTab === 'rank' ? 'rank' : 'lobby';
      if (lobbyTab === 'rank') {
        void refreshLeaderboard();
      } else {
        render();
      }
      return;
    }

    const previewBtn = target.closest<HTMLElement>('[data-tower-preview]');
    if (previewBtn) {
      const key = previewBtn.dataset.towerPreview!;
      const unit = run?.roster.find((u) => u.card.key === key);
      sfx('tick');
      onPreviewCard(unit ? resolveSlotPerson(unit.card) : loadCollectedPerson(key));
      return;
    }

    const draftToggleBtn = target.closest<HTMLElement>('[data-tower-draft-toggle]');
    if (draftToggleBtn) {
      const key = draftToggleBtn.dataset.towerDraftToggle!;
      const idx = draftSelectedKeys.indexOf(key);
      if (idx >= 0) {
        sfx('tick');
        draftSelectedKeys.splice(idx, 1);
      } else if (draftSelectedKeys.length < 8) {
        sfx('tick');
        draftSelectedKeys.push(key);
      }
      render();
      return;
    }

    const actionBtn = target.closest<HTMLElement>('[data-tower-action]');
    if (actionBtn) {
      const act = actionBtn.dataset.towerAction;
      if (act === 'start-run') {
        sfx('nav');
        fillRecommendedDraft();
        draftSearch = '';
        draftingSquad = true;
        render();
      } else if (act === 'draft-cancel') {
        sfx('nav');
        draftingSquad = false;
        render();
      } else if (act === 'draft-auto') {
        sfx('tick');
        fillRecommendedDraft();
        render();
      } else if (act === 'draft-clear') {
        sfx('tick');
        draftSelectedKeys = [];
        render();
      } else if (act === 'launch-run') {
        sfx('flip');
        draftingSquad = false;
        noticeText = '';
        pendingReport = null;
        ts.totalRuns += 1;
        ts.activeRun = startTowerRun(
          save.keys,
          save.cardWishes,
          save.nameOverrides,
          Date.now(),
          draftSelectedKeys,
        );
        persist();
        render();
      } else if (act === 'abandon-run' && run) {
        sfx('tick');
        ts.bestFloor = Math.max(ts.bestFloor, run.maxClearedFloor);
        ts.activeRun = null;
        pendingReport = null;
        noticeText = '';
        persist();
        render();
      } else if (act === 'finish-run' && run) {
        sfx('nav');
        ts.bestFloor = Math.max(ts.bestFloor, run.maxClearedFloor);
        ts.activeRun = null;
        pendingReport = null;
        noticeText = '';
        persist();
        render();
      } else if (act === 'confirm-report') {
        sfx('tick');
        pendingReport = null;
        persist();
        render();
      } else if (act === 'leave-shop' && run) {
        sfx('nav');
        const prev = run.floor;
        advanceTowerFloor(run);
        triggerClimbAnimation(prev, run.floor);
        persist();
        render();
      } else if (act === 'refresh-rank') {
        sfx('tick');
        void refreshLeaderboard();
      }
      return;
    }

    if (!run) return;

    const tacticBtn = target.closest<HTMLElement>('[data-tower-tactic]');
    if (tacticBtn) {
      sfx('tick');
      selectedTactic = tacticBtn.dataset.towerTactic as BattleTacticId;
      render();
      return;
    }

    const toggleBtn = target.closest<HTMLElement>('[data-tower-toggle]');
    if (toggleBtn) {
      const key = toggleBtn.dataset.towerToggle!;
      if (toggleRosterUnitInLineup(run, key)) {
        sfx('tick');
        noticeText = '';
        persist();
        render();
      } else {
        noticeText = '无法调整：已达5人上限、超出当前费用预算或需至少保留1名出战角色';
        render();
      }
      return;
    }

    const nodeBtn = target.closest<HTMLElement>('[data-tower-node]');
    if (nodeBtn) {
      const nodeId = nodeBtn.dataset.towerNode!;
      const node = run.nodeChoices.find((n) => n.id === nodeId);
      if (!node) return;
      noticeText = '';
      if (node.type === 'battle' || node.type === 'elite' || node.type === 'boss') {
        if (!run.activeSlots.length) {
          noticeText = '请至少选择 1 名存活队友出战！';
          render();
          return;
        }
        sfx('flip');
        const res = resolveTowerBattleNode(run, nodeId, selectedTactic);
        if (res.won) {
          ts.totalWins += 1;
          if (node.type === 'boss') ts.bossesDefeated += 1;
          ts.bestFloor = Math.max(ts.bestFloor, run.maxClearedFloor);
        }
        pendingReport = { ...res, nodeTitle: node.title };
        persist();
        render();
      } else {
        sfx('nav');
        enterNonBattleNode(run, nodeId);
        persist();
        render();
      }
      return;
    }

    const rewardBtn = target.closest<HTMLElement>('[data-tower-reward]');
    if (rewardBtn) {
      sfx('flip');
      const prev = run.floor;
      applyRewardChoice(run, rewardBtn.dataset.towerReward!);
      triggerClimbAnimation(prev, run.floor);
      persist();
      render();
      return;
    }

    const campBtn = target.closest<HTMLElement>('[data-tower-camp]');
    if (campBtn) {
      sfx('tick');
      const prev = run.floor;
      applyCampChoice(
        run,
        campBtn.dataset.towerCamp as 'heal_all' | 'revive_one' | 'rest_fatigue',
      );
      triggerClimbAnimation(prev, run.floor);
      persist();
      render();
      return;
    }

    const eventBtn = target.closest<HTMLElement>('[data-tower-event]');
    if (eventBtn) {
      sfx('tick');
      const prev = run.floor;
      noticeText = applyEventChoice(run, eventBtn.dataset.towerEvent!);
      triggerClimbAnimation(prev, run.floor);
      persist();
      render();
      return;
    }

    const buyBtn = target.closest<HTMLElement>('[data-tower-buy]');
    if (buyBtn) {
      if (buyShopItem(run, buyBtn.dataset.towerBuy!)) {
        sfx('flip');
        persist();
        render();
      }
    }
  });

  container.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement | null;
    if (el?.id === 'towerDraftSearch') {
      draftSearch = el.value;
      render();
      const input = container.querySelector<HTMLInputElement>('#towerDraftSearch');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  });

  container.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement | null;
    if (el?.id === 'towerDraftSort') {
      sfx('tick');
      draftSort = el.value as 'score' | 'tier' | 'cost_asc';
      render();
    }
  });

  return {
    attachTransport(next) {
      transport = next;
    },
    open() {
      visible = true;
      if (lobbyTab === 'rank' && !ensureTowerSave().activeRun) {
        void refreshLeaderboard();
      } else {
        render();
      }
    },
    reopen() {
      visible = true;
      render();
    },
    isActive() {
      return visible;
    },
    renderIfVisible() {
      if (visible) render();
    },
  };
}
