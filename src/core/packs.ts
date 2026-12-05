import type {
  DramaState,
  DramaWindow,
  FamousPackOdds,
  Identity,
  PackFilter,
  PackKind,
  PersonSnapshot,
  RarityKey,
} from '../types.js';
import { LONGEVITY_IDS, REGIONAL_RESERVES } from '../data/reservesData.js';
import {
  acceptsBirthDate,
  BIRTH_GROUP_WEIGHTS,
  birthGroup,
  careerTalent,
  drawPerson,
  drawSnapshot,
  GIFT_BLOCKS,
  GIFT_MULT,
  GIFT_OFFSET,
  giftSlotAt,
  getHistoricalTiers,
  HISTORICAL_ROWS,
  historicalById,
  identityOf,
  INNATE_RANK_SOURCES,
  inverseRankMultiplier,
  loadPerson,
  personKey,
  RANK_SOURCES,
  RARITIES,
  retiredHistoricalIds,
  rollBirthGroup,
  snapshot,
} from './generator.js';
import { pick, TOTAL, TOTAL_BIG, weighted } from './rng.js';
import { availableWish, RECENT_WISH_LIMIT } from './wishes.js';

export const BASE_CARD_WEIGHTS: number[] = [1000, 500, 100, 10, 1];
export const NAME_PACK_WEIGHTS: number[] = [
  2 * BASE_CARD_WEIGHTS.slice(1).reduce((a, b) => a + b, 0),
  ...BASE_CARD_WEIGHTS.slice(1),
];

export const PACK_KINDS: Record<string, PackKind> = {
  base: { name: '基础包', groups: null, weights: BASE_CARD_WEIGHTS, lon: null },
  africa: { name: '非洲包', groups: [0, 6, 10], weights: BASE_CARD_WEIGHTS, lon: 20 },
  asia: { name: '亚洲包', groups: [1, 2, 3, 4, 8], weights: BASE_CARD_WEIGHTS, lon: 95 },
  europe: { name: '欧洲包', groups: [5], weights: BASE_CARD_WEIGHTS, lon: 15 },
  americas: { name: '美洲包', groups: [7], weights: BASE_CARD_WEIGHTS, lon: -75 },
  oceania: { name: '大洋洲包', groups: [9], weights: BASE_CARD_WEIGHTS, lon: 145 },
  rare: { name: '稀有包', groups: null, weights: [0, 500, 100, 10, 1], lon: null },
  gold: { name: '黄金包', groups: null, weights: [0, 0, 0, 1, 0], lon: null },
  past: { name: '前世回忆包', groups: null, weights: NAME_PACK_WEIGHTS, lon: null },
  namesake: { name: '同名之缘包', groups: null, weights: NAME_PACK_WEIGHTS, lon: null },
};

const countryDefs: [string, string, string, number, string, string[], string[] | null, string[]][] = [
  ['cn', '中国包', '稀有中国包', 105, 'asia', ['chinaEarly', 'chinaImperial', 'chinaModern'], null, ['CN', 'TW', 'HK', 'MO']],
  ['jp', '日本包', '稀有日本包', 138, 'asia', ['japan'], null, ['JP']],
  ['kr', '韩国包', '稀有韩国包', 127, 'asia', ['korea'], null, ['KR']],
  ['in', '印度包', '稀有印度包', 78, 'asia', ['india', 'tamil'], null, ['IN', 'INS', 'IND']],
  ['pk', '巴基斯坦包', '稀有巴基斯坦包', 70, 'asia', ['southasiaMuslim'], null, ['PK']],
  ['vn', '越南包', '稀有越南包', 106, 'oceania', ['vietnam'], null, ['VN']],
  ['th', '泰国包', '稀有泰国包', 101, 'oceania', ['thai'], null, ['TH']],
  ['ph', '菲律宾包', '稀有菲律宾包', 122, 'oceania', ['filipino'], null, ['PH']],
  ['id', '印尼包', '稀有印尼包', 113, 'oceania', ['indoModern', 'southeast'], ['马来群岛'], ['ID']],
  ['tr', '土耳其包', '稀有土耳其包', 35, 'africa', ['turkish'], null, ['TR']],
  ['ir', '伊朗包', '稀有伊朗包', 53, 'africa', ['iran', 'persian'], null, ['IR']],
  ['ar', '阿拉伯包', '稀有阿拉伯包', 45, 'africa', ['west'], ['阿拉伯半岛', '两河流域', '黎凡特', '马格里布'], ['SA', 'IQ', 'SY', 'LB', 'PS', 'JO', 'DZ', 'TN', 'MA', 'LY', 'YE', 'OM']],
  ['eg', '埃及包', '稀有埃及包', 31, 'africa', ['egypt', 'nileLate', 'west'], ['尼罗河流域'], ['EG']],
  ['ng', '尼日利亚包', '稀有尼日利亚包', 8, 'africa', ['africa'], ['尼日尔河流域', '几内亚湾沿岸'], ['NG']],
  ['et', '埃塞俄比亚包', '稀有埃塞俄比亚包', 39, 'africa', ['eastafrica'], ['东非高原'], ['ET']],
  ['ke', '肯尼亚包', '稀有肯尼亚包', 37, 'africa', ['eastafrica', 'swahili'], ['东非大湖区', '东非沿岸'], ['KE']],
  ['gb', '英国包', '稀有英国包', -2, 'europe', ['british'], null, ['GB']],
  ['fr', '法国包', '稀有法国包', 2, 'europe', ['french'], null, ['FR']],
  ['de', '德国包', '稀有德国包', 10, 'europe', ['europe'], ['莱茵河流域', '中欧平原', '多瑙河流域'], ['DE']],
  ['it', '意大利包', '稀有意大利包', 12, 'europe', ['italian', 'mediterranean'], ['意大利半岛'], ['IT']],
  ['es', '西班牙包', '稀有西班牙包', -4, 'europe', ['iberian'], null, ['ES']],
  ['gr', '希腊包', '稀有希腊包', 22, 'europe', ['mediterranean'], ['地中海北岸', '巴尔干半岛'], ['GR']],
  ['ru', '俄罗斯包', '稀有俄罗斯包', 60, 'europe', ['russian'], null, ['RU']],
  ['us', '美国包', '稀有美国包', -98, 'americas', ['north'], ['北美东岸', '北美内陆', '北美西岸'], ['US', 'USN']],
  ['mx', '墨西哥包', '稀有墨西哥包', -102, 'americas', ['spanish', 'americaEarly'], ['墨西哥高原', '中美洲', '加勒比海沿岸'], ['MX']],
  ['br', '巴西包', '稀有巴西包', -50, 'americas', ['brazil'], null, ['BR']],
  ['pe', '秘鲁包', '稀有秘鲁包', -75, 'americas', ['andes', 'spanish'], ['安第斯山地'], ['PE']],
  ['au', '澳大利亚包', '稀有澳大利亚包', 135, 'oceania', ['north', 'ocean'], ['澳洲东岸', '波利尼西亚群岛', '南太平洋沿岸'], ['AU']],
];

for (const [code, normalName, rareName, lon, sky, profiles, places, countries] of countryDefs) {
  PACK_KINDS[code] = {
    name: normalName,
    groups: null,
    weights: BASE_CARD_WEIGHTS,
    lon,
    sky,
    filter: { profiles, places, countries: [...countries] },
    shelf: 'normal',
  };
  PACK_KINDS[code + 'Rare'] = {
    name: rareName,
    groups: null,
    weights: [0, 500, 100, 10, 1],
    lon,
    sky: 'rare',
    filter: { profiles, places, countries: [...countries] },
    shelf: 'blue',
  };
}

PACK_KINDS.ancient = { name: '远古包', groups: null, weights: BASE_CARD_WEIGHTS, lon: null, sky: 'africa', filter: { from: null, to: -1000 }, shelf: 'normal' };
PACK_KINDS.antiquity = { name: '古代包', groups: null, weights: BASE_CARD_WEIGHTS, lon: null, sky: 'asia', filter: { from: -1000, to: 500 }, shelf: 'normal' };
PACK_KINDS.medieval = { name: '中世纪包', groups: null, weights: BASE_CARD_WEIGHTS, lon: null, sky: 'europe', filter: { from: 500, to: 1500 }, shelf: 'normal' };
PACK_KINDS.earlymodern = { name: '近代包', groups: null, weights: BASE_CARD_WEIGHTS, lon: null, sky: 'americas', filter: { from: 1500, to: 1900 }, shelf: 'normal' };
PACK_KINDS.modern = { name: '现代包', groups: null, weights: BASE_CARD_WEIGHTS, lon: null, sky: 'oceania', filter: { from: 1900, to: null }, shelf: 'normal' };
PACK_KINDS.superRare = { name: '超稀有包', groups: null, weights: [0, 0, 100, 10, 1], lon: null, sky: 'rare', shelf: 'purple' };
PACK_KINDS.mega = { name: '超大稀有包', groups: null, weights: [0, 500, 100, 10, 1], lon: null, sky: 'rare', shelf: 'purple' };

{
  const themed = (key: string, name: string, filter: PackFilter) => {
    PACK_KINDS[key] = { name, groups: null, weights: BASE_CARD_WEIGHTS, lon: null, sky: 'base', filter, shelf: 'normal' };
  };
  const attr = (i: number) => (p: PersonSnapshot) => p.attributes[i]!.score >= 85;
  themed('kid', '儿童包', { age: [36, 143] });
  themed('youth', '青年包', { age: [216, 419] });
  themed('elder', '老人包', { age: [780, 1500] });
  themed('women', '女性包', { female: true });
  themed('men', '男性包', { female: false });
  themed('genius', '天才包', { test: attr(1) });
  themed('beauty', '美人包', { test: attr(4) });
  themed('lucky', '幸运包', { test: attr(5) });
  themed('strong', '强壮包', { test: attr(0) });
  themed('happy', '幸福包', { test: attr(2) });
  themed('warrior', '战士包', {
    age: [192, 1500],
    test: (p) => /兵|武士|战士|骑士|卫士|弓手|军/.test(p.role),
  });
}

for (const k of ['africa', 'asia', 'europe', 'americas', 'oceania']) {
  PACK_KINDS[k]!.shelf = 'normal';
}
PACK_KINDS.rare!.shelf = 'blue';
PACK_KINDS.gold!.shelf = 'gold';
PACK_KINDS.past!.shelf = 'purple';
PACK_KINDS.namesake!.shelf = 'purple';

export const FAMOUS_PACK_ODDS: FamousPackOdds = { regularTiers: [1, 2, 3], urChance: 0.01 };
for (const [key, name, region] of [
  ['goldFamous', '黄金名人包', null],
  ['europeFamous', '欧洲名人包', 'europe'],
  ['asiaFamous', '亚洲名人包', 'asia'],
  ['americasFamous', '美洲名人包', 'americas'],
  ['famous', '名人包', null],
] as [string, string, string | null][]) {
  const gold = key === 'goldFamous';
  PACK_KINDS[key] = {
    name,
    region,
    groups: region ? PACK_KINDS[region]!.groups : null,
    shelf: gold ? 'gold' : 'purple',
    famous: gold ? { regularTiers: [3], urChance: 0.05 } : FAMOUS_PACK_ODDS,
  };
}

export const packKind = (key: string): PackKind =>
  PACK_KINDS[String(key).split(':')[0]!] ?? PACK_KINDS.base!;

export const packCards = (key: string): number => Number(String(key).split(':')[1]) || 1;

export function packTiers(key: string): RarityKey[] {
  const kind = packKind(key);
  return kind.famous
    ? [...kind.famous.regularTiers, 4].map((tier) => RARITIES[tier]!.key)
    : (kind.weights ?? BASE_CARD_WEIGHTS).flatMap((weight, tier) =>
        weight ? [RARITIES[tier]!.key] : [],
      );
}

export function rollCardTier(
  weights: number[] = BASE_CARD_WEIGHTS,
  rng: () => number = Math.random,
): number {
  return weighted(
    weights.map((weight, tier) => [weight, tier] as const),
    rng,
  );
}

interface FamousPoolPerson {
  identity: Identity;
  ages: { start: number; span: number }[];
  months: number;
}

function famousPackPool(tiers: number[], groups: number[] | null): FamousPoolPerson[] {
  const people = new Map<number, FamousPoolPerson>();
  const historicalTiers = getHistoricalTiers();
  for (const tier of tiers) {
    for (const [, { identity, start, span }] of historicalTiers[tier]!) {
      if (
        retiredHistoricalIds.has(identity.id) ||
        (groups && !groups.includes(birthGroup(identity)))
      ) {
        continue;
      }
      if (!people.has(identity.id)) people.set(identity.id, { identity, ages: [], months: 0 });
      const entry = people.get(identity.id)!;
      entry.ages.push({ start, span });
      entry.months += span;
    }
  }
  return [...people.values()];
}

const FAMOUS_PACK_POOLS = new Map<PackKind, { ur: FamousPoolPerson[]; regular: FamousPoolPerson[] }>();

export function drawFamousPack(kind: PackKind, rng: () => number = Math.random): PersonSnapshot {
  if (!FAMOUS_PACK_POOLS.has(kind)) {
    FAMOUS_PACK_POOLS.set(kind, {
      ur: famousPackPool([4], kind.groups),
      regular: famousPackPool(kind.famous!.regularTiers, kind.groups),
    });
  }
  const { ur, regular } = FAMOUS_PACK_POOLS.get(kind)!;
  const pool = rng() < kind.famous!.urChance ? ur : regular;
  const { identity, ages, months } = pool[Math.floor(rng() * pool.length)]!;
  let offset = Math.floor(rng() * months);
  const stage = ages.find(({ span }) => {
    if (offset < span) return true;
    offset -= span;
    return false;
  })!;
  return snapshot(identity, stage.start + offset);
}

export function validKey(key: unknown): key is string {
  if (typeof key !== 'string' || !/^\d{1,12}:\d{1,4}$/.test(key)) return false;
  const [id, age] = key.split(':').map(Number) as [number, number];
  return id >= 1 && id <= TOTAL && age < 122 * 12 && !retiredHistoricalIds.has(id);
}

export function validPackKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const [kind, cards, extra] = key.split(':');
  if (!kind || !Object.hasOwn(PACK_KINDS, kind)) return false;
  return PACK_KINDS[kind]!.famous
    ? cards === '1' && extra === undefined
    : [1, 3, 5, 10].includes(Number(cards));
}

export function validPack(keys: unknown): keys is string[] {
  return Array.isArray(keys) && [1, 5].includes(keys.length) && keys.every(validKey);
}

export function ownedHistoricalStages(keys: string[]): Set<string> {
  return new Set(Array.isArray(keys) ? keys.filter(validKey) : []);
}

let _famousUrShare: number | null = null;
function getFamousUrShare(): number {
  if (_famousUrShare === null) {
    const famous = new Set(getHistoricalTiers()[4]!.map(([, e]) => e.identity.id)).size;
    const ordinary = GIFT_BLOCKS.filter(([t]) => t === 4).reduce((s, b) => s + b[2], 0);
    _famousUrShare = famous / (famous + ordinary);
  }
  return _famousUrShare;
}

export function drawNamedCandidate(
  tier: number,
  weights: number[],
  owned: Set<string> = new Set(),
  groups: number[] | null = null,
): PersonSnapshot | null {
  const historicalTiers = getHistoricalTiers();
  if (!weights[tier] || !historicalTiers[tier]?.length) return null;
  if (
    Math.random() >=
    (tier < 4 ? [0, 0.00002, 0.002, 0.05][tier]! : Math.min(1, getFamousUrShare() * 10))
  ) {
    return null;
  }
  const pool = historicalTiers[tier]!.filter(
    ([, entry]) => !groups || groups.includes(birthGroup(entry.identity)),
  );
  if (!pool.length) return null;
  for (let n = 0; n < 60; n++) {
    const { identity, start, span } = weighted(pool, Math.random);
    const person = snapshot(identity, start + Math.floor(Math.random() * span));
    if (!owned.has(personKey(person))) return person;
  }
  return null;
}

export function drawTierId(tier: number): number {
  if (tier < 2 || Math.random() < 0.18) return 1 + Math.floor(Math.random() * TOTAL);
  const longLife = LONGEVITY_IDS[tier]!;
  if (longLife.length && Math.random() < 0.17) return pick(longLife, Math.random);
  const source = pick(Math.random() < 0.64 ? INNATE_RANK_SOURCES : RANK_SOURCES, Math.random);
  const minimum = RARITIES[tier + 1]?.threshold ?? 0;
  const rank = minimum + 1 + Math.floor(Math.random() * (RARITIES[tier]!.threshold - minimum));
  const rankIndex = (BigInt(rank - 1) - source.offset + TOTAL_BIG) % TOTAL_BIG;
  return Number((rankIndex * source.inverse) % TOTAL_BIG) + 1;
}

const GIFT_INVERSE = inverseRankMultiplier(GIFT_MULT);
export const giftId = (slot: number): number =>
  Number((((BigInt(slot) - GIFT_OFFSET + TOTAL_BIG) % TOTAL_BIG) * GIFT_INVERSE) % TOTAL_BIG) + 1;

export function drawGifted(
  tier: number,
  group: number | undefined,
  owned?: Set<string>,
): PersonSnapshot | null {
  const block = GIFT_BLOCKS.find(([t]) => t === tier);
  if (!block) return null;
  const id = giftId(giftSlotAt(tier, Math.random()));
  const identity = identityOf(id);
  if (
    identity.historical ||
    (group !== undefined && (birthGroup(identity) !== group || !acceptsBirthDate(identity, group)))
  ) {
    return null;
  }
  for (let n = 0; n < 10; n++) {
    const p = drawSnapshot(identity);
    if (p.tier === tier && !owned?.has(personKey(p))) return p;
  }
  for (const f of [0.3, 0.5, 0.7, 0.9]) {
    const p = snapshot(identity, Math.floor(identity.maxAge * f));
    if (p.tier === tier && !owned?.has(personKey(p))) return p;
  }
  return null;
}

export function drawTierCandidate(
  tier: number,
  group: number | undefined,
  owned?: Set<string>,
): PersonSnapshot | null {
  if (tier >= 2 || (tier === 1 && group !== undefined && Math.random() < 0.7)) {
    return drawGifted(tier, group, owned);
  }
  const id = drawTierId(tier);
  if (retiredHistoricalIds.has(id)) return null;
  const identity = identityOf(id);
  if (
    group !== undefined &&
    (identity.historical || birthGroup(identity) !== group || !acceptsBirthDate(identity, group))
  ) {
    return null;
  }
  const person = drawSnapshot(identity);
  return owned?.has(personKey(person)) ? null : person;
}

export function drawPityUR(
  owned: Set<string>,
  groups: number[] | null = null,
  accepts: (person: PersonSnapshot) => boolean = () => true,
): PersonSnapshot {
  const pool = getHistoricalTiers()[4]!;
  const offset = Math.floor(Math.random() * pool.length);
  let fallback: PersonSnapshot | null = null;
  for (let n = 0; n < pool.length; n++) {
    const { identity, start, span } = pool[(offset + n) % pool.length]![1];
    const person = snapshot(identity, start + Math.floor(Math.random() * span));
    if (owned.has(personKey(person))) continue;
    if (person.tier !== 4) continue;
    if ((!groups || groups.includes(birthGroup(person))) && accepts(person)) return person;
    fallback ??= person;
  }
  return fallback ?? drawPerson(11451419198);
}

export const DRAMA_WINDOWS: DramaWindow[] = [
  { low: 6, high: 7, minimum: 3, maximum: 6 },
  { low: 9, high: 9, minimum: 9, maximum: 12 },
];
const DRAMA_RESERVE_LEVELS = [0, 2, 4, 6, 7, 9];
const reserveLevel = (drama: number): number =>
  Math.max(0, DRAMA_RESERVE_LEVELS.findIndex((level) => level >= drama));
const normalizeName = (name: string): string =>
  name.normalize('NFKC').replace(/[\s·・.'’\-]/g, '').toLowerCase();
const famousNames = new Set(HISTORICAL_ROWS.map((row) => normalizeName(row[1])));
const vividBynames = new Set([
  '岩雀', '赤石', '小鹿', '北风', '芦苇', '细雨', '白羽', '星火', '稻香',
  '雨季', '白鹭', '河湾', '木棉', '玉米', '雨水', '白云', '山谷', '白石',
]);

function nameDrama(person: PersonSnapshot): number {
  if (person.historical) return 0;
  const full = normalizeName(person.name);
  if (famousNames.has(full)) return 3;
  const parts = person.name.split('·');
  if (new Set(parts).size < parts.length) return 3;
  if (/(.{2,})\1/u.test(full)) return 2;
  if (parts.length > 1 && parts.some((part) => vividBynames.has(part))) return 1;
  return 0;
}

function serialDrama(id: number): number {
  const digits = String(id);
  let score = 0;
  for (const match of digits.matchAll(/(\d)\1{3,}/g)) {
    score = Math.max(score, Math.min(3, match[0].length - 3));
  }
  for (let i = 0; i < digits.length - 3; i++) {
    for (let length = 4; length <= 7 && i + length <= digits.length; length++) {
      const run = digits.slice(i, i + length);
      if ('0123456789'.includes(run) || '9876543210'.includes(run)) {
        score = Math.max(score, Math.min(3, length - 3));
      }
      if (length >= 5 && run === [...run].reverse().join('')) {
        score = Math.max(score, length >= 7 ? 2 : 1);
      }
    }
  }
  if (/(\d{2})\1\1\1|(\d{3})\2\2|123321|314159|5201314/.test(digits)) score = Math.max(score, 3);
  else if (/(\d{2})\1\1|(\d{3})\2|12121|89898|24680|13579|8888|6666/.test(digits)) score = Math.max(score, 2);
  else if (/(\d{2})\1|1314|520520|250250|6767/.test(digits)) score = Math.max(score, 1);
  return score;
}

function wishDrama(person: PersonSnapshot): number {
  const [body, intellect, happiness, fame] = person.attributes.map((item) => item.score) as [
    number, number, number, number,
  ];
  const { remaining, life, wishKind, age } = person;
  if (!wishKind) return 0;
  const future = [
    'longLife', 'familyLives', 'stayTogether', 'seeFuture', 'returnHome', 'growUp',
  ].includes(wishKind);
  if (remaining !== null) {
    if (remaining <= 12 && future) return remaining <= 1 ? 9 : remaining <= 3 ? 8 : 5;
    if (remaining <= 36 && ['longLife', 'growUp', 'stayTogether'].includes(wishKind)) return 3;
    if (remaining <= 6 && ['heal', 'care'].includes(wishKind)) return body <= 20 ? 5 : 3;
    if (remaining <= 6 && ['money', 'recognition'].includes(wishKind)) return 3;
    if (life !== null && life >= 1128 && age >= 1080 && wishKind === 'longLife') return 2;
  }
  if (wishKind === 'quiet' && fame >= 95) return fame >= 119 ? 4 : 3;
  if (wishKind === 'strength' && body <= 12) return body <= 4 ? 3 : 2;
  if (wishKind === 'recognition' && fame <= 12 && intellect >= 80) return 3;
  if (wishKind === 'learn' && intellect <= 9) return 2;
  if (wishKind === 'food' && happiness <= 20) return 1;
  return 0;
}

function talentDrama(person: PersonSnapshot): number {
  if (person.historical) return 0;
  let score = 0;
  for (const tag of person.tags) if (tag.early) score = Math.max(score, Math.min(6, 3 + tag.tier));
  const talent = careerTalent(person.tags, person.year, person.age);
  if (talent && !talent.fits.test(person.role)) score = Math.max(score, Math.min(6, 2 + talent.tag.tier));
  return score;
}

export function dramaScore(person: PersonSnapshot): number {
  const [body, intellect, happiness, fame, looks, luck] = person.attributes.map((a) => a.score) as [
    number, number, number, number, number, number,
  ];
  const high = Math.max(body, intellect, happiness, fame, looks, luck);
  const low = Math.min(body, intellect, happiness, fame, looks, luck);
  const { life, remaining, age, wishKind, tags } = person;
  let score = nameDrama(person) + serialDrama(person.id) + wishDrama(person) + talentDrama(person);
  if (high >= 99 && low <= 4) score += 3;
  else if (high >= 95 && low <= 8) score += 2;
  else if (
    (high >= 88 && low <= 14) ||
    (happiness >= 78 && body <= 28) ||
    (intellect >= 84 && fame <= 22)
  ) {
    score += 1;
  } else if ((looks >= 93 && luck <= 10) || (luck >= 96 && happiness <= 8)) {
    score += 1;
  }

  if (life !== null && remaining !== null) {
    if (life <= 24 && age < 12 && tags.length >= 2) {
      score += 3 + Math.min(2, tags.length - 2);
    }
    if (happiness >= 99 && remaining <= 12) {
      score += remaining <= 3 ? (age < 360 ? 5 : 4) : 3;
    }
    if (life >= 984 && body <= 38) score += body <= 10 ? 3 : body <= 23 ? 2 : 1;
    if (life >= 72 && life <= 360 && body >= 70) score += body >= 91 ? 2 : 1;
    if (remaining <= 3 && age >= 72) score++;
  }
  if (
    happiness <= 26 &&
    wishKind &&
    ['stayTogether', 'familyLives', 'returnHome', 'quiet', 'play'].includes(wishKind)
  ) {
    score++;
  }
  if (age >= 768 && happiness >= 78) score += 1;
  return Math.min(score, 10);
}

function dramaRoll(low: number, high: number): number {
  return low + Math.floor(Math.random() * (high - low + 1));
}

export function validDramaQueue(keys: unknown): string[] {
  return Array.isArray(keys)
    ? keys.filter((key): key is string => validKey(key) && historicalById.has(Number(key.split(':')[0])))
    : [];
}

export function dramaState(raw?: Partial<DramaState> | null): DramaState {
  const left = DRAMA_WINDOWS.map((window, i) => {
    const value = raw?.left?.[i];
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= window.maximum
      ? value
      : dramaRoll(window.minimum, window.maximum);
  });
  const targets = DRAMA_WINDOWS.map(({ low, high }, i) => {
    const value = raw?.targets?.[i];
    return typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high
      ? value
      : dramaRoll(low, high);
  });
  return { left, targets, queue: validDramaQueue(raw?.queue) };
}

export function requiredDrama(state: DramaState): number {
  return Math.max(0, ...state.targets.map((target, i) => (state.left[i] === 1 ? target : 0)));
}

export function drawDramaticPack(
  state: DramaState,
  seenWishes: number[],
  weights: number[] = BASE_CARD_WEIGHTS,
  recentNames: Set<string> = new Set(),
  owned: Set<string> = new Set(),
  groups: number[] | null = null,
  keepUR = false,
): { person: PersonSnapshot; queue: string[] } {
  if (!weights.some((w) => w > 0)) weights = [1, 0, 0, 0, 0];
  const tier = rollCardTier(weights);
  const minimum = requiredDrama(state);
  const group = groups
    ? weighted(
        BIRTH_GROUP_WEIGHTS.filter(([, g]) => groups.includes(g)),
        Math.random,
      )
    : rollBirthGroup();
  const named = drawNamedCandidate(tier, weights, owned, groups);
  const queue = state.queue.slice();
  if (named) queue.push(personKey(named));
  for (const [i, key] of queue.entries()) {
    const person = loadPerson(key);
    if (
      person.tier !== tier ||
      owned.has(personKey(person)) ||
      (groups && !groups.includes(birthGroup(person)))
    ) {
      continue;
    }
    if (dramaScore(person) < minimum) {
      const nearEnd = snapshot(person, person.maxAge);
      if (nearEnd.tier !== tier || dramaScore(nearEnd) < minimum) continue;
      queue.splice(i, 1);
      return { person: nearEnd, queue };
    }
    queue.splice(i, 1);
    return { person, queue };
  }
  if (named && tier === 4) {
    queue.splice(queue.indexOf(personKey(named)), 1);
    return { person: named, queue };
  }
  const seen = new Set(seenWishes.slice(-RECENT_WISH_LIMIT));
  const preferred = minimum || (Math.random() < 0.48 ? 2 : 0);
  for (let i = 0, tried = 0; i < 8000 && tried < 480; i++) {
    const person = drawTierCandidate(tier, group, owned);
    if (person) tried++;
    if (!person || person.tier !== tier || recentNames.has(person.name) || owned.has(personKey(person))) {
      continue;
    }
    if (dramaScore(person) < preferred) {
      if (preferred < 6 || person.life === null) continue;
      const late = snapshot(person, person.maxAge);
      if (late.tier !== tier || dramaScore(late) < preferred) continue;
      return { person: availableWish(late, seen), queue };
    }
    return { person: availableWish(person, seen), queue };
  }
  const fresh = (list: string[]) => list.filter((key) => !owned.has(key));
  let reserve = fresh(REGIONAL_RESERVES[tier]![group]![reserveLevel(preferred)]!);
  if (!reserve.length) {
    reserve = REGIONAL_RESERVES[tier]![group]!.map(fresh).find((list) => list.length) ?? [];
  }
  if (!reserve.length) {
    reserve = fresh(
      REGIONAL_RESERVES[tier]!.flatMap((lists, g) => (!groups || groups.includes(g) ? lists.flat() : [])),
    );
  }
  const historicalTiers = getHistoricalTiers();
  if (!reserve.length && historicalTiers[tier]!.length) {
    const pool = historicalTiers[tier]!.filter(
      ([, e]) => !groups || groups.includes(birthGroup(e.identity)),
    );
    if (pool.length) {
      for (let n = 0; n < 80; n++) {
        const { identity, start, span } = weighted(pool, Math.random);
        const person = snapshot(identity, start + Math.floor(Math.random() * span));
        if (!owned.has(personKey(person))) return { person, queue };
      }
    }
  }
  if (!reserve.length) {
    if (tier === 4 && keepUR) return { person: drawPityUR(owned, groups), queue };
    return drawDramaticPack(
      state,
      seenWishes,
      weights.map((w, i) => (i < tier ? w : 0)),
      recentNames,
      owned,
      groups,
    );
  }
  if (minimum > 0) {
    const pool = fresh(
      REGIONAL_RESERVES[tier]!.flatMap((lists, g) => (!groups || groups.includes(g) ? lists.flat() : [])),
    );
    const offset = Math.floor(Math.random() * pool.length);
    for (let n = 0; n < Math.min(pool.length, 240); n++) {
      const p = loadPerson(pool[(offset + n) % pool.length]!);
      if (recentNames.has(p.name)) continue;
      if (dramaScore(p) >= minimum) return { person: availableWish(p, seen), queue };
      if (p.life !== null) {
        const late = snapshot(p, p.maxAge);
        if (late.tier === tier && dramaScore(late) >= minimum && !owned.has(personKey(late))) {
          return { person: availableWish(late, seen), queue };
        }
      }
    }
    if (tier > 1 && !(tier === 4 && keepUR)) {
      return drawDramaticPack(
        state,
        seenWishes,
        weights.map((w, i) => (i < tier ? w : 0)),
        recentNames,
        owned,
        groups,
      );
    }
  }
  const start = Math.floor(Math.random() * reserve.length);
  const first = loadPerson(reserve[start]!);
  if (!recentNames.has(first.name)) return { person: availableWish(first, seen), queue };
  for (let i = 1; i < reserve.length; i++) {
    const person = loadPerson(reserve[(start + i) % reserve.length]!);
    if (!recentNames.has(person.name)) return { person: availableWish(person, seen), queue };
  }
  return { person: availableWish(first, seen), queue };
}

export function advanceDrama(
  state: DramaState,
  person: PersonSnapshot,
  queue: string[],
): DramaState {
  const score = dramaScore(person);
  const completed = state.left.map(
    (left, i) => score >= (left === 1 ? state.targets[i]! : DRAMA_WINDOWS[i]!.low),
  );
  const left = DRAMA_WINDOWS.map((window, i) =>
    completed[i] ? dramaRoll(window.minimum, window.maximum) : Math.max(1, state.left[i]! - 1),
  );
  const targets = DRAMA_WINDOWS.map(({ low, high }, i) =>
    completed[i] ? dramaRoll(low, high) : state.targets[i]!,
  );
  return { left, targets, queue };
}

export const LEVEL_START = [40000, 10000, 400, 20, 1];
export const LEVEL_FULL = BASE_CARD_WEIGHTS.slice();
export const LEVEL_REFERENCE = 100;
export const LEVEL_CELLS = 10;
export const LEVEL_CHARGE = [1, 2, 5, 10, 50];

export function originalLevelWeights(lv: number): number[] {
  const k = 0.045;
  const t = (1 - Math.exp(-k * (lv - 1))) / (1 - Math.exp(-k * (LEVEL_REFERENCE - 1)));
  return LEVEL_START.map((a, i) => a ** (1 - t) * LEVEL_FULL[i]! ** t);
}

export function weightShares(weights: number[]): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  return weights.map((w) => w / total);
}

const LEVEL_REFERENCE_SHARES = weightShares(LEVEL_FULL);
const LEVEL_NEXT_SHARES = weightShares(originalLevelWeights(LEVEL_REFERENCE + 1));

const HIGH_LEVEL_CURVES = [0.1, 0.01, 0.001].map((target, i) => {
  const tier = i + 2;
  const start = LEVEL_REFERENCE_SHARES[tier]!;
  const gap = target - start;
  const rate = Math.log1p(-(LEVEL_NEXT_SHARES[tier]! - start) / gap);
  return { start, gap, rate };
});

export function levelWeights(lv: number): number[] {
  const weights = originalLevelWeights(lv);
  const extra = lv - LEVEL_REFERENCE;
  if (extra <= 0) return weights;
  const rare = weightShares(weights)[1]!;
  const high = HIGH_LEVEL_CURVES.map(({ start, gap, rate }) => start - gap * Math.expm1(rate * extra));
  return [1 - rare - high.reduce((sum, p) => sum + p, 0), rare, ...high];
}
