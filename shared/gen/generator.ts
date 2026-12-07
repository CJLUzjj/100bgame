import type {
  AbilityDef,
  AbilitySeedDef,
  HistoricalMeta,
  HistoricalRow,
  Identity,
  PersonAttributeList,
  PersonSnapshot,
  PlacementStats,
  RankSourceDef,
  RarityInfo,
  TalentTag,
} from '../types.js';
import {
  EXTRA_TRAITS,
  HISTORICAL_EDITORIAL_TALENTS,
  SKILLS,
  TRAITS,
} from '../data/editorialTalents.js';
import { FAMOUS_MERIT_BY_NAME } from '../data/historicalData.js';
import { ATTRIBUTE_QUANTILES, N_SCORE_X, SCORE_HISTOGRAM } from '../data/reservesData.js';
import {
  BIRTH_ANCHORS,
  BIRTH_GEOGRAPHY_ACCEPT,
  BIRTH_GEOGRAPHY_MASS,
  EPOCHS,
  LOCAL_TIMELINES,
  NATION_ALIAS,
  NATION_TL,
  NATIONS,
  PLACE_NATIONS,
  PROFILES,
  REGIONAL_WEIGHTS,
  REGIONS,
  TIMELINE_BY_COUNTRY,
  TIMELINE_BY_PLACE,
  type EpochRow,
} from '../data/worldData.js';
import {
  DRAW_WEIGHT,
  HISTORICAL_FAME_ORDER,
  HISTORICAL_OCCUPATIONS,
  HISTORICAL_ROWS,
  historicalById,
  retiredHistoricalIds,
} from './historicalBase.js';
import { NAME_LATIN, profileName } from './names.js';
import {
  CHIANG_ID,
  CHIANG_ROLES,
  clamp,
  HISTORICAL_BONUS,
  HISTORICAL_CATEGORIES,
  pick,
  PRESENT_MONTH,
  randomFor,
  tokens,
  TOTAL,
  TOTAL_BIG,
  weighted,
  WU_ZETIAN_ROLES,
} from './rng.js';
import { historicalProfile, wishFor } from './wishes.js';

export { HISTORICAL_ROWS, historicalById, retiredHistoricalIds, DRAW_WEIGHT };

export const RARITIES: RarityInfo[] = [
  { key: 'N', threshold: TOTAL, label: '常见', rank: '常见分布', short: '普通' },
  { key: 'R', threshold: 1_000_000_000, label: '稀有', rank: '前100分之一', short: '前百分之一' },
  { key: 'SR', threshold: 10_000_000, label: '超稀有', rank: '前10000分之一', short: '前万分之一' },
  { key: 'SSR', threshold: 100_000, label: '极稀有', rank: '前1000000分之一', short: '前百万分之一' },
  { key: 'UR', threshold: 1_000, label: '至臻', rank: '前100000000分之一', short: '前亿分之一' },
];

export const SCORE_A = 3415230401.7532887;
export const SCORE_Q = 0.632747328071192;
export const SCORE_B = SCORE_A * SCORE_Q;
export const TIER_X = [
  Infinity,
  SCORE_A,
  SCORE_A * SCORE_Q ** 2,
  SCORE_A * SCORE_Q ** 4,
  SCORE_A * SCORE_Q ** 6,
];
export const CARD_SCORE_THRESHOLDS = [0, 100, 120, 140, 160];

export function idForTicket(ticket: number): number {
  if (ticket < TOTAL) return ticket + 1;
  return HISTORICAL_ROWS[Math.floor((ticket - TOTAL) / HISTORICAL_BONUS)]![0];
}

export function drawId(): number {
  const sample = new Uint32Array(2);
  const space = 2 ** 53;
  const limit = space - (space % DRAW_WEIGHT);
  let id: number;
  do {
    let raw: number;
    do {
      crypto.getRandomValues(sample);
      raw = (sample[0]! & 0x1fffff) * 4294967296 + sample[1]!;
    } while (raw >= limit);
    id = idForTicket(raw % DRAW_WEIGHT);
  } while (retiredHistoricalIds.has(id));
  return id;
}

export const BIRTH_PERIODS: {
  begin: number;
  duration: number;
  last: number;
  epoch: EpochRow;
}[] = EPOCHS.map(([, epoch], i) => {
  const end = epoch[1] === 2027 ? 2026 * 12 + 11 : epoch[1] * 12;
  const duration = end - epoch[0] * 12;
  return { begin: epoch[0] * 12, duration, last: BIRTH_ANCHORS[i]!.at(-1)!, epoch };
});

const GOMPERTZ_B = 0.1;
const GOMPERTZ_MODE_SHIFT = 5.5;

export function gompertzAge(mean: number, u: number): number {
  const c = Math.exp(-GOMPERTZ_B * (mean + GOMPERTZ_MODE_SHIFT));
  return Math.log(Math.exp(15 * GOMPERTZ_B) - Math.log(u) / c) / GOMPERTZ_B;
}

export function gompertzSurvival(years: number, mean: number): number {
  if (years <= 15) return 1;
  const c = Math.exp(-GOMPERTZ_B * (mean + GOMPERTZ_MODE_SHIFT));
  return Math.exp(-c * (Math.exp(GOMPERTZ_B * years) - Math.exp(15 * GOMPERTZ_B)));
}

export function lifespanSurvival(months: number): number {
  if (months < 1) return 1;
  if (months >= 122 * 12) return 0;
  const underFive = 1 - Math.sqrt(Math.min(1, months / 59));
  const youth = clamp((months - 59) / 120, 0, 1);
  const young = 1 - (Math.sqrt(0.64 + 0.8 * youth) - 0.8) / 0.4;
  const years = (months + 0.5) / 12;
  let last = 0;
  let survival = 0;
  for (const { epoch, last: end } of BIRTH_PERIODS) {
    const [, , , , , infantRate, youngRate, mean] = epoch;
    const adult =
      months < 180
        ? 1
        : 0.491 * gompertzSurvival(years, mean + 1.8) + 0.509 * gompertzSurvival(years, mean - 1.8);
    survival +=
      ((end - last) / TOTAL) *
      (infantRate * underFive + youngRate * young + (1 - infantRate - youngRate) * adult);
    last = end;
  }
  return clamp(survival, 0, 1);
}

const lifeRankCache = new Map<number, number>();
export function lifeRank(months: number): number {
  if (!lifeRankCache.has(months)) lifeRankCache.set(months, 1 + lifespanSurvival(months) * TOTAL);
  return lifeRankCache.get(months)!;
}

export function cardX(
  attributes: { rank: number; scoreRank?: number }[],
  tags: TalentTag[],
  life: number | null | undefined,
  historical = false,
): number {
  let sum = 0;
  let count = 0;
  for (const item of attributes) {
    sum += Math.log(item.scoreRank ?? item.rank);
    count++;
  }
  if (!historical && life !== null && life !== undefined) {
    sum += Math.log(lifeRank(life));
    count++;
  }
  for (const tag of tags) {
    if (tag.tier >= 1) {
      sum += Math.log(tag.rank);
      count++;
    }
  }
  return Math.exp(sum / count);
}

export function scoreForX(x: number): number {
  if (x <= SCORE_A) return Math.floor(100 + (10 * Math.log(x / SCORE_A)) / Math.log(SCORE_Q) + 1e-9);
  let score = 0;
  while (score < 98 && score < N_SCORE_X.length && x < N_SCORE_X[score]!) score++;
  return score;
}

export const tierForX = (x: number): number => TIER_X.findLastIndex((limit) => x <= limit);

export function cardScore(
  attributes: { rank: number; scoreRank?: number }[],
  tags: TalentTag[],
  life: number | null,
): number {
  return scoreForX(cardX(attributes, tags, life));
}

export const cardTier = (score: number): number =>
  CARD_SCORE_THRESHOLDS.findLastIndex((threshold) => score >= threshold);

export function lifespanTier(months: number | null): number {
  if (months === null) return 0;
  return [94, 115, 120, 122].filter((years) => months >= years * 12).length;
}

export const ATTRIBUTES: RankSourceDef[] = ['体质', '智力', '幸福', '名气', '相貌', '运气'].map(
  (name, i) => {
    const rng = randomFor(18769 + i * 821, 0x6b55193d);
    let multiplier = 2 * Math.floor(rng() * (TOTAL / 2)) + 1;
    if (multiplier % 5 === 0) multiplier += 2;
    return { name, multiplier: BigInt(multiplier), offset: BigInt(Math.floor(rng() * TOTAL)) };
  },
);

export const naturalRankAt = (attribute: RankSourceDef, index: bigint): number =>
  Number((attribute.multiplier * index + attribute.offset) % TOTAL_BIG) + 1;

export const ABILITIES: AbilityDef[] = TRAITS.map(
  ([name, description, examples], seed): AbilitySeedDef => ({
    seed,
    name,
    description,
    examples,
  }),
)
  .concat(SKILLS, EXTRA_TRAITS)
  .map((ability) => {
    const rng = randomFor(7001 + ability.seed * 857, 0xbb67ae85);
    let multiplier = 2 * Math.floor(rng() * (TOTAL / 2)) + 1;
    if (multiplier % 5 === 0) multiplier += 2;
    return {
      ...ability,
      multiplier: BigInt(multiplier),
      offset: BigInt(Math.floor(rng() * TOTAL)),
    };
  });

export const ABILITY_INDEX_BY_NAME = new Map<string, number>(
  ABILITIES.map(({ name }, i) => [name, i]),
);

export const GIFT_MULT = 2654435761n;
export const GIFT_OFFSET = 7919n;
export const GIFT_BLOCKS: [number, number, number][] = [
  [4, 0, 2000],
  [3, 2000, 300000],
  [2, 302000, 20000000],
  [1, 20302000, 200000000],
  [4, 220302000, 1892],
];

export function giftSlotAt(tier: number, u: number): number {
  const blocks = GIFT_BLOCKS.filter(([t]) => t === tier);
  const total = blocks.reduce((s, b) => s + b[2], 0);
  let k = Math.floor(u * total);
  for (const [, first, count] of blocks) {
    if (k < count) return first + k;
    k -= count;
  }
  return blocks[0]![1];
}

const giftSlot = (index: bigint): number => Number((GIFT_MULT * index + GIFT_OFFSET) % TOTAL_BIG);

export function giftTierOf(index: bigint): number {
  const k = giftSlot(index);
  for (const [tier, first, count] of GIFT_BLOCKS) {
    if (k >= first && k < first + count) return tier;
  }
  return 0;
}

let giftIndex = -1n;
let giftOverrides: Map<number, number> | null = null;
const giftResolved = new Map<bigint, Map<number, number> | null>();
let giftCandidateList: { attrs: RankSourceDef[]; talents: AbilityDef[] } | null = null;

function giftCandidates(): { attrs: RankSourceDef[]; talents: AbilityDef[] } {
  if (!giftCandidateList) {
    ATTRIBUTES.forEach((a, i) => {
      a._g = i;
    });
    ABILITIES.forEach((a, i) => {
      a._g = 100 + i;
    });
    giftCandidateList = {
      attrs: [0, 1, 2, 4, 5].map((i) => ATTRIBUTES[i]!),
      talents: ABILITIES.filter((a) => !a.minAge),
    };
  }
  return giftCandidateList;
}

function giftBuild(tier: number, attempt: number, id: number): Map<number, number> {
  const { attrs, talents } = giftCandidates();
  const style = randomFor(id, 0x91f6)();
  const r = randomFor(id, 0x91f70000 + attempt);
  const map = new Map<number, number>();
  if (tier === 4 || style < 0.15) {
    const centre = 9.6 - 0.3 * attempt;
    for (const a of attrs) {
      map.set(a._g!, Math.max(1, Math.floor(10 ** (centre + (r() - 0.5) * 1.2))));
    }
    return map;
  }
  const n = 1 + (attempt % 3);
  const top = Math.log10(RARITIES[tier]!.threshold) + 1 - Math.floor(attempt / 3);
  const pool = (attrs as RankSourceDef[])
    .concat(
      talents
        .slice()
        .sort(() => r() - 0.5)
        .slice(0, 6),
    )
    .sort(() => r() - 0.5);
  for (let k = 0; k < n; k++) {
    map.set(pool[k]!._g!, Math.max(1, Math.floor(10 ** (top - r() * 1.5))));
  }
  return map;
}

export function giftFor(index: bigint): Map<number, number> | null {
  const tier = giftTierOf(index);
  if (!tier) return null;
  let found = giftResolved.get(index);
  if (found === undefined) {
    const id = Number(index) + 1;
    found = null;
    let fallback: Map<number, number> | null = null;
    for (let attempt = 0; attempt < 18 && !found; attempt++) {
      giftIndex = index;
      giftOverrides = giftBuild(tier, attempt, id);
      const identity = identityOf(id);
      for (const f of [0.3, 0.5, 0.7, 0.9]) {
        const t = snapshot(identity, Math.floor(identity.maxAge * f)).tier;
        if (t === tier) {
          found = giftOverrides;
          break;
        }
        if (t > tier && !fallback) fallback = giftOverrides;
      }
    }
    found = found ?? fallback ?? giftOverrides;
    if (giftResolved.size > 4000) giftResolved.delete(giftResolved.keys().next().value!);
    giftResolved.set(index, found);
  }
  return found;
}

export function rankAt(attribute: RankSourceDef, index: bigint): number {
  if (index !== giftIndex) {
    giftIndex = index;
    giftOverrides = null;
    const g = giftFor(index);
    giftIndex = index;
    giftOverrides = g;
  }
  if (giftOverrides && attribute._g !== undefined) {
    const rank = giftOverrides.get(attribute._g);
    if (rank !== undefined) return rank;
  }
  return naturalRankAt(attribute, index);
}

export function scoreForRank(rank: number): number {
  const cutoff = RARITIES[1]!.threshold;
  if (rank >= cutoff) return Math.floor((TOTAL - rank) / cutoff);
  return Math.floor(99 + 10 * Math.log10(cutoff / rank) + 1e-10);
}

export const percentileOfRank = (rank: number): number => ((TOTAL - rank) * 100) / TOTAL;
export const rankForPercentile = (pct: number): number =>
  clamp(Math.round(TOTAL * (1 - pct / 100)), 1, TOTAL);
export const tierForRank = (rank: number): number =>
  RARITIES.findLastIndex((rarity) => rank <= rarity.threshold);

export function rankForScore(score: number): number {
  if (score < 99) return rankForPercentile(score + 0.25);
  return Math.max(1, Math.floor(RARITIES[1]!.threshold * 10 ** ((99 - score) / 10)));
}

export function attributePercentile(axis: number, score: number): number {
  const quantiles = ATTRIBUTE_QUANTILES[axis]!;
  if (!quantiles.length) return clamp(score, 0, 98.9);
  let low = 0;
  let high = quantiles.length - 1;
  if (score <= quantiles[low]!) return 0;
  if (score >= quantiles[high]!) return 100;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (quantiles[middle]! <= score) low = middle;
    else high = middle;
  }
  const start = quantiles[low]!;
  const end = quantiles[high]!;
  return (100 * (low + (score - start) / Math.max(0.000001, end - start))) / (quantiles.length - 1);
}

export function curatedTalents(talents: [string, number, number][]): TalentTag[] {
  return talents.map(([name, rank, fromAge]) => ({
    i: ABILITY_INDEX_BY_NAME.get(name)!,
    rank,
    tier: tierForRank(rank),
    fromAge,
  }));
}

const ABILITY_ERAS = [
  ...new Set(ABILITIES.flatMap(({ since, until }) => [since, until]).filter((v): v is number => Number.isFinite(v))),
].sort((a, b) => a - b);

const ABILITY_POOLS = ABILITY_ERAS.map((year) =>
  ABILITIES.flatMap((ability, i) =>
    !ability.minAge || (year >= (ability.since ?? -Infinity) && year < (ability.until ?? Infinity))
      ? [i]
      : [],
  ),
);

export function abilityRanks(identity: Identity, year: number): { i: number; rank: number }[] {
  const index = BigInt(identity.id - 1);
  const era = ABILITY_ERAS.findLastIndex((since) => since <= year);
  return ABILITY_POOLS[Math.max(0, era)]!.map((i) => ({ i, rank: rankAt(ABILITIES[i]!, index) }));
}

const MODERN_TALENTS = ABILITIES.flatMap((ability, i) =>
  (ability.since ?? -Infinity) >= 1850 && ability.minAge ? [i] : [],
);

export function earlyTalent(identity: Identity, age: number): TalentTag | null {
  if (identity.historical || age < 96) return null;
  const index = BigInt(identity.id - 1);
  const lucky = randomFor(identity.id, 0x7e1a0c31)() < 0.02;
  let best: TalentTag | null = null;
  for (const i of MODERN_TALENTS) {
    if ((ABILITIES[i]!.since ?? 0) <= identity.birth + 110) continue;
    const rank = rankAt(ABILITIES[i]!, index);
    if (rank <= RARITIES[2]!.threshold || (lucky && rank <= RARITIES[1]!.threshold)) {
      if (!best || rank < best.rank) best = { i, rank, tier: tierForRank(rank), early: true };
    }
  }
  return best;
}

export function abilities(identity: Identity, age: number, year: number): TalentTag[] {
  const ranks = abilityRanks(identity, year);
  const tags: TalentTag[] = [];
  for (const { i, rank } of ranks) {
    if (rank > RARITIES[1]!.threshold) continue;
    tags.push({ i, rank, tier: tierForRank(rank) });
  }
  const early = earlyTalent(identity, age);
  if (early) tags.push(early);
  return tags.sort((a, b) => a.rank - b.rank);
}

const CAREER_FIT: { i: number; fits: RegExp; job: string }[] = (
  [
    ['足球', /足球|运动员|教练/, '足球运动员'],
    ['篮球', /篮球|运动员|教练/, '篮球运动员'],
    ['乒乓球', /乒乓|运动员|教练/, '乒乓球运动员'],
    ['拳击', /拳击|运动员|教练/, '拳击手'],
    ['运动训练', /运动员|教练/, '教练'],
    ['电子竞技', /电竞|主播/, '电竞选手'],
    ['编程', /程序|工程师|研究/, '程序员'],
    ['软件架构', /程序|工程师/, '程序员'],
    ['网页开发', /程序|工程师|设计/, '程序员'],
    ['移动开发', /程序|工程师/, '程序员'],
    ['机器学习', /程序|工程师|研究|分析/, '算法工程师'],
    ['数据分析', /分析|研究|会计|程序/, '数据分析师'],
    ['信息安全', /程序|工程师/, '安全工程师'],
    ['云平台运维', /程序|工程师|运维/, '运维工程师'],
    ['芯片设计', /工程师|研究/, '芯片工程师'],
    ['电子设计', /工程师|研究|维修/, '电子工程师'],
    ['歌唱', /歌手|音乐|主播|演员/, '歌手'],
    ['作曲', /音乐|歌手/, '音乐人'],
    ['乐器演奏', /音乐|歌手/, '乐手'],
    ['电影表演', /演员/, '演员'],
    ['绘画', /画|设计|艺术/, '画家'],
    ['数字绘画', /画|设计/, '插画师'],
    ['写作', /作家|作者|记者|编辑|创作者/, '作家'],
    ['诗歌', /诗人|作家|编辑/, '诗人'],
    ['导演', /导演|摄影|创作者/, '导演'],
    ['电影摄影', /摄影|导演/, '摄影师'],
    ['短视频创作', /创作者|主播/, '网络创作者'],
    ['飞行', /飞行员/, '飞行员'],
  ] as [string, RegExp, string][]
).map(([name, fits, job]) => ({ i: ABILITY_INDEX_BY_NAME.get(name)!, fits, job }));

export function careerTalent(
  tags: TalentTag[],
  year: number,
  age: number,
): { i: number; fits: RegExp; job: string; tag: TalentTag } | null {
  if (year < 1950 || age < 216) return null;
  let best: { i: number; fits: RegExp; job: string; tag: TalentTag } | null = null;
  for (const fit of CAREER_FIT) {
    const tag = tags.find((t) => t.i === fit.i && !t.early && t.tier >= 2);
    if (tag && (!best || tag.rank < best.tag.rank)) best = { ...fit, tag };
  }
  return best;
}

const AGRARIAN_WORK = /农|耕|牧|采集|编篮|制绳|摘果|樵|渔民|放羊/;

export function nationalProfile(
  profile: { key: string; place: string },
  region: string,
  year: number,
  extra: () => number,
): { key: string; place: string } {
  const { key, place } = profile;
  const x = extra();
  if (key === 'early') return region === '东非' && year >= 1000 ? { key: 'eastafrica', place } : profile;
  if (region === '东亚' && key.startsWith('china') && year > -300 && x < 0.055) {
    return { key: 'korea', place: '朝鲜半岛' };
  }
  if (key === 'europe') {
    if (place === '不列颠群岛') return { key: 'british', place };
    if (place === '伊比利亚半岛') return { key: 'iberian', place };
    if (place === '东欧平原') return { key: 'russian', place };
    if (x < 0.22) return { key: 'italian', place: '意大利半岛' };
    if (x < 0.46) return { key: 'french', place: '法兰西' };
    return profile;
  }
  if (key === 'spanish' && place === '南美大西洋沿岸') return { key: 'brazil', place };
  if (key === 'west' && year >= 1100 && x < 0.3) return { key: 'turkish', place: '安纳托利亚' };
  if ((key === 'southeast' || key === 'indoModern') && year >= 900) {
    if (place === '中南半岛') return { key: 'vietnam', place };
    if (place === '湄公河流域') return { key: 'thai', place };
    if (year >= 1600 && x < 0.4) return { key: 'filipino', place: '菲律宾群岛' };
  }
  if (key === 'india' && year >= 1200 && x < 0.32) return { key: 'southasiaMuslim', place };
  return profile;
}

export function culturalProfile(
  region: string,
  year: number,
  rng: () => number,
): { key: string; place: string } {
  if (year < -3199) return { key: 'early', place: region };
  switch (region) {
    case '东亚': {
      if (year > 600 && rng() < 0.09) return { key: 'japan', place: '日本列岛' };
      const key = year < 500 ? 'chinaEarly' : year < 1949 ? 'chinaImperial' : 'chinaModern';
      return {
        key,
        place: pick(tokens('黄河流域/长江流域/关中/江淮/川盆地/珠江流域'), rng).replace('川盆地', '四川盆地'),
      };
    }
    case '南亚': {
      if (year < -1500) return { key: 'early', place: pick(tokens('印度河流域/恒河平原/德干高原'), rng) };
      if (year >= -300 && rng() < 0.22) {
        return { key: 'tamil', place: pick(tokens('南印度沿岸/德干高原南缘'), rng) };
      }
      return { key: 'india', place: pick(tokens('恒河平原/印度河流域/德干高原'), rng) };
    }
    case '西亚': {
      if (year >= -750 && rng() < 0.28) return { key: year < 650 ? 'iran' : 'persian', place: '伊朗高原' };
      if (year < -200) return { key: 'westAncient', place: '两河流域' };
      if (year < 650) {
        return rng() < 0.42
          ? { key: 'iran', place: '两河流域' }
          : { key: 'mediterranean', place: pick(tokens('安纳托利亚/黎凡特'), rng) };
      }
      return { key: 'west', place: pick(tokens('两河流域/阿拉伯半岛/黎凡特'), rng) };
    }
    case '欧洲':
      return {
        key: year < -900 ? 'early' : year < 500 ? 'mediterranean' : 'europe',
        place: pick(
          year < 500
            ? tokens('地中海北岸/巴尔干半岛/意大利半岛')
            : tokens('莱茵河流域/伊比利亚半岛/中欧平原/多瑙河流域/不列颠群岛/东欧平原'),
          rng,
        ),
      };
    case '北非':
      return {
        key: year < -3100 ? 'early' : year < -300 ? 'egypt' : year < 640 ? 'nileLate' : 'west',
        place: year < 640 ? '尼罗河流域' : pick(tokens('尼罗河流域/马格里布'), rng),
      };
    case '东非':
      return year > 950 && rng() < 0.32
        ? { key: 'swahili', place: '东非沿岸' }
        : { key: 'early', place: pick(tokens('东非大湖区/东非高原'), rng) };
    case '西非':
      return {
        key: year < 300 ? 'early' : 'africa',
        place: pick(tokens('尼日尔河流域/西非草原/几内亚湾沿岸'), rng),
      };
    case '东南亚':
      return {
        key: year < 500 ? 'early' : year < 1940 ? 'southeast' : 'indoModern',
        place: pick(tokens('中南半岛/湄公河流域/马来群岛'), rng),
      };
    case '美洲': {
      if (year < -1500) return { key: 'early', place: pick(tokens('中美洲/安第斯山地/北美大陆'), rng) };
      if (year < 1500) {
        return rng() < 0.54
          ? { key: 'americaEarly', place: year < 1300 ? '中美洲' : '墨西哥高原' }
          : { key: 'andes', place: '安第斯山地' };
      }
      if (year < 1620 || rng() < 0.74) {
        return { key: 'spanish', place: pick(tokens('墨西哥高原/中美洲/加勒比海沿岸/安第斯山地/南美大西洋沿岸'), rng) };
      }
      return { key: 'north', place: pick(tokens('北美东岸/北美内陆/北美西岸'), rng) };
    }
    default:
      return {
        key: year < 1000 ? 'early' : year < 1800 || rng() < 0.46 ? 'ocean' : 'north',
        place: year < 1000 ? '大洋洲' : pick(tokens('澳洲东岸/波利尼西亚群岛/南太平洋沿岸'), rng),
      };
  }
}

const jobTable = (text: string): [number, string][] =>
  text.split('/').map((entry) => {
    const [name, weight] = entry.split('*');
    return [Number(weight ?? 1), name!];
  });

const MODERN_JOBS: [number, [number, string][]][] = [
  [2012, jobTable('农民*22/工厂工人*9/建筑工*6/小摊贩*5/店员*5/服务员*4/办公室职员*5/销售员*4/司机*3/外卖员*3/快递员*3/网约车司机*1.5/保安*2/清洁工*3/家政工*2/保姆*1/仓库工人*2/收银员*2/厨师*3/教师*3/护士*2/客服*2/维修工*2/电工*1/水管工*1/理发师*1/美甲师*.5/裁缝*1/渔民*1.5/矿工*1/会计*1.5/程序员*1.5/工程师*1.5/设计师*1/医生*1/警察*1/士兵*1/健身教练*.5/主播*.4/健身房前台*.3/搬家工人*.5/装修工*1.5/保险推销员*.6/药剂师*.4/牧民*1')],
  [1980, jobTable('农民*32/工厂工人*11/建筑工*5/小摊贩*5/店员*4/售货员*2/司机*3/出租车司机*1/办公室职员*5/纺织工*3/矿工*1.5/教师*3/护士*1.5/厨师*2/服务员*2/装卸工*2/维修工*2/电工*1/渔民*2/裁缝*1.5/理发师*1/会计*1/打字员*.6/邮递员*1/铁路工人*1/士兵*1.5/警察*.8/医生*.8/工程师*1/保安*1/清洁工*2/家政工*2/推销员*1/程序员*.3/牧民*1.2/伐木工*.5/焊工*.8')],
  [1950, jobTable('农民*45/工厂工人*9/建筑工*4/小贩*5/店员*3/纺织工*3/矿工*2/装卸工*2/司机*2/拖拉机手*1/教师*2.5/护士*1/职员*3/打字员*.8/电话接线员*.5/渔民*2/裁缝*2/铁匠*.6/木匠*1.5/士兵*2/佣人*2/洗衣工*1/理发师*.8/铁路工人*1/邮递员*.7/厨师*1.5/医生*.5/会计*.7/牧民*1.5/伐木工*.6/鞋匠*.6')],
  [1920, jobTable('农民*55/佃农*6/工厂工人*6/纺织工*3/矿工*3/码头工*2/小贩*4/店员*2/佣人*3/洗衣工*2/裁缝*2/木匠*2/铁匠*1/车夫*2/人力车夫*1/士兵*3/渔民*2/铁路工人*1/教师*1.5/职员*1.5/厨师*1/理发师*.6/邮差*.5/护士*.5/打字员*.3/牧民*2/鞋匠*.8')],
];

const SETTLED_JOBS = jobTable('雇工*1.5/佣人*1/士兵*.8/挑夫*.6/樵夫*.6/放羊人*.6/船夫*.5/石匠*.4/砖瓦匠*.4/铁匠*.4/洗衣工*.4/屠夫*.3/烧炭工*.3/皮匠*.3/车夫*.3/守夜人*.2/接骨人*.1');
const EARLY_MODERN_JOBS = jobTable('矿工*.4/水手*.4/磨坊工*.3/印刷工*.1');

const PROFILE_JOBS: Record<string, [number, string][]> = Object.fromEntries(
  Object.entries(PROFILES).map(([key, profile]) => [
    key,
    tokens(profile[4]).map((role) => [AGRARIAN_WORK.test(role) ? 5 : 1, role]),
  ]),
);

export function professionFor(key: string, year: number, age: number, rng: () => number): string {
  if (age < 72) return '幼儿';
  if (age < 168) return year >= 1900 && rng() < 0.8 ? '学生' : '孩童';
  if (age < 216 && year >= 1950 && rng() < 0.73) return '学生';
  const modern = MODERN_JOBS.find(([since]) => year >= since);
  if (modern) return weighted(modern[1], rng);
  const own = PROFILE_JOBS[key]!;
  if (key === 'early' || year < -3000) return weighted(own, rng);
  const scale = own.reduce((sum, [weight]) => sum + weight, 0) / 16;
  const extra: [number, string][] = (
    year >= 1500 ? SETTLED_JOBS.concat(EARLY_MODERN_JOBS) : SETTLED_JOBS
  ).map(([weight, role]) => [weight * scale, role]);
  return weighted(own.concat(extra), rng);
}

export function monthOfBirth(id: number, epochIndex: number): number {
  const { begin, duration } = BIRTH_PERIODS[epochIndex]!;
  const edges = BIRTH_ANCHORS[epochIndex]!;
  let lo = 0;
  let hi = edges.length - 1;
  while (lo < hi) {
    const middle = (lo + hi) >> 1;
    if (edges[middle]! < id) lo = middle + 1;
    else hi = middle;
  }
  const prior = lo ? edges[lo - 1]! : (BIRTH_PERIODS[epochIndex - 1]?.last ?? 0);
  const firstMonth = Math.floor((duration * lo) / edges.length);
  const span = Math.floor((duration * (lo + 1)) / edges.length) - firstMonth;
  return begin + firstMonth + Math.floor(((id - prior - 1) * span) / (edges[lo]! - prior));
}

const TITLE_PREFIX =
  /^(美国|英国|法国|德国|苏联|苏俄|日本|印度|俄罗斯帝国|俄罗斯|俄国|奥斯曼|奥地利|意大利|伊拉克|土耳其|智利|加纳|肯尼亚|坦桑尼亚|新加坡|刚果|古巴|埃及|南非|沙特阿拉伯|巴基斯坦|朝鲜|越南|伊朗|莫卧儿|清朝|明朝|唐朝|唐代|北宋|南宋|西汉|东汉末年|东汉|蜀汉|曹魏|孙吴|东吴|武周|秦朝|秦国|齐国|战国赵国|战国|春秋|雅典|马其顿|罗马|东罗马|西罗马|迦太基|阿拉伯|倭马亚王朝|阿拔斯王朝|阿拔斯|塞尔柱|法蒂玛王朝|阿尤布王朝|蒙古帝国|蒙古|帖木儿帝国|萨法维王朝|卡扎尔王朝|孔雀王朝|托勒密王朝|阿卡德王国|古巴比伦|新巴比伦|古埃及|波斯|斯巴达|本都|伊庇鲁斯|英格兰与丹麦|英格兰|苏格兰|大不列颠|威塞克斯|丹麦|瑞典|普鲁士|哈布斯堡|神圣罗马帝国|神圣罗马|西班牙|卡斯蒂利亚|夏威夷|祖鲁|阿散蒂|马里帝国|印加|阿兹特克|蒲甘王朝|吴哥|东吁王朝|阮朝|越南陈朝|陈朝|南唐|后金|高句丽|吐蕃|匈人|德意志帝国|德川家|明郑|江户幕府|日本战国|战国|明治时期|美利坚联盟国|大哥伦比亚|南美独立战争|墨西哥革命|印度起义|古巴独立战争|海地革命|胡斯派|瓦拉几亚|波兰立陶宛|波兰|扎波罗热哥萨克|恩东戈与马坦巴|拉科塔部落|拉科塔战争|阿帕奇|迈索尔|马拉塔|伊斯兰教|基督教|天主教|唐代佛教|东晋佛教|陆军|海军|亚历山大麾下|切鲁西部族|国家或|苏联对外贸易|开国|早期|伊朗|英国陆军|法兰克|法兰克军队|蜀汉|奥斯曼海军|明朝水师|朝鲜水军|雅典海军)/;

export function plainTitle(title: string): string {
  let t = String(title || '').split('、')[0]!;
  if (/皇帝$|^汉高祖$|^汉武帝$|^汉光武帝$|^隋文帝$|^唐太宗$|^唐玄宗$|^宋太祖$|^元世祖$|^明太祖$|^明成祖$/.test(t)) {
    return '皇帝';
  }
  const rules: [RegExp, string][] = [
    [/天皇$/, '天皇'],
    [/沙皇$/, '沙皇'],
    [/法老$/, '法老'],
    [/女王$/, '女王'],
    [/王后$/, '王后'],
    [/国王$/, '国王'],
    [/赞普$/, '赞普'],
    [/大汗$/, '大汗'],
    [/苏丹$/, '苏丹'],
    [/沙阿$/, '沙阿'],
    [/哈里发$/, '哈里发'],
    [/大公$/, '大公'],
    [/君主$/, '君主'],
    [/(创始人|创立者|开祖)$/, /王朝/.test(t) ? '君主' : '宗教领袖'],
    [/统治者$/, '君主'],
    [/核心人物$|宗教领袖$|圣徒运动领袖$/, '宗教领袖'],
    [/主席$/, '主席'],
    [/僧人$/, '僧人'],
    [/将领$/, '将领'],
    [/统帅$/, '统帅'],
    [/元帅$/, '元帅'],
    [/委员长$/, '委员长'],
    [/总督$/, '总督'],
  ];
  for (const [re, post] of rules) if (re.test(t)) return post;
  for (let n = 0; n < 4; n++) {
    const m = t.match(TITLE_PREFIX);
    if (!m || m[0].length >= t.length || t[m[0].length] === '教') break;
    t = t.slice(m[0].length);
  }
  return t;
}

const FAMOUS_TALENT_POOLS: Record<string, string> = {
  科学家: '逻辑推理/抽象思维/数量直觉/实验设计/好奇心/专注力/心算/工作记忆/测量/几何/图案辨识/空间推理/类比能力/毅力/细心/长期记忆',
  哲学家: '抽象思维/逻辑推理/类比能力/语言习得/写作/口才/好奇心/专注力/词汇量/想象力/长期记忆/冷静',
  国家或政府首脑: '领导力/谋略/说服力/口才/预判/冷静/抗压力/协商/感染力/面孔记忆/名字记忆/胆量/自律/适应力',
  将领: '谋略/领导力/预判/胆量/冷静/方向感/抗压力/耐力/驾驭/弓术/估距/好胜心/适应力/记路',
  大臣: '谋略/协商/条理性/说服力/文献整理/写作/口才/纠纷调解/会计/细心/耐心',
  宗教人物: '感染力/同理心/口才/毅力/讲故事/耐心/语言习得/自律/冷静/乐观',
};

const FAMOUS_OCCUPATION_POOLS: [RegExp, string][] = [
  [/^SOCCER/, '足球/身体协调/爆发力/反应速度/耐力/预判/好胜心/平衡感/运动模仿/弹跳力'],
  [/AMERICAN FOOTBALL/, '爆发力/身体协调/投掷准度/反应速度/耐力/好胜心/胆量'],
  [/BASKETBALL/, '篮球/弹跳力/身体协调/爆发力/反应速度/投掷准度/好胜心/耐力'],
  [/TABLE TENNIS/, '乒乓球/反应速度/手眼协调/预判/专注力/手稳/好胜心'],
  [/BOXER/, '拳击/爆发力/反应速度/耐力/耐痛/胆量/好胜心/身体协调'],
  [/MARTIAL/, '武术/身体协调/爆发力/反应速度/平衡感/自律/运动模仿/耐力'],
  [/SWIMMER/, '游泳/水性/耐力/爆发力/身体协调/自律'],
  [/CRICKETER/, '手眼协调/投掷准度/反应速度/身体协调/耐力/好胜心'],
  [/RACING/, '驾驶/反应速度/胆量/冷静/手眼协调/好胜心/预判'],
  [/ATHLETE/, '耐力/爆发力/身体协调/反应速度/好胜心/平衡感/自律'],
  [/CHESS/, '谋略/预判/工作记忆/专注力/逻辑推理/冷静/图案辨识'],
  [/COMPOSER/, '作曲/和声感/音高辨识/节奏感/乐器演奏/音色辨别/专注力/想象力'],
  [/MUSICIAN/, '乐器演奏/音高辨识/节奏感/和声感/音色辨别/手指灵活/感染力'],
  [/SINGER/, '歌唱/感染力/音高辨识/节奏感/音色辨别/舞蹈'],
  [/DANCER/, '舞蹈/节奏感/身体协调/平衡感/运动模仿/感染力'],
  [/PAINTER/, '绘画/色彩辨别/审美力/形状记忆/想象力/色彩记忆/手稳/空间推理'],
  [/CALLIGRAPHER/, '书法/审美力/手稳/形状记忆/专注力/写作'],
  [/COMIC ARTIST/, '绘画/讲故事/想象力/幽默感/形状记忆/审美力'],
  [/^ARTIST/, '绘画/审美力/想象力/创意联想/色彩辨别/雕刻'],
  [/SCULPTOR/, '雕刻/空间推理/手稳/审美力/形状记忆/毅力'],
  [/ARCHITECT/, '营造/空间推理/审美力/测量/几何/装饰设计/想象力'],
  [/FASHION DESIGNER/, '审美力/装饰设计/缝纫/色彩辨别/色彩记忆/想象力'],
  [/^DESIGNER/, '审美力/工业设计/装饰设计/平面设计/空间推理/想象力'],
  [/JOURNALIST/, '新闻采访/写作/口才/好奇心/词汇量/胆量'],
  [/WRITER/, '写作/讲故事/词汇量/想象力/语法感/诗歌/情绪感知/长期记忆'],
  [/FILM DIRECTOR|PRODUCER/, '导演/讲故事/审美力/想象力/领导力/电影摄影/剪辑/情绪感知'],
  [/COMEDIAN/, '幽默感/电影表演/口音模仿/感染力/运动模仿/情绪感知'],
  [/ACTOR/, '电影表演/感染力/口音模仿/情绪感知/运动模仿/幽默感'],
  [/MATHEMATICIAN/, '数量直觉/逻辑推理/抽象思维/心算/几何/图案辨识/工作记忆/专注力'],
  [/PHYSICIST/, '抽象思维/数量直觉/逻辑推理/实验设计/好奇心/心算/专注力'],
  [/ASTRONOMER/, '天文观测/数量直觉/几何/历法/测量/细心/好奇心'],
  [/CHEMIST/, '实验设计/细心/逻辑推理/好奇心/测量/嗅觉辨别'],
  [/BIOLOGIST/, '植物辨识/好奇心/细心/实验设计/图案辨识/耐心'],
  [/GEOLOGIST/, '测量/图案辨识/好奇心/细心/攀登/耐力'],
  [/COMPUTER/, '编程/逻辑推理/抽象思维/数据分析/数量直觉/软件架构'],
  [/INVENTOR/, '创意联想/机械维修/实验设计/空间推理/毅力/好奇心/电路维修'],
  [/ENGINEER/, '空间推理/测量/机械维修/数量直觉/营造/电路维修'],
  [/PSYCHOLOGIST/, '情绪感知/同理心/抽象思维/写作/逻辑推理/好奇心'],
  [/PHYSICIAN/, '护理/细心/同理心/草药辨识/逻辑推理/冷静'],
  [/LINGUIST/, '语言习得/语法感/词汇量/口音模仿/翻译/长期记忆'],
  [/HISTORIAN/, '文献整理/写作/长期记忆/语言习得/条理性/细心'],
  [/GEOGRAPHER/, '制图/方向感/测量/空间推理/好奇心/耐力'],
  [/ARCHAEOLOGIST|ANTHROPOLOGIST/, '好奇心/文献整理/细心/耐心/语言习得/图案辨识'],
  [/SOCIOLOGIST|POLITICAL SCIENTIST/, '抽象思维/写作/逻辑推理/数据分析/同理心/好奇心'],
  [/ECONOMIST/, '数量直觉/逻辑推理/抽象思维/数据分析/写作/预判'],
  [/BUSINESS/, '交易/谋略/预判/说服力/领导力/协商/会计'],
  [/LAWYER|JUDGE/, '口才/逻辑推理/说服力/纠纷调解/冷静/写作/长期记忆'],
  [/SOCIAL ACTIVIST/, '感染力/口才/说服力/毅力/同理心/领导力/胆量'],
  [/EXPLORER/, '方向感/胆量/航海/导航/耐力/适应力'],
  [/PILOT/, '飞行/飞行导航/冷静/反应速度/方向感/胆量'],
  [/ASTRONAUT/, '飞行/冷静/抗压力/耐力/反应速度/胆量'],
  [/PIRATE/, '航海/帆船操控/胆量/谋略/导航/领导力'],
  [/NOBLEMAN/, '驾驭/领导力/谋略/口才/审美力/弓术'],
  [/PUBLIC WORKER/, '条理性/协商/细心/耐心/文献整理/合作性'],
  [/POLITICIAN|DIPLOMAT/, '口才/说服力/协商/谋略/领导力/冷静/感染力'],
];

const FAMOUS_CRAFT: Record<string, string> = {
  '李小龙': 'MARTIAL ARTS',
  '迈克尔·杰克逊': 'SINGER',
  '弗雷迪·默丘里': 'SINGER',
  '鲍勃·马利': 'SINGER',
  '列奥纳多·达·芬奇': 'PAINTER',
  '玛丽·居里': 'CHEMIST',
  '王羲之': 'CALLIGRAPHER',
  '王献之': 'CALLIGRAPHER',
  '颜真卿': 'CALLIGRAPHER',
  '柳公权': 'CALLIGRAPHER',
  '欧阳询': 'CALLIGRAPHER',
  '怀素': 'CALLIGRAPHER',
  '米芾': 'CALLIGRAPHER',
  '赵孟頫': 'CALLIGRAPHER',
  '沃尔特·迪士尼': 'COMIC ARTIST',
};
const FAMOUS_CRAFT_NAMES = new Set(Object.values(FAMOUS_CRAFT));
const FAMOUS_FALLBACK = '毅力/专注力/好奇心/冷静/适应力/想象力/口才/自律/长期记忆/细心';

const MIND_TALENTS = new Set(
  '逻辑推理/抽象思维/数量直觉/心算/工作记忆/长期记忆/类比能力/谋略/预判/口才/说服力/语言习得/词汇量/语法感/空间推理/图案辨识/实验设计/几何/算术/专注力/规律学习/想象力/创意联想/写作/作曲/编程/领导力/协商/情景记忆/好奇心'
    .split('/')
    .map((n) => ABILITY_INDEX_BY_NAME.get(n))
    .filter((i): i is number => i !== undefined),
);

const BODY_TALENTS = new Set(
  '耐力/爆发力/身体协调/反应速度/平衡感/握力/弹跳力/投掷准度/水性/耐痛/愈合力/耐寒/足球/篮球/乒乓球/拳击/武术/摔跤/游泳/舞蹈/攀登/运动模仿'
    .split('/')
    .map((n) => ABILITY_INDEX_BY_NAME.get(n))
    .filter((i): i is number => i !== undefined),
);

const HISTORICAL_FAME_UR = 900;
export const HISTORICAL_FAME_INDEX = new Map<number, number>(
  HISTORICAL_FAME_ORDER.map((id, i) => [id, i]),
);
export const historicalFame = new Map<number, number>(
  HISTORICAL_FAME_ORDER.map((id, i) => [
    id,
    i < HISTORICAL_FAME_UR ? i + 1 : RARITIES[4]!.threshold + i - HISTORICAL_FAME_UR + 1,
  ]),
);

const famousOrder = (id: number): number =>
  HISTORICAL_FAME_INDEX.get(id) ?? HISTORICAL_ROWS.length;

function famousPool(categoryIndex: number, occupation: string | undefined): number[] {
  const occ = occupation || '';
  const byRole =
    categoryIndex >= 1 && categoryIndex <= 5 && !FAMOUS_CRAFT_NAMES.has(occ)
      ? FAMOUS_TALENT_POOLS[HISTORICAL_CATEGORIES[categoryIndex]!]
      : null;
  return (
    (byRole ??
      FAMOUS_OCCUPATION_POOLS.find(([re]) => re.test(occ))?.[1] ??
      FAMOUS_TALENT_POOLS[HISTORICAL_CATEGORIES[categoryIndex]!] ??
      '') +
    '/' +
    FAMOUS_FALLBACK
  )
    .split('/')
    .map((name) => ABILITY_INDEX_BY_NAME.get(name))
    .filter((i): i is number => i !== undefined);
}

const famousMeritCache = new Map<number, number>();
export function famousMerit(id: number): number {
  if (id === CHIANG_ID) return 4;
  if (famousMeritCache.has(id)) return famousMeritCache.get(id)!;
  const row = historicalById.get(id);
  const order = famousOrder(id);
  let m = row ? FAMOUS_MERIT_BY_NAME[row[16]] : undefined;
  if (m === undefined && row) {
    const cat = row[2];
    m = /^Pope /.test(row[16])
      ? 2
      : cat === 4
        ? 2
        : cat === 2
          ? order < 600
            ? 3
            : 2
          : cat === 3
            ? order < 1000
              ? 3
              : 2
            : 3;
  }
  m ??= 3;
  famousMeritCache.set(id, m);
  return m;
}

const signatureRank = (id: number, order: number, k: number): number => {
  const m = famousMerit(id);
  const h = id + k * 7919;
  if (m >= 4) return 1 + (h % (order < 10 ? 10 : order < 200 ? 100 : 1000));
  return [0, 1e7, 1e5, 1e3][m]! + 1 + (h % [0, 9e8, 9.9e6, 9.9e4][m]!);
};

function famousTalents(
  id: number,
  birth: number,
  categoryIndex: number,
  occupation: string | undefined,
  existing: TalentTag[],
): TalentTag[] {
  const order = famousOrder(id);
  const merit = famousMerit(id);
  const count =
    merit < 4 ? [0, 3, 5, 7][merit]! : order < 10 ? 14 : order < 100 ? 11 : order < 900 ? 8 : 6;
  const below = merit < 4 ? RARITIES[merit]!.threshold + 1 : 0;
  const r = randomFor(id, 0x7a1e57);
  const out: TalentTag[] = [];
  const taken = new Set<number>();
  const pool = famousPool(categoryIndex, occupation).filter(
    (i) => (ABILITIES[i]!.since ?? -1e9) <= birth + 30 && (ABILITIES[i]!.until ?? 1e9) > birth,
  );
  const sig = [signatureRank(id, order, 0), signatureRank(id, order, 1)].sort((a, b) => a - b);
  if (sig[1] === sig[0]) sig[1]!++;
  pool.slice(0, 2).forEach((i, k) => {
    const rank = sig[k]!;
    out.push({ i, rank, tier: tierForRank(rank) });
    taken.add(i);
  });
  for (const tag of existing) {
    if (!taken.has(tag.i) && out.length < count) {
      const rank = Math.max(tag.rank, sig[1]! + 1 + tag.i, below);
      out.push({ ...tag, rank, tier: tierForRank(rank) });
      taken.add(tag.i);
    }
  }
  for (const i of pool.slice(2)) {
    if (out.length >= count) break;
    if (taken.has(i)) continue;
    taken.add(i);
    const roll = r();
    const rank =
      roll < 0.08
        ? 1 + Math.floor(r() * 1000)
        : roll < 0.3
          ? 1001 + Math.floor(r() * 99000)
          : roll < 0.65
            ? 100001 + Math.floor(r() * 9.8e6)
            : 2e7 + Math.floor(r() * 9.7e8);
    const kept = Math.max(rank, sig[1]! + 1 + i, below);
    out.push({ i, rank: kept, tier: tierForRank(kept) });
  }
  return out;
}

export function historicalIdentity(row: HistoricalRow): Identity {
  const [
    id,
    name,
    categoryIndex,
    title,
    birthMonth,
    birthDetail,
    birthDay,
    deathMonth,
    deathDetail,
    place,
    region,
    country,
    female,
    ,
    qid,
    talents,
    originalName,
    looksEstimate,
    happyEstimate,
  ] = row;
  const birth = Math.floor(birthMonth / 12);
  const month = birthMonth - birth * 12;
  let profile = nationalProfile(
    culturalProfile(region, birth, randomFor(id, 0x19ccfe83)),
    region,
    birth,
    randomFor(id, 0x6e47a1c3),
  ).key;
  if (['CN', 'TW', 'HK', 'MO'].includes(country)) {
    profile = birth < 500 ? 'chinaEarly' : birth < 1949 ? 'chinaImperial' : 'chinaModern';
  }
  if (country === 'JP') profile = 'japan';
  if (['KR', 'KP'].includes(country)) profile = 'korea';
  if (country === 'MN') profile = 'chinaImperial';
  if (region === '欧洲') profile = birth < 600 ? 'mediterranean' : 'europe';
  if (country === 'EG' && birth < 650) profile = birth < -330 ? 'egypt' : 'nileLate';
  if (country === 'US' || country === 'CA' || country === 'AU' || country === 'NZ') profile = 'north';
  const life = deathMonth === null ? null : Math.max(1, deathMonth - birthMonth);
  const maxAge =
    life === null ? Math.max(0, Math.min(PRESENT_MONTH - birthMonth, 59 * 12)) : life - 1;
  const occupation = HISTORICAL_OCCUPATIONS.get(id);
  const tags = curatedTalents(HISTORICAL_EDITORIAL_TALENTS[String(id)] ?? []).sort(
    (a, b) => a.rank - b.rank,
  );
  const attributeTags = historicalProfile(id)
    ? null
    : (id === CHIANG_ID
        ? talents.map(([i, rank, tier]) => ({ i, rank, tier }))
        : famousTalents(
            id,
            birth,
            categoryIndex,
            FAMOUS_CRAFT[name] ?? occupation,
            talents.map(([i, rank, tier]) => ({ i, rank, tier })),
          )
      ).sort((a, b) => a.rank - b.rank);

  const historical: HistoricalMeta = {
    category: HISTORICAL_CATEGORIES[categoryIndex]!,
    categoryIndex,
    title: plainTitle(title),
    originalName,
    qid,
    country,
    birthDetail,
    birthDay,
    deathDetail,
    looksEstimate,
    happyEstimate,
    occupation,
    tags,
    attributeTags,
  };
  return {
    id,
    name,
    birth,
    month,
    birthMonth,
    maxAge,
    life,
    region,
    place,
    female: !!female,
    profile,
    historical,
  };
}

export function baseIdentityOf(id: number): Identity {
  const row = historicalById.get(id);
  if (row) return historicalIdentity(row);
  const rng = randomFor(id, 0x243f6a88);
  const i = BIRTH_PERIODS.findIndex((period) => id <= period.last);
  const { epoch } = BIRTH_PERIODS[i]!;
  const [, , , , , underFive, young, adultMean] = epoch;
  const birthMonth = monthOfBirth(id, i);
  const birth = Math.floor(birthMonth / 12);
  const month = birthMonth - birth * 12;
  const region = weighted(
    REGIONAL_WEIGHTS[i]!.map((weight, index) => [weight, REGIONS[index]!] as const),
    rng,
  );
  const profile = nationalProfile(
    culturalProfile(region, birth, rng),
    region,
    birth,
    randomFor(id, 0x6e47a1c3),
  );
  const female = rng() < 0.491;
  const name = profileName(profile, female, birth, rng, id);
  const roll = rng();
  let life: number;
  if (roll < underFive) life = 1 + Math.floor(59 * rng() ** 2);
  else if (roll < underFive + young) life = 60 + Math.floor(120 * rng() * (0.8 + 0.2 * rng()));
  else {
    life = clamp(
      Math.round(12 * gompertzAge(adultMean + (female ? 1.8 : -1.8), Math.max(1e-12, rng()))),
      180,
      122 * 12,
    );
  }
  const maxAge = Math.min(life - 1, PRESENT_MONTH - birthMonth);
  return {
    id,
    name,
    birth,
    month,
    birthMonth,
    maxAge,
    life,
    region,
    place: profile.place,
    female,
    profile: profile.key,
    birthPeriod: i,
  };
}

export const SPECIAL_PEOPLE: Record<
  number,
  {
    name?: string;
    latin?: string;
    female?: boolean;
    age: number;
    life: number;
    role: string;
    attr: [number, number, number, number, number, number];
    tags: [string, number][];
  }
> = {
  11451419198: {
    age: 288,
    life: 61 * 12,
    role: '说书人',
    attr: [88, 96, 118, 152, 128, 92],
    tags: [
      ['讲故事', 4], ['舞蹈', 4], ['歌唱', 3], ['运动模仿', 3],
      ['感染力', 3], ['口音模仿', 2], ['情绪感知', 2], ['幽默感', 2],
    ],
  },
  1635859085: {
    name: '埃伦·里福·马斯可',
    latin: 'Elun Reef Musko',
    female: false,
    age: 480,
    life: 83 * 12,
    role: '制石人',
    attr: [72, 166, 58, 171, 62, 124],
    tags: [
      ['好奇心', 4], ['创意联想', 4], ['胆量', 3], ['毅力', 3],
      ['投掷准度', 3], ['制器', 3], ['抽象思维', 2], ['好胜心', 2], ['工作记忆', 2],
    ],
  },
  4469487301: {
    name: '唐纳多·约翰·特朗朴',
    latin: 'Donuld Jon Trumpp',
    female: false,
    age: 840,
    life: 96 * 12,
    role: '交换货物的行商',
    attr: [96, 118, 104, 176, 74, 142],
    tags: [
      ['口才', 4], ['说服力', 4], ['感染力', 3], ['交易', 3],
      ['协商', 3], ['营造', 3], ['好胜心', 3], ['胆量', 2], ['抗压力', 2],
    ],
  },
};
for (const sp of Object.values(SPECIAL_PEOPLE)) {
  if (sp.name && sp.latin) NAME_LATIN.set(sp.name, sp.latin);
}

export function identityOf(id: number): Identity {
  const base = baseIdentityOf(id);
  const sp = SPECIAL_PEOPLE[id];
  return sp
    ? {
        ...base,
        ...(sp.name ? { name: sp.name } : {}),
        ...(sp.female !== undefined ? { female: sp.female } : {}),
        life: sp.life,
        maxAge: sp.life,
      }
    : base;
}

const PHYSICAL_TRAITS = new Set(['耐力', '爆发力', '身体协调', '反应速度', '运动模仿']);
const COGNITIVE_TRAITS = new Set([
  '空间推理', '数量直觉', '情景记忆', '语言习得', '图案辨识', '创意联想', '专注力',
]);
const PHYSICAL_SKILLS = new Set([
  '攀登', '游泳', '舞蹈', '驾驭', '弓术', '摔跤', '武术', '篮球', '乒乓球', '足球', '拳击', '运动训练',
]);
const COGNITIVE_SKILLS = new Set([
  '算术', '几何', '天文观测', '实验设计', '编程', '数据分析', '会计', '制图', '翻译', '导航',
  '软件架构', '芯片设计', '计算机图形', '飞行导航', '数据可视化', '机器学习', '自动化', '网页开发',
]);
const PHYSICAL_INNATE = ABILITIES.filter((ability) => PHYSICAL_TRAITS.has(ability.name));
const COGNITIVE_INNATE = ABILITIES.filter((ability) => COGNITIVE_TRAITS.has(ability.name));

function aptitudeInputs(identity: Identity) {
  const index = BigInt(identity.id - 1);
  const ranks = ATTRIBUTES.map((attribute) => rankAt(attribute, index));
  const means = [PHYSICAL_INNATE, COGNITIVE_INNATE].map(
    (group) =>
      group.reduce((sum, ability) => sum + percentileOfRank(rankAt(ability, index)), 0) /
      group.length,
  );
  const lifeYears = identity.life === null ? null : identity.life / 12;
  const adultMean =
    identity.birthPeriod === undefined ? 63 : BIRTH_PERIODS[identity.birthPeriod]!.epoch[7];
  const physicalLife =
    lifeYears === null ? 0 : lifeYears < 15 ? -7 : clamp((lifeYears - adultMean) * 0.62, -12, 19);
  const longevityFloor =
    lifeYears === null
      ? 0
      : lifeYears >= 120
        ? 92
        : lifeYears >= 110
          ? 79
          : lifeYears >= 100
            ? 60
            : lifeYears >= 90
              ? 43
              : lifeYears >= 80
                ? 23
                : 0;
  return {
    ranks,
    longevityFloor,
    physical: percentileOfRank(ranks[0]!) + physicalLife + (means[0]! - 50) * 0.38,
    cognitive: percentileOfRank(ranks[1]!) + (means[1]! - 50) * 0.62,
  };
}

export interface Aptitude {
  ranks: number[];
  fitness: number;
  thinking: number;
}

export function aptitudeFor(identity: Identity): Aptitude {
  const inputs = aptitudeInputs(identity);
  return {
    ranks: inputs.ranks,
    fitness: Math.max(inputs.longevityFloor, Math.min(98.8, attributePercentile(0, inputs.physical))),
    thinking: Math.min(98.8, attributePercentile(1, inputs.cognitive)),
  };
}

function traitFloor(
  tags: TalentTag[],
  traits: Set<string>,
  skills: Set<string>,
  physical: boolean,
  seedRank = TOTAL / 2,
): number {
  let pct = 0;
  for (const tag of tags) {
    const { name } = ABILITIES[tag.i]!;
    const innate = traits.has(name);
    if (!innate && !skills.has(name)) continue;
    const direct = physical && ['耐力', '爆发力', '身体协调'].includes(name);
    const floor = (
      direct ? [0, 76, 90, 97, 99.2] : innate ? [0, 69, 84, 94, 97.5] : [0, 62, 77, 88, 95]
    )[tag.tier]!;
    const variation =
      Math.min(98.8, Math.max(0, 99.6 - floor)) * percentileOfRank(seedRank) * 0.003;
    pct = Math.max(pct, floor + variation);
  }
  return pct;
}

const PUBLIC_ROLE = /作者|学者|官员|说书|艺人|演员|歌手|音乐|记者|编辑|运动员|创作者|教师|研究|医者|商人|商贩|行商|掌柜|店主|书吏|抄写/;
const LARGE_AUDIENCE = /作者|记者|艺人|演员|歌手|音乐|运动员|创作者|官员/;
const WRITTEN_CULTURES = new Set([
  'korea', 'eastafrica', 'turkish', 'russian', 'british', 'iberian', 'italian', 'french',
  'brazil', 'vietnam', 'thai', 'filipino', 'southasiaMuslim', 'chinaEarly', 'chinaImperial',
  'chinaModern', 'japan', 'india', 'tamil', 'iran', 'persian', 'west', 'westAncient',
  'mediterranean', 'egypt', 'nileLate', 'europe', 'north', 'spanish', 'swahili', 'indoModern', 'southeast',
]);

export function professionContext(
  identity: Identity,
  year: number,
  age: number,
  originalRole: string,
): { role: string; urban: boolean } {
  if (identity.historical) return { role: originalRole, urban: false };
  const rng = randomFor(identity.id, 0x5279d8ef);
  const farming = AGRARIAN_WORK.test(originalRole);
  const urbanChance =
    year >= 2000
      ? 0.59
      : year >= 1950
        ? 0.44
        : year >= 1850
          ? 0.28
          : year >= 1500
            ? 0.17
            : year >= 0
              ? 0.1
              : year >= -3000
                ? 0.065
                : 0;
  const urban = rng() < urbanChance * (farming ? 0.34 : 1);
  if (age < 216 || !urban || rng() > 0.43) return { role: originalRole, urban };
  const choices =
    year >= 2005
      ? jobTable('教师*5/小店店主*5/商人*4/工程师*3/公务员*3/会计*2/程序员*2/医师*1.5/研究人员*1.5/设计师*1.5/律师*1/记者*1/编辑*1/网络创作者*.8/音乐人*.5/演员*.4/运动员*.4')
      : year >= 1920
        ? jobTable('教师*5/店主*5/商人*4/职员*4/工程师*2/会计*2/医师*1.5/律师*1/记者*1/编辑*1/音乐人*.5/演员*.4/运动员*.4')
        : year >= 1500
          ? jobTable('商贩*5/商人*3/掌柜*3/医者*1.5/书吏*1.5/说书人*.6/学者*.8/印刷工*.6')
          : year >= -3000 && WRITTEN_CULTURES.has(identity.profile)
            ? jobTable('市集商贩*5/手艺人*5/书吏*1.2/医者*1/抄写员*.8/行商*2/学者*.5')
            : jobTable('交换货物的行商/手艺人/搬运工');
  return { role: weighted(choices, rng), urban };
}

function fameExposure(
  year: number,
  age: number,
  { role, urban }: { role: string; urban: boolean },
  rank: number,
  looks = 50,
) {
  const time =
    year >= 2005
      ? 40
      : year >= 1995
        ? 33
        : year >= 1950
          ? 23 + (year - 1950) * 0.19
          : year >= 1800
            ? 10 + (year - 1800) * 0.08
            : year >= 1450
              ? 6 + (year - 1450) * 0.01
              : year >= 0
                ? 2 + (year / 1450) * 4
                : year >= -3500
                  ? 1
                  : 0;
  const publicRole = PUBLIC_ROLE.test(role);
  const largeAudience = LARGE_AUDIENCE.test(role);
  const isolated = !urban && AGRARIAN_WORK.test(role);
  const career = age < 72 ? -11 : age < 216 ? -6 : Math.min(9, (age - 216) / 75);
  const reach = urban ? 9 : isolated ? -9 : 0;
  const imageReach = year >= 1920 && /演员|歌手|创作者/.test(role) ? (looks - 50) * 0.11 : 0;
  const occupation = (largeAudience ? 19 : publicRole ? 12 : 0) + imageReach;
  return {
    score: percentileOfRank(rank) * 0.72 + time + career + reach + occupation,
    publicRole,
    largeAudience,
    isolated,
  };
}

function ordinaryFameRank(
  rank: number,
  year: number,
  age: number,
  exposure: ReturnType<typeof fameExposure>,
): number {
  const historicalSSR = HISTORICAL_FAME_ORDER.length - HISTORICAL_FAME_UR;
  const urbanCareer = exposure.publicRole || exposure.score >= 92;
  if (age >= 180 && !(year < 1450 && exposure.isolated)) {
    const penalty = year >= 1995 ? (urbanCareer ? 1 : 4) : year >= 1800 ? (urbanCareer ? 2 : 12) : urbanCareer ? 3 : 35;
    const tail = rank * penalty;
    if (tail <= RARITIES[1]!.threshold) {
      return (
        tail +
        HISTORICAL_FAME_UR +
        (tail > RARITIES[4]!.threshold - HISTORICAL_FAME_UR ? historicalSSR : 0)
      );
    }
  }
  return rankForPercentile(Math.min(98.95, attributePercentile(2, exposure.score)));
}

const SPORTS_OCCUPATIONS = new Set([
  'AMERICAN FOOTBALL PLAYER', 'ATHLETE', 'BASEBALL PLAYER', 'BASKETBALL PLAYER', 'BOXER',
  'CRICKETER', 'CYCLIST', 'DANCER', 'GYMNAST', 'MARTIAL ARTS', 'SOCCER PLAYER', 'SWIMMER',
  'TABLE TENNIS PLAYER', 'TENNIS PLAYER', 'WRESTLER',
]);
const RESEARCH_OCCUPATIONS = new Set([
  'ANTHROPOLOGIST', 'ARCHAEOLOGIST', 'ASTRONOMER', 'BIOLOGIST', 'CHEMIST', 'COMPUTER SCIENTIST',
  'ECONOMIST', 'LINGUIST', 'MATHEMATICIAN', 'PHYSICIST', 'POLITICAL SCIENTIST', 'PSYCHOLOGIST', 'SOCIOLOGIST',
]);
const HISTORICAL_SKILLS: Record<string, string> = {
  ACTOR: '电影表演',
  ARCHITECT: '营造',
  'BASKETBALL PLAYER': '篮球',
  BIOLOGIST: '实验设计',
  BOXER: '拳击',
  CHEMIST: '实验设计',
  COMPOSER: '作曲',
  'COMPUTER SCIENTIST': '编程',
  DANCER: '舞蹈',
  DIPLOMAT: '协商',
  'FILM DIRECTOR': '导演',
  HISTORIAN: '文献整理',
  JOURNALIST: '新闻采访',
  'MARTIAL ARTS': '武术',
  MUSICIAN: '乐器演奏',
  PAINTER: '绘画',
  PILOT: '飞行',
  SCULPTOR: '雕刻',
  SINGER: '歌唱',
  'SOCCER PLAYER': '足球',
  SWIMMER: '游泳',
  'TABLE TENNIS PLAYER': '乒乓球',
  WRITER: '写作',
  WRESTLER: '摔跤',
};

function historicalSkillIndex(historical: HistoricalMeta): number | undefined {
  const name = historical.title.includes('武术家')
    ? '武术'
    : HISTORICAL_SKILLS[historical.occupation ?? ''];
  return name ? ABILITY_INDEX_BY_NAME.get(name) : undefined;
}

function legacyHistoricalAbilities(
  { id, historical }: { id: number; historical: HistoricalMeta },
  age: number,
  year: number,
): TalentTag[] {
  const baseTags = historical.attributeTags ?? [];
  if (id === CHIANG_ID) return baseTags;
  const i = historicalSkillIndex(historical);
  const ability = i !== undefined ? ABILITIES[i] : undefined;
  if (
    i === undefined ||
    !ability ||
    year < (ability.since ?? -Infinity) ||
    year >= (ability.until ?? Infinity) ||
    age < (ability.minAge ?? 0) + 72 ||
    baseTags.some((tag) => tag.i === i)
  ) {
    return baseTags;
  }
  const order = famousOrder(id);
  const rank =
    signatureRank(id, order, 2) + (order < 10 ? 10 : order < 200 ? 100 : order < 900 ? 1000 : 5000);
  return baseTags.concat({ i, rank, tier: tierForRank(rank) }).sort((a, b) => a.rank - b.rank);
}

const HISTORICAL_MIND = [97, 95, 82, 86, 85, 77, 68];

const HISTORICAL_CASES: Record<
  string,
  {
    body?: number | [number, number];
    mind?: number;
    looks?: number;
    luck?: number;
    why?: Record<number, string>;
    source?: string;
  }
> = {
  Q859: { body: 122 },
  Q913: { body: 108 },
  Q91: { body: 112 },
  Q8479: { body: 124 },
  Q3044: { body: 112 },
  Q720: { body: 118 },
  Q8409: { body: 118 },
  Q5588: { body: [18, 24] },
  Q8007: { body: [39, 28] },
  Q762: { body: 108, looks: 115 },
  Q42786: { looks: 142 },
  Q106529: { looks: 140 },
  Q34851: { looks: 142 },
  X89299638955: { looks: 138 },
  Q5679: { looks: 122 },
  Q36107: { body: 146 },
  Q4604: { body: 118, why: { 0: '身材高大，精通射箭和驾车，活到七十多岁。' }, source: 'https://en.wikipedia.org/wiki/Confucius' },
  Q937: { mind: 154, why: { 1: '创立相对论，并因光电效应定律获诺贝尔物理学奖。' }, source: 'https://www.nobelprize.org/prizes/physics/1921/einstein/facts/' },
  Q7186: { mind: 151, why: { 1: '研究放射性，分别获得诺贝尔物理学奖和化学奖。' }, source: 'https://www.nobelprize.org/prizes/chemistry/1911/marie-curie/facts/' },
  Q17714: { mind: 147, body: [21, 20], luck: 86, why: { 0: '成年后患运动神经元病，行动能力逐步受限。', 1: '在黑洞物理与宇宙学研究中取得重要成果。', 5: '确诊后仍继续生活和研究数十年。' }, source: 'https://www.cai.cam.ac.uk/stephen-hawking-caius-speech' },
  Q16397: { body: 143, why: { 0: '少年时代开始习武，成年后从事武术教学和动作电影。' }, source: 'https://brucelee.com/bruce-lee/' },
  Q4616: { looks: 146, luck: 36, why: { 4: '她的银幕形象成为二十世纪流行文化的一部分。', 5: '获得广泛的事业机会，36 岁时去世。' }, source: 'https://www.smithsonianmag.com/arts-culture/just-the-right-touch-73544002/' },
  Q38203: { mind: 109, luck: 39, why: { 1: '幼年失去视听能力后，学会多种沟通方式并从事写作。', 5: '幼年失去视听能力，后来得到安妮·沙利文长期指导。' }, source: 'https://www.afb.org/about-afb/history/online-museums/helen-keller-museum/childhood' },
  Q8023: { luck: 46, why: { 5: '生平有超过 27 年在狱中度过，获释后出任南非总统。' }, source: 'https://www.nelsonmandela.org/trials-and-prison-chronology' },
  Q5582: { luck: 32, why: { 5: '生前经历健康困扰，艺术声誉主要在身后扩大。' }, source: 'https://www.vangoghmuseum.nl/en/art-and-stories/stories/vincents-illness-and-the-healing-power-of-art' },
};

export function historicalAgeBoundaries({
  id,
  historical,
  birthMonth,
  maxAge,
}: Identity): number[] {
  const profile = historicalProfile(id);
  if (profile) {
    const [, changes, talents, wishes] = profile;
    const points = [
      ...changes.map((change) => change[0]),
      ...talents.map((tag) => tag[2]),
      ...wishes.map((wish) => wish[0]),
    ];
    return [0, ...new Set(points.filter((age) => age > 0 && age <= maxAge)), maxAge + 1].sort(
      (a, b) => a - b,
    );
  }
  const skillIdx = historical ? historicalSkillIndex(historical) : undefined;
  const skill = skillIdx !== undefined ? ABILITIES[skillIdx] : undefined;
  const biography = historical ? HISTORICAL_CASES[historical.qid] : undefined;
  const milestones: number[] = [];
  if (skill) {
    milestones.push(
      Math.max((skill.minAge ?? 0) + 72, (skill.since ?? -1e9) * 12 - birthMonth),
      (skill.until ?? 1e9) * 12 - birthMonth,
    );
  }
  if (Array.isArray(biography?.body)) milestones.push(biography.body[0] * 12);
  if (biography?.looks !== undefined) milestones.push(16 * 12);
  return [
    0,
    ...new Set(milestones.filter((age) => age > 0 && age <= maxAge).sort((a, b) => a - b)),
    maxAge + 1,
  ];
}

const HISTORICAL_ATTRIBUTE_BASIS = [
  '参考生平寿命、职业的身体要求与相关专长。',
  '参考本人职业、公开成就与相关专长。',
  '参考生平记载中的际遇与心境。',
  '参考 Pantheon 历史知名度及在人物卡名单中的次序。',
  '参考画像、照片与同时代人的描述。',
  '参考所处年代、寿命及有记录的重要际遇。',
];

const FAMOUS_WARRIORS = new Set([
  '项羽', '吕布', '关羽', '张飞', '赵云', '马超', '典韦', '许褚', '李存孝', '霍去病',
  '李广', '薛仁贵', '尉迟恭', '秦琼', '岳飞', '常遇春', '斯巴达克斯', '列奥尼达一世',
  '阿喀琉斯', '亚历山大大帝', '理查一世', '汉尼拔', '冉闵', '高长恭', '罗成', '杨再兴',
  '戚继光', '宫本武藏', '本多忠胜', '真田幸村', '源义经', '乙支文德', '西莫·海耶',
  '萨拉丁', '贝尔特朗·杜·盖克兰', '威廉·华莱士', '罗伯特一世', '贞德', '圣女贞德', '图帕克·阿马鲁',
]);

function historicalCardTarget(id: number, merit: number): number {
  if (id === CHIANG_ID) return SCORE_A * SCORE_Q ** 6.2;
  const order = HISTORICAL_FAME_INDEX.get(id) ?? HISTORICAL_ROWS.length;
  const [lo, hi] = [
    [0, 0],
    [104, 118],
    [121, 138],
    [141, 158],
    [161, 174],
  ][merit]!;
  const score = Math.min(
    hi!,
    lo! +
      (hi! - lo!) * (1 - Math.log(order + 1) / Math.log(HISTORICAL_ROWS.length)) +
      randomFor(id, 0x5c0e)() * 3,
  );
  return SCORE_A * SCORE_Q ** ((score - 100) / 10);
}

const luckCap = (life: number | null | undefined): number =>
  life === null || life === undefined ? Infinity : life < 36 ? 50 : life < 120 ? 90 : life < 240 ? 99 : Infinity;

const cappedLuck = (id: number, pct: number, cap: number): number =>
  pct <= cap ? pct : cap - randomFor(id, 0x1ac7)() * cap * 0.3;

function historicalAttributes(identity: Identity, age: number): PersonAttributeList {
  const profile = historicalProfile(identity.id);
  if (profile) {
    const [base, changes, , , basis, source] = profile;
    const scores = base.slice();
    for (const [fromAge, axis, score] of changes) {
      if (fromAge > age) break;
      scores[axis] = score;
    }
    const list: PersonAttributeList = ATTRIBUTES.map(({ name }, i) => {
      if (i === 3) {
        const rank = identity.id === CHIANG_ID ? rankForScore(169) : historicalFame.get(identity.id)!;
        return {
          name,
          rank,
          scoreRank: rank,
          score: scoreForRank(rank),
          tier: tierForRank(rank),
          basis: HISTORICAL_ATTRIBUTE_BASIS[i]!,
          source: null,
        };
      }
      const sc = scores[i] ?? 50;
      const rank = rankForScore(sc);
      return { name, rank, scoreRank: rank, score: sc, tier: tierForRank(rank), basis, source };
    });
    list.targetX = historicalCardTarget(identity.id, famousMerit(identity.id));
    return list;
  }
  if (identity.id === CHIANG_ID) {
    const values = [87, 126, 42, 169, 65, 91];
    const notes = [
      '参考军事训练与较长寿命，未设定为顶尖体能。',
      '参考军政组织与权力协调能力，同时考虑重大决策的局限。',
      '游戏估值：长期政治与战争压力，无法直接测量个人幸福。',
      '参考其在二十世纪中国近现代史中的广泛知名度。',
      '游戏估值，依据历史照片。',
      '游戏估值：较长寿命与政治际遇，亦经历重大挫折。',
    ];
    const list: PersonAttributeList = ATTRIBUTES.map(({ name }, i) => {
      const rank = rankForScore(values[i]!);
      return {
        name,
        rank,
        scoreRank: rank,
        score: values[i]!,
        tier: tierForRank(rank),
        basis: notes[i]!,
        source: null,
      };
    });
    list.targetX = SCORE_A * SCORE_Q ** 6.2;
    return list;
  }

  const hist = identity.historical!;
  const { qid, occupation = '', categoryIndex, looksEstimate, happyEstimate } = hist;
  const { id, life, birth, birthMonth } = identity;
  const year = Math.floor((birthMonth + age) / 12);
  const tags = legacyHistoricalAbilities({ id, historical: hist }, age, year);
  const custom = HISTORICAL_CASES[qid] ?? {};
  const years = life === null ? null : life / 12;
  const sports = SPORTS_OCCUPATIONS.has(occupation);
  const active = sports || categoryIndex === 3 || ['ASTRONAUT', 'EXPLORER', 'PILOT'].includes(occupation);
  const baselineBody = years === null ? 56 : clamp(57 + (years - 60) * 0.49, 42, 96);
  const generalBody =
    categoryIndex !== 3
      ? 0
      : FAMOUS_WARRIORS.has(identity.name)
        ? 128 + randomFor(id, 0x6b0d)() * 12
        : birth < 1800
          ? 100 + randomFor(id, 0x6b0d)() * 14
          : 84 + randomFor(id, 0x6b0d)() * 10;
  const sportsBody = !sports
    ? 0
    : /RACING/.test(occupation)
      ? 96 + randomFor(id, 0x5b1d)() * 8
      : (famousMerit(id) >= 3 ? 128 : 114) + randomFor(id, 0x5b1d)() * 12;
  const trainedBody = Math.max(
    baselineBody,
    sports ? sportsBody : active ? 76 : 0,
    generalBody,
    traitFloor(tags, PHYSICAL_TRAITS, PHYSICAL_SKILLS, true),
  );
  const ageBody = Array.isArray(custom.body)
    ? age >= custom.body[0] * 12
      ? custom.body[1]
      : trainedBody
    : custom.body;
  const merit = famousMerit(id);
  const mindFloor =
    merit >= 4
      ? HISTORICAL_MIND[categoryIndex]!
      : merit === 3
        ? HISTORICAL_MIND[categoryIndex]! - 8
        : merit === 2
          ? Math.min(HISTORICAL_MIND[categoryIndex]! - 18, 70)
          : 56;
  const mind = Math.max(
    mindFloor,
    RESEARCH_OCCUPATIONS.has(occupation) ? (merit >= 3 ? 101 : 84) : 0,
    ['CHESS PLAYER', 'INVENTOR', 'ENGINEER', 'PHILOSOPHER'].includes(occupation) ? 103 : 0,
    ['ARCHITECT', 'COMPOSER', 'WRITER', 'HISTORIAN', 'LAWYER', 'DIPLOMAT'].includes(occupation)
      ? 87
      : 0,
    traitFloor(tags, COGNITIVE_TRAITS, COGNITIVE_SKILLS, false),
  );
  const contemporaryLife = birth >= 1900 ? 69 : birth >= 1750 ? 62 : 55;
  const luck = years === null ? 50 : clamp(50 + (years - contemporaryLife) * 0.52, 22, 90);
  const jitter = (salt: number, span: number) => (randomFor(id, salt)() - 0.5) * span;
  const happy =
    happyEstimate ??
    clamp(
      50 +
        (years === null ? 0 : (years - contemporaryLife) * 0.25) -
        (years !== null && years < 35 ? 10 : 0) +
        jitter(0x4a17, 24),
      15,
      85,
    );
  const looks =
    looksEstimate ??
    clamp(
      52 +
        jitter(0x10c5, 28) +
        (birth >= 1900 && ['ACTOR', 'SINGER', 'DANCER'].includes(occupation) ? 16 : 0),
      25,
      88,
    );
  const scores = [
    ageBody ?? trainedBody,
    custom.mind ?? mind,
    happy,
    0,
    age >= 16 * 12 ? (custom.looks ?? looks) : clamp(looks, 30, 70),
    Math.min(custom.luck ?? luck, luckCap(life)),
  ];
  const raw = scores.map((score, i) =>
    i === 3 ? historicalFame.get(id)! : rankForScore(Math.floor(score)),
  );
  for (const [slot, set] of [
    [1, MIND_TALENTS],
    [0, BODY_TALENTS],
  ] as [number, Set<number>][]) {
    const ranks = tags
      .filter((tag) => set.has(tag.i) && tag.tier === 4)
      .map((tag) => tag.rank)
      .sort((a, b) => a - b);
    if (ranks.length >= 2) raw[slot] = Math.min(raw[slot]!, ranks[1]! * 30);
    else if (ranks.length === 1) raw[slot] = Math.min(raw[slot]!, ranks[0]! * 400);
  }
  if (age < 16 * 12 && scoreForRank(raw[0]!) >= 99) {
    const score = age < 72 ? 8 + (32 * age) / 72 : 40 + (58 * (age - 72)) / (16 * 12 - 72);
    raw[0] = rankForScore(Math.round(score));
  }
  if (qid === 'Q36107' && birthMonth + age >= 1984 * 12 + 8) raw[0] = rankForScore(46);
  const target = historicalCardTarget(id, merit);
  const list: PersonAttributeList = ATTRIBUTES.map(({ name }, i) => {
    const rank = raw[i]!;
    const note = i === 4 && age < 16 * 12 ? undefined : custom.why?.[i];
    return {
      name,
      rank,
      scoreRank: rank,
      score: scoreForRank(rank),
      tier: tierForRank(rank),
      basis: note ?? HISTORICAL_ATTRIBUTE_BASIS[i]!,
      source: note ? (custom.source ?? null) : null,
    };
  });
  list.targetX = target;
  return list;
}

export function attributesFor(
  identity: Identity,
  age: number,
  year: number,
  career: { role: string; urban: boolean },
  tags: TalentTag[],
  aptitude: Aptitude | null,
): PersonAttributeList {
  if (identity.historical) return historicalAttributes(identity, age);
  const { ranks, fitness, thinking } = aptitude!;
  const bodyPct = Math.max(
    fitness,
    traitFloor(tags, PHYSICAL_TRAITS, PHYSICAL_SKILLS, true, ranks[0]),
  );
  const mindPct = Math.max(
    thinking,
    traitFloor(tags, COGNITIVE_TRAITS, COGNITIVE_SKILLS, false, ranks[1]),
  );
  const ageYears = age / 12;
  const relativeLife =
    identity.life! / 12 - BIRTH_PERIODS[identity.birthPeriod!]!.epoch[7];
  const cap = luckCap(identity.life);
  const luckPct = cappedLuck(
    identity.id,
    clamp(percentileOfRank(ranks[5]!) + clamp(relativeLife * 0.17, -9, 9), 0, 98.8),
    cap,
  );
  const looksPct = clamp(
    percentileOfRank(ranks[4]!) + (bodyPct - 50) * 0.075 - clamp((ageYears - 66) * 0.19, 0, 7),
    0,
    98.8,
  );
  const happyBase = percentileOfRank(ranks[2]!);
  const happyPct = clamp(happyBase + (bodyPct - 50) * 0.13 + (luckPct - 50) * 0.1, 0, 98.8);
  const fame = ordinaryFameRank(
    ranks[3]!,
    year,
    age,
    fameExposure(year, age, career, ranks[3]!, looksPct),
  );
  const spread = (rank: number, axis: number): number =>
    rank < TOTAL
      ? rank
      : TOTAL - Math.floor(randomFor(identity.id, 0x5b10 + axis)() * (RARITIES[1]!.threshold - 1));
  const preserveRare = (axis: number, pct: number): number =>
    ranks[axis]! <= RARITIES[1]!.threshold ? ranks[axis]! : rankForPercentile(pct);
  const linked = [
    Math.min(ranks[0]! <= RARITIES[1]!.threshold ? ranks[0]! : TOTAL, rankForPercentile(bodyPct)),
    Math.min(ranks[1]! <= RARITIES[1]!.threshold ? ranks[1]! : TOTAL, rankForPercentile(mindPct)),
    preserveRare(2, happyPct),
    fame,
    preserveRare(4, looksPct),
    cap <= 99 ? rankForPercentile(luckPct) : preserveRare(5, luckPct),
  ].map(spread);
  return ATTRIBUTES.map(({ name }, i) => {
    const rank = linked[i]!;
    return { name, rank, score: scoreForRank(rank), tier: tierForRank(rank) };
  });
}

const PREHISTORY = (year: number): string => (year < -10000 ? '旧石器时代' : '新石器时代');
const nationCache = new Map<number, string | null>();

export function nationOf(identity: Identity): string | null {
  const key = identity.id;
  if (nationCache.has(key)) return nationCache.get(key) ?? null;
  let code: string | null = null;
  if (identity.historical) {
    code = identity.historical.country || null;
  } else {
    const list = (PLACE_NATIONS[identity.place] ?? []).filter(
      ([, , from, to]) =>
        (from === undefined || from === null || identity.birth >= from) &&
        (to === undefined || to === null || identity.birth < to),
    );
    const byName = list.find((entry) => entry[4] && entry[4] === identity.profile);
    if (byName) code = byName[0];
    else {
      const pool = list.filter((entry) => !entry[4]);
      const total = pool.reduce((s, e) => s + e[1], 0);
      let x = randomFor(identity.id, 0x7a11e5)() * total;
      for (const e of pool) {
        if ((x -= e[1]) < 0) {
          code = e[0];
          break;
        }
      }
      code ??= pool[0]?.[0] ?? null;
    }
  }
  nationCache.set(key, code);
  return code;
}

export function originOf(identity: Identity): [string, string] {
  const code = nationOf(identity);
  const year = identity.birth;
  if (!code) return [identity.place, year < -3000 ? PREHISTORY(year) : '史前时期'];
  const nation = NATIONS[code];
  const [name, tl, later, from] = nation
    ? [nation[0], nation[1], nation[2], nation[3]]
    : [identity.place, NATION_ALIAS[code] ?? code, undefined, undefined];
  const rows = NATION_TL[tl];
  if (!rows) return [name, ''];
  const entry = rows.findLast(([start]) => year >= start);
  return [
    later && from !== undefined && year >= from ? later : name,
    entry ? entry[1] : year < -3000 ? PREHISTORY(year) : '史前时期',
  ];
}

function centuryLabel(year: number): string {
  if (year <= -9999) return '史前时期';
  return '';
}

function oldEraFor(person: Identity): string {
  const country = person.historical?.country;
  const timeline = country
    ? TIMELINE_BY_COUNTRY[country]
    : person.profile.startsWith('china')
      ? 'china'
      : TIMELINE_BY_PLACE[person.place];
  const rows = timeline ? LOCAL_TIMELINES[timeline] : undefined;
  const entry = rows?.findLast(([start]) => person.birth >= (start < 0 ? start + 1 : start));
  return entry?.[1] ?? centuryLabel(person.birth);
}

export function eraFor(person: Identity): string {
  const period = originOf(person)[1];
  return period || oldEraFor(person);
}

export function specialSnapshot(p: PersonSnapshot): PersonSnapshot {
  const sp = SPECIAL_PEOPLE[p.id];
  if (!sp) return p;
  const attributes: PersonAttributeList = p.attributes.map((a, i) => {
    const rank = rankForScore(sp.attr[i]!);
    return { ...a, score: sp.attr[i]!, rank, scoreRank: rank, tier: tierForRank(rank) };
  });
  const tags: TalentTag[] = sp.tags.map(([name, tier], k) => ({
    i: ABILITY_INDEX_BY_NAME.get(name)!,
    rank: Math.max(1, Math.floor(RARITIES[tier]!.threshold * (0.3 - k * 0.02))),
    tier,
  }));
  const x = TIER_X[4]! * 0.4;
  return { ...p, role: sp.role, attributes, tags, x, score: scoreForX(x), tier: 4 };
}

export function snapshot(identity: Identity, age: number): PersonSnapshot {
  const { id, birth, month, profile, life } = identity;
  const year = birth + Math.floor((month + age) / 12);
  const historical = identity.historical;
  const datedRole =
    id === CHIANG_ID
      ? CHIANG_ROLES.findLast(([since]) => year >= since)?.[1]
      : historical?.qid === 'Q9738'
        ? WU_ZETIAN_ROLES.findLast(([since]) => year >= since)?.[1]
        : null;
  const role =
    datedRole ??
    (historical && age >= 216
      ? historical.title
      : historical && age >= 168
        ? '青少年'
        : professionFor(profile, year, age, randomFor(id, 0xc3194a51)));
  const aptitude = historical ? null : aptitudeFor(identity);
  const tags = historical ? historical.tags : abilities(identity, age, year);
  let career = professionContext(identity, year, age, role);
  const talent = historical ? null : careerTalent(tags, year, age);
  if (talent && !talent.fits.test(career.role) && randomFor(id, 0x2c1f6b3d)() < 0.4) {
    career = { ...career, role: talent.job };
  }
  const attributes = attributesFor(identity, age, year, career, tags, aptitude);
  const wish = wishFor(identity, age, year, attributes);
  const x = attributes.targetX ?? cardX(attributes, tags, life, !!historical);
  const score = scoreForX(x);
  const tier = tierForX(x);
  const art = year >= 1950 ? 'modern' : PROFILES[profile]![3];
  return specialSnapshot({
    ...identity,
    nation: originOf(identity)[0],
    era: eraFor(identity),
    year,
    age,
    remaining: life === null ? null : life - age,
    role: career.role,
    wish: wish?.text,
    wishKind: wish?.kind,
    wishId: wish?.id ?? 0,
    attributes,
    tags,
    x,
    score,
    tier,
    art,
  });
}

export function drawSnapshot(identity: Identity): PersonSnapshot {
  const value = crypto.getRandomValues(new Uint32Array(1))[0]! / 4294967296;
  const fixed = SPECIAL_PEOPLE[identity.id]?.age;
  return snapshot(identity, fixed ?? Math.floor(value * (identity.maxAge + 1)));
}

export function drawPerson(id = drawId()): PersonSnapshot {
  return drawSnapshot(identityOf(id));
}

export const personKey = (p: { id: number; age: number }): string => `${p.id}:${p.age}`;

export function loadPerson(key: string): PersonSnapshot {
  const [id, age] = key.split(':').map(Number) as [number, number];
  const identity = identityOf(id);
  return snapshot(identity, clamp(age, 0, identity.maxAge));
}

/** 轻量计算卡牌稀有度等级（跳过愿望、籍贯、朝代与完整快照对象构建，与 loadPerson(key).tier 完全一致） */
export function loadPersonTier(key: string): number {
  const [id, rawAge] = key.split(':').map(Number) as [number, number];
  if (SPECIAL_PEOPLE[id]) return 4;
  const identity = identityOf(id);
  const age = clamp(rawAge, 0, identity.maxAge);
  const { birth, month, profile, life } = identity;
  const year = birth + Math.floor((month + age) / 12);
  const historical = identity.historical;
  const datedRole =
    id === CHIANG_ID
      ? CHIANG_ROLES.findLast(([since]) => year >= since)?.[1]
      : historical?.qid === 'Q9738'
        ? WU_ZETIAN_ROLES.findLast(([since]) => year >= since)?.[1]
        : null;
  const role =
    datedRole ??
    (historical && age >= 216
      ? historical.title
      : historical && age >= 168
        ? '青少年'
        : professionFor(profile, year, age, randomFor(id, 0xc3194a51)));
  const aptitude = historical ? null : aptitudeFor(identity);
  const tags = historical ? historical.tags : abilities(identity, age, year);
  let career = professionContext(identity, year, age, role);
  const talent = historical ? null : careerTalent(tags, year, age);
  if (talent && !talent.fits.test(career.role) && randomFor(id, 0x2c1f6b3d)() < 0.4) {
    career = { ...career, role: talent.job };
  }
  const attributes = attributesFor(identity, age, year, career, tags, aptitude);
  const x = attributes.targetX ?? cardX(attributes, tags, life, !!historical);
  return tierForX(x);
}

export const BIRTH_GROUPS = [
  '东非', '西亚', '南亚', '中国', '东亚其他', '欧洲', '北非', '美洲', '东南亚', '大洋洲', '西非',
];
export const BIRTH_GROUP_WEIGHTS: [number, number][] = BIRTH_GROUPS.map((_, i) => [
  BIRTH_GEOGRAPHY_MASS.reduce((sum, year) => sum + year[i]!, 0),
  i,
]);

export function birthGroup(person: { region: string; profile: string }): number {
  if (person.region === '东亚') return person.profile.startsWith('china') ? 3 : 4;
  return BIRTH_GROUPS.indexOf(person.region);
}

export function acceptsBirthDate(
  person: Identity,
  group: number,
  rng: () => number = Math.random,
): boolean {
  return rng() < BIRTH_GEOGRAPHY_ACCEPT[person.birthPeriod!]![group]!;
}

export function rollBirthGroup(rng: () => number = Math.random): number {
  return weighted(BIRTH_GROUP_WEIGHTS, rng);
}

export function inverseRankMultiplier(value: bigint): bigint {
  let coefficient = 0n;
  let nextCoefficient = 1n;
  let divisor = TOTAL_BIG;
  let nextDivisor = value;
  while (nextDivisor) {
    const quotient = divisor / nextDivisor;
    [divisor, nextDivisor] = [nextDivisor, divisor - quotient * nextDivisor];
    [coefficient, nextCoefficient] = [nextCoefficient, coefficient - quotient * nextCoefficient];
  }
  return (coefficient + TOTAL_BIG) % TOTAL_BIG;
}

export const RANK_SOURCES = (ABILITIES as RankSourceDef[]).concat(ATTRIBUTES).map((entry) => ({
  offset: entry.offset,
  inverse: inverseRankMultiplier(entry.multiplier),
}));
export const INNATE_RANK_SOURCES = RANK_SOURCES.slice(0, TRAITS.length);

export interface HistoricalStageEntry {
  identity: Identity;
  start: number;
  span: number;
  score: number;
}

let _historicalTiers: [number, HistoricalStageEntry][][] | null = null;
let _historicalTierMass: number[] | null = null;
let _historicalScoreHistogram: number[] | null = null;

function ensureHistoricalTiers(): [number, HistoricalStageEntry][][] {
  if (_historicalTiers) return _historicalTiers;
  const tiers: [number, HistoricalStageEntry][][] = Array.from(
    { length: RARITIES.length },
    () => [],
  );
  for (const [id] of HISTORICAL_ROWS) {
    const identity = identityOf(id);
    const ages = historicalAgeBoundaries(identity);
    for (let i = 1; i < ages.length; i++) {
      const start = ages[i - 1]!;
      const span = ages[i]! - start;
      const { tier, score } = snapshot(identity, start);
      tiers[tier]!.push([span / (identity.maxAge + 1), { identity, start, span, score }]);
    }
  }
  _historicalTiers = tiers;
  return tiers;
}

export function getHistoricalTiers(): [number, HistoricalStageEntry][][] {
  return ensureHistoricalTiers();
}

export function getHistoricalTierMass(): number[] {
  if (!_historicalTierMass) {
    _historicalTierMass = ensureHistoricalTiers().map((pool) =>
      pool.reduce((sum, [weight]) => sum + weight, 0),
    );
  }
  return _historicalTierMass;
}

function getHistoricalScoreHistogram(): number[] {
  if (!_historicalScoreHistogram) {
    const hist: number[] = [];
    for (const [weight, { score }] of ensureHistoricalTiers().flat()) {
      hist[score] = (hist[score] ?? 0) + weight;
    }
    _historicalScoreHistogram = hist;
  }
  return _historicalScoreHistogram;
}

export function warmHistoricalTiers(): void {
  ensureHistoricalTiers();
  getHistoricalScoreHistogram();
}

export function historicalStage(identity: Identity, age: number): string {
  let start = 0;
  for (const boundary of historicalAgeBoundaries(identity)) if (boundary <= age) start = boundary;
  return `${identity.id}:${start}`;
}

export const ORDINARY_POPULATION = TOTAL - HISTORICAL_ROWS.length;
const HISTORICAL_LIFETIMES = HISTORICAL_ROWS.flatMap((row) =>
  row[7] === null ? [] : [Math.max(1, row[7] - row[4])],
);

export function scorePlacement(score: number): PlacementStats {
  let above = 0;
  let below = 0;
  let tied = 0;
  const historicalScoreHistogram = getHistoricalScoreHistogram();
  const length = Math.max(SCORE_HISTOGRAM.length, historicalScoreHistogram.length);
  for (let i = 0; i < length; i++) {
    const people =
      (SCORE_HISTOGRAM[i] ?? 0) * ORDINARY_POPULATION + (historicalScoreHistogram[i] ?? 0);
    if (i > score) above += people;
    else if (i < score) below += people;
    else tied = people;
  }
  return { above, below, tied, total: TOTAL };
}

export function lifespanPlacement(months: number): PlacementStats {
  const longer = lifespanSurvival(months);
  const asLong = lifespanSurvival(months - 1);
  let above = longer * ORDINARY_POPULATION;
  let below = (1 - asLong) * ORDINARY_POPULATION;
  let tied = (asLong - longer) * ORDINARY_POPULATION;
  for (const life of HISTORICAL_LIFETIMES) {
    if (life > months) above++;
    else if (life < months) below++;
    else tied++;
  }
  return { above, below: TOTAL - above - tied, tied, total: TOTAL };
}
