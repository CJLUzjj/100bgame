import { HISTORICAL_ROWS } from '../../src/core/historicalBase.js';
import {
  drawPerson,
  GIFT_BLOCKS,
  giftSlotAt,
  identityOf,
  loadPerson,
  nationOf,
  personKey,
  snapshot,
} from '../../src/core/generator.js';
import { latinNameLanguage, NAME_POOLS } from '../../src/core/names.js';
import {
  advanceDrama,
  BASE_CARD_WEIGHTS,
  dramaState,
  drawDramaticPack,
  drawFamousPack,
  drawPityUR,
  giftId,
  LEVEL_CELLS,
  LEVEL_CHARGE,
  LEVEL_REFERENCE,
  NAME_PACK_WEIGHTS,
  PACK_KINDS,
  packCards,
  packKind,
  rollCardTier,
  validKey,
} from '../../src/core/packs.js';
import { pick, randomFor, TOTAL, weighted } from '../../src/core/rng.js';
import { availableWish, applyWish, RECENT_WISH_LIMIT, rememberWish } from '../../src/core/wishes.js';
import { NAME_LANGS } from '../../src/data/nameData.js';
import type {
  DramaState,
  Identity,
  PackFilter,
  PersonSnapshot,
  ShelfCategory,
} from '../../src/types.js';
import type {
  DramaDTO,
  LevelDTO,
  MarketDTO,
  OpenedCardDTO,
  PackHighlightDTO,
  PendingCardRefDTO,
  PendingPackDTO,
  PityDTO,
  PvpSlotCardDTO,
  TrophySnapshotDTO,
  TrophyUnlockItemDTO,
} from '../protocol.js';

export const BASE_START = 10;
export const BASE_GIFT = 'base:1';
export const BASE_GIFT_N = 5;
export const BASE_CD = 5 * 60 * 1000;
export const MARKET_FREE = 'goldFamous:1';
export const SHELF_INTERVAL = 15 * 60 * 1000;

const SHELF_WEIGHTS: [number, ShelfCategory][] = [
  [30, 'normal'],
  [12, 'blue'],
  [6, 'purple'],
  [2, 'gold'],
];

const CHEST_ODDS: [string, number][] = [
  ['base', 35],
  ['normal', 35],
  ['blue', 20],
  ['purple', 5],
  ['gold', 5],
];

const TROPHY_ERAS = [-1000, 500, 1500, 1900];

const dayKey = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function ensureArray<T>(save: Record<string, unknown>, field: string): T[] {
  const cur = save[field];
  if (Array.isArray(cur)) return cur as T[];
  const arr: T[] = [];
  save[field] = arr;
  return arr;
}

function ensureMap<T>(save: Record<string, unknown>, field: string): Record<string, T> {
  const cur = save[field];
  if (isPlainObject(cur)) return cur as Record<string, T>;
  const map: Record<string, T> = {};
  save[field] = map;
  return map;
}

export function ensureCodex(save: Record<string, unknown>): string[] {
  const keys = Array.isArray(save.keys) ? (save.keys as unknown[]) : [];
  const cur = save.codex;
  if (!Array.isArray(cur)) {
    const seeded = [...new Set(keys.filter((k): k is string => typeof k === 'string' && validKey(k)))];
    save.codex = seeded;
    return seeded;
  }
  const codex = cur as string[];
  const known = new Set(codex);
  for (const k of keys) {
    if (typeof k === 'string' && validKey(k) && !known.has(k)) {
      known.add(k);
      codex.push(k);
    }
  }
  return codex;
}

export function ensureLevel(save: Record<string, unknown>): LevelDTO {
  const raw = save.level;
  if (isPlainObject(raw)) {
    const lv = typeof raw.lv === 'number' && Number.isSafeInteger(raw.lv) && raw.lv >= 1 ? raw.lv : 1;
    const charge =
      typeof raw.charge === 'number' && Number.isSafeInteger(raw.charge) && raw.charge >= 0 && raw.charge < LEVEL_CELLS
        ? raw.charge
        : 0;
    const tints = Array.isArray(raw.tints)
      ? raw.tints.filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
      : [];
    const normalized: LevelDTO = { lv, charge, tints };
    save.level = normalized;
    return normalized;
  }
  const fresh: LevelDTO = { lv: 1, charge: 0, tints: [] };
  save.level = fresh;
  return fresh;
}

export function ensureChests(save: Record<string, unknown>): number {
  const c = save.chests;
  const val = typeof c === 'number' && Number.isSafeInteger(c) && c >= 0 ? c : 0;
  save.chests = val;
  return val;
}

export function ensureTrophy(save: Record<string, unknown>): TrophySnapshotDTO {
  const raw = save.trophy;
  if (isPlainObject(raw)) {
    const seen = isPlainObject(raw.seen) ? (raw.seen as Record<string, number>) : {};
    const n = isPlainObject(raw.n) ? (raw.n as Record<string, number>) : {};
    const kinds = Array.isArray(raw.kinds) ? raw.kinds.filter((k): k is string => typeof k === 'string') : [];
    const day = typeof raw.day === 'string' ? raw.day : '';
    const out: TrophySnapshotDTO = { seen, n, kinds, day };
    save.trophy = out;
    return out;
  }
  const fresh: TrophySnapshotDTO = { seen: {}, n: {}, kinds: [], day: '' };
  save.trophy = fresh;
  return fresh;
}

function ensureDrama(save: Record<string, unknown>): DramaState {
  const d = dramaState(isPlainObject(save.drama) ? (save.drama as Partial<DramaState>) : null);
  save.drama = d;
  return d;
}

function ensurePity(save: Record<string, unknown>, field: 'pity' | 'pitySR'): PityDTO {
  const raw = save[field];
  if (isPlainObject(raw) && typeof raw.off === 'boolean' && typeof raw.boost === 'number' && Number.isFinite(raw.boost)) {
    return raw as unknown as PityDTO;
  }
  const fresh: PityDTO = { off: false, boost: 0 };
  save[field] = fresh;
  return fresh;
}

function ensureUrPity(save: Record<string, unknown>): number {
  const v = save.urPity;
  if (typeof v === 'number' && Number.isInteger(v) && v >= -1 && v <= 500) return v;
  save.urPity = 0;
  return 0;
}

export function createFreshServerSave(initSettings?: { guideSeen?: boolean; sound?: boolean }): Record<string, unknown> {
  return {
    keys: [],
    favorites: [],
    pending: null,
    draws: 0,
    sound: typeof initSettings?.sound === 'boolean' ? initSettings.sound : true,
    guideSeen: typeof initSettings?.guideSeen === 'boolean' ? initSettings.guideSeen : false,
    drama: dramaState(),
    packs: { 'base:1': BASE_START },
    baseLimited: true,
    chests: 0,
    pity: { off: false, boost: 0 },
    pitySR: { off: false, boost: 0 },
    urPity: 0,
    currentPack: 'base:1',
    market: null,
    wishHistory: [],
    cardWishes: {},
    gifted: [],
    pastLives: {},
    nameOverrides: {},
    freeUsed: [],
    giftDay: null,
    trophy: { seen: {}, n: {}, kinds: [], day: '' },
    level: { lv: 1, charge: 0, tints: [] },
    parked: {},
    pvp: {
      rating: 1000,
      wins: 0,
      losses: 0,
      streak: 0,
      bestRating: 1000,
      attackLineup: [],
      defenseLineup: [],
      history: [],
    },
    tower: {
      bestFloor: 0,
      totalRuns: 0,
      totalWins: 0,
      bossesDefeated: 0,
      activeRun: null,
    },
  };
}

export function applyExpForTiers(save: Record<string, unknown>, tiers: number[]): void {
  const L = ensureLevel(save);
  let chests = ensureChests(save);
  const up = () => {
    L.charge = 0;
    L.lv++;
    L.tints = [];
    chests++;
  };
  for (const tier of tiers) {
    for (let n = LEVEL_CHARGE[tier] ?? 0; n > 0; n--) {
      if (L.charge >= LEVEL_CELLS) up();
      L.charge++;
      L.tints.push(tier);
    }
    if (L.charge >= LEVEL_CELLS) up();
  }
  save.level = L;
  save.chests = chests;
}

export function computeCardCost(key: string): number {
  const p = loadPerson(key);
  const base = Math.max(20, Math.round(p.score));
  return p.age < 72 ? Math.max(20, Math.round(base * 0.65)) : base;
}

export function computeLineupTotalCost(lineup: PvpSlotCardDTO[]): number {
  let sum = 0;
  for (const slot of lineup) {
    try {
      sum += computeCardCost(slot.key);
    } catch {
      /* ignore */
    }
  }
  return sum;
}

/* ===================== 奖杯权威结算 ===================== */

interface TrophyTrackDef {
  id: string;
  steps: [number, number][];
  retired?: boolean;
  value: (ctx: {
    save: Record<string, unknown>;
    trophy: TrophySnapshotDTO;
    level: LevelDTO;
    stats: {
      tiers: number[];
      attr: number[];
      old: number;
      now: number;
      elders: number;
      century: number;
      babies: number;
      gifted: number;
      genius: number;
      peak: number;
      hex: number;
      places: number;
      placeMax: number;
      eraMin: number;
      roles: number;
      talents: number;
      total: number;
    };
  }) => number;
}

const TW = 0;
const TB = 1;
const TP = 2;
const TO = 3;
const TX = 4;

const attrTrack = (id: string, i: number, steps: [number, number][]): TrophyTrackDef => ({
  id,
  steps,
  value: ({ stats }) => stats.attr[i]!,
});

const TROPHY_TRACK_DEFS: TrophyTrackDef[] = [
  { id: 'open', steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: ({ save }) => (typeof save.draws === 'number' ? save.draws : 0) },
  { id: 'cards', steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: ({ save }) => ensureCodex(save).length },
  { id: 'level', steps: [[10, TW], [30, TB], [80, TP], [110, TO], [160, TX]], value: ({ level }) => level.lv },
  { id: 'r', steps: [[10, TW], [100, TB], [300, TP], [800, TO], [1200, TX]], value: ({ stats }) => stats.tiers[1]! },
  { id: 'sr', steps: [[1, TW], [20, TB], [80, TP], [250, TO], [350, TX]], value: ({ stats }) => stats.tiers[2]! },
  { id: 'ssr', steps: [[1, TB], [5, TP], [15, TO], [25, TX]], value: ({ stats }) => stats.tiers[3]! },
  { id: 'ur', steps: [[1, TP], [3, TO], [6, TX]], value: ({ stats }) => stats.tiers[4]! },
  { id: 'rainbow', steps: [[5, TP]], value: ({ stats }) => stats.tiers.filter(Boolean).length },
  { id: 'places', steps: [[20, TW], [40, TB], [55, TP], [63, TO], [66, TX]], value: ({ stats }) => stats.places },
  { id: 'home', steps: [[30, TW], [100, TB], [250, TP], [450, TO], [500, TX]], value: ({ stats }) => stats.placeMax },
  { id: 'eras', steps: [[10, TW], [50, TB], [150, TP], [350, TO], [480, TX]], value: ({ stats }) => stats.eraMin },
  { id: 'old', steps: [[10, TW], [50, TB], [150, TP], [400, TO], [480, TX]], value: ({ stats }) => stats.old },
  { id: 'now', steps: [[10, TW], [40, TB], [120, TP], [300, TO], [350, TX]], value: ({ stats }) => stats.now },
  { id: 'roles', steps: [[40, TW], [80, TB], [110, TP], [135, TO], [145, TX]], value: ({ stats }) => stats.roles },
  { id: 'elders', steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: ({ stats }) => stats.elders },
  { id: 'century', steps: [[1, TP], [3, TO], [5, TX]], value: ({ stats }) => stats.century },
  { id: 'babies', steps: [[30, TW], [150, TB], [500, TP], [1200, TO], [1500, TX]], value: ({ stats }) => stats.babies },
  { id: 'talents', steps: [[60, TW], [120, TB], [170, TP], [200, TO], [212, TX]], value: ({ stats }) => stats.talents },
  { id: 'gifted', steps: [[10, TW], [60, TB], [250, TP], [700, TO], [900, TX]], value: ({ stats }) => stats.gifted },
  { id: 'genius', steps: [[1, TB], [5, TP], [12, TO], [15, TX]], value: ({ stats }) => stats.genius },
  { id: 'peak', steps: [[1, TB], [10, TP], [40, TO], [60, TX]], value: ({ stats }) => stats.peak },
  { id: 'hex', steps: [[1, TB], [10, TP], [40, TO], [70, TX]], value: ({ stats }) => stats.hex },
  attrTrack('body', 0, [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('mind', 1, [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('joy', 2, [[20, TW], [100, TB], [250, TP], [700, TO], [960, TX]]),
  attrTrack('fame', 3, [[1, TB], [3, TP], [8, TO], [12, TX]]),
  attrTrack('looks', 4, [[10, TW], [60, TB], [200, TP], [500, TO], [720, TX]]),
  attrTrack('luck', 5, [[5, TW], [20, TB], [60, TP], [150, TO], [210, TX]]),
  { id: 'kinds', steps: [[3, TW], [10, TB], [25, TP], [40, TO], [55, TX]], value: ({ trophy }) => trophy.kinds.length },
  { id: 'ten', steps: [[1, TB], [5, TP], [20, TO], [30, TX]], value: ({ trophy }) => trophy.n.ten ?? 0 },
  { id: 'gold', steps: [[1, TW], [5, TB], [15, TP], [30, TO], [36, TX]], value: ({ trophy }) => trophy.n.gold ?? 0 },
  { id: 'blue', steps: [[3, TW], [15, TB], [50, TP], [120, TO], [150, TX]], value: ({ trophy }) => trophy.n.blue ?? 0 },
  { id: 'twin', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ trophy }) => trophy.n.twin ?? 0 },
  { id: 'hot', steps: [[3, TW], [5, TB], [7, TP], [9, TO], [10, TX]], value: ({ trophy }) => trophy.n.hotMax ?? 0 },
  { id: 'dry', steps: [[8, TB], [12, TP], [15, TO], [16, TX]], value: ({ trophy }) => trophy.n.dryMax ?? 0 },
  { id: 'night', steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: ({ trophy }) => trophy.n.night ?? 0 },
  { id: 'dawn', steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: ({ trophy }) => trophy.n.dawn ?? 0 },
  { id: 'streak', steps: [[2, TW], [4, TB], [7, TP], [14, TO], [20, TX]], value: ({ trophy }) => trophy.n.streak ?? 0 },
  { id: 'market', steps: [[10, TW], [40, TB], [100, TP], [250, TO], [300, TX]], value: ({ trophy }) => trophy.n.market ?? 0 },
  { id: 'refresh', retired: true, steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: ({ trophy }) => trophy.n.refresh ?? 0 },
  { id: 'past', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ save }) => (isPlainObject(save.pastLives) ? Object.keys(save.pastLives).length : 0) },
  { id: 'namesake', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ save }) => (isPlainObject(save.nameOverrides) ? Object.keys(save.nameOverrides).length : 0) },
  { id: 'fav', steps: [[5, TW], [20, TB], [50, TP], [100, TO], [120, TX]], value: ({ save }) => (Array.isArray(save.favorites) ? save.favorites.length : 0) },
  { id: 'shares', steps: [[1, TW], [5, TB], [20, TP], [50, TO], [60, TX]], value: ({ trophy }) => trophy.n.shares ?? 0 },
  { id: 'gifts', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ trophy }) => trophy.n.gifts ?? 0 },
  { id: 'ads', retired: true, steps: [[3, TW], [10, TB], [30, TP], [80, TO], [120, TX]], value: ({ trophy }) => trophy.n.ads ?? 0 },
  { id: 'total', steps: [[20, TW], [50, TB], [90, TP], [140, TO], [190, TX]], value: ({ stats }) => stats.total },
];

export function checkAndUnlockTrophies(save: Record<string, unknown>): TrophyUnlockItemDTO[] {
  const keys = ensureCodex(save);
  const stats = {
    tiers: [0, 0, 0, 0, 0],
    attr: [0, 0, 0, 0, 0, 0],
    old: 0,
    now: 0,
    elders: 0,
    century: 0,
    babies: 0,
    gifted: 0,
    genius: 0,
    peak: 0,
    hex: 0,
    places: 0,
    placeMax: 0,
    eraMin: 0,
    roles: 0,
    talents: 0,
    total: 0,
  };
  const places = new Map<string, number>();
  const roles = new Set<string>();
  const talents = new Set<number>();
  const eras = [0, 0, 0, 0, 0];

  for (const key of keys) {
    try {
      const p = loadPerson(key);
      stats.tiers[p.tier]!++;
      places.set(p.place, (places.get(p.place) ?? 0) + 1);
      eras[TROPHY_ERAS.filter((y) => p.birth >= y).length]!++;
      roles.add(p.role);
      if (p.birth < -5000) stats.old++;
      if (p.birth >= 1950) stats.now++;
      if (p.life !== null && p.life >= 960) stats.elders++;
      if (p.life !== null && p.life >= 1200) stats.century++;
      if (p.age < 12) stats.babies++;
      const attrTiers = p.attributes.map((a) => a.tier);
      attrTiers.forEach((t, i) => {
        if (t >= 1) stats.attr[i]!++;
      });
      if (attrTiers.some((t) => t >= 3)) stats.peak++;
      if (Math.min(...p.attributes.map((a) => a.score)) >= 60) stats.hex++;
      if (p.tags.length >= 3) stats.gifted++;
      for (const tag of p.tags) {
        talents.add(tag.i);
        if (tag.tier >= 3) stats.genius++;
      }
    } catch {
      stats.tiers[0]!++;
    }
  }
  stats.places = places.size;
  stats.placeMax = Math.max(0, ...places.values());
  stats.eraMin = Math.min(...eras);
  stats.roles = roles.size;
  stats.talents = talents.size;

  const trophy = ensureTrophy(save);
  const level = ensureLevel(save);

  const nonTotal = TROPHY_TRACK_DEFS.filter((t) => t.id !== 'total');
  let totalReached = 0;
  for (const track of nonTotal) {
    const val = track.value({ save, trophy, level, stats }) || 0;
    const reached = track.steps.filter(([n]) => val >= n).length;
    if (!track.retired || reached > 0) {
      totalReached += reached;
    }
  }
  stats.total = totalReached;

  const unlocked: TrophyUnlockItemDTO[] = [];
  const rewardTiers: number[] = [];

  for (const track of TROPHY_TRACK_DEFS) {
    const val = track.value({ save, trophy, level, stats }) || 0;
    const reached = track.steps.filter(([n]) => val >= n).length;
    if (track.retired && !reached) continue;
    const prevSeen = trophy.seen[track.id] ?? 0;
    if (reached > prevSeen) {
      trophy.seen[track.id] = reached;
      unlocked.push({ trackId: track.id, prevSeen, reached });
      for (let step = prevSeen; step < reached; step++) {
        rewardTiers.push(track.steps[step]![1]);
      }
    }
  }

  if (rewardTiers.length > 0) {
    applyExpForTiers(save, rewardTiers);
    // 等级提升可能再次达成 `level` / `total` 奖杯，递归检查一次（最多 2 轮即可收敛）
    const levelAfter = ensureLevel(save);
    for (const track of TROPHY_TRACK_DEFS) {
      if (track.id !== 'level' && track.id !== 'total') continue;
      if (track.id === 'total') {
        let sum = 0;
        for (const t2 of nonTotal) {
          const v2 = t2.value({ save, trophy, level: levelAfter, stats }) || 0;
          const r2 = t2.steps.filter(([n]) => v2 >= n).length;
          if (!t2.retired || r2 > 0) sum += r2;
        }
        stats.total = sum;
      }
      const val = track.value({ save, trophy, level: levelAfter, stats }) || 0;
      const reached = track.steps.filter(([n]) => val >= n).length;
      const prevSeen = trophy.seen[track.id] ?? 0;
      if (reached > prevSeen) {
        trophy.seen[track.id] = reached;
        unlocked.push({ trackId: track.id, prevSeen, reached });
        const extraRewards: number[] = [];
        for (let step = prevSeen; step < reached; step++) {
          extraRewards.push(track.steps[step]![1]);
        }
        if (extraRewards.length) applyExpForTiers(save, extraRewards);
      }
    }
  }

  return unlocked;
}

/* ===================== 抽卡与开包权威实现 ===================== */

function pityWeightsForSave(save: Record<string, unknown>, w: number[]): number[] {
  if (!w[0]) return w;
  const total = w.reduce((a, b) => a + b, 0);
  const out = w.slice();
  const pity = ensurePity(save, 'pity');
  const pitySR = ensurePity(save, 'pitySR');
  for (const [p, tier] of [
    [pity, 1],
    [pitySR, 2],
  ] as [PityDTO, number][]) {
    if (!p || p.off || !p.boost) continue;
    const move = Math.min(out[0]!, total * p.boost);
    out[0]! -= move;
    out[tier]! += move;
  }
  return out;
}

function urPityWeightsForSave(save: Record<string, unknown>, weights: number[], lv: number): number[] {
  const urPity = ensureUrPity(save);
  if (lv < LEVEL_REFERENCE || urPity <= 0) return weights;
  const total = weights.reduce((sum, w) => sum + w, 0);
  const ur = weights[4]!;
  const other = total - ur;
  if (other <= 0) return weights;
  const move = Math.min(other, (total * urPity) / 500);
  const scale = (other - move) / other;
  return weights.map((weight, tier) => (tier === 4 ? ur + move : weight * scale));
}

function filterAccepts(f: PackFilter, identity: Identity): boolean {
  if (
    f.from !== undefined &&
    ((f.from !== null && identity.birth < f.from) ||
      (f.to !== null && f.to !== undefined && identity.birth >= f.to))
  ) {
    return false;
  }
  if (f.countries && !identity.historical) {
    const code = nationOf(identity);
    if (!code || !f.countries.includes(code)) return false;
  } else {
    if (f.profiles && !f.profiles.includes(identity.profile)) return false;
    if (f.places && !f.places.includes(identity.place)) return false;
  }
  if (f.female !== undefined && identity.female !== f.female) return false;
  if (f.age && identity.maxAge < f.age[0]) return false;
  return true;
}

function filterAges(f: PackFilter, identity: Identity, many: boolean): number[] {
  if (f.age) {
    const lo = f.age[0];
    const hi = Math.min(f.age[1], identity.maxAge);
    return Array.from({ length: many ? 4 : 1 }, () => lo + Math.floor(Math.random() * (hi - lo + 1)));
  }
  return many
    ? [0.3, 0.5, 0.7, 0.9].map((k) => Math.floor(identity.maxAge * k))
    : [Math.floor(Math.random() * (identity.maxAge + 1))];
}

function getRecentNamesSet(keys: string[]): Set<string> {
  const recent = keys.slice(-99);
  const out = new Set<string>();
  for (const k of recent) {
    try {
      out.add(loadPerson(k).name);
    } catch {
      /* ignore */
    }
  }
  return out;
}

function drawFilteredForSave(
  save: Record<string, unknown>,
  owned: Set<string>,
  kind: ReturnType<typeof packKind>,
  weights: number[],
  lv: number,
  keepUR: boolean,
): PersonSnapshot {
  const f = kind.filter!;
  const fits = (p: PersonSnapshot) => !f.test || f.test(p);
  const tries = f.test || f.age ? 9000 : 60000;
  for (let tier = rollCardTier(weights); tier >= 0; tier--) {
    if (tier === 4 || (tier === 3 && Math.random() < 0.05)) {
      const pool = HISTORICAL_ROWS.filter((row) =>
        f.countries
          ? f.countries.includes(row[11])
          : filterAccepts({ ...f, profiles: null, places: null }, identityOf(row[0])),
      );
      for (let n = 0; n < 40 && pool.length; n++) {
        const identity = identityOf(pool[Math.floor(Math.random() * pool.length)]![0]);
        const p = snapshot(identity, filterAges(f, identity, false)[0]!);
        if (p.tier === tier && fits(p) && !owned.has(personKey(p))) return p;
      }
    }
    const block = GIFT_BLOCKS.find(([t]) => t === tier);
    for (let n = 0; n < tries; n++) {
      const id = block ? giftId(giftSlotAt(tier, Math.random())) : 1 + Math.floor(Math.random() * TOTAL);
      const identity = identityOf(id);
      if (identity.historical || !filterAccepts(f, identity)) continue;
      for (const age of filterAges(f, identity, !!block)) {
        const p = snapshot(identity, age);
        if (p.tier === tier && fits(p) && !owned.has(personKey(p))) return p;
      }
    }
    if (tier === 4 && keepUR) {
      return drawPityUR(
        owned,
        null,
        (p) => filterAccepts(f, p) && fits(p) && (!f.age || (p.age >= f.age[0] && p.age <= f.age[1])),
      );
    }
    if (!(kind.weights ?? BASE_CARD_WEIGHTS).slice(0, tier).some(Boolean)) break;
  }
  return drawFromPackForSave(save, 'base:1', ensureDrama(save), lv).person;
}

function drawFromPackForSave(
  save: Record<string, unknown>,
  packKey: string,
  drama: DramaState,
  lv: number,
  ownedOverride?: Set<string>,
  wishHistoryOverride?: number[],
): { person: PersonSnapshot; queue: string[] } {
  const kind = packKind(packKey);
  if (kind.famous) return { person: drawFamousPack(kind), queue: drama.queue.slice() };
  const baseWeights = pityWeightsForSave(save, kind.weights ?? BASE_CARD_WEIGHTS);
  const weights = urPityWeightsForSave(save, baseWeights, lv);
  const keepUR = weights !== baseWeights;

  const keys = ensureArray<string>(save, 'keys');
  const owned = ownedOverride ?? new Set(keys);
  const wishHistory = wishHistoryOverride ?? ensureArray<number>(save, 'wishHistory');

  if (kind.filter) {
    return {
      person: availableWish(drawFilteredForSave(save, owned, kind, weights, lv, keepUR), new Set(wishHistory)),
      queue: drama.queue.slice(),
    };
  }
  const recentNames = getRecentNamesSet(keys);
  const draws = typeof save.draws === 'number' ? save.draws : 0;
  if (!draws && !keys.length) {
    for (let i = 0; i < 12; i++) {
      const first = drawDramaticPack(drama, wishHistory, [1, 0, 0, 0, 0], recentNames, new Set(), kind.groups);
      if (first.person.tier === 0) return first;
    }
  }
  const got = drawDramaticPack(drama, wishHistory, weights, recentNames, owned, kind.groups, keepUR);
  if (got.person.tier === 4 && Math.random() < 0.05) {
    const choices: PersonSnapshot[] = [];
    for (const id of [1635859085, 4469487301]) {
      for (let n = 0; n < 8; n++) {
        const person = drawPerson(id);
        if (!owned.has(personKey(person))) {
          choices.push(person);
          break;
        }
      }
    }
    if (choices.length) {
      return { ...got, person: choices[Math.floor(Math.random() * choices.length)]! };
    }
  }
  return got;
}

function pastLifeForName(name: string): PersonSnapshot {
  let a = 0x811c9dc5;
  let b = 0x9e3779b1;
  for (const ch of name.normalize('NFKC')) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul((b + c) ^ (b >>> 15), 0x85ebca6b) >>> 0;
  }
  a = Math.imul(a ^ (a >>> 16), 0xc2b2ae35) >>> 0;
  b = Math.imul(b ^ (b >>> 13), 0x27d4eb2f) >>> 0;
  const r = randomFor(a, b);
  const tier = rollCardTier(NAME_PACK_WEIGHTS, r);
  if (tier === 4) {
    const row = HISTORICAL_ROWS[Math.floor(r() * HISTORICAL_ROWS.length)]!;
    const identity = identityOf(row[0]);
    return snapshot(identity, Math.floor(r() * (identity.maxAge + 1)));
  }
  const block = GIFT_BLOCKS.find(([t]) => t === tier);
  let last: PersonSnapshot | null = null;
  for (let n = 0; n < 200; n++) {
    const id = block ? giftId(giftSlotAt(tier, r())) : 1 + Math.floor(r() * TOTAL);
    const identity = identityOf(id);
    if (identity.historical) continue;
    const ages = block
      ? [0.3, 0.5, 0.7, 0.9].map((f) => Math.floor(identity.maxAge * f))
      : [Math.floor(r() * (identity.maxAge + 1))];
    for (const age of ages) {
      last = snapshot(identity, age);
      if (last.tier === tier) return last;
    }
  }
  return last ?? drawPerson();
}

const CHINA_PROFILES = ['chinaEarly', 'chinaImperial', 'chinaModern'];
const nameParts = (key: string) => {
  const [m, w, f] = NAME_POOLS[key]!;
  return { given: new Set([...m, ...w]), family: new Set(f) };
};

function nameProfilesServer(name: string): string[] {
  const has = (re: RegExp) => re.test(name);
  if (has(/[\u3040-\u30ff]/)) return ['japan'];
  if (has(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/)) return ['korea'];
  if (has(/[\u0b80-\u0bff]/)) return ['tamil'];
  if (has(/[\u0980-\u09ff]/)) return ['india', 'southasiaMuslim'];
  if (has(/[\u0900-\u097f\u0a00-\u0b7f\u0c00-\u0dff]/)) return ['india', 'tamil'];
  if (has(/[\u0e00-\u0e7f]/)) return ['thai'];
  if (has(/[\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/)) return ['southeast'];
  if (has(/[\u0590-\u05ff]/)) return ['west', 'westAncient'];
  if (has(/[\u0679\u0688\u0691\u06ba\u06be\u06c1\u06d2]/)) return ['southasiaMuslim'];
  if (has(/[\u0600-\u06ff\u0750-\u077f]/)) {
    return has(/[\u067e\u0686\u0698\u06af\u06cc\u06a9]/) ? ['persian', 'iran'] : ['west'];
  }
  if (has(/[\u0370-\u03ff]/)) return ['mediterranean', 'europe'];
  if (has(/[\u0400-\u04ff]/)) return ['russian'];
  if (has(/[\u1200-\u137f]/)) return ['eastafrica'];
  if (has(/[\u4e00-\u9fff\u3400-\u4dbf]/)) {
    const parts = name.split(/[·•・.\s]+/).filter(Boolean);
    if (parts.length > 1) {
      let best: string[] = [];
      let top = 0;
      for (const key of Object.keys(NAME_POOLS)) {
        if (key === 'early') continue;
        const { given, family } = nameParts(key);
        const hits = parts.filter((p) => given.has(p) || family.has(p)).length;
        if (hits > top) {
          top = hits;
          best = [key];
        } else if (hits && hits === top) best.push(key);
      }
      return best.length ? best : ['british', 'north', 'europe'];
    }
    for (const key of ['korea', 'vietnam', 'japan']) {
      const { given, family } = nameParts(key);
      for (let i = 1; i < name.length; i++) {
        if (family.has(name.slice(0, i)) && given.has(name.slice(i))) return [key];
      }
    }
    return CHINA_PROFILES;
  }
  if (has(/[a-z]/i)) return NAME_LANGS[latinNameLanguage(name)] ?? CHINA_PROFILES;
  return CHINA_PROFILES;
}

const FAMOUS_BY_NAME = (() => {
  let map: Map<string, number> | null = null;
  const norm = (t: string) =>
    String(t || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s·•・.\-]/g, '');
  return (key: string): number | undefined => {
    if (!map) {
      map = new Map<string, number>();
      for (const row of HISTORICAL_ROWS) {
        for (const n of [row[1], row[16]]) {
          if (n && !map.has(norm(n))) map.set(norm(n), row[0]);
        }
      }
    }
    return map.get(norm(key));
  };
})();

function namesakeForSave(save: Record<string, unknown>, name: string): PersonSnapshot {
  const keys = ensureArray<string>(save, 'keys');
  const owned = new Set(keys);
  const idFound = FAMOUS_BY_NAME(name);
  if (idFound && Math.random() < 0.01) {
    const identity = identityOf(idFound);
    for (let n = 0; n < 12; n++) {
      const p = snapshot(identity, Math.floor(Math.random() * (identity.maxAge + 1)));
      if (!owned.has(personKey(p))) return p;
    }
  }
  const want = new Set(nameProfilesServer(name));
  const lv = ensureLevel(save).lv;
  const weights = urPityWeightsForSave(save, NAME_PACK_WEIGHTS, lv);
  for (let tier = rollCardTier(weights); tier >= 0; tier--) {
    const block = GIFT_BLOCKS.find(([t]) => t === tier);
    for (let n = 0; n < 40000; n++) {
      const id = block ? giftId(giftSlotAt(tier, Math.random())) : 1 + Math.floor(Math.random() * TOTAL);
      const identity = identityOf(id);
      if (identity.historical || !want.has(identity.profile)) continue;
      const ages = block
        ? [0.3, 0.5, 0.7, 0.9].map((f) => Math.floor(identity.maxAge * f))
        : [Math.floor(Math.random() * (identity.maxAge + 1))];
      for (const age of ages) {
        const p = snapshot(identity, age);
        if (p.tier === tier && !owned.has(personKey(p))) return p;
      }
    }
    if (tier === 4 && weights !== NAME_PACK_WEIGHTS) {
      return drawPityUR(owned, null, (p) => want.has(p.profile));
    }
  }
  return drawFromPackForSave(save, 'base:1', ensureDrama(save), lv).person;
}

function collectCardInSave(
  save: Record<string, unknown>,
  who: PersonSnapshot,
  queue: string[],
  defaultWishId?: number,
): { key: string; wishDelta: number | null } {
  const key = personKey(who);
  const codex = ensureCodex(save);
  const keys = ensureArray<string>(save, 'keys');
  if (validKey(key)) {
    if (!keys.includes(key)) keys.push(key);
    if (!codex.includes(key)) codex.push(key);
  }
  const wishHistory = ensureArray<number>(save, 'wishHistory');
  save.wishHistory = rememberWish(wishHistory, who.wishId);
  const cardWishes = ensureMap<number>(save, 'cardWishes');
  const baseWishId = defaultWishId ?? (who.wishId ? loadPerson(key).wishId : undefined);
  let wishDelta: number | null = null;
  if (who.wishId && who.wishId !== baseWishId) {
    cardWishes[key] = who.wishId;
    wishDelta = who.wishId;
  } else {
    delete cardWishes[key];
    wishDelta = null;
  }
  save.drama = advanceDrama(ensureDrama(save), who, queue);
  return { key, wishDelta };
}

function advancePityProgress(
  save: Record<string, unknown>,
  progress: { lv: number; charge: number },
  tier: number,
): void {
  const urPity = ensureUrPity(save);
  if (tier === 4) {
    save.urPity = -1;
  } else if (progress.lv >= LEVEL_REFERENCE && urPity >= 0) {
    save.urPity = Math.min(500, urPity + 1);
  }
  const charge = progress.charge + LEVEL_CHARGE[tier]!;
  progress.lv += Math.floor(charge / LEVEL_CELLS);
  progress.charge = charge % LEVEL_CELLS;
}

function applyPityAfterPack(save: Record<string, unknown>, people: PersonSnapshot[]): void {
  const best = Math.max(...people.map((who) => who.tier));
  const draws = typeof save.draws === 'number' ? save.draws : 0;
  for (const [field, tier, step, cap] of [
    ['pity', 1, 0.2, 0.8],
    ['pitySR', 2, 0.02, 0.5],
  ] as ['pity' | 'pitySR', number, number, number][]) {
    const p = ensurePity(save, field);
    if (p.off) continue;
    if (best >= tier) {
      save[field] = { off: true, boost: 0 };
      continue;
    }
    if (draws >= 2) p.boost = Math.min(cap, (p.boost ?? 0) + step);
  }
}

function applyTrophyDay(save: Record<string, unknown>): void {
  const today = dayKey();
  const t = ensureTrophy(save);
  if (t.day === today) return;
  const y = new Date();
  y.setDate(y.getDate() - 1);
  t.n.streak = t.day === dayKey(y) ? (t.n.streak ?? 0) + 1 : 1;
  t.day = today;
}

function applyTrophyOnPack(save: Record<string, unknown>, packKey: string, people: PersonSnapshot[]): void {
  const t = ensureTrophy(save);
  const name = String(packKey).split(':')[0]!;
  const kind = packKind(packKey);
  const n = t.n;
  const add = (k: string) => {
    n[k] = (n[k] ?? 0) + 1;
  };
  if (!t.kinds.includes(name)) t.kinds.push(name);
  if (packCards(packKey) === 10) add('ten');
  if (kind.shelf === 'gold') add('gold');
  if (kind.shelf === 'blue' || kind.shelf === 'purple') add('blue');
  if (people.filter((p) => p.tier >= 2).length >= 2) add('twin');
  if (people.every((p) => p.tier === 0)) {
    add('dry');
    n.dryMax = Math.max(n.dryMax ?? 0, n.dry!);
    n.hot = 0;
  } else {
    add('hot');
    n.hotMax = Math.max(n.hotMax ?? 0, n.hot!);
    n.dry = 0;
  }
  const h = new Date().getHours();
  if (h < 5) add('night');
  else if (h < 8) add('dawn');
}

function buildPendingForPack(
  save: Record<string, unknown>,
  packKey: string,
  name?: string,
): PendingPackDTO {
  const drama = ensureDrama(save);
  const kindPrefix = packKey.split(':')[0]!;
  if (kindPrefix === 'past' || kindPrefix === 'namesake') {
    const cleanName = (name ?? '').trim().slice(0, 32);
    const p = kindPrefix === 'past' ? pastLifeForName(cleanName) : namesakeForSave(save, cleanName);
    return {
      cards: [personKey(p)],
      queue: drama.queue.slice(),
      wishId: p.wishId,
      pack: packKey,
      name: cleanName,
      rest: [],
    };
  }

  const lv = ensureLevel(save).lv;
  const next = drawFromPackForSave(save, packKey, drama, lv);
  const pending: PendingPackDTO = {
    cards: [personKey(next.person)],
    queue: next.queue,
    wishId: next.person.wishId,
    pack: packKey,
  };
  const total = packCards(packKey);
  if (total > 1) {
    // 模拟剩余卡片抽取，保持实际 save 不被提前污染
    const simKeys = ensureArray<string>(save, 'keys').slice();
    const simOwned = new Set(simKeys);
    let simWishHistory = ensureArray<number>(save, 'wishHistory').slice();
    let simDrama: DramaState = JSON.parse(JSON.stringify(drama)) as DramaState;
    const simUrPity = ensureUrPity(save);
    const progress = { lv: ensureLevel(save).lv, charge: ensureLevel(save).charge };

    const simCollect = (who: PersonSnapshot, q: string[]) => {
      const k = personKey(who);
      if (!simOwned.has(k) && validKey(k)) {
        simOwned.add(k);
        simKeys.push(k);
      }
      simWishHistory = rememberWish(simWishHistory, who.wishId);
      simDrama = advanceDrama(simDrama, who, q);
    };

    simCollect(next.person, next.queue);
    advancePityProgress(save, progress, next.person.tier);
    const rest: PendingCardRefDTO[] = [];
    for (let i = 1; i < total; i++) {
      const drawn = drawFromPackForSave(save, packKey, simDrama, progress.lv, simOwned, simWishHistory);
      const who = availableWish(drawn.person, new Set(simWishHistory));
      simCollect(who, drawn.queue);
      advancePityProgress(save, progress, who.tier);
      rest.push({
        key: personKey(who),
        wishId: who.wishId,
        queue: drawn.queue,
        tier: who.tier,
      });
    }
    // 恢复 urPity（模拟期间被 advancePityProgress 改过）
    save.urPity = simUrPity;
    pending.rest = rest;
  }
  return pending;
}

export function selectPackOnServer(
  save: Record<string, unknown>,
  currentPack: string,
): { ok: true; currentPack: string; pending: PendingPackDTO | null; parked: Record<string, PendingPackDTO> } | { ok: false; message: string } {
  const packs = ensureMap<number>(save, 'packs');
  if (currentPack !== 'base:1' && !(packs[currentPack] && packs[currentPack]! > 0)) {
    return { ok: false, message: 'pack not owned' };
  }
  const parked = ensureMap<PendingPackDTO>(save, 'parked');
  const curPending = isPlainObject(save.pending) ? (save.pending as unknown as PendingPackDTO) : null;
  if (curPending && curPending.pack !== currentPack) {
    parked[curPending.pack] = curPending;
    save.pending = null;
  }
  save.currentPack = currentPack;
  return {
    ok: true,
    currentPack,
    pending: isPlainObject(save.pending) ? (save.pending as unknown as PendingPackDTO) : null,
    parked,
  };
}

export function preparePackOnServer(
  save: Record<string, unknown>,
  packKey: string,
  name?: string,
): { ok: true; currentPack: string; pending: PendingPackDTO; parked: Record<string, PendingPackDTO> } | { ok: false; message: string } {
  const packs = ensureMap<number>(save, 'packs');
  if (!packs[packKey] || packs[packKey]! <= 0) {
    return { ok: false, message: 'no packs remaining' };
  }
  const parked = ensureMap<PendingPackDTO>(save, 'parked');
  const curPending = isPlainObject(save.pending) ? (save.pending as unknown as PendingPackDTO) : null;
  if (curPending && curPending.pack !== packKey) {
    parked[curPending.pack] = curPending;
    save.pending = null;
  }
  save.currentPack = packKey;

  const existing = isPlainObject(save.pending) ? (save.pending as unknown as PendingPackDTO) : null;
  if (existing && existing.pack === packKey) {
    return { ok: true, currentPack: packKey, pending: existing, parked };
  }
  const fromParked = parked[packKey];
  if (fromParked) {
    delete parked[packKey];
    save.pending = fromParked;
    return { ok: true, currentPack: packKey, pending: fromParked, parked };
  }

  const created = buildPendingForPack(save, packKey, name);
  save.pending = created;
  return { ok: true, currentPack: packKey, pending: created, parked };
}

export function openPackOnServer(
  save: Record<string, unknown>,
  packKey: string,
  requestedCount = 1,
  name?: string,
):
  | {
      ok: true;
      openedCards: OpenedCardDTO[];
      remainingPackCount: number;
      currentPack: string;
      draws: number;
      wishHistory: number[];
      cardWishesDelta: Record<string, number | null>;
      drama: DramaDTO;
      pity: PityDTO;
      pitySR: PityDTO;
      urPity: number;
      level: LevelDTO;
      chests: number;
      pastLivesDelta: Record<string, string>;
      nameOverridesDelta: Record<string, string>;
      trophy: TrophySnapshotDTO;
      unlockedTrophies: TrophyUnlockItemDTO[];
      highlights: PackHighlightDTO[];
    }
  | { ok: false; message: string } {
  const packs = ensureMap<number>(save, 'packs');
  const ownedCount = packs[packKey] ?? 0;
  if (ownedCount <= 0) {
    return { ok: false, message: 'no packs remaining' };
  }
  const isBase = packKey === 'base:1';
  const count = isBase ? Math.max(1, Math.min(ownedCount, Math.floor(requestedCount || 1))) : 1;

  // 确保有一份与 packKey 匹配的 pending（如果前端跳过 prepare 直接开包也能兜底生成）
  let pending = isPlainObject(save.pending) ? (save.pending as unknown as PendingPackDTO) : null;
  if (!pending || pending.pack !== packKey) {
    const parked = ensureMap<PendingPackDTO>(save, 'parked');
    if (parked[packKey]) {
      pending = parked[packKey]!;
      delete parked[packKey];
    } else {
      pending = buildPendingForPack(save, packKey, name);
    }
  }

  const totalPerPack = packCards(packKey);
  const pityProgress = { lv: ensureLevel(save).lv, charge: ensureLevel(save).charge };
  const cardWishesDelta: Record<string, number | null> = {};
  const pastLivesDelta: Record<string, string> = {};
  const nameOverridesDelta: Record<string, string> = {};
  const openedCards: OpenedCardDTO[] = [];
  const allOpenedPeople: PersonSnapshot[] = [];

  const wishHistoryArr = ensureArray<number>(save, 'wishHistory');
  const wishHistorySet = new Set(wishHistoryArr);

  const collectOne = (who: PersonSnapshot, queue: string[], defaultWishId?: number) => {
    const curHistory = ensureArray<number>(save, 'wishHistory');
    const evicted = curHistory.length >= RECENT_WISH_LIMIT ? curHistory[0] : undefined;
    const { key, wishDelta } = collectCardInSave(save, who, queue, defaultWishId);
    const nextWish = who.wishId || 0;
    wishHistorySet.add(nextWish);
    const afterHistory = ensureArray<number>(save, 'wishHistory');
    if (evicted !== undefined && evicted !== nextWish && !afterHistory.includes(evicted)) {
      wishHistorySet.delete(evicted);
    }
    cardWishesDelta[key] = wishDelta;
    openedCards.push({ key, wishId: who.wishId, queue });
    allOpenedPeople.push(who);
    advancePityProgress(save, pityProgress, who.tier);
  };

  let firstPerson = applyWish(loadPerson(pending.cards[0]!), pending.wishId);
  const prefix = packKey.split(':')[0]!;
  if (pending.name && prefix === 'past') {
    const pk = personKey(firstPerson);
    ensureMap<string>(save, 'pastLives')[pk] = pending.name;
    pastLivesDelta[pk] = pending.name;
  }
  if (pending.name && prefix === 'namesake') {
    const pk = personKey(firstPerson);
    ensureMap<string>(save, 'nameOverrides')[pk] = pending.name;
    nameOverridesDelta[pk] = pending.name;
    firstPerson = { ...firstPerson, name: pending.name };
  }

  save.draws = (typeof save.draws === 'number' ? save.draws : 0) + 1;
  applyTrophyDay(save);
  const firstPackPeople: PersonSnapshot[] = [firstPerson];
  collectOne(firstPerson, pending.queue ?? ensureDrama(save).queue);

  if (pending.rest && pending.rest.length > 0) {
    for (const c of pending.rest) {
      const who = applyWish(loadPerson(c.key), c.wishId);
      collectOne(who, c.queue);
      firstPackPeople.push(who);
    }
  } else if (prefix !== 'past' && prefix !== 'namesake') {
    for (let n = 1; n < totalPerPack; n++) {
      const next = drawFromPackForSave(save, packKey, ensureDrama(save), pityProgress.lv);
      const who = availableWish(next.person, wishHistorySet);
      collectOne(who, next.queue, next.person.wishId);
      firstPackPeople.push(who);
    }
  }

  applyTrophyOnPack(save, packKey, firstPackPeople);
  applyPityAfterPack(save, firstPackPeople);

  for (let packIndex = 1; packIndex < count; packIndex++) {
    save.draws = (typeof save.draws === 'number' ? save.draws : 0) + 1;
    const packPeople: PersonSnapshot[] = [];
    for (let n = 0; n < totalPerPack; n++) {
      const next = drawFromPackForSave(save, packKey, ensureDrama(save), pityProgress.lv);
      const who = availableWish(next.person, wishHistorySet);
      collectOne(who, next.queue, next.person.wishId);
      packPeople.push(who);
    }
    applyTrophyOnPack(save, packKey, packPeople);
    applyPityAfterPack(save, packPeople);
  }

  const remaining = ownedCount - count;
  if (remaining <= 0) {
    delete packs[packKey];
    const ownedKeys = Object.keys(packs).filter((k) => (packs[k] ?? 0) > 0);
    save.currentPack = ownedKeys.includes('base:1') ? 'base:1' : (ownedKeys[0] ?? 'base:1');
  } else {
    packs[packKey] = remaining;
  }
  save.pending = null;

  applyExpForTiers(
    save,
    allOpenedPeople.map((p) => p.tier),
  );
  const unlockedTrophies = checkAndUnlockTrophies(save);

  const highlights: PackHighlightDTO[] = [];
  const highlightKeys = new Set<string>();
  for (const who of allOpenedPeople) {
    if (who.tier !== 4) continue;
    const k = personKey(who);
    if (highlightKeys.has(k)) continue;
    highlightKeys.add(k);
    highlights.push({
      key: k,
      ...(who.wishId !== undefined ? { wishId: who.wishId } : {}),
      tier: who.tier,
      score: who.score,
      name: who.name,
      role: who.role ?? '',
      historical: Boolean(who.historical),
    });
    if (highlights.length >= 3) break;
  }

  return {
    ok: true,
    openedCards,
    remainingPackCount: Math.max(0, remaining),
    currentPack: String(save.currentPack ?? 'base:1'),
    draws: save.draws as number,
    wishHistory: ensureArray<number>(save, 'wishHistory').slice(),
    cardWishesDelta,
    drama: ensureDrama(save),
    pity: ensurePity(save, 'pity'),
    pitySR: ensurePity(save, 'pitySR'),
    urPity: ensureUrPity(save),
    level: ensureLevel(save),
    chests: ensureChests(save),
    pastLivesDelta,
    nameOverridesDelta,
    trophy: ensureTrophy(save),
    unlockedTrophies,
    highlights,
  };
}

/* ===================== 宝箱权威开启 ===================== */

const shelfKinds = (shelf: string): string[] =>
  Object.keys(PACK_KINDS).filter((k) => PACK_KINDS[k]!.shelf === shelf);

function rollChestPack(): string {
  let x = Math.random() * 100;
  let cat = 'base';
  for (const [c, w] of CHEST_ODDS) {
    if ((x -= w) < 0) {
      cat = c;
      break;
    }
  }
  if (cat === 'base') return 'base:1';
  const pool = shelfKinds(cat);
  const kind = pool[Math.floor(Math.random() * pool.length)]!;
  return (
    kind +
    ':' +
    (cat === 'normal' ? (Math.random() < 0.5 ? 3 : 5) : cat === 'blue' ? 3 : kind === 'mega' ? 10 : 1)
  );
}

export function openChestsOnServer(
  save: Record<string, unknown>,
  requestedCount?: number,
):
  | { ok: true; openedPacks: string[]; chests: number; packs: Record<string, number>; currentPack: string }
  | { ok: false; message: string } {
  const available = ensureChests(save);
  if (available <= 0) {
    return { ok: false, message: 'no chests available' };
  }
  const count =
    requestedCount !== undefined && Number.isSafeInteger(requestedCount) && requestedCount > 0
      ? Math.min(available, requestedCount)
      : available;

  const packs = ensureMap<number>(save, 'packs');
  const openedPacks: string[] = [];
  for (let i = 0; i < count; i++) {
    const key = rollChestPack();
    packs[key] = (packs[key] ?? 0) + 1;
    openedPacks.push(key);
  }
  save.chests = available - count;
  const currentPack = typeof save.currentPack === 'string' && save.currentPack ? save.currentPack : 'base:1';
  save.currentPack = currentPack;
  return {
    ok: true,
    openedPacks,
    chests: save.chests as number,
    packs: { ...packs },
    currentPack,
  };
}

/* ===================== 市场权威刷新与领取 ===================== */

const shelfSlot = (now: number): number => Math.floor(now / SHELF_INTERVAL);
const slotKey = (now: number): string => '15m#' + shelfSlot(now);

function rollShelf(): string[] {
  const offers: string[] = [];
  const used = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const cat = weighted(SHELF_WEIGHTS, Math.random);
    const pool = shelfKinds(cat);
    const unused = pool.filter((k) => !used.has(k));
    const kind = pick(unused.length ? unused : pool, Math.random);
    used.add(kind);
    offers.push(
      kind + ':' + (cat === 'normal' ? (Math.random() < 0.5 ? 3 : 5) : cat === 'blue' ? 3 : kind === 'mega' ? 10 : 1),
    );
  }
  return offers;
}

export function restockMarketOnServer(save: Record<string, unknown>, now = Date.now()): MarketDTO {
  const slot = slotKey(now);
  let m: MarketDTO;
  if (isPlainObject(save.market)) {
    const raw = save.market as Record<string, unknown>;
    m = {
      slot: typeof raw.slot === 'string' ? raw.slot : '',
      offers: Array.isArray(raw.offers) ? raw.offers.filter((x): x is string => typeof x === 'string') : [],
      claimed: Array.isArray(raw.claimed) ? raw.claimed.filter((x): x is number => typeof x === 'number') : [],
      goldClaimLevel:
        typeof raw.goldClaimLevel === 'number' && Number.isSafeInteger(raw.goldClaimLevel) && raw.goldClaimLevel >= 0
          ? raw.goldClaimLevel
          : 0,
      baseAt: typeof raw.baseAt === 'number' && Number.isFinite(raw.baseAt) ? raw.baseAt : 0,
    };
  } else {
    m = { slot: '', offers: [], claimed: [], goldClaimLevel: 0, baseAt: 0 };
  }
  if (m.slot !== slot || m.offers.length !== 6) {
    m.slot = slot;
    m.offers = rollShelf();
    m.claimed = [];
  }
  save.market = m;
  return m;
}

function goldNeedForMarket(m: MarketDTO): number {
  const last = m.goldClaimLevel ?? 0;
  if (last < 10) return 10;
  if (last < 100) return Math.min(100, 20 * (Math.floor(last / 20) + 1));
  if (last < 250) return Math.min(250, 100 + 30 * (Math.floor((last - 100) / 30) + 1));
  if (last < 500) return Math.min(500, 250 + 50 * (Math.floor((last - 250) / 50) + 1));
  return 500 + 100 * (Math.floor((last - 500) / 100) + 1);
}

export function claimMarketOnServer(
  save: Record<string, unknown>,
  kind: 'gold' | 'base' | 'offer',
  offerIndex?: number,
  now = Date.now(),
):
  | {
      ok: true;
      kind: 'gold' | 'base' | 'offer';
      packKey: string;
      packAdded: number;
      packCount: number;
      market: MarketDTO;
      freeUsed: string[];
      trophy: TrophySnapshotDTO;
      level: LevelDTO;
      chests: number;
      unlockedTrophies: TrophyUnlockItemDTO[];
    }
  | { ok: false; message: string } {
  const market = restockMarketOnServer(save, now);
  const packs = ensureMap<number>(save, 'packs');
  const level = ensureLevel(save);
  const freeUsed = ensureArray<string>(save, 'freeUsed');

  let packKey = '';
  let packAdded = 1;

  if (kind === 'gold') {
    const need = goldNeedForMarket(market);
    if (level.lv < need) {
      return { ok: false, message: 'level too low for gold pack' };
    }
    market.goldClaimLevel = need;
    packKey = MARKET_FREE;
    packAdded = 1;
    packs[packKey] = (packs[packKey] ?? 0) + packAdded;
  } else if (kind === 'base') {
    if (market.baseAt + BASE_CD > now) {
      return { ok: false, message: 'base pack still on cooldown' };
    }
    market.baseAt = now;
    packKey = BASE_GIFT;
    packAdded = BASE_GIFT_N;
    packs[packKey] = (packs[packKey] ?? 0) + packAdded;
  } else if (kind === 'offer') {
    if (
      typeof offerIndex !== 'number' ||
      !Number.isInteger(offerIndex) ||
      offerIndex < 0 ||
      offerIndex >= market.offers.length
    ) {
      return { ok: false, message: 'invalid offerIndex' };
    }
    if (market.claimed.includes(offerIndex)) {
      return { ok: false, message: 'offer already claimed' };
    }
    packKey = market.offers[offerIndex]!;
    market.claimed.push(offerIndex);
    const prefix = packKey.split(':')[0]!;
    if ((prefix === 'past' || prefix === 'namesake') && !freeUsed.includes(prefix)) {
      freeUsed.push(prefix);
    }
    packAdded = 1;
    packs[packKey] = (packs[packKey] ?? 0) + packAdded;
  } else {
    return { ok: false, message: 'invalid claim kind' };
  }

  const trophy = ensureTrophy(save);
  trophy.n.market = (trophy.n.market ?? 0) + 1;
  const unlockedTrophies = checkAndUnlockTrophies(save);

  return {
    ok: true,
    kind,
    packKey,
    packAdded,
    packCount: packs[packKey]!,
    market,
    freeUsed: freeUsed.slice(),
    trophy,
    level: ensureLevel(save),
    chests: ensureChests(save),
    unlockedTrophies,
  };
}

export function bumpTrophyOnServer(
  save: Record<string, unknown>,
  field: 'shares',
): {
  trophy: TrophySnapshotDTO;
  level: LevelDTO;
  chests: number;
  unlockedTrophies: TrophyUnlockItemDTO[];
} {
  const trophy = ensureTrophy(save);
  trophy.n[field] = (trophy.n[field] ?? 0) + 1;
  const unlockedTrophies = checkAndUnlockTrophies(save);
  return {
    trophy,
    level: ensureLevel(save),
    chests: ensureChests(save),
    unlockedTrophies,
  };
}
