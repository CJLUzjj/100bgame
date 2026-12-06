import type { PersonSnapshot } from '../types';
import {
  BACK_SLOTS,
  formatRarityKey,
  FRONT_SLOTS,
  MAX_BATTLE_ROUNDS,
  type BattleEvent,
  type BattleReport,
  type BattleUnitSnapshot,
  type UnitStateSnapshot,
} from '../../shared/rules/battle.js';
import { portrait } from '../render/portrait';

export interface BattlePlayerOptions {
  container: HTMLElement;
  report: BattleReport;
  sideALabel: string;
  sideBLabel: string;
  titleText: string;
  subtitleText: string;
  continueLabel?: string;
  sfx: (name: 'nav' | 'tick' | 'flip') => void;
  nameOf: (p: PersonSnapshot) => string;
  onContinue: () => void;
}

export interface BattlePlayerHandle {
  destroy: () => void;
}

interface Floater {
  uid: string;
  text: string;
  kind: 'dmg' | 'crit' | 'heal' | 'shield' | 'dodge' | 'wish';
}

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function renderUnitStatuses(st: UnitStateSnapshot | undefined): string {
  if (!st || !st.alive) return '';
  const badges: string[] = [];
  if (st.atkBuff > 0) badges.push('<i class="pvp-st is-up">攻↑</i>');
  if (st.atkDebuff > 0) badges.push('<i class="pvp-st is-dn">攻↓</i>');
  if (st.vulnerable > 0) badges.push('<i class="pvp-st is-dn">易伤</i>');
  if (st.grievous > 0) badges.push('<i class="pvp-st is-dn">重伤</i>');
  if (st.undyingUsed) badges.push('<i class="pvp-st is-sp">不屈</i>');
  return badges.join('');
}

export function mountBattlePlayer(opts: BattlePlayerOptions): BattlePlayerHandle {
  const {
    container,
    report,
    sideALabel,
    sideBLabel,
    titleText,
    subtitleText,
    continueLabel = '继续',
    sfx,
    nameOf,
    onContinue,
  } = opts;

  let speed: 1 | 2 | 3 = 1;
  let eventIndex = 0;
  let finished = false;
  let destroyed = false;
  let playTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let activeUid: string | null = null;
  let hitUids = new Set<string>();
  let dodgeUids = new Set<string>();
  let floaters: Floater[] = [];
  let recentLogs: BattleEvent[] = [];
  let callout = '战斗开始！';
  let calloutKind: 'normal' | 'skill' | 'wish' | 'fatigue' = 'normal';
  let states: Record<string, UnitStateSnapshot> = {};

  for (const u of [...report.unitsA, ...report.unitsB]) {
    states[u.uid] = {
      uid: u.uid,
      hp: u.stats.maxHp,
      maxHp: u.stats.maxHp,
      shield: u.stats.initShield,
      energy: 0,
      alive: true,
      atkBuff: 0,
      atkDebuff: 0,
      vulnerable: 0,
      grievous: 0,
      undyingUsed: false,
    };
  }
  const firstStates = report.events.find((e) => e.states)?.states;
  if (firstStates) states = firstStates;

  function stopTimer(): void {
    if (playTimer) {
      clearTimeout(playTimer);
      playTimer = 0;
    }
  }

  function applyEvent(ev: BattleEvent): void {
    if (ev.states) states = ev.states;
    recentLogs = [ev, ...recentLogs].slice(0, 5);
    activeUid = ev.actorUid ?? null;
    hitUids = new Set();
    dodgeUids = new Set();
    floaters = [];

    if (ev.type === 'attack' || ev.type === 'skill') {
      if (ev.targetUid) {
        hitUids.add(ev.targetUid);
        floaters.push({
          uid: ev.targetUid,
          text: `${ev.crit ? '暴击 ' : ''}-${ev.value ?? 0}`,
          kind: ev.crit ? 'crit' : 'dmg',
        });
      }
      if (ev.type === 'skill' && ev.skillName) {
        callout = `【${ev.skillName}】`;
        calloutKind = 'skill';
        sfx('flip');
      } else {
        callout = ev.text;
        calloutKind = 'normal';
        sfx('tick');
      }
    } else if (ev.type === 'dodge') {
      if (ev.targetUid) {
        dodgeUids.add(ev.targetUid);
        floaters.push({ uid: ev.targetUid, text: '闪避!', kind: 'dodge' });
      }
      callout = ev.text;
      calloutKind = 'normal';
    } else if (ev.type === 'heal') {
      for (const uid of ev.targetUids ?? []) {
        floaters.push({ uid, text: `+${ev.value ?? 0}`, kind: 'heal' });
      }
      callout = ev.skillName ? `【${ev.skillName}】` : ev.text;
      calloutKind = 'skill';
      sfx('tick');
    } else if (ev.type === 'shield') {
      for (const uid of ev.targetUids ?? []) {
        floaters.push({ uid, text: `盾 +${ev.value ?? 0}`, kind: 'shield' });
      }
      callout = ev.skillName ? `【${ev.skillName}】` : ev.text;
      calloutKind = 'skill';
      sfx('tick');
    } else if (ev.type === 'buff' || ev.type === 'elder') {
      for (const uid of ev.targetUids ?? []) {
        floaters.push({ uid, text: '鼓舞 ↑', kind: 'shield' });
      }
      callout = ev.text;
      calloutKind = 'skill';
      sfx('tick');
    } else if (ev.type === 'wish') {
      for (const uid of ev.targetUids ?? []) {
        floaters.push({ uid, text: '未竟心愿 ✨', kind: 'wish' });
      }
      callout = ev.text;
      calloutKind = 'wish';
      sfx('flip');
    } else if (ev.type === 'undying') {
      if (ev.targetUid) {
        floaters.push({ uid: ev.targetUid, text: '不屈 1HP!', kind: 'wish' });
      }
      callout = ev.text;
      calloutKind = 'wish';
    } else if (ev.type === 'fatigue') {
      callout = ev.text;
      calloutKind = 'fatigue';
    } else if (ev.type === 'tactic') {
      for (const uid of ev.targetUids ?? []) {
        floaters.push({ uid, text: '战术 ✨', kind: 'shield' });
      }
      callout = ev.text;
      calloutKind = 'skill';
      sfx('flip');
    } else {
      callout = ev.text;
      calloutKind = 'normal';
    }
  }

  function updateStageDOM(): void {
    const roundEl = container.querySelector<HTMLElement>('[data-bp-round]');
    const currentRound = report.events[Math.max(0, eventIndex - 1)]?.round ?? 1;
    if (roundEl) roundEl.textContent = `第 ${currentRound} / ${MAX_BATTLE_ROUNDS} 回合`;

    const calloutEl = container.querySelector<HTMLElement>('[data-bp-callout]');
    if (calloutEl) {
      calloutEl.className = `pvp-callout is-${calloutKind}`;
      calloutEl.textContent = callout;
    }

    container.querySelectorAll<HTMLElement>('[data-unit-uid]').forEach((tile) => {
      const uid = tile.dataset.unitUid!;
      const st = states[uid];
      tile.classList.toggle('is-acting', activeUid === uid);
      tile.classList.toggle('is-hit', hitUids.has(uid));
      tile.classList.toggle('is-dodge', dodgeUids.has(uid));
      tile.classList.toggle('is-dead', st ? !st.alive : false);

      if (st) {
        const hpFill = tile.querySelector<HTMLElement>('.pvp-hp-fill');
        const shFill = tile.querySelector<HTMLElement>('.pvp-sh-fill');
        const enFill = tile.querySelector<HTMLElement>('.pvp-en-fill');
        const hpNum = tile.querySelector<HTMLElement>('.pvp-hp-num');
        if (hpFill) hpFill.style.width = `${clampPct((st.hp / Math.max(1, st.maxHp)) * 100)}%`;
        if (shFill) shFill.style.width = `${clampPct((st.shield / Math.max(1, st.maxHp)) * 100)}%`;
        if (enFill) enFill.style.width = `${clampPct(st.energy)}%`;
        if (hpNum) hpNum.textContent = st.alive ? `${st.hp}${st.shield > 0 ? `+${st.shield}` : ''}` : '阵亡';
      }

      const statusHost = tile.querySelector<HTMLElement>('.pvp-unit-statuses');
      if (statusHost) statusHost.innerHTML = renderUnitStatuses(st);

      const fxHost = tile.querySelector<HTMLElement>('.pvp-unit-fx');
      if (fxHost) {
        const unitFloaters = floaters.filter((f) => f.uid === uid);
        fxHost.innerHTML = unitFloaters
          .map((f) => `<span class="pvp-floater is-${f.kind}">${esc(f.text)}</span>`)
          .join('');
      }
    });

    const logHost = container.querySelector<HTMLElement>('[data-bp-log]');
    if (logHost) {
      logHost.innerHTML = recentLogs
        .map((e) => `<div class="pvp-log-line"><i>R${e.round}</i> ${esc(e.text)}</div>`)
        .join('');
    }
  }

  function renderUnitTile(u: BattleUnitSnapshot, st: UnitStateSnapshot | undefined): string {
    const rarity = formatRarityKey(u.person.tier);
    const hp = st?.hp ?? u.stats.maxHp;
    const maxHp = st?.maxHp ?? u.stats.maxHp;
    const shield = st?.shield ?? u.stats.initShield;
    const energy = st?.energy ?? 0;
    const alive = st ? st.alive : true;
    const hpPct = clampPct((hp / Math.max(1, maxHp)) * 100);
    const shPct = clampPct((shield / Math.max(1, maxHp)) * 100);
    const enPct = clampPct(energy);

    return `<div class="pvp-unit ${rarity}${alive ? '' : ' is-dead'}" data-unit-uid="${u.uid}" title="${esc(u.displayName)} · ${esc(u.primarySkill.badge)}">
      <div class="pvp-unit-fx"></div>
      <div class="pvp-unit-art">
        <canvas width="84" height="44" data-bp-canvas="${u.uid}"></canvas>
        <span class="pvp-unit-tag ${rarity}">${rarity}</span>
        <span class="pvp-unit-role">${esc(u.primarySkill.badge)}</span>
        <div class="pvp-unit-statuses">${renderUnitStatuses(st)}</div>
      </div>
      <div class="pvp-unit-name">${esc(nameOf(u.person))}</div>
      <div class="pvp-bars">
        <div class="pvp-hp-bar">
          <i class="pvp-hp-fill" style="width:${hpPct}%"></i>
          <b class="pvp-sh-fill" style="width:${shPct}%"></b>
          <span class="pvp-hp-num">${alive ? `${hp}${shield > 0 ? `+${shield}` : ''}` : '阵亡'}</span>
        </div>
        <div class="pvp-en-bar"><i class="pvp-en-fill" style="width:${enPct}%"></i></div>
      </div>
    </div>`;
  }

  function renderRow(units: BattleUnitSnapshot[], slots: readonly number[]): string {
    return slots
      .map((slot) => {
        const u = units.find((x) => x.slot === slot);
        if (!u) return `<div class="pvp-unit-empty"><span>${slot < 2 ? '前排' : '后排'}</span></div>`;
        return renderUnitTile(u, states[u.uid]);
      })
      .join('');
  }

  function mountCanvases(): void {
    const unitMap = new Map<string, BattleUnitSnapshot>(
      [...report.unitsA, ...report.unitsB].map((u) => [u.uid, u]),
    );
    container.querySelectorAll<HTMLCanvasElement>('canvas[data-bp-canvas]').forEach((c) => {
      const uid = c.dataset.bpCanvas!;
      if (uid === 'mvp') {
        const mvp = [...report.unitsA, ...report.unitsB].find((u) => u.uid === report.mvpUid);
        if (mvp) portrait(c, mvp.person);
      } else {
        const u = unitMap.get(uid);
        if (u) portrait(c, u.person);
      }
    });
  }

  function render(): void {
    if (destroyed) return;
    const currentRound = report.events[Math.max(0, eventIndex - 1)]?.round ?? 1;
    let summaryHtml = '';

    if (finished) {
      const outcomeLabel =
        report.winner === 'A' ? '胜利' : report.winner === 'B' ? '惜败' : '平局';
      const outcomeClass =
        report.winner === 'A' ? 'win' : report.winner === 'B' ? 'loss' : 'draw';
      const mvpUnit = [...report.unitsA, ...report.unitsB].find((u) => u.uid === report.mvpUid);
      const maxDmg = Math.max(1, ...report.summaries.map((s) => s.damageDealt + s.healingDone));
      const sortedSummaries = report.summaries
        .slice()
        .sort((x, y) => Number(x.side === 'B') - Number(y.side === 'B') || y.damageDealt - x.damageDealt);

      summaryHtml = `
        <div class="pvp-result-card is-${outcomeClass}">
          <div class="pvp-result-head">
            <div class="pvp-result-badge">${outcomeLabel}</div>
            <div class="pvp-result-meta">
              <b>${esc(titleText)}</b>
              <span>${esc(subtitleText)} · 激战 ${report.rounds} 回合</span>
            </div>
          </div>
          ${
            mvpUnit
              ? `<div class="pvp-mvp-row">
                  <span class="pvp-mvp-pill">MVP</span>
                  <canvas width="84" height="44" class="pvp-mvp-canvas" data-bp-canvas="mvp"></canvas>
                  <div class="pvp-mvp-info">
                    <b>${esc(nameOf(mvpUnit.person))}</b>
                    <small>${esc(mvpUnit.primarySkill.name)}</small>
                  </div>
                </div>`
              : ''
          }
          <div class="pvp-dmg-list">
            ${sortedSummaries
              .map((s) => {
                const pct = clampPct(((s.damageDealt + s.healingDone) / maxDmg) * 100);
                return `
                  <div class="pvp-dmg-row side-${s.side}">
                    <span class="pvp-dmg-name">${s.side === 'A' ? '我' : '敌'} · ${esc(s.displayName)}</span>
                    <div class="pvp-dmg-bar"><i style="width:${pct}%"></i></div>
                    <span class="pvp-dmg-val">${s.damageDealt}${s.healingDone > 0 ? ` / +${s.healingDone}` : ''}</span>
                  </div>
                `;
              })
              .join('')}
          </div>
          <div class="tower-actions-center">
            <button type="button" class="pvp-btn primary" data-bp-action="continue">${esc(continueLabel)}</button>
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="pvp-battle-wrap">
        <div class="pvp-battle-bar">
          <span class="pvp-round-pill" data-bp-round>第 ${currentRound} / ${MAX_BATTLE_ROUNDS} 回合</span>
          <div class="pvp-battle-ctrls">
            <button type="button" class="pvp-spd-btn" data-bp-action="speed">${speed}x 速度</button>
            ${
              finished
                ? `<button type="button" class="pvp-spd-btn" data-bp-action="continue">${esc(continueLabel)}</button>`
                : `<button type="button" class="pvp-spd-btn" data-bp-action="skip">跳过演出</button>`
            }
          </div>
        </div>

        <div class="pvp-board">
          <div class="pvp-side-bar"><div class="pvp-side-who"><b>${esc(sideBLabel)}</b></div></div>
          <div class="pvp-row pvp-row-back is-enemy">${renderRow(report.unitsB, BACK_SLOTS)}</div>
          <div class="pvp-row pvp-row-front is-enemy">${renderRow(report.unitsB, FRONT_SLOTS)}</div>

          <div class="pvp-clash-zone"><div class="pvp-callout is-${calloutKind}" data-bp-callout>${esc(callout)}</div></div>

          <div class="pvp-row pvp-row-front">${renderRow(report.unitsA, FRONT_SLOTS)}</div>
          <div class="pvp-row pvp-row-back">${renderRow(report.unitsA, BACK_SLOTS)}</div>
          <div class="pvp-side-bar"><div class="pvp-side-who"><b>${esc(sideALabel)}</b></div></div>
        </div>

        <div class="pvp-log" data-bp-log>
          ${recentLogs.map((e) => `<div class="pvp-log-line"><i>R${e.round}</i> ${esc(e.text)}</div>`).join('')}
        </div>

        ${summaryHtml}
      </div>
    `;
    mountCanvases();
  }

  function step(): void {
    if (destroyed) return;
    const ev = report.events[eventIndex];
    if (!ev) {
      finished = true;
      stopTimer();
      render();
      return;
    }
    eventIndex += 1;
    applyEvent(ev);

    if (eventIndex >= report.events.length) {
      finished = true;
      stopTimer();
      render();
      return;
    }

    updateStageDOM();
    const baseDelay =
      ev.type === 'round' || ev.type === 'start'
        ? 380
        : ev.type === 'wish' || ev.type === 'skill'
          ? 740
          : ev.type === 'death'
            ? 460
            : 500;
    playTimer = setTimeout(step, Math.max(85, Math.round(baseDelay / speed)));
  }

  function skip(): void {
    stopTimer();
    const last = report.events[report.events.length - 1];
    if (last?.states) states = last.states;
    eventIndex = report.events.length;
    recentLogs = report.events.slice(-5).reverse();
    activeUid = null;
    hitUids.clear();
    dodgeUids.clear();
    floaters = [];
    finished = true;
    render();
  }

  const onClick = (e: Event): void => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-bp-action]');
    if (!target) return;
    const act = target.dataset.bpAction;
    if (act === 'speed') {
      sfx('tick');
      speed = speed === 1 ? 2 : speed === 2 ? 3 : 1;
      target.textContent = `${speed}x 速度`;
    } else if (act === 'skip') {
      sfx('tick');
      skip();
    } else if (act === 'continue') {
      sfx('nav');
      stopTimer();
      onContinue();
    }
  };

  container.addEventListener('click', onClick);
  render();
  playTimer = setTimeout(step, 340);

  return {
    destroy() {
      destroyed = true;
      stopTimer();
      container.removeEventListener('click', onClick);
    },
  };
}
