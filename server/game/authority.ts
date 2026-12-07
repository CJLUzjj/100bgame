import { HISTORICAL_ROWS } from '../../shared/gen/historicalBase.js';
import {
  drawPerson,
  GIFT_BLOCKS,
  giftSlotAt,
  identityOf,
  loadPerson,
  nationOf,
  personKey,
  snapshot,
} from '../../shared/gen/generator.js';
import {
  advanceDrama,
  BASE_CARD_WEIGHTS,
  dramaState,
  drawDramaticPack,
  drawFamousPack,
  drawPityUR,
  giftId,
  LEVEL_CELLS,
  NAME_PACK_WEIGHTS,
  packCards,
  packKind,
  rollCardTier,
  validKey,
} from '../../shared/gen/packs.js';
import { TOTAL } from '../../shared/gen/rng.js';
import { availableWish, applyWish, RECENT_WISH_LIMIT, rememberWish } from '../../shared/gen/wishes.js';
import { freshSave } from '../../shared/model/fresh.js';
import {
  advanceUrPityAndProgress,
  applyExpForTiers as applyExpForTiersRule,
  applyPityAfterPack as applyPityAfterPackRule,
  BASE_CD,
  BASE_GIFT,
  BASE_GIFT_N,
  BASE_START,
  checkAndUnlockTrophiesForSave,
  computeCardCost,
  computeLineupTotalCost,
  dayKey,
  FAMOUS_BY_NAME,
  goldNeed,
  MARKET_FREE,
  MAX_CHEST_OPEN_COUNT,
  MAX_PACK_OPEN_COUNT,
  nameProfiles,
  pastLifeForName,
  pityWeights as pityWeightsRule,
  restockMarket,
  rollChestPack,
  SHELF_INTERVAL,
  urPityWeights as urPityWeightsRule,
} from '../../shared/rules/index.js';
import type {
  DramaState,
  Identity,
  PackFilter,
  PersonSnapshot,
} from '../../shared/types.js';
import type {
  DramaDTO,
  LevelDTO,
  MarketDTO,
  OpenedCardDTO,
  PackHighlightDTO,
  PendingCardRefDTO,
  PendingPackDTO,
  PityDTO,
  TrophySnapshotDTO,
  TrophyUnlockItemDTO,
} from '../../shared/protocol/index.js';

export {
  BASE_CD,
  BASE_GIFT,
  BASE_GIFT_N,
  BASE_START,
  computeCardCost,
  computeLineupTotalCost,
  MARKET_FREE,
  MAX_CHEST_OPEN_COUNT,
  MAX_PACK_OPEN_COUNT,
  SHELF_INTERVAL,
};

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
  const save = freshSave(initSettings) as unknown as Record<string, unknown>;
  save.trophy = { seen: {}, n: {}, kinds: [], day: '' };
  return save;
}

export function applyExpForTiers(save: Record<string, unknown>, tiers: number[]): void {
  const L = ensureLevel(save);
  const chests = ensureChests(save);
  const res = applyExpForTiersRule(L, chests, tiers);
  save.level = res.level;
  save.chests = res.chests;
}

/* ===================== 奖杯权威结算 ===================== */

export function checkAndUnlockTrophies(save: Record<string, unknown>): TrophyUnlockItemDTO[] {
  const codex = ensureCodex(save);
  const trophy = ensureTrophy(save);
  const level = ensureLevel(save);
  const chests = ensureChests(save);
  const state = {
    draws: typeof save.draws === 'number' ? save.draws : 0,
    codex,
    pastLives: ensureMap<string>(save, 'pastLives'),
    nameOverrides: ensureMap<string>(save, 'nameOverrides'),
    favorites: ensureArray<string>(save, 'favorites'),
    trophy,
    level,
    chests,
  };
  const unlocked = checkAndUnlockTrophiesForSave(state);
  save.chests = state.chests;
  save.level = state.level;
  save.trophy = state.trophy;
  return unlocked;
}

/* ===================== 抽卡与开包权威实现 ===================== */

function pityWeightsForSave(save: Record<string, unknown>, w: number[]): number[] {
  return pityWeightsRule(ensurePity(save, 'pity'), ensurePity(save, 'pitySR'), w);
}

function urPityWeightsForSave(save: Record<string, unknown>, weights: number[], lv: number): number[] {
  return urPityWeightsRule(ensureUrPity(save), weights, lv);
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

function getRecentNamesList(keys: string[]): string[] {
  const recent = keys.slice(-99);
  const out: string[] = [];
  for (const k of recent) {
    try {
      out.push(loadPerson(k).name);
    } catch {
      /* ignore */
    }
  }
  return out;
}

function getRecentNamesSet(keys: string[]): Set<string> {
  return new Set(getRecentNamesList(keys));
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
  recentNamesOverride?: Set<string>,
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
  const recentNames = recentNamesOverride ?? getRecentNamesSet(keys);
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
  const want = new Set(nameProfiles(name));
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
  ownedSet?: Set<string>,
  codexSet?: Set<string>,
): { key: string; wishDelta: number | null; addedToKeys: boolean } {
  const key = personKey(who);
  const codex = codexSet ? (save.codex as string[]) : ensureCodex(save);
  const keys = ensureArray<string>(save, 'keys');
  let addedToKeys = false;
  if (validKey(key)) {
    if (ownedSet) {
      if (!ownedSet.has(key)) {
        ownedSet.add(key);
        keys.push(key);
        addedToKeys = true;
      }
    } else if (!keys.includes(key)) {
      keys.push(key);
      addedToKeys = true;
    }
    if (codexSet) {
      if (!codexSet.has(key)) {
        codexSet.add(key);
        codex.push(key);
      }
    } else if (!codex.includes(key)) {
      codex.push(key);
    }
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
  return { key, wishDelta, addedToKeys };
}

function advancePityProgress(
  save: Record<string, unknown>,
  progress: { lv: number; charge: number },
  tier: number,
): void {
  save.urPity = advanceUrPityAndProgress(ensureUrPity(save), progress, tier);
}

function applyPityAfterPack(save: Record<string, unknown>, people: PersonSnapshot[]): void {
  const state = {
    draws: typeof save.draws === 'number' ? save.draws : 0,
    pity: ensurePity(save, 'pity'),
    pitySR: ensurePity(save, 'pitySR'),
  };
  applyPityAfterPackRule(state, people);
  save.pity = state.pity;
  save.pitySR = state.pitySR;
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
  const count = isBase
    ? Math.max(1, Math.min(ownedCount, MAX_PACK_OPEN_COUNT, Math.floor(requestedCount || 1)))
    : 1;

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

  const keysArr = ensureArray<string>(save, 'keys');
  const codexArr = ensureCodex(save);
  const ownedSet = new Set(keysArr);
  const codexSet = new Set(codexArr);
  const recentNameQueue = getRecentNamesList(keysArr);
  let recentNamesSet = new Set(recentNameQueue);
  const wishHistoryArr = ensureArray<number>(save, 'wishHistory');
  const wishHistorySet = new Set(wishHistoryArr);

  const collectOne = (who: PersonSnapshot, queue: string[], defaultWishId?: number) => {
    const curHistory = ensureArray<number>(save, 'wishHistory');
    const evicted = curHistory.length >= RECENT_WISH_LIMIT ? curHistory[0] : undefined;
    const { key, wishDelta, addedToKeys } = collectCardInSave(
      save,
      who,
      queue,
      defaultWishId,
      ownedSet,
      codexSet,
    );
    if (addedToKeys) {
      recentNameQueue.push(who.name);
      if (recentNameQueue.length > 99) recentNameQueue.shift();
      recentNamesSet = new Set(recentNameQueue);
    }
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
      const next = drawFromPackForSave(
        save,
        packKey,
        ensureDrama(save),
        pityProgress.lv,
        ownedSet,
        ensureArray<number>(save, 'wishHistory'),
        recentNamesSet,
      );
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
      const next = drawFromPackForSave(
        save,
        packKey,
        ensureDrama(save),
        pityProgress.lv,
        ownedSet,
        ensureArray<number>(save, 'wishHistory'),
        recentNamesSet,
      );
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
  const maxCount = Math.min(available, MAX_CHEST_OPEN_COUNT);
  const count =
    requestedCount !== undefined && Number.isSafeInteger(requestedCount) && requestedCount > 0
      ? Math.min(maxCount, requestedCount)
      : maxCount;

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

export function restockMarketOnServer(save: Record<string, unknown>, now = Date.now()): MarketDTO {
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
  restockMarket(m, now);
  save.market = m;
  return m;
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
    const need = goldNeed(market);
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
