import type {
  PvpBattleLogDTO,
  PvpLeaderboardEntryDTO,
  PvpOpponentDTO,
  PvpProfileDTO,
  PvpSlotCardDTO,
  PvpStatePayload,
} from '../../server/protocol.ts';
import type { PersonSnapshot, PvpRecord, PvpSlotCard } from '../types';
import {
  autoBuildLineup,
  buildBattleUnit,
  calcRatingDelta,
  cardCost,
  computeTeamSynergies,
  ERA_BUCKET_LABELS,
  formatRarityKey,
  generateBotOpponents,
  getCurrentWeeklyRule,
  getEffectiveArenaBudget,
  lineupTotalCost,
  MAX_LINEUP_SLOTS,
  pickTacticChoices,
  ratingTierInfo,
  resolveSlotPerson,
  simulateBattle,
  type ActiveSynergy,
  type AsyncOpponent,
  type BattleEvent,
  type BattleReport,
  type BattleTacticId,
  type BattleTacticMeta,
  type BattleUnitSnapshot,
  type UnitStateSnapshot,
  type WeeklyRuleMeta,
} from '../core/battle';
import { LANG } from '../core/i18n';
import { commitSave, loadCollectedPerson, save } from '../core/save';
import { portrait } from '../render/portrait';
import type { PvpTransport } from './gameBridge';

export interface PvpControllerDeps {
  container: HTMLElement;
  onPreviewCard: (person: PersonSnapshot) => void;
  sfx: (name: 'nav' | 'tick' | 'flip') => void;
  nameOf: (p: PersonSnapshot) => string;
}

export interface PvpController {
  attachTransport: (transport: PvpTransport) => void;
  onAuthStateChanged: () => void;
  onSaveReloaded: () => void;
  open: () => void;
  reopen: () => void;
  challengePlayer: (uid: number, fallbackName?: string) => Promise<void>;
  isActive: () => boolean;
  renderIfVisible: () => void;
}

type PvpTab = 'match' | 'lineup' | 'rank' | 'history';
type LineupKind = 'attack' | 'defense';
type PickerSort = 'power' | 'ratio' | 'score';

const esc = (s: string): string =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const EN_MAP: Record<string, string> = {
  异步对战: 'Async Arena',
  对战: 'Battle',
  编队: 'Lineup',
  榜单: 'Rank',
  战报: 'Logs',
  刷新对手: 'Refresh',
  配置阵容: 'Edit Lineup',
  发起挑战: 'Challenge',
  出战: 'Fight',
  真人: 'Player',
  旅人: 'Traveler',
  进攻阵容: 'Attack',
  防守阵容: 'Defense',
  智能配队: 'Auto Fill',
  同步攻防: 'Sync Both',
  发布防守: 'Publish Defense',
  保存阵容: 'Save Lineup',
  前排: 'Front',
  后排: 'Back',
  移出: 'Remove',
  查看档案: 'Inspect',
  重播: 'Replay',
  再战一局: 'Rematch',
  返回竞技场: 'Back to Arena',
  跳过: 'Skip',
  退出: 'Exit',
  胜利: 'VICTORY',
  惜败: 'DEFEAT',
  平局: 'DRAW',
  切磋: 'Duel',
  预算: 'Budget',
  已激活羁绊: 'Active Synergies',
  总费用: 'Cost',
  刚刚: 'just now',
  分钟前: 'm ago',
  小时前: 'h ago',
  天前: 'd ago',
};

function t(zh: string): string {
  if (LANG === 'zh' || LANG === 'zh-Hant') return zh;
  return EN_MAP[zh] ?? zh;
}

function formatAgo(ts: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return t('刚刚');
  if (diff < 3600) return `${Math.floor(diff / 60)}${t('分钟前')}`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}${t('小时前')}`;
  return `${Math.floor(diff / 86400)}${t('天前')}`;
}

interface ActiveBattleSession {
  report: BattleReport;
  opponent: AsyncOpponent;
  isReplay: boolean;
  isFriendMatch: boolean;
  myName: string;
  myRatingBefore: number;
  ratingDelta: number;
  ratingAfter: number;
  eventIndex: number;
  speed: 1 | 2 | 4;
  finished: boolean;
  reported: boolean;
  states: Record<string, UnitStateSnapshot>;
  recentLogs: BattleEvent[];
  callout: string;
  calloutKind: 'normal' | 'skill' | 'wish' | 'fatigue';
  activeUid: string | null;
  hitUids: Set<string>;
  dodgeUids: Set<string>;
  floaters: { uid: string; text: string; kind: 'dmg' | 'crit' | 'heal' | 'shield' | 'dodge' | 'wish' }[];
}

export function createPvpController(deps: PvpControllerDeps): PvpController {
  const { container, onPreviewCard, sfx, nameOf } = deps;

  let transport: PvpTransport | null = null;
  let tab: PvpTab = 'match';
  let lineupKind: LineupKind = 'attack';
  let selectedSlot = 0;
  let focusedSynergyId: string | null = null;
  let battleSynergy: { side: 'A' | 'B'; id: string } | null = null;

  // Picker state
  let pickerTier = -1; // -1 = all
  let pickerSort: PickerSort = 'power';
  let pickerSearch = '';
  let isPickerComposing = false;
  let pickerPage = 0;

  // Online async arena state
  let serverState: PvpStatePayload | null = null;
  let opponents: AsyncOpponent[] = [];
  let matchSeed = Math.floor(Date.now() % 1000000);
  let selectedTacticId: BattleTacticId | undefined;
  let loading = false;
  let matching = false;
  let noticeMsg = '';
  let noticeErr = false;
  let noticeTimer: ReturnType<typeof setTimeout> | 0 = 0;

  // Active playback state
  let battle: ActiveBattleSession | null = null;
  let playTimer: ReturnType<typeof setTimeout> | 0 = 0;

  const isVisible = (): boolean => !container.hidden;
  const isOnline = (): boolean => !!transport?.isOnline();
  const currentWeekRule = (): WeeklyRuleMeta => getCurrentWeeklyRule();
  const currentArenaBudget = (): number => getEffectiveArenaBudget(currentWeekRule());
  const getTacticOptions = (): BattleTacticMeta[] => {
    const choices = pickTacticChoices(matchSeed + Math.floor(Date.now() / (7 * 24 * 3600 * 1000)));
    if (!selectedTacticId || !choices.some((c) => c.id === selectedTacticId)) {
      selectedTacticId = choices[0]?.id;
    }
    return choices;
  };

  function showNotice(msg: string, isError = false): void {
    noticeMsg = msg;
    noticeErr = isError;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeMsg = '';
      noticeErr = false;
      noticeTimer = 0;
      if (isVisible()) container.querySelector('.social-notice')?.remove();
    }, 2800);
    if (isVisible()) render();
  }

  function persistPvpLocal(): void {
    commitSave({
      type: 'pvp.save',
      payload: {
        pvp: JSON.parse(JSON.stringify(save.pvp)) as Record<string, unknown>,
      },
    });
  }

  function getMyRating(): number {
    return isOnline() && serverState ? serverState.profile.rating : save.pvp.rating;
  }

  function getMyWins(): number {
    return isOnline() && serverState ? serverState.profile.wins : save.pvp.wins;
  }

  function getMyLosses(): number {
    return isOnline() && serverState ? serverState.profile.losses : save.pvp.losses;
  }

  function getMyBestRating(): number {
    return isOnline() && serverState ? serverState.profile.bestRating : save.pvp.bestRating;
  }

  function getMyName(): string {
    return transport?.getMe()?.name ?? '我方旅人';
  }

  function getActiveLineup(kind: LineupKind = lineupKind): PvpSlotCard[] {
    return kind === 'attack' ? save.pvp.attackLineup : save.pvp.defenseLineup;
  }

  function setActiveLineup(kind: LineupKind, next: PvpSlotCard[]): void {
    const sorted = next.slice(0, MAX_LINEUP_SLOTS).sort((a, b) => a.slot - b.slot);
    if (kind === 'attack') save.pvp.attackLineup = sorted;
    else save.pvp.defenseLineup = sorted;
  }

  /** 确保玩家在拥有卡片时至少有一套默认阵容，开箱即战 */
  function ensureDefaultLineups(): void {
    if (!save.keys.length) return;
    const budget = currentArenaBudget();
    let changed = false;
    if (!save.pvp.attackLineup.length) {
      save.pvp.attackLineup = autoBuildLineup(save.keys, save.cardWishes, save.nameOverrides, budget);
      changed = true;
    }
    if (!save.pvp.defenseLineup.length && save.pvp.attackLineup.length) {
      save.pvp.defenseLineup = save.pvp.attackLineup.map((c) => ({ ...c }));
      changed = true;
    }
    if (changed) {
      persistPvpLocal();
      if (isOnline() && save.pvp.defenseLineup.length) {
        const cost = lineupTotalCost(save.pvp.defenseLineup);
        void transport?.savePvpDefense(save.pvp.defenseLineup, cost).catch(() => undefined);
      }
    }
  }

  function stopBattleTimer(): void {
    if (playTimer) {
      clearTimeout(playTimer);
      playTimer = 0;
    }
  }

  async function refreshOpponents(): Promise<void> {
    if (matching) return;
    matching = true;
    if (isVisible()) render();
    try {
      const rating = getMyRating();
      let realOpponents: AsyncOpponent[] = [];
      if (isOnline() && transport) {
        const exclude = opponents.filter((o) => !o.isBot).map((o) => o.uid);
        try {
          const list: PvpOpponentDTO[] = await transport.matchPvpOpponents(exclude);
          realOpponents = list
            .filter((o) => o.lineup.length > 0)
            .map((o) => ({
              uid: o.uid,
              name: o.name,
              rating: o.rating,
              lv: o.lv,
              wins: o.wins,
              losses: o.losses,
              lineup: o.lineup,
              totalCost: o.totalCost || lineupTotalCost(o.lineup),
              isBot: false,
            }));
        } catch {
          realOpponents = [];
        }
      }
      matchSeed = (matchSeed * 1664525 + 1013904223) >>> 0;
      const needBots = Math.max(0, 3 - realOpponents.length);
      const bots = needBots > 0 ? generateBotOpponents(rating, matchSeed, needBots) : [];
      opponents = [...realOpponents, ...bots];
    } finally {
      matching = false;
      if (isVisible()) render();
    }
  }

  async function refreshState(alsoMatch = false): Promise<void> {
    ensureDefaultLineups();
    if (isOnline() && transport) {
      loading = true;
      if (isVisible()) render();
      try {
        serverState = await transport.getPvpState();
        // 同步服务端积分到本地存档
        save.pvp.rating = serverState.profile.rating;
        save.pvp.wins = serverState.profile.wins;
        save.pvp.losses = serverState.profile.losses;
        save.pvp.bestRating = serverState.profile.bestRating;
        if (serverState.profile.defenseLineup.length === 0 && save.pvp.defenseLineup.length > 0) {
          const cost = lineupTotalCost(save.pvp.defenseLineup);
          const updated: PvpProfileDTO = await transport.savePvpDefense(save.pvp.defenseLineup, cost);
          serverState = { ...serverState, profile: updated };
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : '同步竞技场数据失败', true);
      } finally {
        loading = false;
      }
    } else {
      serverState = null;
    }

    if (alsoMatch || !opponents.length) {
      await refreshOpponents();
    } else if (isVisible()) {
      render();
    }
  }

  function startBattle(
    opponent: AsyncOpponent,
    opts: {
      seed?: number;
      myLineup?: PvpSlotCard[];
      isReplay?: boolean;
      isFriendMatch?: boolean;
      myName?: string;
      myRatingBefore?: number;
      presetDelta?: number;
      presetRatingAfter?: number;
      tacticId?: string;
      weekRuleId?: string;
    } = {},
  ): void {
    const myLineup = opts.myLineup ?? save.pvp.attackLineup;
    if (!myLineup.length) {
      showNotice('请先配置至少 1 张出战档案', true);
      tab = 'lineup';
      render();
      return;
    }
    const activeRule = currentWeekRule();
    const activeBudget = getEffectiveArenaBudget(activeRule);
    const totalCost = lineupTotalCost(myLineup);
    if (!opts.isReplay && totalCost > activeBudget) {
      showNotice(`进攻阵容超出本周预算 (${totalCost} / ${activeBudget})，请调整后再出战`, true);
      tab = 'lineup';
      lineupKind = 'attack';
      render();
      return;
    }
    if (!opponent.lineup.length) {
      showNotice('对手暂无可出战的防守阵容', true);
      return;
    }

    stopBattleTimer();
    battleSynergy = null;
    const seed = opts.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0 || 1);
    const tacticId = opts.isReplay
      ? opts.tacticId
      : (opts.tacticId ?? getTacticOptions().find((c) => c.id === selectedTacticId)?.id ?? getTacticOptions()[0]?.id);
    const weekRuleId = opts.isReplay ? opts.weekRuleId : (opts.weekRuleId ?? activeRule.id);
    const report = simulateBattle(myLineup, opponent.lineup, seed, undefined, undefined, {
      tacticId,
      weekRuleId,
    });
    const myRatingBefore = opts.myRatingBefore ?? getMyRating();
    const result: 'win' | 'loss' | 'draw' =
      report.winner === 'A' ? 'win' : report.winner === 'B' ? 'loss' : 'draw';
    const isFriendMatch = opts.isFriendMatch === true;
    const isReplay = opts.isReplay === true;
    const ratingDelta =
      opts.presetDelta !== undefined
        ? opts.presetDelta
        : isFriendMatch || isReplay
          ? 0
          : calcRatingDelta(myRatingBefore, opponent.rating, result);
    const ratingAfter =
      opts.presetRatingAfter !== undefined
        ? opts.presetRatingAfter
        : Math.max(600, myRatingBefore + ratingDelta);

    const initStates: Record<string, UnitStateSnapshot> = {};
    for (const u of [...report.unitsA, ...report.unitsB]) {
      initStates[u.uid] = {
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

    battle = {
      report,
      opponent,
      isReplay,
      isFriendMatch,
      myName: opts.myName ?? getMyName(),
      myRatingBefore,
      ratingDelta,
      ratingAfter,
      eventIndex: 0,
      speed: 1,
      finished: false,
      reported: isReplay,
      states: initStates,
      recentLogs: [],
      callout: '阵容展开，准备交锋…',
      calloutKind: 'normal',
      activeUid: null,
      hitUids: new Set(),
      dodgeUids: new Set(),
      floaters: [],
    };

    sfx('nav');
    render();
    scheduleNextStep(420);
  }

  function finalizeBattleOutcome(): void {
    if (!battle || battle.reported) return;
    battle.reported = true;
    const b = battle;
    const result: 'win' | 'loss' | 'draw' =
      b.report.winner === 'A' ? 'win' : b.report.winner === 'B' ? 'loss' : 'draw';

    const myLineup: PvpSlotCard[] = b.report.unitsA.map((u) => ({ ...u.card }));
    const oppLineup: PvpSlotCard[] = b.report.unitsB.map((u) => ({ ...u.card }));

    // 客户端直接更新本地存档战绩（含 12 小时同对手防刷分衰减）
    if (!b.isFriendMatch) {
      let countWin = result === 'win';
      if (result === 'win') {
        const windowStart = Date.now() - 12 * 3600 * 1000;
        const recentRepeatWins = save.pvp.history.filter(
          (h) =>
            !h.isFriendMatch &&
            h.result === 'win' &&
            h.at >= windowStart &&
            (b.opponent.uid > 0
              ? h.opponentUid === b.opponent.uid
              : h.opponentUid === 0 && h.opponentName === b.opponent.name),
        ).length;
        if (recentRepeatWins >= 3) {
          b.ratingDelta = 0;
          b.ratingAfter = b.myRatingBefore;
          countWin = false;
          showNotice('近期多次击败同一对手，本次不计排位分与胜场');
        } else if (recentRepeatWins === 2) {
          b.ratingDelta = b.ratingDelta > 0 ? Math.max(1, Math.round(b.ratingDelta * 0.2)) : 0;
          b.ratingAfter = Math.max(400, b.myRatingBefore + b.ratingDelta);
        } else if (recentRepeatWins === 1) {
          b.ratingDelta = b.ratingDelta > 0 ? Math.max(1, Math.round(b.ratingDelta * 0.5)) : 0;
          b.ratingAfter = Math.max(400, b.myRatingBefore + b.ratingDelta);
        }
      }
      save.pvp.rating = b.ratingAfter;
      save.pvp.bestRating = Math.max(save.pvp.bestRating, b.ratingAfter);
      if (countWin) {
        save.pvp.wins += 1;
        save.pvp.streak += 1;
      } else if (result === 'loss') {
        save.pvp.losses += 1;
        save.pvp.streak = 0;
      }
    }

    const record: PvpRecord = {
      id: `${Date.now()}-${b.report.seed}`,
      at: Date.now(),
      seed: b.report.seed,
      opponentUid: b.opponent.uid,
      opponentName: b.opponent.name,
      opponentRating: b.opponent.rating,
      myLineup,
      opponentLineup: oppLineup,
      result,
      ratingDelta: b.ratingDelta,
      ratingAfter: b.ratingAfter,
      rounds: b.report.rounds,
      direction: 'attack',
      ...(b.isFriendMatch ? { isFriendMatch: true } : {}),
      ...(b.report.tacticId ? { tacticId: b.report.tacticId } : {}),
      weekRuleId: b.report.weekRule.id,
    };
    save.pvp.history = [record, ...save.pvp.history].slice(0, 25);
    persistPvpLocal();

    // 在线模式下将客户端权威结算结果同步给服务端（更新全服榜单与双方异步回放战报）
    if (isOnline() && transport) {
      void transport
        .reportPvpBattle({
          opponentUid: b.opponent.uid,
          opponentName: b.opponent.name,
          opponentRating: b.opponent.rating,
          seed: b.report.seed,
          myLineup,
          opponentLineup: oppLineup,
          result,
          attackerDelta: b.ratingDelta,
          rounds: b.report.rounds,
          isFriendMatch: b.isFriendMatch,
          ...(b.report.tacticId ? { tacticId: b.report.tacticId } : {}),
          weekRuleId: b.report.weekRule.id,
        })
        .then((res) => {
          if (serverState) {
            serverState = {
              ...serverState,
              profile: res.profile,
              history: [res.log, ...serverState.history].slice(0, 20),
            };
          }
          save.pvp.rating = res.profile.rating;
          save.pvp.wins = res.profile.wins;
          save.pvp.losses = res.profile.losses;
          save.pvp.bestRating = res.profile.bestRating;
          if (battle === b) {
            b.ratingDelta = res.log.attackerDelta;
            b.ratingAfter = res.profile.rating;
            if (!b.isFriendMatch && result === 'win' && res.log.attackerDelta === 0) {
              showNotice('近期多次击败同一对手，本次不计排位分与胜场');
            }
            if (isVisible()) {
              if (b.finished) render();
              else updateBattleStageDOM();
            }
          }
        })
        .catch(() => undefined);
    }
  }

  function applyBattleEvent(ev: BattleEvent): void {
    if (!battle) return;
    if (ev.states) battle.states = ev.states;
    battle.recentLogs = [ev, ...battle.recentLogs].slice(0, 5);
    battle.activeUid = ev.actorUid ?? null;
    battle.hitUids = new Set();
    battle.dodgeUids = new Set();
    battle.floaters = [];

    if (ev.type === 'attack' || ev.type === 'skill') {
      if (ev.targetUid) {
        battle.hitUids.add(ev.targetUid);
        battle.floaters.push({
          uid: ev.targetUid,
          text: `${ev.crit ? '暴击 ' : ''}-${ev.value ?? 0}`,
          kind: ev.crit ? 'crit' : 'dmg',
        });
      }
      if (ev.type === 'skill' && ev.skillName) {
        battle.callout = `【${ev.skillName}】`;
        battle.calloutKind = 'skill';
        sfx('flip');
      } else {
        battle.callout = ev.text;
        battle.calloutKind = 'normal';
        sfx('tick');
      }
    } else if (ev.type === 'dodge') {
      if (ev.targetUid) {
        battle.dodgeUids.add(ev.targetUid);
        battle.floaters.push({ uid: ev.targetUid, text: '闪避!', kind: 'dodge' });
      }
      battle.callout = ev.text;
      battle.calloutKind = 'normal';
    } else if (ev.type === 'heal') {
      for (const uid of ev.targetUids ?? []) {
        battle.floaters.push({ uid, text: `+${ev.value ?? 0}`, kind: 'heal' });
      }
      battle.callout = ev.skillName ? `【${ev.skillName}】` : ev.text;
      battle.calloutKind = 'skill';
      sfx('tick');
    } else if (ev.type === 'shield') {
      for (const uid of ev.targetUids ?? []) {
        battle.floaters.push({ uid, text: `盾 +${ev.value ?? 0}`, kind: 'shield' });
      }
      battle.callout = ev.skillName ? `【${ev.skillName}】` : ev.text;
      battle.calloutKind = 'skill';
      sfx('tick');
    } else if (ev.type === 'buff' || ev.type === 'elder') {
      for (const uid of ev.targetUids ?? []) {
        battle.floaters.push({ uid, text: '鼓舞 ↑', kind: 'shield' });
      }
      battle.callout = ev.text;
      battle.calloutKind = 'skill';
      sfx('tick');
    } else if (ev.type === 'wish') {
      for (const uid of ev.targetUids ?? []) {
        battle.floaters.push({ uid, text: '未竟心愿 ✨', kind: 'wish' });
      }
      battle.callout = ev.text;
      battle.calloutKind = 'wish';
      sfx('flip');
    } else if (ev.type === 'undying') {
      if (ev.targetUid) {
        battle.floaters.push({ uid: ev.targetUid, text: '不屈 1HP!', kind: 'wish' });
      }
      battle.callout = ev.text;
      battle.calloutKind = 'wish';
    } else if (ev.type === 'fatigue') {
      battle.callout = ev.text;
      battle.calloutKind = 'fatigue';
    } else if (ev.type === 'tactic') {
      for (const uid of ev.targetUids ?? []) {
        battle.floaters.push({ uid, text: '战术 ✨', kind: 'shield' });
      }
      battle.callout = ev.text;
      battle.calloutKind = 'skill';
      sfx('flip');
    } else {
      battle.callout = ev.text;
      battle.calloutKind = 'normal';
    }
  }

  function stepBattle(): void {
    if (!battle) return;
    const ev = battle.report.events[battle.eventIndex];
    if (!ev) {
      battle.finished = true;
      stopBattleTimer();
      finalizeBattleOutcome();
      if (isVisible()) render();
      return;
    }
    battle.eventIndex += 1;
    applyBattleEvent(ev);

    if (battle.eventIndex >= battle.report.events.length) {
      battle.finished = true;
      stopBattleTimer();
      finalizeBattleOutcome();
      if (isVisible()) render();
      return;
    }

    if (isVisible()) updateBattleStageDOM();
    const baseDelay =
      ev.type === 'round' || ev.type === 'start'
        ? 380
        : ev.type === 'wish' || ev.type === 'skill'
          ? 760
          : ev.type === 'death'
            ? 460
            : 520;
    scheduleNextStep(Math.max(95, Math.round(baseDelay / battle.speed)));
  }

  function scheduleNextStep(ms: number): void {
    stopBattleTimer();
    playTimer = setTimeout(stepBattle, ms);
  }

  function skipBattle(): void {
    if (!battle) return;
    stopBattleTimer();
    const last = battle.report.events[battle.report.events.length - 1];
    if (last?.states) battle.states = last.states;
    battle.eventIndex = battle.report.events.length;
    battle.recentLogs = battle.report.events.slice(-5).reverse();
    battle.activeUid = null;
    battle.hitUids.clear();
    battle.dodgeUids.clear();
    battle.floaters = [];
    battle.finished = true;
    finalizeBattleOutcome();
    render();
  }

  function updateBattleStageDOM(): void {
    if (!battle) return;
    const b = battle;
    const roundEl = container.querySelector<HTMLElement>('[data-battle-round]');
    const currentRound = b.report.events[Math.max(0, b.eventIndex - 1)]?.round ?? 1;
    if (roundEl) roundEl.textContent = `第 ${currentRound} / 20 回合`;

    const calloutEl = container.querySelector<HTMLElement>('[data-battle-callout]');
    if (calloutEl) {
      calloutEl.textContent = b.callout;
      calloutEl.className = `pvp-callout is-${b.calloutKind}`;
    }

    // 更新场上每个单位的血条/盾条/能量条与动作状态（不重绘 Canvas，60fps 丝滑无闪烁！）
    for (const u of [...b.report.unitsA, ...b.report.unitsB]) {
      const tile = container.querySelector<HTMLElement>(`[data-unit-uid="${u.uid}"]`);
      const st = b.states[u.uid];
      if (!tile || !st) continue;
      tile.classList.toggle('is-dead', !st.alive);
      tile.classList.toggle('is-acting', b.activeUid === u.uid);
      tile.classList.toggle('is-hit', b.hitUids.has(u.uid));
      tile.classList.toggle('is-dodge', b.dodgeUids.has(u.uid));

      const hpPct = clampPct((st.hp / Math.max(1, st.maxHp)) * 100);
      const shieldPct = clampPct((st.shield / Math.max(1, st.maxHp)) * 100);
      const enPct = clampPct(st.energy);

      const hpFill = tile.querySelector<HTMLElement>('.pvp-hp-fill');
      const shFill = tile.querySelector<HTMLElement>('.pvp-sh-fill');
      const enFill = tile.querySelector<HTMLElement>('.pvp-en-fill');
      const hpTxt = tile.querySelector<HTMLElement>('.pvp-hp-num');
      if (hpFill) hpFill.style.width = `${hpPct}%`;
      if (shFill) shFill.style.width = `${shieldPct}%`;
      if (enFill) enFill.style.width = `${enPct}%`;
      if (hpTxt) hpTxt.textContent = st.alive ? `${st.hp}${st.shield > 0 ? `+${st.shield}` : ''}` : '阵亡';

      const statusHost = tile.querySelector<HTMLElement>('.pvp-unit-statuses');
      if (statusHost) {
        statusHost.innerHTML = renderUnitStatuses(st);
      }

      // 飘字
      const fxHost = tile.querySelector<HTMLElement>('.pvp-unit-fx');
      if (fxHost) {
        const myFloaters = b.floaters.filter((f) => f.uid === u.uid);
        if (myFloaters.length) {
          fxHost.innerHTML = myFloaters
            .map((f) => `<span class="pvp-floater is-${f.kind}">${esc(f.text)}</span>`)
            .join('');
        } else {
          fxHost.innerHTML = '';
        }
      }
    }

    const logBox = container.querySelector<HTMLElement>('[data-battle-logs]');
    if (logBox) {
      logBox.innerHTML = b.recentLogs
        .map((ev) => `<div class="pvp-log-line is-${ev.type}">${esc(ev.text)}</div>`)
        .join('');
    }
  }

  function clampPct(n: number): number {
    return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
  }

  function slotShortLabel(slot: number): string {
    return slot < 2 ? `前${slot + 1}` : `后${slot - 1}`;
  }

  function synergyCatIcon(cat: ActiveSynergy['category']): string {
    if (cat === 'fame') return '👑';
    if (cat === 'era') return '⏳';
    if (cat === 'region') return '🌍';
    return '✨';
  }

  function renderSynergyDetailCard(
    syn: ActiveSynergy,
    units: BattleUnitSnapshot[],
    opts: { clickableMember?: boolean; side?: 'A' | 'B' } = {},
  ): string {
    const members = syn.memberSlots
      .map((slot) => units.find((u) => u.slot === slot))
      .filter((u): u is BattleUnitSnapshot => !!u);
    const closeAct = opts.side ? 'toggle-battle-synergy' : 'toggle-synergy';
    const sideAttr = opts.side ? ` data-syn-side="${opts.side}"` : '';
    return `<div class="pvp-syn-detail">
      <div class="pvp-syn-detail-head">
        <div class="pvp-syn-detail-title">
          <b>${synergyCatIcon(syn.category)} ${esc(syn.name)}</b>
          <span class="pvp-syn-lvl lv-${syn.level}">Lv.${syn.level} · ${esc(syn.thresholdText)}</span>
        </div>
        <button type="button" class="pvp-syn-close" data-act="${closeAct}" data-syn-id="${esc(syn.id)}"${sideAttr} aria-label="收起">✕</button>
      </div>
      <div class="pvp-syn-detail-effect"><b>效果：</b>${esc(syn.desc)}</div>
      <div class="pvp-syn-detail-members">
        <span class="pvp-syn-mem-label">归属角色：</span>
        ${members
          .map((m) =>
            opts.clickableMember
              ? `<button type="button" class="pvp-syn-mem-chip" data-act="select-slot" data-slot="${m.slot}"><i>${slotShortLabel(m.slot)}</i>${esc(nameOf(m.person))}</button>`
              : `<span class="pvp-syn-mem-chip"><i>${slotShortLabel(m.slot)}</i>${esc(nameOf(m.person))}</span>`,
          )
          .join('')}
      </div>
    </div>`;
  }

  function renderInteractiveSynergies(
    synergies: ActiveSynergy[],
    units: BattleUnitSnapshot[],
    opts: {
      activeId: string | null;
      ownedUnitSlot?: number | null;
      emptyHint: string;
      clickableMember?: boolean;
      battleSide?: 'A' | 'B';
    },
  ): string {
    if (!synergies.length) {
      return `<div class="pvp-syn-block"><div class="pvp-syn-strip"><span class="pvp-syn-none">${esc(opts.emptyHint)}</span></div></div>`;
    }
    const actName = opts.battleSide ? 'toggle-battle-synergy' : 'toggle-synergy';
    const sideAttr = opts.battleSide ? ` data-syn-side="${opts.battleSide}"` : '';
    const focused = synergies.find((s) => s.id === opts.activeId) ?? null;

    const pillsHtml = synergies
      .map((s) => {
        const isOpen = s.id === focused?.id;
        const isOwned =
          opts.ownedUnitSlot !== undefined &&
          opts.ownedUnitSlot !== null &&
          s.memberSlots.includes(opts.ownedUnitSlot);
        return `<button type="button" class="pvp-syn-pill lv-${s.level}${isOpen ? ' is-open' : ''}${isOwned ? ' is-owned' : ''}" data-act="${actName}" data-syn-id="${esc(s.id)}"${sideAttr}>
          <span class="pvp-syn-ico">${synergyCatIcon(s.category)}</span>
          <span>${esc(s.name)}</span>
          ${isOwned ? '<i class="pvp-syn-dot" title="当前选中角色属于此羁绊"></i>' : ''}
        </button>`;
      })
      .join('');

    const detailHtml = focused
      ? renderSynergyDetailCard(focused, units, {
          clickableMember: opts.clickableMember,
          side: opts.battleSide,
        })
      : `<div class="pvp-syn-tip">点击上方羁绊查看效果并高亮对应角色</div>`;

    const detailHostAttr = opts.battleSide ? ` data-battle-syn-detail="${opts.battleSide}"` : '';
    return `<div class="pvp-syn-block">
      <div class="pvp-syn-strip">${pillsHtml}</div>
      <div${detailHostAttr}>${detailHtml}</div>
    </div>`;
  }

  function updateBattleSynergyUI(): void {
    if (!battle) return;
    const b = battle;
    const activeSyn = battleSynergy
      ? (battleSynergy.side === 'A' ? b.report.synergiesA : b.report.synergiesB).find(
          (s) => s.id === battleSynergy!.id,
        ) ?? null
      : null;

    // 零闪烁更新场上单位的高亮与压暗状态
    for (const u of [...b.report.unitsA, ...b.report.unitsB]) {
      const tile = container.querySelector<HTMLElement>(`[data-unit-uid="${u.uid}"]`);
      if (!tile) continue;
      if (!activeSyn || !battleSynergy) {
        tile.classList.remove('is-syn-match', 'is-syn-dim');
      } else if (u.side === battleSynergy.side) {
        const matched = activeSyn.memberUids.includes(u.uid);
        tile.classList.toggle('is-syn-match', matched);
        tile.classList.toggle('is-syn-dim', !matched);
      } else {
        tile.classList.remove('is-syn-match', 'is-syn-dim');
      }
    }

    // 更新按钮激活态与展开详情卡
    for (const side of ['A', 'B'] as const) {
      const list = side === 'A' ? b.report.synergiesA : b.report.synergiesB;
      const units = side === 'A' ? b.report.unitsA : b.report.unitsB;
      const focused = battleSynergy?.side === side ? list.find((s) => s.id === battleSynergy!.id) ?? null : null;
      container
        .querySelectorAll<HTMLButtonElement>(`[data-act="toggle-battle-synergy"][data-syn-side="${side}"]`)
        .forEach((el) => {
          el.classList.toggle('is-open', el.dataset.synId === focused?.id);
        });
      const host = container.querySelector<HTMLElement>(`[data-battle-syn-detail="${side}"]`);
      if (host) {
        host.innerHTML = focused
          ? renderSynergyDetailCard(focused, units, { side })
          : list.length
            ? `<div class="pvp-syn-tip">点击上方羁绊查看效果并高亮对应角色</div>`
            : '';
      }
    }
  }

  /* ===================== 渲染：战斗舞台 ===================== */

  function renderUnitStatuses(st: UnitStateSnapshot | undefined): string {
    if (!st || !st.alive) return '';
    const badges: string[] = [];
    if (st.atkBuff > 0) badges.push('<i class="pvp-st is-buff">攻↑</i>');
    if (st.atkDebuff > 0) badges.push('<i class="pvp-st is-debuff">攻↓</i>');
    if (st.vulnerable > 0) badges.push('<i class="pvp-st is-vuln">易伤</i>');
    if (st.grievous > 0) badges.push('<i class="pvp-st is-griev">重伤</i>');
    return badges.join('');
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
    let synCls = '';
    if (battle && battleSynergy && battleSynergy.side === u.side) {
      const list = u.side === 'A' ? battle.report.synergiesA : battle.report.synergiesB;
      const syn = list.find((s) => s.id === battleSynergy!.id);
      if (syn) synCls = syn.memberUids.includes(u.uid) ? ' is-syn-match' : ' is-syn-dim';
    }
    return `<div class="pvp-unit ${rarity}${alive ? '' : ' is-dead'}${synCls}" data-unit-uid="${u.uid}" title="${esc(u.displayName)} · ${esc(u.primarySkill.badge)}">
      <div class="pvp-unit-fx"></div>
      <div class="pvp-unit-art">
        <canvas width="84" height="44" data-pvp-canvas="${u.uid}"></canvas>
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

  function renderBattleRow(units: BattleUnitSnapshot[], slots: readonly number[], states: Record<string, UnitStateSnapshot>): string {
    return slots
      .map((slot) => {
        const u = units.find((x) => x.slot === slot);
        if (!u) return `<div class="pvp-unit-empty"><span>${slot < 2 ? t('前排') : t('后排')}</span></div>`;
        return renderUnitTile(u, states[u.uid]);
      })
      .join('');
  }

  function renderBattleView(): string {
    const b = battle!;
    const currentRound = b.report.events[Math.max(0, b.eventIndex - 1)]?.round ?? 1;
    const oppTier = ratingTierInfo(b.opponent.rating);
    const myTier = ratingTierInfo(b.myRatingBefore);

    let summaryHtml = '';
    if (b.finished) {
      const outcomeLabel =
        b.report.winner === 'A' ? t('胜利') : b.report.winner === 'B' ? t('惜败') : t('平局');
      const outcomeClass =
        b.report.winner === 'A' ? 'win' : b.report.winner === 'B' ? 'loss' : 'draw';
      const deltaText = b.isReplay
        ? '战报回放'
        : b.isFriendMatch
          ? '好友切磋（不计分段）'
          : `${b.myRatingBefore} → ${b.ratingAfter} (${b.ratingDelta >= 0 ? `+${b.ratingDelta}` : b.ratingDelta})`;
      const mvpUnit = [...b.report.unitsA, ...b.report.unitsB].find((u) => u.uid === b.report.mvpUid);
      const maxDmg = Math.max(1, ...b.report.summaries.map((s) => s.damageDealt + s.healingDone));
      const sortedSummaries = b.report.summaries
        .slice()
        .sort((x, y) => Number(x.side === 'B') - Number(y.side === 'B') || y.damageDealt - x.damageDealt);

      summaryHtml = `<div class="pvp-result-card is-${outcomeClass}">
        <div class="pvp-result-head">
          <div class="pvp-result-badge">${outcomeLabel}</div>
          <div class="pvp-result-meta">
            <b>${esc(deltaText)}</b>
            <span>激战 ${b.report.rounds} 回合 · 种子 #${b.report.seed}</span>
          </div>
        </div>
        ${
          mvpUnit
            ? `<div class="pvp-mvp-row">
                <span class="pvp-mvp-pill">MVP</span>
                <canvas width="84" height="44" class="pvp-mvp-canvas" data-pvp-canvas="mvp"></canvas>
                <div class="pvp-mvp-info">
                  <b>${esc(nameOf(mvpUnit.person))}</b>
                  <span>${mvpUnit.side === 'A' ? '我方' : '对手'} · ${esc(mvpUnit.primarySkill.badge)}【${esc(mvpUnit.primarySkill.name)}】</span>
                </div>
              </div>`
            : ''
        }
        <div class="pvp-dmg-list">
          ${sortedSummaries
            .map((s) => {
              const w = Math.max(6, Math.round(((s.damageDealt + s.healingDone) / maxDmg) * 100));
              return `<div class="pvp-dmg-row side-${s.side}">
                <span class="pvp-dmg-name">${s.side === 'A' ? '我' : '敌'} · ${esc(s.displayName)}</span>
                <div class="pvp-dmg-track"><i style="width:${w}%"></i></div>
                <span class="pvp-dmg-val">${s.damageDealt}${s.healingDone > 0 ? ` / 治${s.healingDone}` : ''}</span>
              </div>`;
            })
            .join('')}
        </div>
        <div class="pvp-result-actions">
          <button type="button" class="social-mini-btn is-ghost" data-act="battle-replay">${t('重播')}</button>
          ${
            !b.isReplay
              ? `<button type="button" class="social-mini-btn is-primary" data-act="battle-rematch">${t('再战一局')}</button>`
              : ''
          }
          <button type="button" class="social-mini-btn is-primary" data-act="battle-exit">${t('返回竞技场')}</button>
        </div>
      </div>`;
    }

    return `<div class="pvp-battle-wrap">
      <div class="pvp-battle-top">
        <button type="button" class="social-back-btn" data-act="battle-exit">← ${t('退出')}</button>
        <span class="pvp-round-pill" data-battle-round>第 ${currentRound} / 20 回合</span>
        <div class="pvp-speed-ctrl">
          ${([1, 2, 4] as const)
            .map(
              (sp) =>
                `<button type="button" class="pvp-spd-btn${b.speed === sp ? ' active' : ''}" data-act="battle-speed" data-speed="${sp}">${sp}x</button>`,
            )
            .join('')}
          ${!b.finished ? `<button type="button" class="pvp-spd-btn" data-act="battle-skip">${t('跳过')}</button>` : ''}
        </div>
      </div>

      <div class="pvp-side-bar is-enemy">
        <div class="pvp-side-who">
          <b>${esc(b.opponent.name)}</b>
          <span class="pvp-tier-chip" style="--tier-c:${oppTier.color}">${oppTier.name} ${b.opponent.rating}</span>
        </div>
        ${renderInteractiveSynergies(b.report.synergiesB, b.report.unitsB, {
          activeId: battleSynergy?.side === 'B' ? battleSynergy.id : null,
          emptyHint: '对手未激活羁绊',
          battleSide: 'B',
        })}
      </div>

      <div class="pvp-board">
        <div class="pvp-row pvp-row-back is-enemy">${renderBattleRow(b.report.unitsB, [2, 3, 4], b.states)}</div>
        <div class="pvp-row pvp-row-front is-enemy">${renderBattleRow(b.report.unitsB, [0, 1], b.states)}</div>
        <div class="pvp-clash-zone">
          <div class="pvp-callout is-${b.calloutKind}" data-battle-callout>${esc(b.callout)}</div>
        </div>
        <div class="pvp-row pvp-row-front is-ally">${renderBattleRow(b.report.unitsA, [0, 1], b.states)}</div>
        <div class="pvp-row pvp-row-back is-ally">${renderBattleRow(b.report.unitsA, [2, 3, 4], b.states)}</div>
      </div>

      <div class="pvp-side-bar is-ally">
        <div class="pvp-side-who">
          <b>${esc(b.myName)}</b>
          <span class="pvp-tier-chip" style="--tier-c:${myTier.color}">${myTier.name} ${b.myRatingBefore}</span>
        </div>
        ${renderInteractiveSynergies(b.report.synergiesA, b.report.unitsA, {
          activeId: battleSynergy?.side === 'A' ? battleSynergy.id : null,
          emptyHint: '我方未激活羁绊',
          battleSide: 'A',
        })}
      </div>

      ${summaryHtml}

      <div class="pvp-log-box" data-battle-logs>
        ${b.recentLogs.map((ev) => `<div class="pvp-log-line is-${ev.type}">${esc(ev.text)}</div>`).join('')}
      </div>
    </div>`;
  }

  /* ===================== 渲染：匹配主页 ===================== */

  function renderMatchTab(): string {
    const rating = getMyRating();
    const wins = getMyWins();
    const losses = getMyLosses();
    const total = wins + losses;
    const winRate = total ? Math.round((wins / total) * 100) : 0;
    const tier = ratingTierInfo(rating);
    const myLineup = save.pvp.attackLineup;
    const myUnits = myLineup.map((c) => buildBattleUnit(c, 'A'));
    const myCost = myUnits.reduce((s, u) => s + u.stats.cost, 0);
    const weekRule = currentWeekRule();
    const budget = getEffectiveArenaBudget(weekRule);
    const tactics = getTacticOptions();
    const mySyns = computeTeamSynergies(myUnits).synergies;
    const focusedMatchSyn = mySyns.find((s) => s.id === focusedSynergyId) ?? null;

    const myTeamPreview = save.keys.length
      ? `<section class="social-card pvp-my-team">
          <div class="social-sec-head">
            <h3>当前出战阵容</h3>
            <span class="pvp-budget-pill${myCost > budget ? ' over' : ''}">${t('预算')} ${myCost} / ${budget}</span>
          </div>
          <div class="pvp-mini-lineup">
            ${[0, 1, 2, 3, 4]
              .map((slot) => {
                const u = myUnits.find((x) => x.slot === slot);
                if (!u) {
                  return `<button type="button" class="pvp-mini-slot is-empty" data-act="go-lineup" data-slot="${slot}"><span>${slot < 2 ? '前' : '后'}</span></button>`;
                }
                const r = formatRarityKey(u.person.tier);
                const synCls = focusedMatchSyn
                  ? focusedMatchSyn.memberSlots.includes(slot)
                    ? ' is-syn-match'
                    : ' is-syn-dim'
                  : '';
                return `<button type="button" class="pvp-mini-slot ${r}${synCls}" data-act="go-lineup" data-slot="${slot}">
                  <canvas width="84" height="44" data-match-my="${slot}"></canvas>
                  <i>${r}</i>
                  <b>${esc(nameOf(u.person))}</b>
                </button>`;
              })
              .join('')}
          </div>
          ${renderInteractiveSynergies(mySyns, myUnits, {
            activeId: focusedSynergyId,
            emptyHint: '点击上方槽位调整阵型以激活时代/地域羁绊',
          })}
        </section>`
      : `<section class="social-card social-offline">
          <h3>还没有可出战的人生档案</h3>
          <p>先回主页拆开卡包收集至少 1 张人类档案，就能自动组队开启跨时空异步对战！</p>
        </section>`;

    const oppCards = opponents.length
      ? opponents
          .map((opp, idx) => {
            const oTier = ratingTierInfo(opp.rating);
            const previewCount = opp.isBot ? opp.lineup.length : Math.min(3, opp.lineup.length);
            const hiddenCount = Math.max(0, opp.lineup.length - previewCount);
            const oppUnits = opp.lineup.slice(0, previewCount).map((c) => buildBattleUnit(c, 'B'));
            const totalPower = opp.lineup.reduce((s, c) => s + buildBattleUnit(c, 'B').stats.power, 0);
            return `<div class="pvp-opp-card">
              <div class="pvp-opp-head">
                <div class="pvp-opp-id">
                  <b>${esc(opp.name)}</b>
                  <span class="pvp-opp-kind ${opp.isBot ? 'bot' : 'real'}">${opp.isBot ? t('旅人') : t('真人')}</span>
                  <span class="pvp-tier-chip" style="--tier-c:${oTier.color}">${oTier.name} ${opp.rating}</span>
                </div>
                <span class="pvp-opp-power">战力 ${totalPower} · 费 ${opp.totalCost}</span>
              </div>
              ${opp.tagline ? `<p class="pvp-opp-tagline">${esc(opp.tagline)}</p>` : ''}
              <div class="pvp-opp-strip">
                ${oppUnits
                  .map(
                    (u, k) => `<div class="pvp-opp-mini ${formatRarityKey(u.person.tier)}">
                      <canvas width="84" height="44" data-opp-canvas="${idx}:${k}"></canvas>
                      <span>${esc(nameOf(u.person))}</span>
                    </div>`,
                  )
                  .join('')}
                ${Array.from({ length: hiddenCount })
                  .map(() => `<div class="pvp-opp-mini mystery"><b>?</b><span>暗牌</span></div>`)
                  .join('')}
              </div>
              <div class="pvp-opp-foot">
                <span class="social-hint">${opp.wins}胜 ${opp.losses}负 · ${opp.lineup.length}人阵</span>
                <button type="button" class="social-mini-btn is-primary" data-act="fight-opp" data-idx="${idx}" ${!save.keys.length ? 'disabled' : ''}>${t('出战')}</button>
              </div>
            </div>`;
          })
          .join('')
      : `<p class="social-empty-inline">${matching ? '正在搜寻同分段对手…' : '暂无对手，点击上方刷新匹配'}</p>`;

    const weekBanner = `<section class="social-card pvp-week-banner">
      <div class="pvp-week-head">
        <span class="pvp-week-badge">本周法则 · ${esc(weekRule.badge)}</span>
        <b>${esc(weekRule.name)}</b>
      </div>
      <p class="pvp-week-desc">${esc(weekRule.desc)}</p>
    </section>`;

    const tacticBar = save.keys.length
      ? `<section class="social-card pvp-tactic-card">
          <div class="social-sec-head">
            <h3>临场战术（3 选 1）</h3>
            <span class="social-hint">出战前点击切换</span>
          </div>
          <div class="pvp-tactic-list">
            ${tactics
              .map((tc) => {
                const active = tc.id === selectedTacticId;
                return `<button type="button" class="pvp-tactic-btn${active ? ' active' : ''}" data-act="select-tactic" data-tactic="${tc.id}">
                  <div class="pvp-tactic-top">
                    <span class="pvp-tactic-badge">${esc(tc.badge)}</span>
                    <b>${esc(tc.name)}</b>
                  </div>
                  <p>${esc(tc.desc)}</p>
                </button>`;
              })
              .join('')}
          </div>
        </section>`
      : '';

    return `<section class="social-card pvp-hero-card">
        <div class="pvp-hero-top">
          <div class="pvp-rank-crest" style="--tier-c:${tier.color}">
            <b>${tier.badge}</b>
            <span>${tier.name}</span>
          </div>
          <div class="pvp-hero-info">
            <div class="pvp-hero-rating">
              <strong>${rating}</strong>
              <span>分段积分 · ${isOnline() ? '在线异步天梯' : '单机演练场'}</span>
            </div>
            <div class="pvp-hero-stats">
              <span><b>${wins}</b> 胜</span>
              <span><b>${losses}</b> 负</span>
              <span>胜率 <b>${winRate}%</b></span>
              <span>最高 <b>${getMyBestRating()}</b></span>
            </div>
          </div>
        </div>
        <div class="pvp-hero-actions">
          <button type="button" class="social-outline-btn" data-act="switch-tab" data-tab="lineup">${t('配置阵容')}</button>
          <button type="button" class="social-outline-btn" data-act="refresh-match" ${matching ? 'disabled' : ''}>${matching ? '匹配中…' : t('刷新对手')}</button>
        </div>
      </section>
      ${weekBanner}
      ${myTeamPreview}
      ${tacticBar}
      <section class="social-card">
        <div class="social-sec-head">
          <h3>异步对手</h3>
          <span class="social-hint">${budget} 预算帽 · 随时开战</span>
        </div>
        <div class="pvp-opp-list">${oppCards}</div>
      </section>`;
  }

  /* ===================== 渲染：编队与选卡 ===================== */

  function getFilteredPickerCards(): {
    key: string;
    person: PersonSnapshot;
    unit: BattleUnitSnapshot;
    inLineupSlot: number;
    samePersonInLineup: boolean;
  }[] {
    const lineup = getActiveLineup();
    const slotByKey = new Map<string, number>();
    const idInLineup = new Set<number>();
    for (const c of lineup) {
      slotByKey.set(c.key, c.slot);
      idInLineup.add(Number(c.key.split(':')[0]));
    }
    const q = pickerSearch.trim().toLowerCase();
    const out: {
      key: string;
      person: PersonSnapshot;
      unit: BattleUnitSnapshot;
      inLineupSlot: number;
      samePersonInLineup: boolean;
    }[] = [];

    for (const key of save.keys) {
      try {
        const person = loadCollectedPerson(key);
        if (pickerTier >= 0 && person.tier !== pickerTier) continue;
        if (q) {
          const nm = nameOf(person).toLowerCase();
          const role = person.role.toLowerCase();
          if (!nm.includes(q) && !role.includes(q)) continue;
        }
        const slotCard: PvpSlotCard = {
          key,
          slot: slotByKey.get(key) ?? 0,
          ...(save.cardWishes[key] ? { wishId: save.cardWishes[key] } : {}),
          ...(save.nameOverrides[key] ? { nameOverride: save.nameOverrides[key] } : {}),
        };
        const unit = buildBattleUnit(slotCard, 'A', person);
        out.push({
          key,
          person,
          unit,
          inLineupSlot: slotByKey.get(key) ?? -1,
          samePersonInLineup: !slotByKey.has(key) && idInLineup.has(person.id),
        });
      } catch {
        /* ignore */
      }
    }

    out.sort((a, b) => {
      if (pickerSort === 'score') return b.person.score - a.person.score;
      if (pickerSort === 'ratio') {
        return b.unit.stats.power / b.unit.stats.cost - a.unit.stats.power / a.unit.stats.cost;
      }
      return b.unit.stats.power - a.unit.stats.power;
    });

    return out;
  }

  type PickerCardItem = ReturnType<typeof getFilteredPickerCards>[number];

  function renderPickerBodyHtml(pageCards: PickerCardItem[], totalPages: number): string {
    return `${
      pageCards.length
        ? `<div class="pvp-picker-grid">
            ${pageCards
              .map((item, idx) => {
                const r = formatRarityKey(item.person.tier);
                const inTeam = item.inLineupSlot >= 0;
                const disabled = item.samePersonInLineup;
                return `<button type="button" class="pvp-pick-card ${r}${inTeam ? ' in-team' : ''}" data-act="pick-card" data-key="${esc(item.key)}" ${disabled ? 'disabled' : ''}>
                  <div class="pvp-pick-art">
                    <canvas width="84" height="44" data-pick-canvas="${idx}"></canvas>
                    <i class="pvp-form-grade ${r}">${r}</i>
                    <em class="pvp-form-cost">${item.unit.stats.cost}费</em>
                    ${inTeam ? `<span class="pvp-pick-in">${slotShortLabel(item.inLineupSlot)}</span>` : ''}
                  </div>
                  <div class="pvp-pick-meta">
                    <b>${esc(nameOf(item.person))}</b>
                    <span>${esc(item.unit.primarySkill.badge)} · 战${item.unit.stats.power}</span>
                    <span class="pvp-pick-tags">${ERA_BUCKET_LABELS[item.unit.eraBucket]} · ${esc(item.person.region)}</span>
                  </div>
                </button>`;
              })
              .join('')}
          </div>`
        : `<p class="social-empty-inline">没有符合条件的已收录档案</p>`
    }
    ${
      totalPages > 1
        ? `<div class="pvp-pager">
            <button type="button" class="social-mini-btn is-ghost" data-act="picker-page" data-page="${pickerPage - 1}" ${pickerPage <= 0 ? 'disabled' : ''}>上一页</button>
            <span class="social-hint">${pickerPage + 1} / ${totalPages}</span>
            <button type="button" class="social-mini-btn is-ghost" data-act="picker-page" data-page="${pickerPage + 1}" ${pickerPage >= totalPages - 1 ? 'disabled' : ''}>下一页</button>
          </div>`
        : ''
    }`;
  }

  function paintPickerPortraits(pageCards: PickerCardItem[]): void {
    pageCards.forEach((item, idx) => {
      const c = container.querySelector<HTMLCanvasElement>(`[data-pick-canvas="${idx}"]`);
      if (c) {
        try {
          portrait(c, item.person);
        } catch {}
      }
    });
  }

  function updatePickerResults(): void {
    const bodyEl = container.querySelector<HTMLElement>('#pvpPickerBody');
    if (!bodyEl) {
      render();
      return;
    }
    const allCards = getFilteredPickerCards();
    const pageSize = 12;
    const totalPages = Math.max(1, Math.ceil(allCards.length / pageSize));
    if (pickerPage >= totalPages) pickerPage = totalPages - 1;
    if (pickerPage < 0) pickerPage = 0;
    const pageCards = allCards.slice(pickerPage * pageSize, (pickerPage + 1) * pageSize);

    const countEl = container.querySelector<HTMLElement>('#pvpPickerCount');
    if (countEl) countEl.textContent = `共 ${allCards.length} 张`;
    bodyEl.innerHTML = renderPickerBodyHtml(pageCards, totalPages);
    paintPickerPortraits(pageCards);
  }

  function renderLineupTab(): string {
    const lineup = getActiveLineup();
    const units = lineup.map((c) => buildBattleUnit(c, 'A'));
    const budget = currentArenaBudget();
    const totalCost = units.reduce((s, u) => s + u.stats.cost, 0);
    const totalPower = units.reduce((s, u) => s + u.stats.power, 0);
    const budgetPct = Math.min(100, Math.round((totalCost / budget) * 100));
    const synMod = computeTeamSynergies(units);
    const focusedSyn = synMod.synergies.find((s) => s.id === focusedSynergyId) ?? null;
    const selectedUnit = units.find((u) => u.slot === selectedSlot) ?? null;

    const renderFormationSlot = (slot: number) => {
      const u = units.find((x) => x.slot === slot);
      const isSel = slot === selectedSlot;
      const posLabel = slot < 2 ? `${t('前排')} ${slot + 1}` : `${t('后排')} ${slot - 1}`;
      if (!u) {
        return `<button type="button" class="pvp-form-slot is-empty${isSel ? ' is-selected' : ''}" data-act="select-slot" data-slot="${slot}">
          <b>+</b>
          <span>${posLabel}</span>
        </button>`;
      }
      const r = formatRarityKey(u.person.tier);
      const isSynMatch = focusedSyn ? focusedSyn.memberSlots.includes(slot) : false;
      const isSynDim = !!focusedSyn && !isSynMatch;
      return `<button type="button" class="pvp-form-slot ${r}${isSel ? ' is-selected' : ''}${isSynMatch ? ' is-syn-match' : ''}${isSynDim ? ' is-syn-dim' : ''}" data-act="select-slot" data-slot="${slot}">
        <div class="pvp-form-art">
          <canvas width="84" height="44" data-form-canvas="${slot}"></canvas>
          <i class="pvp-form-grade ${r}">${r}</i>
          ${isSynMatch ? '<span class="pvp-form-syn-mark">✦羁绊</span>' : ''}
          <em class="pvp-form-cost">${u.stats.cost}费</em>
        </div>
        <div class="pvp-form-name">${esc(nameOf(u.person))}</div>
        <div class="pvp-form-sub">${esc(u.primarySkill.badge)} · 战${u.stats.power}</div>
      </button>`;
    };

    let unitSynergiesHtml = '';
    if (selectedUnit) {
      const ownedSyns = synMod.synergies.filter((s) => s.memberSlots.includes(selectedUnit.slot));
      const sameEraCount = units.filter((u) => u.eraBucket === selectedUnit.eraBucket).length;
      const sameRegionCount = units.filter((u) => u.person.region === selectedUnit.person.region).length;
      const eraLabel = ERA_BUCKET_LABELS[selectedUnit.eraBucket];
      const naturalChips: string[] = [
        `<span class="pvp-nat-tag${sameEraCount >= 2 ? ' is-lit' : ''}">⏳ ${eraLabel} ${sameEraCount}/2</span>`,
        `<span class="pvp-nat-tag${sameRegionCount >= 3 ? ' is-lit' : ''}">🌍 ${esc(selectedUnit.person.region)} ${sameRegionCount}/3</span>`,
      ];
      if (selectedUnit.isChild) naturalChips.push(`<span class="pvp-nat-tag is-lit">✨ 幼童 (童心气运)</span>`);
      if (selectedUnit.isElder) naturalChips.push(`<span class="pvp-nat-tag is-lit">✨ 百岁长者 (岁月沉淀)</span>`);
      if (selectedUnit.stats.fameAura >= 0.03) {
        naturalChips.push(
          `<span class="pvp-nat-tag${ownedSyns.some((s) => s.id === 'fame-aura') ? ' is-lit' : ''}">👑 名望 +${Math.round(selectedUnit.stats.fameAura * 100)}%</span>`,
        );
      }

      unitSynergiesHtml = `<div class="pvp-insp-syns">
        <div class="pvp-insp-syns-head">
          <span>该角色所属羁绊</span>
          <div class="pvp-nat-tags">${naturalChips.join('')}</div>
        </div>
        ${
          ownedSyns.length
            ? `<div class="pvp-insp-syn-list">
                ${ownedSyns
                  .map(
                    (s) => `<button type="button" class="pvp-insp-syn-row${focusedSyn?.id === s.id ? ' is-open' : ''}" data-act="toggle-synergy" data-syn-id="${esc(s.id)}">
                      <b>${synergyCatIcon(s.category)} ${esc(s.name)}</b>
                      <span>${esc(s.desc)}</span>
                    </button>`,
                  )
                  .join('')}
              </div>`
            : `<div class="pvp-syn-tip">暂未激活羁绊：凑齐 2 名「${eraLabel}」或 3 名「${esc(selectedUnit.person.region)}」即可激活</div>`
        }
      </div>`;
    }

    const inspectorHtml = selectedUnit
      ? `<div class="pvp-inspector">
          <div class="pvp-insp-head">
            <div>
              <b>${esc(nameOf(selectedUnit.person))}</b>
              <span class="social-hint">${ERA_BUCKET_LABELS[selectedUnit.eraBucket]} · ${esc(selectedUnit.person.region)} · ${selectedUnit.front ? '前排承伤位' : '后排输出位'}</span>
            </div>
            <div class="pvp-insp-btns">
              <button type="button" class="social-mini-btn is-ghost" data-act="inspect-card" data-slot="${selectedUnit.slot}">${t('查看档案')}</button>
              <button type="button" class="social-mini-btn is-danger" data-act="remove-slot" data-slot="${selectedUnit.slot}">${t('移出')}</button>
            </div>
          </div>
          <div class="pvp-insp-stats">
            <span>生命 <b>${selectedUnit.stats.maxHp}</b></span>
            <span>攻击 <b>${selectedUnit.stats.atk}</b></span>
            <span>防御 <b>${selectedUnit.stats.def}</b></span>
            <span>速度 <b>${selectedUnit.stats.spd}</b></span>
            <span>暴击 <b>${Math.round(selectedUnit.stats.crit * 100)}%</b></span>
            <span>闪避 <b>${Math.round(selectedUnit.stats.dodge * 100)}%</b></span>
          </div>
          <div class="pvp-insp-skill">
            <span class="pvp-skill-badge">${esc(selectedUnit.primarySkill.badge)} · ${esc(selectedUnit.primarySkill.name)}</span>
            <span>${esc(selectedUnit.primarySkill.summary)}（源自「${esc(selectedUnit.primarySkill.tagName)}」）</span>
          </div>
          ${
            selectedUnit.passiveTraits.length
              ? `<div class="pvp-insp-passives">
                  ${selectedUnit.passiveTraits
                    .map(
                      (pt) => `<div class="pvp-insp-passive">
                        <span class="pvp-passive-badge">副被动 · ${esc(pt.label)}</span>
                        <span>${esc(pt.desc)}（源自「${esc(pt.talentName)}」）</span>
                      </div>`,
                    )
                    .join('')}
                </div>`
              : ''
          }
          ${unitSynergiesHtml}
          ${
            selectedUnit.hasWishBurst
              ? `<div class="pvp-insp-trait">✨ 携带【未竟心愿】亡语：阵亡时触发全队心愿增益</div>`
              : ''
          }
          ${
            selectedUnit.hasEarlyTalent
              ? `<div class="pvp-insp-trait">⚡ 生不逢时：开局自带 45 能量抢先放大</div>`
              : ''
          }
        </div>`
      : `<div class="pvp-inspector is-empty">已选中 <b>${selectedSlot < 2 ? `前排 ${selectedSlot + 1}` : `后排 ${selectedSlot - 1}`}</b>，点击下方背包卡片即可上阵</div>`;

    const allCards = getFilteredPickerCards();
    const pageSize = 12;
    const totalPages = Math.max(1, Math.ceil(allCards.length / pageSize));
    if (pickerPage >= totalPages) pickerPage = totalPages - 1;
    const pageCards = allCards.slice(pickerPage * pageSize, (pickerPage + 1) * pageSize);

    return `<section class="social-card">
        <div class="showcase-tabs">
          <button type="button" class="${lineupKind === 'attack' ? 'active' : ''}" data-act="lineup-kind" data-kind="attack">${t('进攻阵容')} <b>${save.pvp.attackLineup.length}/5</b></button>
          <button type="button" class="${lineupKind === 'defense' ? 'active' : ''}" data-act="lineup-kind" data-kind="defense">${t('防守阵容')} <b>${save.pvp.defenseLineup.length}/5</b></button>
        </div>

        <div class="pvp-budget-box">
          <div class="pvp-budget-row">
            <span>${t('预算')} <b class="${totalCost > budget ? 'over' : ''}">${totalCost} / ${budget}</b></span>
            <span>总战力 <b>${totalPower}</b></span>
          </div>
          <div class="pvp-budget-track"><i class="${totalCost > budget ? 'over' : ''}" style="width:${budgetPct}%"></i></div>
        </div>

        <div class="pvp-formation">
          <div class="pvp-form-row is-front">${[0, 1].map(renderFormationSlot).join('')}</div>
          <div class="pvp-form-row is-back">${[2, 3, 4].map(renderFormationSlot).join('')}</div>
        </div>

        ${renderInteractiveSynergies(synMod.synergies, units, {
          activeId: focusedSynergyId,
          ownedUnitSlot: selectedUnit ? selectedUnit.slot : null,
          emptyHint: '暂无羁绊（试试凑齐 2 同时代 / 3 跨时代 / 3 同地域）',
          clickableMember: true,
        })}

        ${inspectorHtml}

        <div class="pvp-lineup-actions">
          <button type="button" class="social-mini-btn is-ghost" data-act="auto-lineup">${t('智能配队')}</button>
          <button type="button" class="social-mini-btn is-ghost" data-act="sync-lineup">${t('同步攻防')}</button>
          <button type="button" class="social-mini-btn is-primary" data-act="publish-defense">${isOnline() ? t('发布防守') : t('保存阵容')}</button>
        </div>
      </section>

      <section class="social-card">
        <div class="social-sec-head">
          <h3>选择上阵档案</h3>
          <span class="social-hint" id="pvpPickerCount">共 ${allCards.length} 张</span>
        </div>
        <div class="pvp-picker-tools">
          <input type="search" class="social-search-input pvp-picker-search" id="pvpPickerSearch" value="${esc(pickerSearch)}" placeholder="按姓名或职业筛选..." />
          <select class="pvp-picker-sort" id="pvpPickerSort" aria-label="排序">
            <option value="power"${pickerSort === 'power' ? ' selected' : ''}>按战力</option>
            <option value="ratio"${pickerSort === 'ratio' ? ' selected' : ''}>按性价比</option>
            <option value="score"${pickerSort === 'score' ? ' selected' : ''}>按原总分</option>
          </select>
        </div>
        <div class="pvp-tier-chips">
          ${[
            [-1, '全部'],
            [4, 'UR'],
            [3, 'SSR'],
            [2, 'SR'],
            [1, 'R'],
            [0, 'N'],
          ]
            .map(
              ([tierVal, label]) =>
                `<button type="button" class="pvp-chip${pickerTier === tierVal ? ' active' : ''}" data-act="picker-tier" data-tier="${tierVal}">${label}</button>`,
            )
            .join('')}
        </div>
        <div id="pvpPickerBody">${renderPickerBodyHtml(pageCards, totalPages)}</div>
      </section>`;
  }

  /* ===================== 渲染：排行榜 ===================== */

  function renderRankTab(): string {
    if (!isOnline()) {
      const myRating = getMyRating();
      return `<section class="social-card">
          <div class="social-sec-head">
            <h3>段位阶梯</h3>
            <span class="social-hint">当前积分 ${myRating}</span>
          </div>
          <div class="pvp-tier-ladder">
            ${[
              { name: '百亿传奇', min: 2000, color: '#c43e78' },
              { name: '星耀史诗', min: 1700, color: '#7c52c9' },
              { name: '铂金星图', min: 1450, color: '#3b8c9a' },
              { name: '黄金编年', min: 1250, color: '#c88c24' },
              { name: '白银纪行', min: 1100, color: '#7b8aa1' },
              { name: '青铜旅人', min: 0, color: '#a87043' },
            ]
              .map(
                (row) => `<div class="pvp-ladder-row${myRating >= row.min ? ' reached' : ''}">
                  <span class="pvp-tier-chip" style="--tier-c:${row.color}">${row.name}</span>
                  <span>${row.min}+ 分</span>
                </div>`,
              )
              .join('')}
          </div>
          <button type="button" class="social-primary-btn" data-act="open-login">登录在线账号参与全服榜单</button>
        </section>`;
    }

    const list: PvpLeaderboardEntryDTO[] = serverState?.leaderboard ?? [];
    const myUid = transport?.getMe()?.uid ?? 0;

    return `<section class="social-card">
      <div class="social-sec-head">
        <h3>全服异步天梯 Top 20</h3>
        <button type="button" class="social-rec-btn" data-act="refresh-state" ${loading ? 'disabled' : ''}>刷新</button>
      </div>
      ${
        list.length
          ? `<div class="social-list">
              ${list
                .map((entry) => {
                  const tier = ratingTierInfo(entry.rating);
                  const isMe = entry.uid === myUid;
                  return `<div class="social-item${isMe ? ' search-hit' : ''}">
                    <div class="pvp-rank-num${entry.rank <= 3 ? ` top-${entry.rank}` : ''}">${entry.rank}</div>
                    <div class="social-item-info">
                      <div class="social-item-name">
                        <b>${esc(entry.name)}${isMe ? ' (我)' : ''}</b>
                        <span class="pvp-tier-chip" style="--tier-c:${tier.color}">${tier.name}</span>
                      </div>
                      <div class="social-item-sub">${entry.rating} 分 · ${entry.wins}胜 ${entry.losses}负 · ${entry.lineupCount}人防守</div>
                    </div>
                    <div class="social-item-actions">
                      ${
                        !isMe && entry.lineupCount > 0
                          ? `<button type="button" class="social-mini-btn is-primary" data-act="challenge-uid" data-uid="${entry.uid}" data-name="${esc(entry.name)}">挑战</button>`
                          : ''
                      }
                    </div>
                  </div>`;
                })
                .join('')}
            </div>`
          : `<p class="social-empty-inline">暂无榜单记录，快去发布防守阵容并完成首场对决！</p>`
      }
    </section>`;
  }

  /* ===================== 渲染：攻防战报与确定性回放 ===================== */

  function renderHistoryTab(): string {
    const myUid = transport?.getMe()?.uid ?? 0;
    const serverLogs: PvpBattleLogDTO[] = isOnline() ? (serverState?.history ?? []) : [];

    // 统一映射为可回放视图条目
    interface LogViewItem {
      id: string;
      at: number;
      seed: number;
      direction: 'attack' | 'defense';
      outcome: 'win' | 'loss' | 'draw';
      oppUid: number;
      oppName: string;
      oppRating: number;
      myLineup: PvpSlotCard[];
      oppLineup: PvpSlotCard[];
      delta: number;
      ratingAfter: number;
      rounds: number;
      isFriendMatch: boolean;
    }

    const items: LogViewItem[] = serverLogs.length
      ? serverLogs.map((log) => {
          const isAtk = log.attackerUid === myUid;
          const outcome: 'win' | 'loss' | 'draw' = isAtk
            ? log.result
            : log.result === 'win'
              ? 'loss'
              : log.result === 'loss'
                ? 'win'
                : 'draw';
          return {
            id: log.id,
            at: log.at,
            seed: log.seed,
            direction: isAtk ? 'attack' : 'defense',
            outcome,
            oppUid: isAtk ? log.defenderUid : log.attackerUid,
            oppName: isAtk ? log.defenderName : log.attackerName,
            oppRating: isAtk ? log.defenderRatingAfter : log.attackerRatingAfter,
            myLineup: isAtk ? log.attackerLineup : log.defenderLineup,
            oppLineup: isAtk ? log.defenderLineup : log.attackerLineup,
            delta: isAtk ? log.attackerDelta : log.defenderDelta,
            ratingAfter: isAtk ? log.attackerRatingAfter : log.defenderRatingAfter,
            rounds: log.rounds,
            isFriendMatch: log.isFriendMatch,
          };
        })
      : save.pvp.history.map((h) => ({
          id: h.id,
          at: h.at,
          seed: h.seed,
          direction: h.direction ?? 'attack',
          outcome: h.result,
          oppUid: h.opponentUid,
          oppName: h.opponentName,
          oppRating: h.opponentRating,
          myLineup: h.myLineup,
          oppLineup: h.opponentLineup,
          delta: h.ratingDelta,
          ratingAfter: h.ratingAfter,
          rounds: h.rounds,
          isFriendMatch: h.isFriendMatch === true,
        }));

    return `<section class="social-card">
      <div class="social-sec-head">
        <h3>近期攻防战报</h3>
        <span class="social-hint">支持任意场次确定性回放</span>
      </div>
      ${
        items.length
          ? `<div class="social-list">
              ${items
                .map((it, idx) => {
                  const resLabel = it.outcome === 'win' ? '胜' : it.outcome === 'loss' ? '负' : '平';
                  const deltaStr = it.isFriendMatch
                    ? '切磋'
                    : it.delta > 0
                      ? `+${it.delta}`
                      : String(it.delta);
                  return `<div class="social-item pvp-hist-item">
                    <div class="pvp-hist-badge is-${it.outcome}">${resLabel}</div>
                    <div class="social-item-info">
                      <div class="social-item-name">
                        <b>${esc(it.oppName)}</b>
                        <span class="pvp-dir-pill">${it.direction === 'attack' ? '进攻' : '防守'}</span>
                      </div>
                      <div class="social-item-sub">${deltaStr} 分 · ${it.rounds} 回合 · ${formatAgo(it.at)}</div>
                    </div>
                    <div class="social-item-actions">
                      <button type="button" class="social-mini-btn is-ghost" data-act="replay-log" data-idx="${idx}">${t('重播')}</button>
                    </div>
                  </div>`;
                })
                .join('')}
            </div>`
          : `<p class="social-empty-inline">还没有对战记录，快去匹配对手打响第一战吧！</p>`
      }
    </section>`;
  }

  /* ===================== 主渲染与 Canvas 绘制 ===================== */

  function paintPortraits(): void {
    if (battle) {
      for (const u of [...battle.report.unitsA, ...battle.report.unitsB]) {
        const c = container.querySelector<HTMLCanvasElement>(`[data-pvp-canvas="${u.uid}"]`);
        if (c) {
          try {
            portrait(c, u.person);
          } catch {}
        }
      }
      if (battle.finished && battle.report.mvpUid) {
        const mvp = [...battle.report.unitsA, ...battle.report.unitsB].find(
          (u) => u.uid === battle!.report.mvpUid,
        );
        const mc = container.querySelector<HTMLCanvasElement>('[data-pvp-canvas="mvp"]');
        if (mvp && mc) {
          try {
            portrait(mc, mvp.person);
          } catch {}
        }
      }
      return;
    }

    if (tab === 'match') {
      for (const slotCard of save.pvp.attackLineup) {
        const c = container.querySelector<HTMLCanvasElement>(`[data-match-my="${slotCard.slot}"]`);
        if (c) {
          try {
            portrait(c, resolveSlotPerson(slotCard));
          } catch {}
        }
      }
      opponents.forEach((opp, idx) => {
        const previewCount = opp.isBot ? opp.lineup.length : Math.min(3, opp.lineup.length);
        for (let k = 0; k < previewCount; k++) {
          const c = container.querySelector<HTMLCanvasElement>(`[data-opp-canvas="${idx}:${k}"]`);
          if (c) {
            try {
              portrait(c, resolveSlotPerson(opp.lineup[k]!));
            } catch {}
          }
        }
      });
    } else if (tab === 'lineup') {
      const lineup = getActiveLineup();
      for (const slotCard of lineup) {
        const c = container.querySelector<HTMLCanvasElement>(`[data-form-canvas="${slotCard.slot}"]`);
        if (c) {
          try {
            portrait(c, resolveSlotPerson(slotCard));
          } catch {}
        }
      }
      const allCards = getFilteredPickerCards();
      const pageCards = allCards.slice(pickerPage * 12, (pickerPage + 1) * 12);
      paintPickerPortraits(pageCards);
    }
  }

  function render(): void {
    if (battle) {
      container.innerHTML = renderBattleView();
      paintPortraits();
      return;
    }

    const bodyHtml =
      tab === 'match'
        ? renderMatchTab()
        : tab === 'lineup'
          ? renderLineupTab()
          : tab === 'rank'
            ? renderRankTab()
            : renderHistoryTab();

    container.innerHTML = `
      <div class="social-head">
        <h2 id="arenaTitle">${t('异步对战')}</h2>
        <span class="pvp-mode-pill ${isOnline() ? 'on' : 'off'}">${isOnline() ? '在线异步' : '单机模式'}</span>
      </div>
      ${noticeMsg ? `<div class="social-notice${noticeErr ? ' error' : ''}">${esc(noticeMsg)}</div>` : ''}
      <div class="pvp-tabs" role="tablist">
        <button type="button" class="${tab === 'match' ? 'active' : ''}" data-act="switch-tab" data-tab="match">${t('对战')}</button>
        <button type="button" class="${tab === 'lineup' ? 'active' : ''}" data-act="switch-tab" data-tab="lineup">${t('编队')}</button>
        <button type="button" class="${tab === 'rank' ? 'active' : ''}" data-act="switch-tab" data-tab="rank">${t('榜单')}</button>
        <button type="button" class="${tab === 'history' ? 'active' : ''}" data-act="switch-tab" data-tab="history">${t('战报')}</button>
      </div>
      ${bodyHtml}
    `;
    paintPortraits();
  }

  /* ===================== 交互事件委托 ===================== */

  container.addEventListener('click', (ev) => {
    const btn = (ev.target as Element | null)?.closest<HTMLElement>('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;

    if (act === 'switch-tab') {
      const next = btn.dataset.tab as PvpTab | undefined;
      if (next && next !== tab) {
        sfx('tick');
        tab = next;
        focusedSynergyId = null;
        render();
      }
      return;
    }

    if (act === 'toggle-synergy') {
      const id = btn.dataset.synId ?? '';
      if (id) {
        sfx('tick');
        focusedSynergyId = focusedSynergyId === id ? null : id;
        render();
      }
      return;
    }

    if (act === 'toggle-battle-synergy' && battle) {
      const id = btn.dataset.synId ?? '';
      const side = btn.dataset.synSide === 'B' ? 'B' : 'A';
      if (id) {
        sfx('tick');
        if (battleSynergy && battleSynergy.side === side && battleSynergy.id === id) {
          battleSynergy = null;
        } else {
          battleSynergy = { side, id };
        }
        updateBattleSynergyUI();
      }
      return;
    }

    if (act === 'open-login') {
      sfx('nav');
      transport?.openLoginGate();
      return;
    }

    if (act === 'refresh-match') {
      sfx('tick');
      void refreshOpponents();
      return;
    }

    if (act === 'refresh-state') {
      sfx('tick');
      void refreshState(false);
      return;
    }

    if (act === 'go-lineup') {
      sfx('tick');
      tab = 'lineup';
      lineupKind = 'attack';
      selectedSlot = Number(btn.dataset.slot ?? 0);
      render();
      return;
    }

    if (act === 'fight-opp') {
      const idx = Number(btn.dataset.idx ?? -1);
      const opp = opponents[idx];
      if (opp) startBattle(opp);
      return;
    }

    if (act === 'challenge-uid') {
      const uid = Number(btn.dataset.uid ?? 0);
      const fallbackName = btn.dataset.name ?? undefined;
      if (uid > 0) void challengePlayer(uid, fallbackName);
      return;
    }

    if (act === 'lineup-kind') {
      const kind = btn.dataset.kind as LineupKind | undefined;
      if (kind && kind !== lineupKind) {
        sfx('tick');
        lineupKind = kind;
        render();
      }
      return;
    }

    if (act === 'select-slot') {
      sfx('tick');
      selectedSlot = Number(btn.dataset.slot ?? 0);
      render();
      return;
    }

    if (act === 'remove-slot') {
      const slot = Number(btn.dataset.slot ?? -1);
      const next = getActiveLineup().filter((c) => c.slot !== slot);
      setActiveLineup(lineupKind, next);
      persistPvpLocal();
      sfx('tick');
      render();
      return;
    }

    if (act === 'inspect-card') {
      const slot = Number(btn.dataset.slot ?? -1);
      const card = getActiveLineup().find((c) => c.slot === slot);
      if (card) {
        sfx('nav');
        onPreviewCard(resolveSlotPerson(card));
      }
      return;
    }

    if (act === 'select-tactic') {
      const tid = btn.dataset.tactic as BattleTacticId | undefined;
      if (tid) {
        selectedTacticId = tid;
        sfx('tick');
        render();
      }
      return;
    }

    if (act === 'auto-lineup') {
      if (!save.keys.length) {
        showNotice('请先开包收录卡片', true);
        return;
      }
      const budget = currentArenaBudget();
      const next = autoBuildLineup(save.keys, save.cardWishes, save.nameOverrides, budget);
      setActiveLineup(lineupKind, next);
      persistPvpLocal();
      sfx('flip');
      showNotice(`已智能配置 ${next.length} 人阵（费用 ${lineupTotalCost(next)} / ${budget}）`);
      render();
      return;
    }

    if (act === 'sync-lineup') {
      const cur = getActiveLineup(lineupKind).map((c) => ({ ...c }));
      const other: LineupKind = lineupKind === 'attack' ? 'defense' : 'attack';
      setActiveLineup(other, cur);
      persistPvpLocal();
      sfx('tick');
      showNotice(lineupKind === 'attack' ? '已将进攻阵容同步至防守阵容' : '已将防守阵容同步至进攻阵容');
      render();
      return;
    }

    if (act === 'publish-defense') {
      const def = save.pvp.defenseLineup.length ? save.pvp.defenseLineup : save.pvp.attackLineup;
      if (!def.length) {
        showNotice('阵容不能为空', true);
        return;
      }
      const budget = currentArenaBudget();
      const cost = lineupTotalCost(def);
      if (cost > budget) {
        showNotice(`防守阵容超出本周预算 (${cost} / ${budget})，请精简后再发布`, true);
        return;
      }
      save.pvp.defenseLineup = def.map((c) => ({ ...c }));
      persistPvpLocal();
      sfx('flip');
      if (isOnline() && transport) {
        void transport
          .savePvpDefense(save.pvp.defenseLineup, cost)
          .then((profile) => {
            if (serverState) serverState = { ...serverState, profile };
            showNotice(`防守阵容已发布到全服竞技场（费用 ${cost} / ${budget}）`);
          })
          .catch((err) => {
            showNotice(err instanceof Error ? err.message : '发布防守阵容失败', true);
          });
      } else {
        showNotice(`阵容已保存（费用 ${cost} / ${budget}）`);
      }
      return;
    }

    if (act === 'picker-tier') {
      sfx('tick');
      pickerTier = Number(btn.dataset.tier ?? -1);
      pickerPage = 0;
      container.querySelectorAll<HTMLButtonElement>('[data-act="picker-tier"]').forEach((el) => {
        el.classList.toggle('active', Number(el.dataset.tier ?? -1) === pickerTier);
      });
      updatePickerResults();
      return;
    }

    if (act === 'picker-page') {
      const page = Number(btn.dataset.page ?? 0);
      if (page >= 0) {
        sfx('tick');
        pickerPage = page;
        updatePickerResults();
      }
      return;
    }

    if (act === 'pick-card') {
      const key = btn.dataset.key;
      if (!key) return;
      const cur = getActiveLineup();
      const existing = cur.find((c) => c.key === key);
      if (existing) {
        // 已在阵中：点击移出
        setActiveLineup(
          lineupKind,
          cur.filter((c) => c.key !== key),
        );
        persistPvpLocal();
        sfx('tick');
        render();
        return;
      }
      const person = loadCollectedPerson(key);
      const nextWithoutSlot = cur.filter((c) => c.slot !== selectedSlot);
      // 防止同一历史/普通人物 ID 重复上阵
      if (nextWithoutSlot.some((c) => Number(c.key.split(':')[0]) === person.id)) {
        showNotice('同一人物不能重复上阵', true);
        return;
      }
      const nextCard: PvpSlotCard = {
        key,
        slot: selectedSlot,
        ...(save.cardWishes[key] ? { wishId: save.cardWishes[key] } : {}),
        ...(save.nameOverrides[key] ? { nameOverride: save.nameOverrides[key] } : {}),
      };
      const candidateLineup = [...nextWithoutSlot, nextCard];
      const budget = currentArenaBudget();
      const nextCost = lineupTotalCost(candidateLineup);
      if (nextCost > budget) {
        showNotice(`超出本周 ${budget} 预算帽（将达 ${nextCost} 费），可先替换高费卡`, true);
        return;
      }
      setActiveLineup(lineupKind, candidateLineup);
      persistPvpLocal();
      sfx('tick');
      // 自动跳到下一个空槽位，方便快速连续选 5 张卡
      const used = new Set(candidateLineup.map((c) => c.slot));
      const nextEmpty = [0, 1, 2, 3, 4].find((s) => !used.has(s));
      if (nextEmpty !== undefined) selectedSlot = nextEmpty;
      render();
      return;
    }

    if (act === 'replay-log') {
      const idx = Number(btn.dataset.idx ?? -1);
      const myUid = transport?.getMe()?.uid ?? 0;
      const serverLogs = isOnline() ? (serverState?.history ?? []) : [];
      if (serverLogs.length && serverLogs[idx]) {
        const log = serverLogs[idx]!;
        const isAtk = log.attackerUid === myUid;
        const myLineup = isAtk ? log.attackerLineup : log.defenderLineup;
        const oppLineup = isAtk ? log.defenderLineup : log.attackerLineup;
        const opp: AsyncOpponent = {
          uid: isAtk ? log.defenderUid : log.attackerUid,
          name: isAtk ? log.defenderName : log.attackerName,
          rating: isAtk ? log.defenderRatingAfter : log.attackerRatingAfter,
          lv: 1,
          wins: 0,
          losses: 0,
          lineup: oppLineup,
          totalCost: lineupTotalCost(oppLineup),
          isBot: (isAtk ? log.defenderUid : log.attackerUid) === 0,
        };
        // 若是防守战报，原种子是以攻击方为 A 模拟的，为保持严格 100% 确定性一致，按原 A/B 身份重演
        if (isAtk) {
          startBattle(opp, {
            seed: log.seed,
            myLineup,
            isReplay: true,
            isFriendMatch: log.isFriendMatch,
            myName: log.attackerName,
            myRatingBefore: log.attackerRatingAfter - log.attackerDelta,
            presetDelta: log.attackerDelta,
            presetRatingAfter: log.attackerRatingAfter,
            tacticId: log.tacticId,
            weekRuleId: log.weekRuleId,
          });
        } else {
          startBattle(
            {
              ...opp,
              name: `${log.defenderName} (我方防守)`,
              lineup: log.defenderLineup,
              rating: log.defenderRatingAfter,
            },
            {
              seed: log.seed,
              myLineup: log.attackerLineup,
              isReplay: true,
              isFriendMatch: log.isFriendMatch,
              myName: `${log.attackerName} (来袭)`,
              myRatingBefore: log.attackerRatingAfter - log.attackerDelta,
              presetDelta: log.attackerDelta,
              presetRatingAfter: log.attackerRatingAfter,
              tacticId: log.tacticId,
              weekRuleId: log.weekRuleId,
            },
          );
        }
        return;
      }
      const localRec = save.pvp.history[idx];
      if (localRec) {
        startBattle(
          {
            uid: localRec.opponentUid,
            name: localRec.opponentName,
            rating: localRec.opponentRating,
            lv: 1,
            wins: 0,
            losses: 0,
            lineup: localRec.opponentLineup,
            totalCost: lineupTotalCost(localRec.opponentLineup),
            isBot: localRec.opponentUid === 0,
          },
          {
            seed: localRec.seed,
            myLineup: localRec.myLineup,
            isReplay: true,
            isFriendMatch: localRec.isFriendMatch,
            myRatingBefore: localRec.ratingAfter - localRec.ratingDelta,
            presetDelta: localRec.ratingDelta,
            presetRatingAfter: localRec.ratingAfter,
            tacticId: localRec.tacticId,
            weekRuleId: localRec.weekRuleId,
          },
        );
      }
      return;
    }

    if (act === 'battle-speed' && battle) {
      const sp = Number(btn.dataset.speed ?? 1);
      if (sp === 1 || sp === 2 || sp === 4) {
        battle.speed = sp;
        sfx('tick');
        container.querySelectorAll<HTMLButtonElement>('[data-act="battle-speed"]').forEach((el) => {
          el.classList.toggle('active', Number(el.dataset.speed) === sp);
        });
      }
      return;
    }

    if (act === 'battle-skip' && battle) {
      sfx('tick');
      skipBattle();
      return;
    }

    if (act === 'battle-replay' && battle) {
      const b = battle;
      startBattle(b.opponent, {
        seed: b.report.seed,
        myLineup: b.report.unitsA.map((u) => ({ ...u.card })),
        isReplay: true,
        isFriendMatch: b.isFriendMatch,
        myName: b.myName,
        myRatingBefore: b.myRatingBefore,
        presetDelta: b.ratingDelta,
        presetRatingAfter: b.ratingAfter,
        tacticId: b.report.tacticId,
        weekRuleId: b.report.weekRule.id,
      });
      return;
    }

    if (act === 'battle-rematch' && battle) {
      const opp = battle.opponent;
      const isFriend = battle.isFriendMatch;
      startBattle(opp, { isFriendMatch: isFriend });
      return;
    }

    if (act === 'battle-exit') {
      stopBattleTimer();
      const shouldRefresh = !!battle && !battle.isReplay;
      battle = null;
      sfx('nav');
      render();
      if (shouldRefresh) {
        void refreshState(true);
      }
    }
  });

  container.addEventListener('compositionstart', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target?.id === 'pvpPickerSearch') {
      isPickerComposing = true;
    }
  });

  container.addEventListener('compositionend', (ev) => {
    const target = ev.target as HTMLInputElement | null;
    if (target?.id === 'pvpPickerSearch') {
      isPickerComposing = false;
      pickerSearch = target.value;
      pickerPage = 0;
      updatePickerResults();
    }
  });

  container.addEventListener('input', (ev) => {
    const target = ev.target as HTMLInputElement | null;
    if (target?.id === 'pvpPickerSearch') {
      if (isPickerComposing || (ev as InputEvent).isComposing) return;
      pickerSearch = target.value;
      pickerPage = 0;
      updatePickerResults();
    }
  });

  container.addEventListener('change', (ev) => {
    const target = ev.target as HTMLSelectElement | null;
    if (target?.id === 'pvpPickerSort') {
      pickerSort = target.value as PickerSort;
      pickerPage = 0;
      updatePickerResults();
    }
  });

  async function challengePlayer(uid: number, fallbackName?: string): Promise<void> {
    ensureDefaultLineups();
    if (!save.pvp.attackLineup.length) {
      showNotice('请先收录卡片并配置进攻阵容', true);
      tab = 'lineup';
      render();
      return;
    }
    if (!isOnline() || !transport) {
      showNotice('在线登录后才能向好友或榜单玩家发起切磋', true);
      return;
    }
    try {
      const oppDto = await transport.getPvpOpponent(uid);
      if (!oppDto || !oppDto.lineup.length) {
        showNotice(`${fallbackName ?? `UID ${uid}`} 尚未拥有可出战的档案`, true);
        return;
      }
      const opp: AsyncOpponent = {
        uid: oppDto.uid,
        name: oppDto.name,
        rating: oppDto.rating,
        lv: oppDto.lv,
        wins: oppDto.wins,
        losses: oppDto.losses,
        lineup: oppDto.lineup,
        totalCost: oppDto.totalCost || lineupTotalCost(oppDto.lineup),
        isBot: false,
      };
      // 从社交页发起切磋为好友友谊赛（不扣分），从榜单挑战为排位赛
      startBattle(opp, { isFriendMatch: tab !== 'rank' });
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '拉取对手防守阵容失败', true);
    }
  }

  return {
    attachTransport(nextTransport) {
      transport = nextTransport;
    },
    onAuthStateChanged() {
      stopBattleTimer();
      battle = null;
      serverState = null;
      opponents = [];
      if (isVisible()) {
        void refreshState(true);
      }
    },
    onSaveReloaded() {
      ensureDefaultLineups();
      if (isVisible()) render();
    },
    open() {
      stopBattleTimer();
      battle = null;
      ensureDefaultLineups();
      render();
      void refreshState(!opponents.length);
    },
    reopen() {
      ensureDefaultLineups();
      render();
    },
    challengePlayer,
    isActive: isVisible,
    renderIfVisible() {
      if (isVisible()) render();
    },
  };
}
