import type { PersonSnapshot, PvpSlotCard } from '../types.js';
import {
  ABILITIES,
  GIFT_BLOCKS,
  giftSlotAt,
  HISTORICAL_ROWS,
  identityOf,
  loadPerson,
  personKey,
  RARITIES,
  snapshot,
} from '../gen/generator.js';
import { dramaScore, giftId } from '../gen/packs.js';
import { clamp, randomFor, TOTAL } from '../gen/rng.js';
import { applyWish } from '../gen/wishes.js';

export const ARENA_BUDGET = 600;
export const MAX_LINEUP_SLOTS = 5;
export const FRONT_SLOTS = [0, 1] as const;
export const BACK_SLOTS = [2, 3, 4] as const;
export const MAX_BATTLE_ROUNDS = 20;
export const FATIGUE_START_ROUND = 11;
export const DEFAULT_RATING = 1000;

export type BattleSide = 'A' | 'B';

export type SkillFamily =
  | 'martial'
  | 'strategy'
  | 'arts'
  | 'craft'
  | 'care'
  | 'trade'
  | 'tech'
  | 'grit'
  | 'ordinary';

export type EraBucket = 'ancient' | 'antiquity' | 'medieval' | 'earlymodern' | 'modern';

export interface SkillMeta {
  family: SkillFamily;
  name: string;
  tagName: string;
  tier: number; // 0..4
  badge: string;
  summary: string;
}

export interface BattleUnitStats {
  maxHp: number;
  atk: number;
  def: number;
  spd: number;
  crit: number; // 0..0.6
  dodge: number; // 0..0.35
  regen: number; // HP per own turn
  initShield: number;
  fameAura: number; // 0..0.18 team ATK boost
  aggro: number;
  cost: number;
  power: number;
}

export interface PassiveTraitMeta {
  family: SkillFamily;
  talentName: string;
  label: string;
  desc: string;
}

export type WeeklyRuleId =
  | 'balanced'
  | 'frugal'
  | 'ancients'
  | 'modern_rush'
  | 'pierce_veil'
  | 'high_stakes';

export interface WeeklyRuleMeta {
  id: WeeklyRuleId;
  name: string;
  badge: string;
  desc: string;
  budget: number;
}

export type BattleTacticId =
  | 'focus_fame'
  | 'blitz_charge'
  | 'iron_bastion'
  | 'triage_protocol';

export interface BattleTacticMeta {
  id: BattleTacticId;
  name: string;
  badge: string;
  desc: string;
}

export interface UnitBattleMod {
  hpMultAdd?: number;
  atkMultAdd?: number;
  defMultAdd?: number;
  spdMultAdd?: number;
  critAdd?: number;
  dodgeAdd?: number;
  startEnergyAdd?: number;
  initShieldAdd?: number;
  initShieldPct?: number;
  regenAdd?: number;
}

export interface SideModifier {
  unitMod?: (unit: BattleUnitSnapshot) => UnitBattleMod | undefined;
  initialHpRatioByKey?: Record<string, number>;
  initialEnergyByKey?: Record<string, number>;
}

export interface BattleSimOptions {
  tacticId?: BattleTacticId | string;
  weekRuleId?: WeeklyRuleId | string;
  sideAMod?: SideModifier;
  sideBMod?: SideModifier;
}

export interface BattleUnitSnapshot {
  uid: string; // `${side}:${slot}`
  side: BattleSide;
  slot: number;
  front: boolean;
  card: PvpSlotCard;
  person: PersonSnapshot;
  displayName: string;
  eraBucket: EraBucket;
  stats: BattleUnitStats;
  primarySkill: SkillMeta;
  activeTalents: { name: string; tier: number; family: SkillFamily; early?: boolean }[];
  passiveTraits: PassiveTraitMeta[];
  hasWishBurst: boolean;
  isChild: boolean;
  isElder: boolean;
  hasEarlyTalent: boolean;
}

export interface ActiveSynergy {
  id: string;
  name: string;
  category: 'fame' | 'era' | 'region' | 'special';
  level: 1 | 2;
  count: number;
  thresholdText: string;
  desc: string;
  memberUids: string[];
  memberSlots: number[];
}

export interface UnitStateSnapshot {
  uid: string;
  hp: number;
  maxHp: number;
  shield: number;
  energy: number;
  alive: boolean;
  atkBuff: number; // percentage e.g. 0.2
  atkDebuff: number;
  vulnerable: number; // incoming dmg bonus e.g. 0.2
  grievous: number; // healing reduction e.g. 0.45
  undyingUsed: boolean;
}

export type BattleEventType =
  | 'start'
  | 'round'
  | 'tactic'
  | 'attack'
  | 'skill'
  | 'heal'
  | 'shield'
  | 'buff'
  | 'dodge'
  | 'wish'
  | 'undying'
  | 'death'
  | 'fatigue'
  | 'elder'
  | 'end';

export interface BattleEvent {
  seq: number;
  round: number;
  type: BattleEventType;
  actorUid?: string;
  targetUid?: string;
  targetUids?: string[];
  value?: number;
  crit?: boolean;
  skillName?: string;
  skillFamily?: SkillFamily;
  text: string;
  states?: Record<string, UnitStateSnapshot>;
}

export interface BattleUnitSummary {
  uid: string;
  cardKey: string;
  side: BattleSide;
  slot: number;
  displayName: string;
  tier: number;
  damageDealt: number;
  healingDone: number;
  damageTaken: number;
  kills: number;
  alive: boolean;
  hpLeft: number;
  maxHp: number;
}

export interface BattleReport {
  seed: number;
  winner: BattleSide | 'draw';
  rounds: number;
  weekRule: WeeklyRuleMeta;
  tacticId?: BattleTacticId;
  unitsA: BattleUnitSnapshot[];
  unitsB: BattleUnitSnapshot[];
  synergiesA: ActiveSynergy[];
  synergiesB: ActiveSynergy[];
  events: BattleEvent[];
  summaries: BattleUnitSummary[];
  mvpUid: string | null;
}

export interface RatingTierInfo {
  name: string;
  en: string;
  min: number;
  color: string;
  badge: string;
}

export const RATING_TIERS: RatingTierInfo[] = [
  { name: '青铜旅人', en: 'Bronze', min: 0, color: '#a87043', badge: 'I' },
  { name: '白银纪行', en: 'Silver', min: 1100, color: '#7b8aa1', badge: 'II' },
  { name: '黄金编年', en: 'Gold', min: 1250, color: '#c88c24', badge: 'III' },
  { name: '铂金星图', en: 'Platinum', min: 1450, color: '#3b8c9a', badge: 'IV' },
  { name: '星耀史诗', en: 'Diamond', min: 1700, color: '#7c52c9', badge: 'V' },
  { name: '百亿传奇', en: 'Legend', min: 2000, color: '#c43e78', badge: 'UR' },
];

export function ratingTierInfo(rating: number): RatingTierInfo {
  let matched = RATING_TIERS[0]!;
  for (const tier of RATING_TIERS) {
    if (rating >= tier.min) matched = tier;
  }
  return matched;
}

export function calcRatingDelta(
  myRating: number,
  oppRating: number,
  result: 'win' | 'loss' | 'draw',
  k = 32,
): number {
  const expected = 1 / (1 + 10 ** ((oppRating - myRating) / 400));
  const actual = result === 'win' ? 1 : result === 'draw' ? 0.5 : 0;
  const raw = Math.round(k * (actual - expected));
  if (result === 'win') {
    const gap = myRating - oppRating;
    const floor = gap >= 600 ? 1 : gap >= 350 ? 2 : 6;
    return Math.max(floor, raw);
  }
  if (result === 'loss') return Math.min(-5, raw);
  return raw;
}

/** 软上限压缩：0~100 线性，100~189 对数平滑压缩至 100~168，防止绝对数值秒杀 */
export function softStat(score: number): number {
  if (score <= 100) return Math.max(0, score);
  return 100 + 45 * Math.log(1 + (score - 100) / 25);
}

/** 单卡上阵费用（用于 600 预算帽编队平衡） */
export function cardCost(person: PersonSnapshot): number {
  const base = Math.max(20, Math.round(person.score));
  if (person.age < 72) return Math.max(20, Math.round(base * 0.65));
  return base;
}

export function eraBucketOf(birth: number): EraBucket {
  if (birth < -1000) return 'ancient';
  if (birth < 500) return 'antiquity';
  if (birth < 1500) return 'medieval';
  if (birth < 1900) return 'earlymodern';
  return 'modern';
}

export const ERA_BUCKET_LABELS: Record<EraBucket, string> = {
  ancient: '远古',
  antiquity: '古代',
  medieval: '中世纪',
  earlymodern: '近代',
  modern: '现代',
};

const FAMILY_META: Record<SkillFamily, { name: string; badge: string; summary: string }> = {
  martial: { name: '破阵猛击', badge: '武艺', summary: '高额单体破甲打击' },
  strategy: { name: '洞察狙杀', badge: '智谋', summary: '锁定弱点、减攻并施加易伤' },
  arts: { name: '盛世共鸣', badge: '艺术', summary: '鼓舞全队加攻并充能' },
  craft: { name: '巧工壁垒', badge: '营造', summary: '为友军构筑厚重护盾' },
  care: { name: '仁心回春', badge: '照护', summary: '治疗伤势最重的友军' },
  trade: { name: '合纵夺势', badge: '交涉', summary: '破盾并窃取敌方能量' },
  tech: { name: '维度打击', badge: '科技', summary: '全体穿透并施加重伤减疗' },
  grit: { name: '不屈意志', badge: '坚韧', summary: '重击自愈并获一次锁血' },
  ordinary: { name: '凡人微光', badge: '平凡', summary: '全力一击并护体生盾' },
};

const PASSIVE_META: Record<Exclude<SkillFamily, 'ordinary'>, { label: string; desc: string }> = {
  martial: { label: '武艺余威', desc: '暴击率 +8%，暴击时额外无视 15% 防御' },
  strategy: { label: '谋定后动', desc: '普攻 40% 概率附加 1 回合易伤（+15% 承伤）' },
  arts: { label: '余音绕梁', desc: '开局为最多 2 名友军额外提供 +12 初始能量' },
  craft: { label: '巧工护心', desc: '每次行动后为最低血前排（或自身）加 6% 最大生命护盾' },
  care: { label: '仁心守望', desc: '首次生命跌破 45% 时，急救自身与最低血友军 12% 生命' },
  trade: { label: '精明算计', desc: '每次受击额外回复 8 点能量' },
  tech: { label: '精密校准', desc: '攻击无视 15% 防御，普攻 35% 概率附加重伤（-45% 受疗）' },
  grit: { label: '百折不挠', desc: '每损失 10% 生命，造成伤害 +3%（上限 +24%）' },
};

export const WEEKLY_RULES: WeeklyRuleMeta[] = [
  {
    id: 'balanced',
    name: '常规纪元',
    badge: '标准',
    desc: '600 预算标准竞技，全时代与全流派自由博弈',
    budget: ARENA_BUDGET,
  },
  {
    id: 'frugal',
    name: '简朴行囊',
    badge: '480费',
    desc: '本周预算帽降至 480，N/R 平民卡全属性 +15%',
    budget: 480,
  },
  {
    id: 'ancients',
    name: '古风回响',
    badge: '远古+',
    desc: '公元 500 年前出生人物生命与攻击 +22%',
    budget: ARENA_BUDGET,
  },
  {
    id: 'modern_rush',
    name: '极速浪潮',
    badge: '现代+',
    desc: '1900 年后出生人物速度 +20%、开局 +25 能量',
    budget: ARENA_BUDGET,
  },
  {
    id: 'pierce_veil',
    name: '破阵之周',
    badge: '混战',
    desc: '无视前排 82% 挡刀保护，前后排按仇恨权重均匀受击',
    budget: ARENA_BUDGET,
  },
  {
    id: 'high_stakes',
    name: '星耀盛宴',
    badge: '720费',
    desc: '本周预算帽升至 720，双方全员暴击率 +10%',
    budget: 720,
  },
];

const WEEK_EPOCH_MS = Date.UTC(2025, 0, 6);
const WEEK_MS = 7 * 24 * 3600 * 1000;

export function getCurrentWeeklyRule(nowMs = Date.now()): WeeklyRuleMeta {
  const idx = Math.abs(Math.floor((nowMs - WEEK_EPOCH_MS) / WEEK_MS)) % WEEKLY_RULES.length;
  return WEEKLY_RULES[idx]!;
}

export function getWeeklyRuleById(id?: string): WeeklyRuleMeta {
  if (id) {
    const found = WEEKLY_RULES.find((r) => r.id === id);
    if (found) return found;
  }
  return getCurrentWeeklyRule();
}

export function getEffectiveArenaBudget(rule: WeeklyRuleMeta = getCurrentWeeklyRule()): number {
  return rule.budget;
}

export const BATTLE_TACTICS: BattleTacticMeta[] = [
  {
    id: 'focus_fame',
    name: '擒贼擒王',
    badge: '集火',
    desc: '前 3 回合优先锁定敌方名望最高者，对其伤害 +18%',
  },
  {
    id: 'blitz_charge',
    name: '先发制人',
    badge: '先手',
    desc: '开局我方全员 +25 能量，第 1 回合速度 +15%',
  },
  {
    id: 'iron_bastion',
    name: '固若金汤',
    badge: '固守',
    desc: '我方前排开局获 22% 最大生命护盾，第 1 回合承伤 -20%',
  },
  {
    id: 'triage_protocol',
    name: '生生不息',
    badge: '续航',
    desc: '第 4 回合开始时我方存活单位回血 14% 并净化减攻/易伤',
  },
];

export function getBattleTactic(id?: string): BattleTacticMeta | undefined {
  if (!id) return undefined;
  return BATTLE_TACTICS.find((t) => t.id === id);
}

/** 根据种子从 4 个战术中抽取 3 个供战前 3 选 1 */
export function pickTacticChoices(seed: number): BattleTacticMeta[] {
  const rng = randomFor(Math.abs(seed) || 17, 0x9e3779b9);
  const pool = BATTLE_TACTICS.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, 3);
}

const MARTIAL_RE =
  /爆发力|武术|拳击|摔跤|弓术|足球|篮球|乒乓球|运动|弹跳|握力|投掷|反应速度|身体协调|游泳|水性|攀登|驾驭|帆船|骑/;
const STRATEGY_RE =
  /谋略|预判|逻辑|抽象|数量|心算|算术|几何|天文|历法|实验|研究|记忆|推理|图案|规律|分析|制图|导航|专注|阅读|文献|教学|辨识|观察|搜索|估距|估重|方向|定位|辨路|时间感|好奇|类比|细心|条理/;
const ARTS_RE =
  /歌唱|舞蹈|讲故事|绘画|乐器|作曲|诗歌|书法|写作|导演|表演|摄影|音高|音色|和声|节奏|审美|色彩|形状|幽默|感染|创意|想象|情绪|直播|主持|短视频|短片|特效|剪辑|录音|音频|绘画|装饰|平面|刺绣|首饰|口音|词汇|语法|语言/;
const CRAFT_RE =
  /营造|锻造|金属|木工|造船|制陶|石器|皮甲|制器|雕刻|编织|缝纫|纺织|纺纱|染色|造纸|装裱|印刷|排版|玻璃|修补|维修|施工|搭建|耕作|灌溉|畜牧|园艺|厨艺|发酵|烘焙|制盐|保存|生火|蒸汽|工业|产品|交互|建模|手稳|手指|手眼|触觉|嗅觉|味觉/;
const CARE_RE = /照护|护理|草药|愈合|同理心|影像诊断|动物训练/;
const TRADE_RE = /交易|协商|口才|说服|领导|纠纷|会计|物资|仓储|供应链|管理|质量|运营|合作|新闻|翻译|抄写|调度/;
const TECH_RE =
  /编程|软件|芯片|电子|电路|网络|安全|云平台|机器学习|增强现实|无人机|飞行|驾驶|自动|网页|移动|图形|可视化|游戏设计|电子竞技/;

export function classifyAbility(name: string): SkillFamily {
  if (TECH_RE.test(name)) return 'tech';
  if (CARE_RE.test(name)) return 'care';
  if (MARTIAL_RE.test(name)) return 'martial';
  if (ARTS_RE.test(name)) return 'arts';
  if (TRADE_RE.test(name)) return 'trade';
  if (CRAFT_RE.test(name)) return 'craft';
  if (STRATEGY_RE.test(name)) return 'strategy';
  return 'grit';
}

export function resolveSlotPerson(card: PvpSlotCard): PersonSnapshot {
  const base = loadPerson(card.key);
  const withWish = card.wishId ? applyWish(base, card.wishId) : base;
  if (card.nameOverride && !withWish.historical) {
    return { ...withWish, name: card.nameOverride };
  }
  return withWish;
}

export function buildBattleUnit(
  card: PvpSlotCard,
  side: BattleSide,
  personOverride?: PersonSnapshot,
): BattleUnitSnapshot {
  const person = personOverride ?? resolveSlotPerson(card);
  const [body, intellect, happiness, fame, looks, luck] = person.attributes.map((a) => a.score) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const sBody = softStat(body);
  const sInt = softStat(intellect);
  const sHappy = softStat(happiness);
  const sFame = softStat(fame);
  const sLooks = softStat(looks);
  const sLuck = softStat(luck);

  const front = card.slot < 2;
  const maxHp = Math.round(200 + sBody * 4.2 + sHappy * 0.9);
  const atk = Math.round(42 + sInt * 0.86 + sBody * 0.44);
  const def = Math.round(10 + sBody * 0.34 + sHappy * 0.18);
  const spd = Math.round(72 + sLooks * 0.62 + sLuck * 0.26);
  const crit = clamp(0.06 + (sLuck - 40) * 0.0032, 0.03, 0.52);
  const dodge = clamp(0.03 + (sLuck - 50) * 0.0018 + (sLooks - 50) * 0.0008, 0.02, 0.28);
  const regen = Math.round(maxHp * clamp(0.015 + (sHappy - 40) * 0.00055, 0.01, 0.072));
  const initShield = sLooks >= 65 ? Math.round((sLooks - 55) * 2.1) : 0;
  const fameAura = clamp((sFame - 60) * 0.0016, 0, 0.18);

  const isChild = person.age < 72;
  const isElder = person.life !== null && person.life >= 1200;
  const maxTalents = person.tier >= 4 || person.historical ? 3 : 2;
  const activeTalents = person.tags
    .filter((tag) => tag.tier >= 1 && ABILITIES[tag.i])
    .slice(0, maxTalents)
    .map((tag) => {
      const name = ABILITIES[tag.i]!.name;
      return {
        name,
        tier: tag.tier,
        family: classifyAbility(name),
        early: tag.early,
      };
    });

  const hasEarlyTalent = person.tags.some((t) => t.early);
  const topTalent = activeTalents[0];
  const primaryFamily: SkillFamily = topTalent ? topTalent.family : 'ordinary';
  const meta = FAMILY_META[primaryFamily];
  const primarySkill: SkillMeta = {
    family: primaryFamily,
    name: meta.name,
    tagName: topTalent ? topTalent.name : '平凡之力',
    tier: topTalent ? topTalent.tier : 0,
    badge: meta.badge,
    summary: meta.summary,
  };

  const passiveTraits: PassiveTraitMeta[] = [];
  const seenPassiveFamilies = new Set<SkillFamily>();
  for (const sub of activeTalents.slice(1)) {
    if (sub.family === 'ordinary' || seenPassiveFamilies.has(sub.family)) continue;
    seenPassiveFamilies.add(sub.family);
    const pMeta = PASSIVE_META[sub.family];
    passiveTraits.push({
      family: sub.family,
      talentName: sub.name,
      label: pMeta.label,
      desc: pMeta.desc,
    });
    if (passiveTraits.length >= 2) break;
  }

  // 名气高更容易吸引火力（“树大招风”），幼童在后排自带保护
  let aggro = (front ? 2.4 : 1.0) + sFame / 130;
  if (isChild && !front) aggro *= 0.35;

  const cost = cardCost(person);
  const power = Math.round(
    maxHp * 0.28 +
      atk * 2.6 +
      def * 1.9 +
      spd * 1.15 +
      crit * 260 +
      dodge * 220 +
      initShield * 0.25 +
      activeTalents.reduce((s, t) => s + t.tier * 22, 0),
  );

  const hasWishBurst =
    !!person.wish &&
    ((person.remaining !== null && person.remaining <= 24) || dramaScore(person) >= 4);

  return {
    uid: `${side}:${card.slot}`,
    side,
    slot: card.slot,
    front,
    card,
    person,
    displayName: person.name,
    eraBucket: eraBucketOf(person.birth),
    stats: {
      maxHp,
      atk,
      def,
      spd,
      crit,
      dodge,
      regen,
      initShield,
      fameAura,
      aggro,
      cost,
      power,
    },
    primarySkill,
    activeTalents,
    passiveTraits,
    hasWishBurst,
    isChild,
    isElder,
    hasEarlyTalent,
  };
}

export function lineupTotalCost(lineup: PvpSlotCard[]): number {
  let sum = 0;
  for (const card of lineup) {
    try {
      sum += cardCost(resolveSlotPerson(card));
    } catch {
      /* ignore invalid */
    }
  }
  return sum;
}

export interface TeamMod {
  hpPct: number;
  atkPct: number;
  defPct: number;
  spdPct: number;
  critAdd: number;
  dodgeAdd: number;
  startEnergy: number;
  lifesteal: number;
  thorns: number;
  armorPen: number;
  synergies: ActiveSynergy[];
}

export function computeTeamSynergies(units: BattleUnitSnapshot[]): TeamMod {
  const mod: TeamMod = {
    hpPct: 0,
    atkPct: 0,
    defPct: 0,
    spdPct: 0,
    critAdd: 0,
    dodgeAdd: 0,
    startEnergy: 0,
    lifesteal: 0,
    thorns: 0,
    armorPen: 0,
    synergies: [],
  };
  if (!units.length) return mod;

  const packMembers = (list: BattleUnitSnapshot[]) => ({
    memberUids: list.map((u) => u.uid),
    memberSlots: list.map((u) => u.slot),
  });

  // 最高名气统御光环（归属于提供最高名望的角色）
  const maxAura = Math.max(...units.map((u) => u.stats.fameAura));
  if (maxAura >= 0.03) {
    const leaders = units.filter((u) => Math.abs(u.stats.fameAura - maxAura) < 1e-6);
    mod.atkPct += maxAura;
    mod.synergies.push({
      id: 'fame-aura',
      name: '名望统御',
      category: 'fame',
      level: maxAura >= 0.12 ? 2 : 1,
      count: leaders.length,
      thresholdText: '队内最高名气触发',
      desc: `全队攻击 +${Math.round(maxAura * 100)}%（高名气角色同时更易吸引敌方火力）`,
      ...packMembers(leaders),
    });
  }

  // 时代与地域分组
  const eraGroups = new Map<EraBucket, BattleUnitSnapshot[]>();
  const regionGroups = new Map<string, BattleUnitSnapshot[]>();
  for (const u of units) {
    const eg = eraGroups.get(u.eraBucket);
    if (eg) eg.push(u);
    else eraGroups.set(u.eraBucket, [u]);

    const rg = regionGroups.get(u.person.region);
    if (rg) rg.push(u);
    else regionGroups.set(u.person.region, [u]);
  }

  // 跨时空联盟
  if (eraGroups.size >= 5) {
    mod.startEnergy += 40;
    mod.atkPct += 0.12;
    mod.hpPct += 0.12;
    mod.synergies.push({
      id: 'cross-era-5',
      name: '纪元交响',
      category: 'era',
      level: 2,
      count: eraGroups.size,
      thresholdText: '5/5 时代齐聚',
      desc: '全队开局 +40 能量，攻击与生命 +12%',
      ...packMembers(units),
    });
  } else if (eraGroups.size >= 3) {
    mod.startEnergy += 22;
    mod.atkPct += 0.06;
    mod.synergies.push({
      id: 'cross-era-3',
      name: '跨时空队',
      category: 'era',
      level: 1,
      count: eraGroups.size,
      thresholdText: `${eraGroups.size}/5 不同时代`,
      desc: '全队开局 +22 能量，攻击 +6%（凑齐 5 时代升级为纪元交响）',
      ...packMembers(units),
    });
  }

  // 单时代羁绊
  for (const [era, members] of eraGroups) {
    const count = members.length;
    if (count < 2) continue;
    const lv: 1 | 2 = count >= 4 ? 2 : 1;
    const th = lv === 2 ? `${count}/4 满阶` : `${count}/4 (4人升阶)`;
    if (era === 'ancient') {
      mod.hpPct += lv === 2 ? 0.24 : 0.12;
      mod.lifesteal += lv === 2 ? 0.14 : 0.08;
      mod.synergies.push({
        id: 'era-ancient',
        name: `远古血脉 (${count})`,
        category: 'era',
        level: lv,
        count,
        thresholdText: th,
        desc: `全队生命 +${lv === 2 ? 24 : 12}%，攻击吸血 +${lv === 2 ? 14 : 8}%`,
        ...packMembers(members),
      });
    } else if (era === 'antiquity') {
      mod.atkPct += lv === 2 ? 0.18 : 0.09;
      mod.defPct += lv === 2 ? 0.2 : 0.1;
      mod.synergies.push({
        id: 'era-antiquity',
        name: `古典风华 (${count})`,
        category: 'era',
        level: lv,
        count,
        thresholdText: th,
        desc: `全队攻击 +${lv === 2 ? 18 : 9}%，防御 +${lv === 2 ? 20 : 10}%`,
        ...packMembers(members),
      });
    } else if (era === 'medieval') {
      mod.defPct += lv === 2 ? 0.28 : 0.14;
      mod.thorns += lv === 2 ? 0.16 : 0.08;
      mod.synergies.push({
        id: 'era-medieval',
        name: `铁血中世 (${count})`,
        category: 'era',
        level: lv,
        count,
        thresholdText: th,
        desc: `全队防御 +${lv === 2 ? 28 : 14}%，受击反伤 ${lv === 2 ? 16 : 8}%`,
        ...packMembers(members),
      });
    } else if (era === 'earlymodern') {
      mod.atkPct += lv === 2 ? 0.18 : 0.09;
      mod.armorPen += lv === 2 ? 0.22 : 0.12;
      mod.synergies.push({
        id: 'era-earlymodern',
        name: `启蒙锋芒 (${count})`,
        category: 'era',
        level: lv,
        count,
        thresholdText: th,
        desc: `全队攻击 +${lv === 2 ? 18 : 9}%，护甲穿透 ${lv === 2 ? 22 : 12}%`,
        ...packMembers(members),
      });
    } else {
      mod.critAdd += lv === 2 ? 0.16 : 0.08;
      mod.spdPct += lv === 2 ? 0.18 : 0.09;
      mod.synergies.push({
        id: 'era-modern',
        name: `现代浪潮 (${count})`,
        category: 'era',
        level: lv,
        count,
        thresholdText: th,
        desc: `全队暴击 +${lv === 2 ? 16 : 8}%，先攻速度 +${lv === 2 ? 18 : 9}%`,
        ...packMembers(members),
      });
    }
  }

  // 地域羁绊
  let topRegion: [string, BattleUnitSnapshot[]] | null = null;
  for (const entry of regionGroups) {
    if (!topRegion || entry[1].length > topRegion[1].length) topRegion = entry;
  }
  if (topRegion && topRegion[1].length >= 3) {
    const members = topRegion[1];
    const count = members.length;
    const lv: 1 | 2 = count >= 5 ? 2 : 1;
    mod.hpPct += lv === 2 ? 0.18 : 0.1;
    mod.atkPct += lv === 2 ? 0.14 : 0.08;
    mod.synergies.push({
      id: `region-${topRegion[0]}`,
      name: `${topRegion[0]}同乡 (${count})`,
      category: 'region',
      level: lv,
      count,
      thresholdText: lv === 2 ? '5/5 满阶' : `${count}/5 (5人升阶)`,
      desc: `全队生命 +${lv === 2 ? 18 : 10}%，攻击 +${lv === 2 ? 14 : 8}%`,
      ...packMembers(members),
    });
  } else if (regionGroups.size >= 4) {
    mod.spdPct += 0.12;
    mod.dodgeAdd += 0.05;
    mod.synergies.push({
      id: 'region-global',
      name: `五洲联军 (${regionGroups.size})`,
      category: 'region',
      level: regionGroups.size >= 5 ? 2 : 1,
      count: regionGroups.size,
      thresholdText: `${regionGroups.size} 大洲齐聚`,
      desc: '全队速度 +12%，闪避 +5%',
      ...packMembers(units),
    });
  }

  // 特殊人生特征
  const childMembers = units.filter((u) => u.isChild);
  if (childMembers.length) {
    mod.critAdd += 0.06;
    mod.synergies.push({
      id: 'child-luck',
      name: '童心气运',
      category: 'special',
      level: 1,
      count: childMembers.length,
      thresholdText: '6 岁以下幼童触发',
      desc: '全队暴击 +6%；幼童置后排时被集火概率大幅降低',
      ...packMembers(childMembers),
    });
  }
  const elderMembers = units.filter((u) => u.isElder);
  if (elderMembers.length) {
    mod.synergies.push({
      id: 'elder-wisdom',
      name: '岁月沉淀',
      category: 'special',
      level: 1,
      count: elderMembers.length,
      thresholdText: '百岁长者触发',
      desc: '每经过 3 回合全队攻击永久 +5%',
      ...packMembers(elderMembers),
    });
  }

  return mod;
}

interface RuntimeUnit {
  snap: BattleUnitSnapshot;
  mod: TeamMod;
  passiveSet: Set<SkillFamily>;
  maxHp: number;
  hp: number;
  shield: number;
  atk: number;
  def: number;
  spd: number;
  crit: number;
  dodge: number;
  regen: number;
  energy: number;
  gauge: number;
  alive: boolean;
  atkBuff: number;
  atkBuffTurns: number;
  atkDebuff: number;
  atkDebuffTurns: number;
  vulnerable: number;
  vulnerableTurns: number;
  grievous: number;
  grievousTurns: number;
  careEmergencyUsed: boolean;
  undyingReady: boolean;
  undyingUsed: boolean;
  wishUsed: boolean;
  damageDealt: number;
  healingDone: number;
  damageTaken: number;
  kills: number;
}

function captureStates(units: RuntimeUnit[]): Record<string, UnitStateSnapshot> {
  const out: Record<string, UnitStateSnapshot> = {};
  for (const u of units) {
    out[u.snap.uid] = {
      uid: u.snap.uid,
      hp: Math.max(0, Math.round(u.hp)),
      maxHp: u.maxHp,
      shield: Math.max(0, Math.round(u.shield)),
      energy: Math.min(100, Math.max(0, Math.round(u.energy))),
      alive: u.alive,
      atkBuff: u.atkBuff,
      atkDebuff: u.atkDebuff,
      vulnerable: u.vulnerable,
      grievous: u.grievous,
      undyingUsed: u.undyingUsed,
    };
  }
  return out;
}

function effectiveAtk(u: RuntimeUnit): number {
  let base = u.atk * (1 + u.atkBuff - u.atkDebuff);
  // 坚韧副被动：每损失 10% 生命，伤害 +3%（上限 +24%）
  if (u.passiveSet.has('grit') && u.maxHp > 0) {
    const lostRatio = Math.max(0, 1 - u.hp / u.maxHp);
    const steps = Math.min(8, Math.floor(lostRatio * 10));
    base *= 1 + steps * 0.03;
  }
  return Math.max(10, base);
}

function pickWeightedTarget(
  enemies: RuntimeUnit[],
  rng: () => number,
  ignoreFront = false,
): RuntimeUnit {
  const alive = enemies.filter((e) => e.alive);
  const frontAlive = alive.filter((e) => e.snap.front);
  // 若前排存活且非破阵周，82% 概率优先攻击前排，18% 穿透至后排（但受仇恨权重调节）
  const pool = !ignoreFront && frontAlive.length && rng() < 0.82 ? frontAlive : alive;
  let total = 0;
  for (const e of pool) total += Math.max(0.2, e.snap.stats.aggro);
  let r = rng() * total;
  for (const e of pool) {
    r -= Math.max(0.2, e.snap.stats.aggro);
    if (r <= 0) return e;
  }
  return pool[pool.length - 1]!;
}

function pickMostFamousEnemy(enemies: RuntimeUnit[]): RuntimeUnit {
  return enemies
    .slice()
    .sort(
      (a, b) =>
        b.snap.person.attributes[3]!.score - a.snap.person.attributes[3]!.score ||
        b.atk - a.atk,
    )[0]!;
}

/**
 * 确定性 5v5 异步自动对战模拟器（客户端权威 / 前后端可共享）
 */
export function simulateBattle(
  lineupA: PvpSlotCard[],
  lineupB: PvpSlotCard[],
  seed: number,
  personsA?: PersonSnapshot[],
  personsB?: PersonSnapshot[],
  options: BattleSimOptions = {},
): BattleReport {
  const rng = randomFor(Math.abs(seed) || 1, 0x51a9c3d7);
  const weekRule = getWeeklyRuleById(options.weekRuleId);
  const tactic = getBattleTactic(options.tacticId);
  const ignoreFront = weekRule.id === 'pierce_veil';

  const unitsA = lineupA
    .slice(0, MAX_LINEUP_SLOTS)
    .sort((a, b) => a.slot - b.slot)
    .map((card, i) => buildBattleUnit(card, 'A', personsA?.[i]));
  const unitsB = lineupB
    .slice(0, MAX_LINEUP_SLOTS)
    .sort((a, b) => a.slot - b.slot)
    .map((card, i) => buildBattleUnit(card, 'B', personsB?.[i]));

  const modA = computeTeamSynergies(unitsA);
  const modB = computeTeamSynergies(unitsB);

  const makeRuntime = (u: BattleUnitSnapshot, mod: TeamMod): RuntimeUnit => {
    const passiveSet = new Set<SkillFamily>(u.passiveTraits.map((p) => p.family));
    let hpMult = 1 + mod.hpPct;
    let atkMult = 1 + mod.atkPct;
    let defMult = 1 + mod.defPct;
    let spdMult = 1 + mod.spdPct;
    let critAdd = mod.critAdd + (passiveSet.has('martial') ? 0.08 : 0);
    let bonusEnergy = 0;

    // 每周时空法则加成
    if (weekRule.id === 'frugal' && u.person.tier <= 1) {
      hpMult += 0.15;
      atkMult += 0.15;
      defMult += 0.15;
      spdMult += 0.15;
    } else if (
      weekRule.id === 'ancients' &&
      (u.eraBucket === 'ancient' || u.eraBucket === 'antiquity')
    ) {
      hpMult += 0.22;
      atkMult += 0.22;
    } else if (weekRule.id === 'modern_rush' && u.eraBucket === 'modern') {
      spdMult += 0.2;
      bonusEnergy += 25;
    } else if (weekRule.id === 'high_stakes') {
      critAdd += 0.1;
    }

    // 战前战术指令（仅作用于进攻方 A）
    if (u.side === 'A' && tactic?.id === 'blitz_charge') {
      bonusEnergy += 25;
    }

    const sideMod = u.side === 'A' ? options.sideAMod : options.sideBMod;
    const extra = sideMod?.unitMod?.(u);
    let dodgeAdd = 0;
    let extraShield = 0;
    let extraRegen = 0;
    if (extra) {
      hpMult += extra.hpMultAdd ?? 0;
      atkMult += extra.atkMultAdd ?? 0;
      defMult += extra.defMultAdd ?? 0;
      spdMult += extra.spdMultAdd ?? 0;
      critAdd += extra.critAdd ?? 0;
      dodgeAdd += extra.dodgeAdd ?? 0;
      bonusEnergy += extra.startEnergyAdd ?? 0;
      extraShield += extra.initShieldAdd ?? 0;
      extraRegen += extra.regenAdd ?? 0;
    }

    const maxHp = Math.max(20, Math.round(u.stats.maxHp * Math.max(0.25, hpMult)));
    const atk = Math.max(4, Math.round(u.stats.atk * Math.max(0.25, atkMult)));
    const def = Math.max(1, Math.round(u.stats.def * Math.max(0.2, defMult)));
    const spd = Math.max(20, Math.round(u.stats.spd * Math.max(0.3, spdMult)));
    const crit = clamp(u.stats.crit + critAdd, 0.03, 0.78);
    const dodge = clamp(u.stats.dodge + mod.dodgeAdd + dodgeAdd, 0.02, 0.42);
    const energyOverride = sideMod?.initialEnergyByKey?.[u.card.key];
    const startEnergy = clamp(
      mod.startEnergy + (u.hasEarlyTalent ? 45 : 0) + bonusEnergy + (energyOverride ?? 0),
      0,
      100,
    );
    const tacticShield =
      u.side === 'A' && tactic?.id === 'iron_bastion' && u.front ? Math.round(maxHp * 0.22) : 0;
    const pctShield = extra?.initShieldPct ? Math.round(maxHp * extra.initShieldPct) : 0;
    const initRatio = sideMod?.initialHpRatioByKey?.[u.card.key];
    const startHp =
      typeof initRatio === 'number' && Number.isFinite(initRatio)
        ? Math.max(1, Math.min(maxHp, Math.round(maxHp * clamp(initRatio, 0.01, 1))))
        : maxHp;

    return {
      snap: u,
      mod,
      passiveSet,
      maxHp,
      hp: startHp,
      shield: u.stats.initShield + tacticShield + extraShield + pctShield,
      atk,
      def,
      spd,
      crit,
      dodge,
      regen: Math.max(0, u.stats.regen + extraRegen),
      energy: startEnergy,
      gauge: 0,
      alive: true,
      atkBuff: 0,
      atkBuffTurns: 0,
      atkDebuff: 0,
      atkDebuffTurns: 0,
      vulnerable: 0,
      vulnerableTurns: 0,
      grievous: 0,
      grievousTurns: 0,
      careEmergencyUsed: false,
      undyingReady: u.primarySkill.family === 'grit' && u.primarySkill.tier >= 2,
      undyingUsed: false,
      wishUsed: false,
      damageDealt: 0,
      healingDone: 0,
      damageTaken: 0,
      kills: 0,
    };
  };

  const rtA = unitsA.map((u) => makeRuntime(u, modA));
  const rtB = unitsB.map((u) => makeRuntime(u, modB));
  const all = [...rtA, ...rtB];

  // 艺术副被动（余音绕梁）：开局为最多 2 名其他友军额外提供 +12 初始能量
  for (const team of [rtA, rtB]) {
    for (const u of team) {
      if (!u.passiveSet.has('arts')) continue;
      const others = team.filter((a) => a !== u).slice(0, 2);
      for (const ally of others) {
        ally.energy = Math.min(95, ally.energy + 12);
      }
    }
  }

  // 把羁绊加成后的最终 maxHp/atk 写回初始快照用于 UI 展示
  for (const rt of all) {
    rt.snap = {
      ...rt.snap,
      stats: {
        ...rt.snap.stats,
        maxHp: rt.maxHp,
        atk: rt.atk,
        def: rt.def,
        spd: rt.spd,
        crit: rt.crit,
        dodge: rt.dodge,
      },
    };
  }

  const events: BattleEvent[] = [];
  let seq = 0;
  let round = 1;

  const pushEvent = (ev: Omit<BattleEvent, 'seq' | 'states'>) => {
    events.push({ ...ev, seq: ++seq, states: captureStates(all) });
  };

  const alliesOf = (side: BattleSide) => (side === 'A' ? rtA : rtB);
  const enemiesOf = (side: BattleSide) => (side === 'A' ? rtB : rtA);
  const aliveCount = (list: RuntimeUnit[]) => list.filter((u) => u.alive).length;

  const healUnit = (target: RuntimeUnit, rawAmount: number, healer?: RuntimeUnit): number => {
    if (!target.alive || rawAmount <= 0) return 0;
    const mult = target.grievous > 0 ? Math.max(0.2, 1 - target.grievous) : 1;
    const effective = Math.max(1, Math.round(rawAmount * mult));
    const actual = Math.min(target.maxHp - target.hp, effective);
    target.hp = Math.min(target.maxHp, target.hp + effective);
    if (healer && actual > 0) healer.healingDone += actual;
    return Math.max(0, actual);
  };

  const pickTargetFor = (actor: RuntimeUnit, enemies: RuntimeUnit[]): RuntimeUnit => {
    if (actor.snap.side === 'A' && tactic?.id === 'focus_fame' && round <= 3) {
      return pickMostFamousEnemy(enemies);
    }
    return pickWeightedTarget(enemies, rng, ignoreFront);
  };

  pushEvent({
    round: 1,
    type: 'start',
    text: `对决开始！我方 ${rtA.length} 人 vs 对手 ${rtB.length} 人`,
  });

  if (weekRule.id !== 'balanced') {
    pushEvent({
      round: 1,
      type: 'tactic',
      text: `🌌 本周法则【${weekRule.name}】：${weekRule.desc}`,
    });
  }
  if (tactic) {
    pushEvent({
      round: 1,
      type: 'tactic',
      text: `🚩 我方战术【${tactic.name}】：${tactic.desc}`,
    });
  }

  const applyDamage = (
    attacker: RuntimeUnit | null,
    target: RuntimeUnit,
    rawDmg: number,
    opts: {
      ignoreDefRatio?: number;
      canDodge?: boolean;
      canCrit?: boolean;
      skillName?: string;
      skillFamily?: SkillFamily;
      isFatigue?: boolean;
    } = {},
  ): { dealt: number; dodged: boolean; crit: boolean } => {
    if (!target.alive) return { dealt: 0, dodged: false, crit: false };

    if (opts.canDodge && rng() < target.dodge) {
      pushEvent({
        round,
        type: 'dodge',
        actorUid: attacker?.snap.uid,
        targetUid: target.snap.uid,
        text: `${target.snap.displayName} 灵巧闪避了 ${attacker?.snap.displayName ?? ''} 的攻击！`,
      });
      return { dealt: 0, dodged: true, crit: false };
    }

    let crit = false;
    let dmg = rawDmg;
    if (attacker && opts.canCrit && rng() < attacker.crit) {
      crit = true;
      // 幸福提供抗暴韧性，略微削弱暴击倍率
      const happySoft = softStat(target.snap.person.attributes[2]!.score);
      const critMult = clamp(1.62 - (happySoft - 50) * 0.0022, 1.32, 1.68);
      dmg *= critMult;
    }

    if (!opts.isFatigue) {
      const passivePen =
        (attacker?.passiveSet.has('tech') ? 0.15 : 0) +
        (crit && attacker?.passiveSet.has('martial') ? 0.15 : 0);
      const pen = clamp((attacker?.mod.armorPen ?? 0) + (opts.ignoreDefRatio ?? 0) + passivePen, 0, 0.85);
      const effDef = target.def * (1 - pen);
      dmg *= 100 / (100 + effDef);
      if (target.vulnerable > 0) {
        dmg *= 1 + target.vulnerable;
      }
      if (
        attacker &&
        attacker.snap.side === 'A' &&
        tactic?.id === 'focus_fame' &&
        round <= 3
      ) {
        const aliveEnemies = enemiesOf('A').filter((e) => e.alive);
        if (aliveEnemies.length && target === pickMostFamousEnemy(aliveEnemies)) {
          dmg *= 1.18;
        }
      }
      if (target.snap.side === 'A' && tactic?.id === 'iron_bastion' && round === 1) {
        dmg *= 0.8;
      }
      if (round >= FATIGUE_START_ROUND) {
        dmg *= 1 + (round - FATIGUE_START_ROUND + 1) * 0.18;
      }
      dmg *= 0.94 + rng() * 0.12;
    }

    const totalDmg = Math.max(1, Math.round(dmg));
    let remainingDmg = totalDmg;
    if (target.shield > 0 && !opts.isFatigue) {
      const absorbed = Math.min(target.shield, remainingDmg);
      target.shield -= absorbed;
      remainingDmg -= absorbed;
    }

    const prevHp = target.hp;
    target.hp = Math.max(0, target.hp - remainingDmg);
    target.damageTaken += totalDmg;
    if (attacker) {
      attacker.damageDealt += totalDmg;
      if (attacker.mod.lifesteal > 0 && remainingDmg > 0) {
        const ls = Math.max(1, Math.round(remainingDmg * attacker.mod.lifesteal));
        healUnit(attacker, ls, attacker);
      }
    }
    if (!opts.isFatigue) {
      const energyGain = 20 + (target.passiveSet.has('trade') ? 8 : 0);
      target.energy = Math.min(100, target.energy + energyGain);
    }

    // 锁血检查
    let triggeredUndying = false;
    if (target.hp <= 0 && target.undyingReady && !target.undyingUsed && !opts.isFatigue) {
      target.hp = 1;
      target.undyingReady = false;
      target.undyingUsed = true;
      triggeredUndying = true;
    }

    if (!opts.isFatigue) {
      pushEvent({
        round,
        type: opts.skillName ? 'skill' : 'attack',
        actorUid: attacker?.snap.uid,
        targetUid: target.snap.uid,
        value: totalDmg,
        crit,
        skillName: opts.skillName,
        skillFamily: opts.skillFamily,
        text: opts.skillName
          ? `${attacker?.snap.displayName} 施放【${opts.skillName}】对 ${target.snap.displayName} 造成 ${totalDmg}${crit ? ' 暴击' : ''} 伤害`
          : `${attacker?.snap.displayName} 攻击 ${target.snap.displayName}，造成 ${totalDmg}${crit ? ' 暴击' : ''} 伤害`,
      });
    }

    if (triggeredUndying) {
      pushEvent({
        round,
        type: 'undying',
        actorUid: target.snap.uid,
        targetUid: target.snap.uid,
        value: 1,
        text: `${target.snap.displayName} 触发【不屈意志】，咬牙保留 1 点生命！`,
      });
    }

    // 照护副被动（仁心守望）：首次生命跌破 45% 时急救自身与最低血友军
    if (
      target.hp > 0 &&
      target.hp <= target.maxHp * 0.45 &&
      target.passiveSet.has('care') &&
      !target.careEmergencyUsed &&
      !opts.isFatigue
    ) {
      target.careEmergencyUsed = true;
      const healAmt = Math.round(target.maxHp * 0.12);
      const lowestAlly = alliesOf(target.snap.side)
        .filter((a) => a.alive && a !== target)
        .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
      const healedTargets = lowestAlly ? [target, lowestAlly] : [target];
      for (const ht of healedTargets) {
        healUnit(ht, healAmt, target);
      }
      pushEvent({
        round,
        type: 'heal',
        actorUid: target.snap.uid,
        targetUids: healedTargets.map((t) => t.snap.uid),
        value: healAmt,
        text: `💚 ${target.snap.displayName} 触发被动【仁心守望】，急救 ${healedTargets.map((t) => t.snap.displayName).join('、')}！`,
      });
    }

    // 反伤
    if (attacker && attacker.alive && target.mod.thorns > 0 && !opts.isFatigue && remainingDmg > 0) {
      const thornDmg = Math.max(1, Math.round(remainingDmg * target.mod.thorns));
      attacker.hp = Math.max(1, attacker.hp - thornDmg);
      target.damageDealt += thornDmg;
    }

    // 阵亡与“未竟心愿”亡语
    if (target.hp <= 0 && prevHp > 0) {
      target.alive = false;
      if (attacker) attacker.kills += 1;
      pushEvent({
        round,
        type: 'death',
        actorUid: attacker?.snap.uid,
        targetUid: target.snap.uid,
        text: `${target.snap.displayName} 退出战场`,
      });

      if (target.snap.hasWishBurst && !target.wishUsed) {
        target.wishUsed = true;
        const livingAllies = alliesOf(target.snap.side).filter((a) => a.alive);
        if (livingAllies.length) {
          const wishKind = target.snap.person.wishKind ?? '';
          const wishShort = (target.snap.person.wish ?? '').slice(0, 18);
          if (['heal', 'care', 'food', 'longLife', 'familyLives'].includes(wishKind)) {
            let totalHeal = 0;
            for (const ally of livingAllies) {
              const h = Math.round(ally.maxHp * 0.14);
              totalHeal += healUnit(ally, h, target);
            }
            pushEvent({
              round,
              type: 'wish',
              actorUid: target.snap.uid,
              targetUids: livingAllies.map((a) => a.snap.uid),
              value: Math.round(totalHeal / livingAllies.length),
              text: `✨ ${target.snap.displayName} 留下未竟心愿「${wishShort}…」，为全体友军回复生命！`,
            });
          } else {
            for (const ally of livingAllies) {
              ally.atkBuff = Math.max(ally.atkBuff, 0.18);
              ally.atkBuffTurns = Math.max(ally.atkBuffTurns, 2);
              ally.shield += Math.round(ally.maxHp * 0.1);
            }
            pushEvent({
              round,
              type: 'wish',
              actorUid: target.snap.uid,
              targetUids: livingAllies.map((a) => a.snap.uid),
              text: `✨ ${target.snap.displayName} 留下未竟心愿「${wishShort}…」，鼓舞全体友军并赋予护盾！`,
            });
          }
        }
      }
    }

    return { dealt: totalDmg, dodged: false, crit };
  };

  const castUltimate = (actor: RuntimeUnit): void => {
    const skill = actor.snap.primarySkill;
    const enemies = enemiesOf(actor.snap.side).filter((e) => e.alive);
    const allies = alliesOf(actor.snap.side).filter((a) => a.alive);
    if (!enemies.length) return;

    actor.energy = 0;
    const tierScale = 1 + skill.tier * 0.12; // tier 0..4 => 1.00 .. 1.48
    const baseAtk = effectiveAtk(actor);

    switch (skill.family) {
      case 'martial': {
        const target = pickTargetFor(actor, enemies);
        applyDamage(actor, target, baseAtk * 1.48 * tierScale, {
          ignoreDefRatio: 0.35,
          canDodge: true,
          canCrit: true,
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'martial',
        });
        break;
      }
      case 'strategy': {
        // 锁定残血或最高攻敌方，施加减攻与易伤
        const target = enemies
          .slice()
          .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || b.atk - a.atk)[0]!;
        target.atkDebuff = Math.max(target.atkDebuff, 0.18);
        target.atkDebuffTurns = Math.max(target.atkDebuffTurns, 2);
        target.vulnerable = Math.max(target.vulnerable, 0.2);
        target.vulnerableTurns = Math.max(target.vulnerableTurns, 2);
        applyDamage(actor, target, baseAtk * 1.38 * tierScale, {
          ignoreDefRatio: 0.2,
          canDodge: false,
          canCrit: true,
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'strategy',
        });
        break;
      }
      case 'arts': {
        const boost = 0.14 + skill.tier * 0.03;
        for (const ally of allies) {
          ally.atkBuff = Math.max(ally.atkBuff, boost);
          ally.atkBuffTurns = Math.max(ally.atkBuffTurns, 2);
          if (ally !== actor) ally.energy = Math.min(100, ally.energy + 18);
        }
        pushEvent({
          round,
          type: 'buff',
          actorUid: actor.snap.uid,
          targetUids: allies.map((a) => a.snap.uid),
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'arts',
          text: `${actor.snap.displayName} 施放【${skill.name}】，全体友军攻击 +${Math.round(boost * 100)}% 并充能！`,
        });
        const target = pickTargetFor(actor, enemies);
        applyDamage(actor, target, baseAtk * 0.92 * tierScale, {
          canDodge: true,
          canCrit: true,
          skillName: `${skill.name}·余韵`,
          skillFamily: 'arts',
        });
        break;
      }
      case 'craft': {
        const targets = allies
          .slice()
          .sort((a, b) => Number(b.snap.front) - Number(a.snap.front) || a.hp / a.maxHp - b.hp / b.maxHp)
          .slice(0, 2);
        const shieldVal = Math.round(baseAtk * 1.45 * tierScale);
        for (const ally of targets) {
          ally.shield += shieldVal;
        }
        pushEvent({
          round,
          type: 'shield',
          actorUid: actor.snap.uid,
          targetUids: targets.map((t) => t.snap.uid),
          value: shieldVal,
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'craft',
          text: `${actor.snap.displayName} 施放【${skill.name}】，为 ${targets.map((t) => t.snap.displayName).join('、')} 构筑 ${shieldVal} 护盾！`,
        });
        break;
      }
      case 'care': {
        const targets = allies
          .slice()
          .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)
          .slice(0, 2);
        const healVal = Math.round(baseAtk * 1.35 * tierScale);
        for (const ally of targets) {
          healUnit(ally, healVal, actor);
        }
        pushEvent({
          round,
          type: 'heal',
          actorUid: actor.snap.uid,
          targetUids: targets.map((t) => t.snap.uid),
          value: healVal,
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'care',
          text: `${actor.snap.displayName} 施放【${skill.name}】，治疗 ${targets.map((t) => t.snap.displayName).join('、')} ${healVal} 生命！`,
        });
        break;
      }
      case 'trade': {
        const target = enemies.slice().sort((a, b) => b.energy - a.energy || b.shield - a.shield)[0]!;
        const stolen = Math.min(28, target.energy);
        target.energy = Math.max(0, target.energy - stolen);
        target.shield = Math.floor(target.shield * 0.45);
        actor.energy = Math.min(100, actor.energy + stolen);
        applyDamage(actor, target, baseAtk * 1.25 * tierScale, {
          canDodge: false,
          canCrit: true,
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'trade',
        });
        break;
      }
      case 'tech': {
        const aoeDmg = baseAtk * 0.72 * tierScale;
        for (const target of enemies) {
          if (!target.alive) continue;
          target.grievous = Math.max(target.grievous, 0.45);
          target.grievousTurns = Math.max(target.grievousTurns, 2);
          applyDamage(actor, target, aoeDmg, {
            ignoreDefRatio: 0.45,
            canDodge: false,
            canCrit: true,
            skillName: `${skill.name}·${skill.tagName}`,
            skillFamily: 'tech',
          });
        }
        break;
      }
      case 'grit': {
        const target = pickTargetFor(actor, enemies);
        const selfHeal = Math.round((actor.maxHp - actor.hp) * 0.22 + actor.maxHp * 0.08);
        healUnit(actor, selfHeal, actor);
        if (!actor.undyingUsed) actor.undyingReady = true;
        applyDamage(actor, target, baseAtk * 1.32 * tierScale, {
          canDodge: true,
          canCrit: true,
          skillName: `${skill.name}·${skill.tagName}`,
          skillFamily: 'grit',
        });
        break;
      }
      default: {
        const target = pickTargetFor(actor, enemies);
        actor.shield += Math.round(actor.maxHp * 0.1);
        applyDamage(actor, target, baseAtk * 1.35, {
          canDodge: true,
          canCrit: true,
          skillName: skill.name,
          skillFamily: 'ordinary',
        });
        break;
      }
    }
  };

  // 主循环：每回合按速度推进 ATB，所有存活单位大致行动 1 次为一轮
  for (round = 1; round <= MAX_BATTLE_ROUNDS; round++) {
    if (!aliveCount(rtA) || !aliveCount(rtB)) break;

    pushEvent({ round, type: 'round', text: `── 第 ${round} 回合 ──` });

    // 百岁长者：每 3 回合全队攻击 +5%
    if (round > 1 && round % 3 === 1) {
      for (const side of ['A', 'B'] as const) {
        const team = alliesOf(side);
        const elder = team.find((u) => u.alive && u.snap.isElder);
        if (elder) {
          for (const ally of team) {
            if (ally.alive) ally.atk = Math.round(ally.atk * 1.05);
          }
          pushEvent({
            round,
            type: 'elder',
            actorUid: elder.snap.uid,
            targetUids: team.filter((a) => a.alive).map((a) => a.snap.uid),
            text: `⏳ ${elder.snap.displayName}【岁月沉淀】生效，全队攻击永久 +5%！`,
          });
        }
      }
    }

    // 第 4 回合战术指令：生生不息
    if (round === 4 && tactic?.id === 'triage_protocol') {
      const livingAllies = rtA.filter((u) => u.alive);
      if (livingAllies.length) {
        let totalHeal = 0;
        for (const ally of livingAllies) {
          ally.atkDebuff = 0;
          ally.atkDebuffTurns = 0;
          ally.vulnerable = 0;
          ally.vulnerableTurns = 0;
          totalHeal += healUnit(ally, Math.round(ally.maxHp * 0.14));
        }
        pushEvent({
          round,
          type: 'tactic',
          targetUids: livingAllies.map((a) => a.snap.uid),
          value: Math.round(totalHeal / livingAllies.length),
          text: `🚩 战术【生生不息】触发，我方全员回复生命并净化负面状态！`,
        });
      }
    }

    // 时光加速（第 11 回合起扣血防止无限拖平）
    if (round >= FATIGUE_START_ROUND) {
      const pct = 0.06 + (round - FATIGUE_START_ROUND) * 0.025;
      for (const u of all) {
        if (!u.alive) continue;
        const loss = Math.max(10, Math.round(u.maxHp * pct));
        applyDamage(null, u, loss, { isFatigue: true });
      }
      pushEvent({
        round,
        type: 'fatigue',
        text: `⚡ 时光加速（第 ${round} 回合）：双方伤害飙升并流失 ${Math.round(pct * 100)}% 生命！`,
      });
      if (!aliveCount(rtA) || !aliveCount(rtB)) break;
    }

    // 本回合行动队列：基于速度 + 微弱随机先手
    const turnOrder = all
      .filter((u) => u.alive)
      .map((u) => {
        const spdMult = u.snap.side === 'A' && round === 1 && tactic?.id === 'blitz_charge' ? 1.15 : 1;
        return { u, roll: u.spd * spdMult * (0.95 + rng() * 0.1) };
      })
      .sort((a, b) => b.roll - a.roll)
      .map((x) => x.u);

    for (const actor of turnOrder) {
      if (!actor.alive) continue;
      if (!aliveCount(rtA) || !aliveCount(rtB)) break;

      // 幸福续航回血
      if (actor.hp < actor.maxHp && actor.regen > 0) {
        healUnit(actor, actor.regen, actor);
      }

      actor.energy = Math.min(100, actor.energy + 15);

      if (actor.energy >= 100) {
        castUltimate(actor);
      } else {
        const enemies = enemiesOf(actor.snap.side).filter((e) => e.alive);
        if (!enemies.length) break;
        const target = pickTargetFor(actor, enemies);
        actor.energy = Math.min(100, actor.energy + 35);
        const res = applyDamage(actor, target, effectiveAtk(actor), {
          canDodge: true,
          canCrit: true,
        });
        if (!res.dodged && target.alive) {
          if (actor.passiveSet.has('strategy') && rng() < 0.4) {
            target.vulnerable = Math.max(target.vulnerable, 0.15);
            target.vulnerableTurns = Math.max(target.vulnerableTurns, 1);
          }
          if (actor.passiveSet.has('tech') && rng() < 0.35) {
            target.grievous = Math.max(target.grievous, 0.45);
            target.grievousTurns = Math.max(target.grievousTurns, 1);
          }
        }
      }

      // 营造副被动（巧工护心）：行动后为最低血前排（或自身）加 6% 最大生命护盾
      if (actor.alive && actor.passiveSet.has('craft')) {
        const livingAllies = alliesOf(actor.snap.side).filter((a) => a.alive);
        const frontLowest = livingAllies
          .filter((a) => a.snap.front)
          .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        const shieldTarget = frontLowest ?? actor;
        shieldTarget.shield += Math.round(actor.maxHp * 0.06);
      }

      // 回合结束衰减临时 Buff/Debuff
      if (actor.atkBuffTurns > 0) {
        actor.atkBuffTurns--;
        if (actor.atkBuffTurns === 0) actor.atkBuff = 0;
      }
      if (actor.atkDebuffTurns > 0) {
        actor.atkDebuffTurns--;
        if (actor.atkDebuffTurns === 0) actor.atkDebuff = 0;
      }
      if (actor.vulnerableTurns > 0) {
        actor.vulnerableTurns--;
        if (actor.vulnerableTurns === 0) actor.vulnerable = 0;
      }
      if (actor.grievousTurns > 0) {
        actor.grievousTurns--;
        if (actor.grievousTurns === 0) actor.grievous = 0;
      }
    }
  }

  const finalRound = Math.min(round, MAX_BATTLE_ROUNDS);
  const aliveA = aliveCount(rtA);
  const aliveB = aliveCount(rtB);
  let winner: BattleSide | 'draw';
  if (aliveA > 0 && aliveB === 0) winner = 'A';
  else if (aliveB > 0 && aliveA === 0) winner = 'B';
  else {
    const ratioA = rtA.reduce((s, u) => s + u.hp, 0) / Math.max(1, rtA.reduce((s, u) => s + u.maxHp, 0));
    const ratioB = rtB.reduce((s, u) => s + u.hp, 0) / Math.max(1, rtB.reduce((s, u) => s + u.maxHp, 0));
    if (Math.abs(ratioA - ratioB) < 0.005) winner = 'draw';
    else winner = ratioA > ratioB ? 'A' : 'B';
  }

  const summaries: BattleUnitSummary[] = all.map((u) => ({
    uid: u.snap.uid,
    cardKey: u.snap.card.key,
    side: u.snap.side,
    slot: u.snap.slot,
    displayName: u.snap.displayName,
    tier: u.snap.person.tier,
    damageDealt: u.damageDealt,
    healingDone: u.healingDone,
    damageTaken: u.damageTaken,
    kills: u.kills,
    alive: u.alive,
    hpLeft: Math.max(0, Math.round(u.hp)),
    maxHp: u.maxHp,
  }));

  const mvpCandidates = summaries
    .filter((s) => (winner === 'draw' ? true : s.side === winner))
    .sort(
      (a, b) =>
        b.damageDealt + b.healingDone * 1.15 + b.kills * 180 -
        (a.damageDealt + a.healingDone * 1.15 + a.kills * 180),
    );
  const mvpUid = mvpCandidates[0]?.uid ?? null;

  pushEvent({
    round: finalRound,
    type: 'end',
    text:
      winner === 'A'
        ? `🏆 胜利！共激战 ${finalRound} 回合`
        : winner === 'B'
          ? `💀 惜败，共激战 ${finalRound} 回合`
          : `🤝 平局！双方势均力敌`,
  });

  return {
    seed,
    winner,
    rounds: finalRound,
    weekRule,
    ...(tactic ? { tacticId: tactic.id } : {}),
    unitsA: rtA.map((r) => r.snap),
    unitsB: rtB.map((r) => r.snap),
    synergiesA: modA.synergies,
    synergiesB: modB.synergies,
    events,
    summaries,
    mvpUid,
  };
}

/**
 * 智能自动配队：在预算上限内挑选最多 5 张不同人物，按坦克/输出自动分配前排(0-1)与后排(2-4)
 */
export function autoBuildLineup(
  keys: string[],
  cardWishes: Record<string, number> = {},
  nameOverrides: Record<string, string> = {},
  budget = ARENA_BUDGET,
): PvpSlotCard[] {
  const candidates: {
    key: string;
    id: number;
    person: PersonSnapshot;
    cost: number;
    power: number;
    tankScore: number;
    valueRatio: number;
  }[] = [];

  const seenId = new Set<number>();
  for (const key of keys) {
    try {
      const id = Number(key.split(':')[0]);
      if (!Number.isFinite(id) || seenId.has(id)) continue;
      const slotCard: PvpSlotCard = {
        key,
        slot: 0,
        ...(cardWishes[key] ? { wishId: cardWishes[key] } : {}),
        ...(nameOverrides[key] ? { nameOverride: nameOverrides[key] } : {}),
      };
      const unit = buildBattleUnit(slotCard, 'A');
      seenId.add(id);
      candidates.push({
        key,
        id,
        person: unit.person,
        cost: unit.stats.cost,
        power: unit.stats.power,
        tankScore: unit.stats.maxHp + unit.stats.def * 4 + (unit.isChild ? -500 : 0),
        valueRatio: unit.stats.power / Math.max(20, unit.stats.cost),
      });
    } catch {
      /* ignore */
    }
  }

  if (!candidates.length) return [];

  // 先选 1~2 张高战力核心，再用高性价比卡填满至 5 人
  const byPower = candidates.slice().sort((a, b) => b.power - a.power);
  const byValue = candidates.slice().sort((a, b) => b.valueRatio - a.valueRatio);

  const picked: typeof candidates = [];
  const used = new Set<string>();
  let spent = 0;

  const tryPick = (c: (typeof candidates)[number], reserveSlots: number): boolean => {
    if (used.has(c.key) || picked.length >= MAX_LINEUP_SLOTS) return false;
    const minNeededForRest = reserveSlots * 45;
    if (spent + c.cost + minNeededForRest > budget) return false;
    picked.push(c);
    used.add(c.key);
    spent += c.cost;
    return true;
  };

  // 先挑最多 2 位高战核心（保留后续槽位最低预算）
  for (const c of byPower) {
    if (picked.length >= 2) break;
    const remainTarget = Math.min(candidates.length, MAX_LINEUP_SLOTS) - picked.length - 1;
    tryPick(c, Math.max(0, remainTarget));
  }
  // 再用性价比最高的卡补齐
  for (const c of byValue) {
    if (picked.length >= MAX_LINEUP_SLOTS) break;
    if (used.has(c.key)) continue;
    if (spent + c.cost <= budget) {
      picked.push(c);
      used.add(c.key);
      spent += c.cost;
    }
  }
  // 若预算还有空余且没满 5 人，按最低费补足
  if (picked.length < MAX_LINEUP_SLOTS) {
    for (const c of candidates.slice().sort((a, b) => a.cost - b.cost)) {
      if (picked.length >= MAX_LINEUP_SLOTS) break;
      if (used.has(c.key)) continue;
      if (spent + c.cost <= budget) {
        picked.push(c);
        used.add(c.key);
        spent += c.cost;
      }
    }
  }
  // 如果连一张都没选进（极端低预算），兜底选最便宜的一张
  if (!picked.length) {
    picked.push(candidates.slice().sort((a, b) => a.cost - b.cost)[0]!);
  }

  // 最肉的前 2 张放前排 (0, 1)，其余放后排 (2, 3, 4)
  const frontCount = Math.min(2, picked.length);
  const sortedTank = picked.slice().sort((a, b) => b.tankScore - a.tankScore);
  const front = sortedTank.slice(0, frontCount);
  const back = sortedTank.slice(frontCount).sort((a, b) => b.power - a.power);

  const result: PvpSlotCard[] = [];
  front.forEach((c, i) => {
    result.push({
      key: c.key,
      slot: i,
      ...(cardWishes[c.key] ? { wishId: cardWishes[c.key] } : {}),
      ...(nameOverrides[c.key] ? { nameOverride: nameOverrides[c.key] } : {}),
    });
  });
  back.forEach((c, i) => {
    result.push({
      key: c.key,
      slot: 2 + i,
      ...(cardWishes[c.key] ? { wishId: cardWishes[c.key] } : {}),
      ...(nameOverrides[c.key] ? { nameOverride: nameOverrides[c.key] } : {}),
    });
  });
  return result;
}

export interface AsyncOpponent {
  uid: number; // 0 = 系统旅人
  name: string;
  rating: number;
  lv: number;
  wins: number;
  losses: number;
  lineup: PvpSlotCard[];
  totalCost: number;
  isBot: boolean;
  tagline?: string;
}

const BOT_ARCHETYPES = [
  { name: '市井行旅团', tagline: '高性价比平民快攻', tiers: [0, 0, 1, 1, 0], famousCount: 0 },
  { name: '丝路驼队', tagline: '跨洲旅人均衡阵', tiers: [1, 1, 1, 2, 0], famousCount: 0 },
  { name: '古典学园', tagline: '高智谋略精准打击', tiers: [2, 1, 1, 2, 1], famousCount: 1 },
  { name: '霓虹极客社', tagline: '现代科技先手暴击', tiers: [2, 2, 1, 1, 1], famousCount: 1 },
  { name: '群星议会', tagline: '历史名宿压阵', tiers: [3, 2, 1, 1, 0], famousCount: 2 },
  { name: '百亿守望者', tagline: '至臻传奇核心队', tiers: [4, 2, 1, 0, 0], famousCount: 2 },
];

function pickBotCard(tier: number, wantFamous: boolean, rng: () => number): PvpSlotCard | null {
  if (wantFamous && HISTORICAL_ROWS.length) {
    for (let i = 0; i < 40; i++) {
      const row = HISTORICAL_ROWS[Math.floor(rng() * HISTORICAL_ROWS.length)]!;
      const id = identityOf(row[0]);
      const age = Math.floor(id.maxAge * (0.45 + rng() * 0.4));
      const p = snapshot(id, age);
      if (p.tier >= Math.max(1, tier - 1) && p.tier <= tier + 1) {
        return { key: personKey(p), slot: 0 };
      }
    }
  }
  const block = GIFT_BLOCKS.find(([t]) => t === tier);
  for (let i = 0; i < 40; i++) {
    const rawId = block ? giftId(giftSlotAt(tier, rng())) : 1 + Math.floor(rng() * TOTAL);
    const id = identityOf(rawId);
    if (id.historical) continue;
    const age = Math.floor(id.maxAge * (0.3 + rng() * 0.6));
    const p = snapshot(id, age);
    if (p.tier === tier || i > 28) {
      return { key: personKey(p), slot: 0 };
    }
  }
  return null;
}

/**
 * 为单机模式或在线人数不足时，按玩家当前分段生成 3 名真实卡池构成的异步旅人对手
 */
export function generateBotOpponents(myRating: number, seed: number, count = 3): AsyncOpponent[] {
  const rng = randomFor(Math.abs(seed) || 77, 0x2b7e1516);
  const out: AsyncOpponent[] = [];

  for (let idx = 0; idx < count; idx++) {
    const ratingOffset = Math.round((idx - 1) * 75 + (rng() - 0.5) * 60);
    const botRating = Math.max(750, myRating + ratingOffset);
    const bracket = clamp(
      Math.floor((botRating - 850) / 210) + (idx === 2 ? 1 : 0),
      0,
      BOT_ARCHETYPES.length - 1,
    );
    const arch = BOT_ARCHETYPES[bracket]!;

    const rawKeys: string[] = [];
    for (let k = 0; k < arch.tiers.length; k++) {
      const wantFamous = k < arch.famousCount;
      const picked = pickBotCard(arch.tiers[k]!, wantFamous, rng);
      if (picked && !rawKeys.includes(picked.key)) rawKeys.push(picked.key);
    }

    const lineup = autoBuildLineup(rawKeys, {}, {}, ARENA_BUDGET);
    const totalCost = lineupTotalCost(lineup);
    const wins = Math.max(1, Math.floor((botRating - 700) / 35 + rng() * 12));
    const losses = Math.max(0, Math.floor(wins * (0.45 + rng() * 0.5)));

    out.push({
      uid: 0,
      name: `${arch.name} #${10 + Math.floor(rng() * 89)}`,
      rating: botRating,
      lv: Math.max(3, Math.floor(botRating / 45)),
      wins,
      losses,
      lineup,
      totalCost,
      isBot: true,
      tagline: arch.tagline,
    });
  }

  return out;
}

export function formatRarityKey(tier: number): string {
  return RARITIES[clamp(tier, 0, RARITIES.length - 1)]!.key;
}
