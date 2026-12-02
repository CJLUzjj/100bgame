import type { PersonSnapshot, PvpSlotCard } from '../types';
import {
  autoBuildLineup,
  cardCost,
  getWeeklyRuleById,
  lineupTotalCost,
  MAX_LINEUP_SLOTS,
  resolveSlotPerson,
  simulateBattle,
  type BattleReport,
  type BattleTacticId,
  type BattleUnitSnapshot,
  type SideModifier,
  type UnitBattleMod,
  type WeeklyRuleId,
} from './battle';
import {
  ABILITIES,
  GIFT_BLOCKS,
  giftSlotAt,
  HISTORICAL_ROWS,
  identityOf,
  personKey,
  snapshot,
} from './generator';
import { giftId } from './packs';
import { clamp, randomFor, TOTAL } from './rng';

export type TowerNodeType = 'battle' | 'elite' | 'camp' | 'event' | 'shop' | 'boss';

export type TowerPhase = 'map' | 'reward' | 'camp' | 'event' | 'shop' | 'gameover';

export interface TowerRosterUnit {
  card: PvpSlotCard;
  hpRatio: number; // 0 = fallen, 0.01..1 = alive
  fatigue: number; // SSR/UR gain +1 per battle played; resting 1 floor resets to 0; N/R never gain fatigue
  isTemp?: boolean;
  promoted?: boolean;
}

export interface TowerNode {
  id: string;
  floor: number;
  type: TowerNodeType;
  title: string;
  subtitle: string;
  weekRuleId?: WeeklyRuleId;
  enemyLineup?: PvpSlotCard[];
  enemyScale?: number;
}

export interface TowerRelicDef {
  id: string;
  name: string;
  badge: string;
  desc: string;
  cost: number;
}

export interface TowerRewardChoice {
  id: string;
  kind: 'relic' | 'draft' | 'heal' | 'budget';
  title: string;
  subtitle: string;
  relicId?: string;
  draftCard?: PvpSlotCard;
  amount?: number;
}

export interface TowerShopItem {
  id: string;
  kind: 'relic' | 'heal_all' | 'revive_one' | 'draft' | 'budget';
  title: string;
  subtitle: string;
  cost: number;
  sold?: boolean;
  relicId?: string;
  draftCard?: PvpSlotCard;
  amount?: number;
}

export interface TowerEventChoice {
  id: string;
  label: string;
  desc: string;
}

export interface TowerEventDef {
  id: string;
  title: string;
  body: string;
  choices: TowerEventChoice[];
}

export interface TowerRunState {
  runSeed: number;
  floor: number;
  maxClearedFloor: number;
  coins: number;
  budget: number;
  roster: TowerRosterUnit[];
  activeSlots: string[]; // up to 5 card.keys in slot order 0..4
  relicIds: string[];
  pendingPhase: TowerPhase;
  nodeChoices: TowerNode[];
  activeNodeId: string | null;
  rewardChoices?: TowerRewardChoice[];
  activeEventId?: string;
  shopItems?: TowerShopItem[];
  lastReportSummary?: {
    floor: number;
    nodeTitle: string;
    winner: 'A' | 'B' | 'draw';
    rounds: number;
    coinsGained: number;
  };
  log: string[];
}

export interface TowerSaveState {
  bestFloor: number;
  totalRuns: number;
  totalWins: number;
  bossesDefeated: number;
  activeRun: TowerRunState | null;
}

export const TOWER_START_BUDGET = 380;
export const TOWER_MAX_ROSTER = 10;
export const TOWER_FATIGUE_THRESHOLD = 3;

export const TOWER_RELICS: TowerRelicDef[] = [
  {
    id: 'mortal_spark',
    name: '凡人之火',
    badge: 'N/R',
    desc: '每有1名N/R出战，全队攻击+10%；N/R单位获得18%最大生命护盾',
    cost: 75,
  },
  {
    id: 'enlightenment',
    name: '启蒙火种',
    badge: '现代',
    desc: '近现代与现代单位速度+15%，开局能量+25',
    cost: 80,
  },
  {
    id: 'ancient_echo',
    name: '太古回响',
    badge: '古风',
    desc: '远古与上古单位生命+20%，攻击+18%',
    cost: 80,
  },
  {
    id: 'first_aid_kit',
    name: '战地急救箱',
    badge: '医护',
    desc: '队伍中存在医护(care)单位时，战后全队额外恢复12%生命，医护开局能量+20',
    cost: 85,
  },
  {
    id: 'last_stand',
    name: '破釜沉舟',
    badge: '坚韧',
    desc: '坚韧(grit)单位生命+22%，开局获得20%护盾',
    cost: 80,
  },
  {
    id: 'prodigy_anthem',
    name: '神童赞歌',
    badge: '早慧',
    desc: '早慧或少年单位速度+35%，开局能量+40',
    cost: 90,
  },
  {
    id: 'elder_wisdom',
    name: '百年沧桑',
    badge: '长者',
    desc: '长者单位暴击率+18%，攻击+18%',
    cost: 85,
  },
  {
    id: 'budget_charter',
    name: '远征宪章',
    badge: '预算',
    desc: '立即提升出战费用上限 +120',
    cost: 70,
  },
  {
    id: 'merchant_ledger',
    name: '行商账本',
    badge: '金币',
    desc: '战后获得时空币+35%，黑市商品8折',
    cost: 75,
  },
  {
    id: 'martial_banner',
    name: '武道战旗',
    badge: '战法',
    desc: '武勇(martial)与谋略(strategy)单位攻击+18%，暴击+10%',
    cost: 90,
  },
  {
    id: 'artisan_forge',
    name: '匠心熔炉',
    badge: '造物',
    desc: '工匠(craft)、科技(tech)、艺术(arts)单位防御+22%，攻击+14%',
    cost: 85,
  },
  {
    id: 'chrono_battery',
    name: '时空蓄电池',
    badge: '充能',
    desc: '全队开局能量+20，闪避+6%',
    cost: 95,
  },
];

export const TOWER_EVENTS: TowerEventDef[] = [
  {
    id: 'wandering_scholar',
    title: '落魄的游方学者',
    body: '你在时间裂隙旁遇到一位记录失落文明的学者，他愿以古卷交换微薄盘缠。',
    choices: [
      { id: 'fund', label: '资助 45 时空币', desc: '随机获得 1 件遗物' },
      { id: 'rest', label: '共饮清茶歇息', desc: '全队恢复 25% 生命并消除所有疲惫' },
    ],
  },
  {
    id: 'time_forge',
    title: '时间熔炉的余烬',
    body: '一座仍在燃烧的青铜熔炉悬浮在半空，能重塑小队的编制或潜能。',
    choices: [
      { id: 'expand', label: '锻造远征徽记', desc: '费用预算上限永久 +60' },
      { id: 'draft', label: '从余烬中召唤旅人', desc: '随机征召 1 名高阶临时旅人入队' },
    ],
  },
  {
    id: 'plague_doctor',
    title: '白袍医者的提灯',
    body: '提灯医者提出为你的小队进行一次彻底的战地手术。',
    choices: [
      { id: 'heal', label: '接受全面治疗', desc: '全队恢复 45% 生命，复活 1 名阵亡队友(35%HP)' },
      { id: 'gamble', label: '换取禁药与金币', desc: '全队当前生命 -15%，获得 90 时空币' },
    ],
  },
  {
    id: 'crossroads_market',
    title: '跨时代行商车队',
    body: '驼铃与引擎声同时响起，行商愿意高价收购你的旧物资。',
    choices: [
      { id: 'coins', label: '变卖冗余补给', desc: '获得 75 时空币' },
      { id: 'fresh', label: '换取能量饮剂', desc: '全队消除疲惫并恢复 20% 生命' },
    ],
  },
];

const BOSS_THEMES: {
  title: string;
  subtitle: string;
  weekRuleId: WeeklyRuleId;
  tiers: number[];
  famousCount: number;
}[] = [
  {
    title: '古代方阵守卫',
    subtitle: '第10层守关 · 铜墙铁壁',
    weekRuleId: 'ancients',
    tiers: [2, 2, 1, 1, 1],
    famousCount: 2,
  },
  {
    title: '黄金航路舰队',
    subtitle: '第20层守关 · 暴击掠夺',
    weekRuleId: 'high_stakes',
    tiers: [3, 2, 2, 1, 1],
    famousCount: 2,
  },
  {
    title: '工业革命铁幕',
    subtitle: '第30层守关 · 现代疾攻',
    weekRuleId: 'modern_rush',
    tiers: [3, 3, 2, 2, 1],
    famousCount: 3,
  },
  {
    title: '百亿星海议会',
    subtitle: '终极试炼 · 群星压阵',
    weekRuleId: 'pierce_veil',
    tiers: [4, 3, 2, 2, 1],
    famousCount: 3,
  },
];

export function freshTowerState(): TowerSaveState {
  return {
    bestFloor: 0,
    totalRuns: 0,
    totalWins: 0,
    bossesDefeated: 0,
    activeRun: null,
  };
}

export function getRelicById(id: string): TowerRelicDef | undefined {
  return TOWER_RELICS.find((r) => r.id === id);
}

export function getEventById(id: string): TowerEventDef | undefined {
  return TOWER_EVENTS.find((e) => e.id === id);
}

function generateDeterministicCard(
  tier: number,
  wantFamous: boolean,
  rng: () => number,
  slot = 0,
): PvpSlotCard {
  if (wantFamous && HISTORICAL_ROWS.length) {
    for (let i = 0; i < 40; i++) {
      const row = HISTORICAL_ROWS[Math.floor(rng() * HISTORICAL_ROWS.length)]!;
      const id = identityOf(row[0]);
      const age = Math.floor(id.maxAge * (0.42 + rng() * 0.42));
      const p = snapshot(id, age);
      if (p.tier >= Math.max(1, tier - 1) && p.tier <= Math.min(4, tier + 1)) {
        return { key: personKey(p), slot };
      }
    }
  }
  const clampedTier = clamp(tier, 0, 4);
  const block = GIFT_BLOCKS.find(([t]) => t === clampedTier);
  for (let i = 0; i < 40; i++) {
    const rawId = block ? giftId(giftSlotAt(clampedTier, rng())) : 1 + Math.floor(rng() * TOTAL);
    const id = identityOf(rawId);
    if (id.historical) continue;
    const age = Math.floor(id.maxAge * (0.3 + rng() * 0.6));
    const p = snapshot(id, age);
    if (p.tier === clampedTier || i > 28) {
      return { key: personKey(p), slot };
    }
  }
  const fallback = snapshot(identityOf(1 + Math.floor(rng() * 10000)), 25);
  return { key: personKey(fallback), slot };
}

export function generateEnemyLineup(
  seed: number,
  floor: number,
  type: 'battle' | 'elite' | 'boss',
): PvpSlotCard[] {
  const rng = randomFor(seed ^ (floor * 0x9e3779b1), 0x4a2b1c9d);
  let tiers: number[];
  let famousCount = 0;

  if (type === 'boss') {
    const idx = Math.min(BOSS_THEMES.length - 1, Math.max(0, Math.floor(floor / 10) - 1));
    const theme = BOSS_THEMES[idx]!;
    tiers = theme.tiers;
    famousCount = theme.famousCount;
  } else if (type === 'elite') {
    const base = Math.min(3, Math.floor((floor - 1) / 8) + 1);
    tiers = [base + 1, base, base, Math.max(0, base - 1), Math.max(0, base - 1)];
    famousCount = floor >= 10 ? 2 : 1;
  } else {
    const base = Math.min(3, Math.floor((floor - 1) / 10));
    tiers = [
      Math.min(4, base + (floor >= 4 ? 1 : 0)),
      base,
      base,
      Math.max(0, base - 1),
      0,
    ];
    famousCount = floor >= 15 ? 1 : 0;
  }

  const used = new Set<string>();
  const lineup: PvpSlotCard[] = [];
  for (let slot = 0; slot < MAX_LINEUP_SLOTS; slot++) {
    const wantFamous = slot < famousCount;
    let card = generateDeterministicCard(tiers[slot] ?? 0, wantFamous, rng, slot);
    let tries = 0;
    while (used.has(card.key) && tries < 10) {
      card = generateDeterministicCard(tiers[slot] ?? 0, false, rng, slot);
      tries++;
    }
    used.add(card.key);
    lineup.push({ ...card, slot });
  }
  return lineup;
}

export function generateFloorNodes(run: TowerRunState): TowerNode[] {
  const floor = run.floor;
  const rng = randomFor(run.runSeed ^ (floor * 0x7f4a7c15), 0x31415926);

  if (floor % 10 === 0) {
    const idx = Math.min(BOSS_THEMES.length - 1, Math.max(0, Math.floor(floor / 10) - 1));
    const theme = BOSS_THEMES[idx]!;
    return [
      {
        id: `f${floor}_boss`,
        floor,
        type: 'boss',
        title: theme.title,
        subtitle: theme.subtitle,
        weekRuleId: theme.weekRuleId,
        enemyLineup: generateEnemyLineup(run.runSeed + 101, floor, 'boss'),
        enemyScale: 1 + floor * 0.055,
      },
    ];
  }

  const nodes: TowerNode[] = [];
  // Always at least 1 standard battle
  nodes.push({
    id: `f${floor}_battle_a`,
    floor,
    type: 'battle',
    title: floor <= 3 ? '时空巡逻队' : '纪元遭遇战',
    subtitle: `第 ${floor} 层常规战 · 掉落时空币与奖励`,
    enemyLineup: generateEnemyLineup(run.runSeed + 11, floor, 'battle'),
    enemyScale: 0.78 + floor * 0.05,
  });

  if (floor === 1) {
    nodes.push({
      id: `f${floor}_battle_b`,
      floor,
      type: 'battle',
      title: '边境旅人团',
      subtitle: '第 1 层常规战 · 轻装试炼',
      enemyLineup: generateEnemyLineup(run.runSeed + 29, floor, 'battle'),
      enemyScale: 0.75 + floor * 0.05,
    });
    return nodes;
  }

  const hasHurtOrDead = run.roster.some((u) => u.hpRatio < 0.75 || u.fatigue >= 2);
  const rules: WeeklyRuleId[] = ['frugal', 'ancients', 'modern_rush', 'pierce_veil', 'high_stakes'];

  // Second branch: elite or event or camp
  if (floor % 4 === 0 || (hasHurtOrDead && rng() < 0.55)) {
    nodes.push({
      id: `f${floor}_camp`,
      floor,
      type: 'camp',
      title: '时空篝火营地',
      subtitle: '休整回复生命 / 复活队友 / 消除疲惫',
    });
  } else if (floor >= 3 && rng() < 0.52) {
    const rule = rules[Math.floor(rng() * rules.length)]!;
    const ruleMeta = getWeeklyRuleById(rule);
    nodes.push({
      id: `f${floor}_elite`,
      floor,
      type: 'elite',
      title: `精英试炼 · ${ruleMeta.name}`,
      subtitle: `词缀：${ruleMeta.desc} · 必掉遗物`,
      weekRuleId: rule,
      enemyLineup: generateEnemyLineup(run.runSeed + 53, floor, 'elite'),
      enemyScale: 0.92 + floor * 0.055,
    });
  } else {
    nodes.push({
      id: `f${floor}_event`,
      floor,
      type: 'event',
      title: '时空奇遇',
      subtitle: '未知的抉择与跨时代际遇',
    });
  }

  // Third branch: shop or event or second battle
  if (run.coins >= 60 && floor % 3 === 2) {
    nodes.push({
      id: `f${floor}_shop`,
      floor,
      type: 'shop',
      title: '黑市行商',
      subtitle: '消费时空币购买遗物、补给或征召旅人',
    });
  } else if (nodes.every((n) => n.type !== 'event') && rng() < 0.5) {
    nodes.push({
      id: `f${floor}_event`,
      floor,
      type: 'event',
      title: '历史回响',
      subtitle: '在时间裂缝中做出抉择',
    });
  } else {
    nodes.push({
      id: `f${floor}_battle_c`,
      floor,
      type: 'battle',
      title: '异世防线',
      subtitle: `第 ${floor} 层常规战 · 稳步积累`,
      enemyLineup: generateEnemyLineup(run.runSeed + 79, floor, 'battle'),
      enemyScale: 0.8 + floor * 0.05,
    });
  }

  return nodes;
}

export function startTowerRun(
  ownedKeys: string[],
  cardWishes: Record<string, number> = {},
  nameOverrides: Record<string, string> = {},
  seed = Date.now(),
  selectedKeys?: string[],
): TowerRunState {
  const rng = randomFor(seed, 0x20261202);
  const roster: TowerRosterUnit[] = [];
  const seen = new Set<string>();

  if (selectedKeys && selectedKeys.length > 0) {
    for (const k of selectedKeys.slice(0, 8)) {
      if (seen.has(k)) continue;
      seen.add(k);
      roster.push({
        card: {
          key: k,
          slot: roster.length,
          ...(cardWishes[k] ? { wishId: cardWishes[k] } : {}),
          ...(nameOverrides[k] ? { nameOverride: nameOverrides[k] } : {}),
        },
        hpRatio: 1,
        fatigue: 0,
      });
    }
  } else {
    const auto = autoBuildLineup(ownedKeys, cardWishes, nameOverrides, TOWER_START_BUDGET);
    for (const c of auto) {
      seen.add(c.key);
      roster.push({ card: { ...c }, hpRatio: 1, fatigue: 0 });
    }

    // Add up to 8 owned cards as bench reserves
    for (const k of ownedKeys) {
      if (roster.length >= 8) break;
      if (seen.has(k)) continue;
      seen.add(k);
      roster.push({
        card: {
          key: k,
          slot: roster.length,
          ...(cardWishes[k] ? { wishId: cardWishes[k] } : {}),
          ...(nameOverrides[k] ? { nameOverride: nameOverrides[k] } : {}),
        },
        hpRatio: 1,
        fatigue: 0,
      });
    }
  }

  // Guarantee at least 6 units using deterministic时空旅人 if collection is small
  while (roster.length < 6) {
    const tier = roster.length < 2 ? 1 : 0;
    const card = generateDeterministicCard(tier, false, rng, roster.length);
    if (seen.has(card.key)) continue;
    seen.add(card.key);
    roster.push({ card, hpRatio: 1, fatigue: 0, isTemp: true });
  }

  // Ensure activeSlots has up to 5 units within budget
  const activeSlots: string[] = [];
  let costUsed = 0;
  for (const u of roster) {
    if (activeSlots.length >= MAX_LINEUP_SLOTS) break;
    const p = resolveSlotPerson(u.card);
    const c = cardCost(p);
    if (costUsed + c <= TOWER_START_BUDGET || activeSlots.length === 0) {
      activeSlots.push(u.card.key);
      costUsed += c;
    }
  }

  // Give 1 starter relic
  const starterRelic = TOWER_RELICS[Math.floor(rng() * TOWER_RELICS.length)]!;

  const run: TowerRunState = {
    runSeed: Math.abs(seed) || 1,
    floor: 1,
    maxClearedFloor: 0,
    coins: 90,
    budget: TOWER_START_BUDGET,
    roster,
    activeSlots,
    relicIds: [starterRelic.id],
    pendingPhase: 'map',
    nodeChoices: [],
    activeNodeId: null,
    log: [`踏入时空之塔！获得初始遗物【${starterRelic.name}】`],
  };
  run.nodeChoices = generateFloorNodes(run);
  return run;
}

export function getActiveLineup(run: TowerRunState): PvpSlotCard[] {
  const map = new Map(run.roster.map((u) => [u.card.key, u]));
  const lineup: PvpSlotCard[] = [];
  for (let i = 0; i < run.activeSlots.length && lineup.length < MAX_LINEUP_SLOTS; i++) {
    const key = run.activeSlots[i]!;
    const u = map.get(key);
    if (!u || u.hpRatio <= 0) continue;
    lineup.push({ ...u.card, slot: i });
  }
  return lineup;
}

export function getActiveLineupCost(run: TowerRunState): number {
  return lineupTotalCost(getActiveLineup(run));
}

function buildPlayerSideMod(run: TowerRunState, activeLineup: PvpSlotCard[]): SideModifier {
  const relics = new Set(run.relicIds);
  const rosterMap = new Map(run.roster.map((u) => [u.card.key, u]));
  const initialHpRatioByKey: Record<string, number> = {};
  for (const c of activeLineup) {
    const u = rosterMap.get(c.key);
    if (u) initialHpRatioByKey[c.key] = u.hpRatio;
  }

  // Pre-count N/R units & care units
  let mortalCount = 0;
  let hasCare = false;
  for (const c of activeLineup) {
    const p = resolveSlotPerson(c);
    if (p.tier <= 1) mortalCount++;
    const hasCareAbility = p.tags.some((t) => {
      const name = ABILITIES[t.i]?.name;
      return name ? /照护|护理|草药|愈合/.test(name) : false;
    });
    if (hasCareAbility) hasCare = true;
  }

  return {
    initialHpRatioByKey,
    unitMod(unit: BattleUnitSnapshot): UnitBattleMod {
      const mod: UnitBattleMod = {};
      const rUnit = rosterMap.get(unit.card.key);

      // Fatigue penalty for SSR/UR when >= threshold
      if (rUnit && rUnit.fatigue >= TOWER_FATIGUE_THRESHOLD && unit.person.tier >= 3) {
        mod.hpMultAdd = (mod.hpMultAdd ?? 0) - 0.25;
        mod.atkMultAdd = (mod.atkMultAdd ?? 0) - 0.25;
        mod.spdMultAdd = (mod.spdMultAdd ?? 0) - 0.15;
      }

      if (relics.has('mortal_spark')) {
        mod.atkMultAdd = (mod.atkMultAdd ?? 0) + mortalCount * 0.1;
        if (unit.person.tier <= 1) {
          mod.initShieldPct = (mod.initShieldPct ?? 0) + 0.18;
        }
      }
      if (
        relics.has('enlightenment') &&
        (unit.eraBucket === 'earlymodern' || unit.eraBucket === 'modern')
      ) {
        mod.spdMultAdd = (mod.spdMultAdd ?? 0) + 0.15;
        mod.startEnergyAdd = (mod.startEnergyAdd ?? 0) + 25;
      }
      if (
        relics.has('ancient_echo') &&
        (unit.eraBucket === 'ancient' || unit.eraBucket === 'antiquity')
      ) {
        mod.hpMultAdd = (mod.hpMultAdd ?? 0) + 0.2;
        mod.atkMultAdd = (mod.atkMultAdd ?? 0) + 0.18;
      }
      if (relics.has('first_aid_kit') && (hasCare || unit.primarySkill.family === 'care')) {
        if (unit.primarySkill.family === 'care') {
          mod.startEnergyAdd = (mod.startEnergyAdd ?? 0) + 20;
        }
      }
      if (relics.has('last_stand') && unit.primarySkill.family === 'grit') {
        mod.hpMultAdd = (mod.hpMultAdd ?? 0) + 0.22;
        mod.initShieldPct = (mod.initShieldPct ?? 0) + 0.2;
      }
      if (relics.has('prodigy_anthem') && (unit.hasEarlyTalent || unit.isChild)) {
        mod.spdMultAdd = (mod.spdMultAdd ?? 0) + 0.35;
        mod.startEnergyAdd = (mod.startEnergyAdd ?? 0) + 40;
      }
      if (relics.has('elder_wisdom') && unit.isElder) {
        mod.critAdd = (mod.critAdd ?? 0) + 0.18;
        mod.atkMultAdd = (mod.atkMultAdd ?? 0) + 0.18;
      }
      if (
        relics.has('martial_banner') &&
        (unit.primarySkill.family === 'martial' || unit.primarySkill.family === 'strategy')
      ) {
        mod.atkMultAdd = (mod.atkMultAdd ?? 0) + 0.18;
        mod.critAdd = (mod.critAdd ?? 0) + 0.1;
      }
      if (
        relics.has('artisan_forge') &&
        (unit.primarySkill.family === 'craft' ||
          unit.primarySkill.family === 'tech' ||
          unit.primarySkill.family === 'arts')
      ) {
        mod.defMultAdd = (mod.defMultAdd ?? 0) + 0.22;
        mod.atkMultAdd = (mod.atkMultAdd ?? 0) + 0.14;
      }
      if (relics.has('chrono_battery')) {
        mod.startEnergyAdd = (mod.startEnergyAdd ?? 0) + 20;
        mod.dodgeAdd = (mod.dodgeAdd ?? 0) + 0.06;
      }

      return mod;
    },
  };
}

function buildEnemySideMod(scale: number): SideModifier {
  const delta = scale - 1;
  return {
    unitMod: () => ({
      hpMultAdd: delta,
      atkMultAdd: delta * 0.85,
      defMultAdd: delta * 0.5,
    }),
  };
}

function buildRewardChoices(run: TowerRunState, node: TowerNode): TowerRewardChoice[] {
  const rng = randomFor(run.runSeed ^ (run.floor * 0x517cc1b7), 0x88776655);
  const choices: TowerRewardChoice[] = [];
  const ownedRelics = new Set(run.relicIds);
  const availRelics = TOWER_RELICS.filter((r) => !ownedRelics.has(r.id));

  // Relic choice (guaranteed on elite/boss, 45% on normal battle)
  if (availRelics.length > 0 && (node.type !== 'battle' || rng() < 0.45)) {
    const relic = availRelics[Math.floor(rng() * availRelics.length)]!;
    choices.push({
      id: `rew_relic_${relic.id}`,
      kind: 'relic',
      title: `遗物 · ${relic.name}`,
      subtitle: relic.desc,
      relicId: relic.id,
    });
  }

  // Draft choice
  const draftTier = node.type === 'boss' ? 3 : node.type === 'elite' ? 2 : Math.min(2, Math.floor(run.floor / 6) + 1);
  const draftCard = generateDeterministicCard(draftTier, node.type !== 'battle' || rng() < 0.25, rng, 0);
  const p = resolveSlotPerson(draftCard);
  choices.push({
    id: `rew_draft_${draftCard.key}`,
    kind: 'draft',
    title: `征召 · ${p.name}`,
    subtitle: `${['N', 'R', 'SR', 'SSR', 'UR'][p.tier] ?? 'N'} · ${p.role || '旅人'}（临时加入小队）`,
    draftCard,
  });

  // Budget or Heal choice
  if (choices.length < 3) {
    choices.push({
      id: 'rew_budget',
      kind: 'budget',
      title: '扩充远征编制',
      subtitle: '费用预算上限 +55，并恢复全队 15% 生命',
      amount: 55,
    });
  }
  if (choices.length < 3) {
    choices.push({
      id: 'rew_heal',
      kind: 'heal',
      title: '战地休整',
      subtitle: '全队恢复 30% 生命，并清除 1 点疲惫',
      amount: 0.3,
    });
  }

  return choices.slice(0, 3);
}

export function resolveTowerBattleNode(
  run: TowerRunState,
  nodeId: string,
  tacticId?: BattleTacticId,
): { report: BattleReport; won: boolean; coinsGained: number } {
  const node = run.nodeChoices.find((n) => n.id === nodeId);
  if (!node || !node.enemyLineup) {
    throw new Error('Invalid battle node');
  }
  const activeLineup = getActiveLineup(run);
  if (!activeLineup.length) {
    throw new Error('No alive units in active lineup');
  }

  const battleSeed = run.runSeed ^ (run.floor * 0x1234567) ^ node.id.length;
  const report = simulateBattle(
    activeLineup,
    node.enemyLineup,
    battleSeed,
    undefined,
    undefined,
    {
      tacticId,
      weekRuleId: node.weekRuleId,
      sideAMod: buildPlayerSideMod(run, activeLineup),
      sideBMod: buildEnemySideMod(node.enemyScale ?? 1),
    },
  );

  const won = report.winner === 'A';
  const activeSet = new Set(activeLineup.map((c) => c.key));
  const summaryMap = new Map(
    report.summaries.filter((s) => s.side === 'A').map((s) => [s.cardKey, s]),
  );

  const hasAid = run.relicIds.includes('first_aid_kit');
  for (const u of run.roster) {
    if (activeSet.has(u.card.key)) {
      const s = summaryMap.get(u.card.key);
      if (s) {
        if (!s.alive || s.hpLeft <= 0) {
          u.hpRatio = 0;
        } else {
          const baseRatio = clamp(s.hpLeft / Math.max(1, s.maxHp), 0.05, 1);
          u.hpRatio = won && hasAid ? Math.min(1, baseRatio + 0.12) : baseRatio;
        }
      }
      const p = resolveSlotPerson(u.card);
      if (p.tier >= 3) {
        u.fatigue += 1;
      }
    } else {
      // Resting on bench clears fatigue
      u.fatigue = 0;
    }
  }

  // Remove dead units from activeSlots
  const aliveKeys = new Set(run.roster.filter((u) => u.hpRatio > 0).map((u) => u.card.key));
  run.activeSlots = run.activeSlots.filter((k) => aliveKeys.has(k));

  let coinsGained = 0;
  if (won) {
    const baseCoins = node.type === 'boss' ? 95 : node.type === 'elite' ? 60 : 38;
    const mult = run.relicIds.includes('merchant_ledger') ? 1.35 : 1;
    coinsGained = Math.round(baseCoins * mult);
    run.coins += coinsGained;
    run.maxClearedFloor = Math.max(run.maxClearedFloor, run.floor);
    run.budget += node.type === 'boss' ? 40 : 15;
    run.activeNodeId = node.id;
    run.pendingPhase = 'reward';
    run.rewardChoices = buildRewardChoices(run, node);
    run.log.unshift(`第 ${run.floor} 层【${node.title}】胜利，获得 ${coinsGained} 时空币`);
  } else {
    run.activeNodeId = node.id;
    run.pendingPhase = 'gameover';
    run.log.unshift(`止步于第 ${run.floor} 层【${node.title}】`);
  }

  run.lastReportSummary = {
    floor: run.floor,
    nodeTitle: node.title,
    winner: report.winner,
    rounds: report.rounds,
    coinsGained,
  };
  if (run.log.length > 20) run.log.length = 20;

  return { report, won, coinsGained };
}

export function enterNonBattleNode(run: TowerRunState, nodeId: string): void {
  const node = run.nodeChoices.find((n) => n.id === nodeId);
  if (!node) return;
  run.activeNodeId = node.id;
  const rng = randomFor(run.runSeed ^ (run.floor * 0xabcdef1), 0x11223344);

  if (node.type === 'camp') {
    run.pendingPhase = 'camp';
  } else if (node.type === 'event') {
    const ev = TOWER_EVENTS[Math.floor(rng() * TOWER_EVENTS.length)]!;
    run.activeEventId = ev.id;
    run.pendingPhase = 'event';
  } else if (node.type === 'shop') {
    const discount = run.relicIds.includes('merchant_ledger') ? 0.8 : 1;
    const owned = new Set(run.relicIds);
    const availRelics = TOWER_RELICS.filter((r) => !owned.has(r.id));
    const items: TowerShopItem[] = [];
    if (availRelics.length > 0) {
      const r = availRelics[Math.floor(rng() * availRelics.length)]!;
      items.push({
        id: `shop_relic_${r.id}`,
        kind: 'relic',
        title: r.name,
        subtitle: r.desc,
        cost: Math.round(r.cost * discount),
        relicId: r.id,
      });
    }
    const draft = generateDeterministicCard(2, rng() < 0.35, rng, 0);
    const p = resolveSlotPerson(draft);
    items.push({
      id: `shop_draft_${draft.key}`,
      kind: 'draft',
      title: `招募 · ${p.name}`,
      subtitle: `${['N', 'R', 'SR', 'SSR', 'UR'][p.tier] ?? 'N'} · ${p.role || '旅人'}`,
      cost: Math.round(55 * discount),
      draftCard: draft,
    });
    items.push({
      id: 'shop_heal',
      kind: 'heal_all',
      title: '全队回复药剂',
      subtitle: '所有存活队友恢复 40% 生命并消除疲惫',
      cost: Math.round(40 * discount),
      amount: 0.4,
    });
    items.push({
      id: 'shop_budget',
      kind: 'budget',
      title: '扩编许可',
      subtitle: '费用预算上限 +60',
      cost: Math.round(50 * discount),
      amount: 60,
    });
    run.shopItems = items;
    run.pendingPhase = 'shop';
  }
}

export function advanceTowerFloor(run: TowerRunState): void {
  run.floor += 1;
  run.activeNodeId = null;
  run.rewardChoices = undefined;
  run.activeEventId = undefined;
  run.shopItems = undefined;
  run.pendingPhase = 'map';
  run.nodeChoices = generateFloorNodes(run);
}

export function applyRewardChoice(run: TowerRunState, choiceId: string): void {
  const choice = run.rewardChoices?.find((c) => c.id === choiceId);
  if (!choice) return;

  if (choice.kind === 'relic' && choice.relicId) {
    if (!run.relicIds.includes(choice.relicId)) {
      run.relicIds.push(choice.relicId);
      if (choice.relicId === 'budget_charter') run.budget += 120;
    }
    run.log.unshift(`获得遗物【${choice.title.replace('遗物 · ', '')}】`);
  } else if (choice.kind === 'draft' && choice.draftCard) {
    if (run.roster.length < TOWER_MAX_ROSTER) {
      run.roster.push({ card: choice.draftCard, hpRatio: 1, fatigue: 0, isTemp: true });
      run.log.unshift(`征召了 ${choice.title.replace('征召 · ', '')}`);
    } else {
      run.coins += 40;
      run.log.unshift('小队已满，征召转化为 40 时空币');
    }
  } else if (choice.kind === 'budget') {
    run.budget += choice.amount ?? 55;
    for (const u of run.roster) {
      if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.15);
    }
    run.log.unshift(`费用上限 +${choice.amount ?? 55}`);
  } else if (choice.kind === 'heal') {
    for (const u of run.roster) {
      if (u.hpRatio > 0) {
        u.hpRatio = Math.min(1, u.hpRatio + (choice.amount ?? 0.3));
        u.fatigue = Math.max(0, u.fatigue - 1);
      }
    }
    run.log.unshift('战地休整：全队恢复生命');
  }

  advanceTowerFloor(run);
}

export function applyCampChoice(
  run: TowerRunState,
  action: 'heal_all' | 'revive_one' | 'rest_fatigue',
): void {
  if (action === 'heal_all') {
    for (const u of run.roster) {
      if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.45);
    }
    run.log.unshift('营地休整：全队恢复 45% 生命');
  } else if (action === 'revive_one') {
    const fallen = run.roster.find((u) => u.hpRatio <= 0);
    if (fallen) {
      fallen.hpRatio = 0.5;
      fallen.fatigue = 0;
      run.log.unshift(`营地救援：复活 ${resolveSlotPerson(fallen.card).name}`);
    } else {
      for (const u of run.roster) {
        if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.3);
      }
      run.log.unshift('无阵亡队友，全队恢复 30% 生命');
    }
  } else if (action === 'rest_fatigue') {
    for (const u of run.roster) {
      u.fatigue = 0;
      if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.2);
    }
    run.log.unshift('营地冥想：清除全部疲惫并回复 20% 生命');
  }
  advanceTowerFloor(run);
}

export function applyEventChoice(run: TowerRunState, choiceId: string): string {
  const evId = run.activeEventId;
  const rng = randomFor(run.runSeed ^ run.floor, 0x99887766);
  let msg = '事件结束';

  if (evId === 'wandering_scholar') {
    if (choiceId === 'fund' && run.coins >= 45) {
      run.coins -= 45;
      const owned = new Set(run.relicIds);
      const avail = TOWER_RELICS.filter((r) => !owned.has(r.id));
      if (avail.length > 0) {
        const r = avail[Math.floor(rng() * avail.length)]!;
        run.relicIds.push(r.id);
        if (r.id === 'budget_charter') run.budget += 120;
        msg = `获得遗物【${r.name}】`;
      } else {
        run.budget += 50;
        msg = '遗物已满，获得费用上限 +50';
      }
    } else {
      for (const u of run.roster) {
        if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.25);
        u.fatigue = 0;
      }
      msg = '全队恢复 25% 生命并消除疲惫';
    }
  } else if (evId === 'time_forge') {
    if (choiceId === 'expand') {
      run.budget += 60;
      msg = '费用预算上限 +60';
    } else {
      const card = generateDeterministicCard(3, true, rng, 0);
      if (run.roster.length < TOWER_MAX_ROSTER) {
        run.roster.push({ card, hpRatio: 1, fatigue: 0, isTemp: true });
        msg = `征召了 ${resolveSlotPerson(card).name}`;
      } else {
        run.coins += 60;
        msg = '队伍已满，获得 60 时空币';
      }
    }
  } else if (evId === 'plague_doctor') {
    if (choiceId === 'heal') {
      for (const u of run.roster) {
        if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.45);
      }
      const fallen = run.roster.find((u) => u.hpRatio <= 0);
      if (fallen) fallen.hpRatio = 0.35;
      msg = '全队恢复 45% 生命并救治了阵亡队友';
    } else {
      for (const u of run.roster) {
        if (u.hpRatio > 0) u.hpRatio = Math.max(0.1, u.hpRatio - 0.15);
      }
      run.coins += 90;
      msg = '获得 90 时空币';
    }
  } else {
    if (choiceId === 'coins') {
      run.coins += 75;
      msg = '获得 75 时空币';
    } else {
      for (const u of run.roster) {
        u.fatigue = 0;
        if (u.hpRatio > 0) u.hpRatio = Math.min(1, u.hpRatio + 0.2);
      }
      msg = '全队消除疲惫并恢复 20% 生命';
    }
  }

  run.log.unshift(msg);
  advanceTowerFloor(run);
  return msg;
}

export function buyShopItem(run: TowerRunState, itemId: string): boolean {
  const item = run.shopItems?.find((i) => i.id === itemId && !i.sold);
  if (!item || run.coins < item.cost) return false;
  run.coins -= item.cost;
  item.sold = true;

  if (item.kind === 'relic' && item.relicId) {
    if (!run.relicIds.includes(item.relicId)) {
      run.relicIds.push(item.relicId);
      if (item.relicId === 'budget_charter') run.budget += 120;
    }
  } else if (item.kind === 'draft' && item.draftCard) {
    if (run.roster.length < TOWER_MAX_ROSTER) {
      run.roster.push({ card: item.draftCard, hpRatio: 1, fatigue: 0, isTemp: true });
    }
  } else if (item.kind === 'heal_all') {
    for (const u of run.roster) {
      if (u.hpRatio > 0) {
        u.hpRatio = Math.min(1, u.hpRatio + (item.amount ?? 0.4));
        u.fatigue = 0;
      }
    }
  } else if (item.kind === 'budget') {
    run.budget += item.amount ?? 60;
  }

  run.log.unshift(`黑市购买：${item.title}`);
  return true;
}

export function toggleRosterUnitInLineup(run: TowerRunState, cardKey: string): boolean {
  const idx = run.activeSlots.indexOf(cardKey);
  if (idx >= 0) {
    if (run.activeSlots.length <= 1) return false; // keep at least 1 unit
    run.activeSlots.splice(idx, 1);
    return true;
  }
  if (run.activeSlots.length >= MAX_LINEUP_SLOTS) return false;
  const unit = run.roster.find((u) => u.card.key === cardKey);
  if (!unit || unit.hpRatio <= 0) return false;
  const newCost = getActiveLineupCost(run) + cardCost(resolveSlotPerson(unit.card));
  if (newCost > run.budget) return false;
  run.activeSlots.push(cardKey);
  return true;
}
