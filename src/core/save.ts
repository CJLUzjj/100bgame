/// <reference types="vite/client" />
import type { IncrementalMutation } from '../../server/protocol.ts';
import { freshTowerState, type TowerSaveState } from './tower';
import type {
  Identity,
  MarketState,
  PackFilter,
  PackKind,
  PendingCardRef,
  PendingPackState,
  PersonSnapshot,
  PityCounter,
  PvpRecord,
  PvpSaveState,
  PvpSlotCard,
  SaveData,
  ShelfCategory,
  TrophySaveState,
} from '../types';
import { NAME_LANGS } from '../data/nameData';
import {
  drawPerson,
  GIFT_BLOCKS,
  giftSlotAt,
  HISTORICAL_ROWS,
  identityOf,
  loadPerson,
  nationOf,
  personKey,
  snapshot,
} from './generator';
import { latinNameLanguage, NAME_POOLS } from './names';
import {
  advanceDrama,
  BASE_CARD_WEIGHTS,
  dramaScore,
  dramaState,
  drawDramaticPack,
  drawFamousPack,
  drawPityUR,
  giftId,
  LEVEL_CELLS,
  LEVEL_CHARGE,
  LEVEL_REFERENCE,
  levelWeights,
  NAME_PACK_WEIGHTS,
  PACK_KINDS,
  packCards,
  packKind,
  requiredDrama,
  rollCardTier,
  validDramaQueue,
  validKey,
  validPack,
  validPackKey,
} from './packs';
import { pick, randomFor, TOTAL, weighted } from './rng';
import { applyWish, availableWish, RECENT_WISH_LIMIT, rememberWish, WISH_BY_ID } from './wishes';

export const STORE = 'human-archive-pixel-2';
export const BASE_START = 10;
export let storageIssue = false;

export const dayKey = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function readGoldClaimLevel(m: Record<string, unknown>): number {
  if (typeof m.goldClaimLevel === 'number' && Number.isSafeInteger(m.goldClaimLevel) && m.goldClaimLevel >= 0) {
    return m.goldClaimLevel;
  }
  return typeof m.goldClaims === 'number' && Number.isSafeInteger(m.goldClaims) && m.goldClaims >= 0
    ? m.goldClaims * 10
    : 0;
}

const readPity = (p: unknown, cap: number, keys: string[]): PityCounter =>
  p && typeof p === 'object' && !(p as PityCounter).off
    ? { off: false, boost: Math.max(0, Math.min(cap, Number((p as PityCounter).boost) || 0)) }
    : { off: p ? true : keys.length > 0, boost: 0 };

function readUrPity(value: unknown, keys: string[], gifted: string[]): number {
  if (value === -1 || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 500)) {
    return value;
  }
  const gifts = new Set(gifted);
  return keys.some((key) => !gifts.has(key) && loadPerson(key).tier === 4) ? -1 : 0;
}

export type GamePlayMode = 'offline' | 'online';
export let playMode: GamePlayMode = 'offline';
let onlineSyncHandler: ((snapshot: Record<string, unknown>) => void) | null = null;
let onlineMutationHandler: ((mutation: IncrementalMutation) => void) | null = null;

export function setOnlineSyncHandler(
  handler: ((snapshot: Record<string, unknown>) => void) | null,
): void {
  onlineSyncHandler = handler;
}

export function setOnlineMutationHandler(
  handler: ((mutation: IncrementalMutation) => void) | null,
): void {
  onlineMutationHandler = handler;
}

export function freshPvpState(): PvpSaveState {
  return {
    rating: 1000,
    wins: 0,
    losses: 0,
    streak: 0,
    bestRating: 1000,
    attackLineup: [],
    defenseLineup: [],
    history: [],
  };
}

export function freshSave(): SaveData {
  return {
    keys: [],
    codex: [],
    favorites: [],
    pending: null,
    draws: 0,
    sound: true,
    guideSeen: false,
    wishHistory: [],
    cardWishes: {},
    drama: dramaState(),
    packs: { 'base:1': BASE_START },
    baseLimited: true,
    chests: 0,
    pity: { off: false, boost: 0 },
    pitySR: { off: false, boost: 0 },
    urPity: 0,
    currentPack: 'base:1',
    market: null,
    gifted: [],
    pastLives: {},
    nameOverrides: {},
    freeUsed: [],
    giftDay: null,
    trophy: null,
    level: { lv: 1, charge: 0, tints: [] },
    parked: {},
    pvp: freshPvpState(),
    tower: freshTowerState(),
  };
}

export function parseSaveData(input: unknown): SaveData {
  const fresh = freshSave();
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fresh;
  const raw = input as Record<string, any>;
  try {
    const keys: string[] = Array.isArray(raw.keys) ? [...new Set((raw.keys as unknown[]).filter(validKey))] : [];
    const rawCodex: string[] = Array.isArray(raw.codex) ? (raw.codex as unknown[]).filter(validKey) : [];
    const codex: string[] = [...new Set([...rawCodex, ...keys])];
    const present = new Set<string>(keys);
    const known = new Set<string>(codex);
    const favorites: string[] = Array.isArray(raw.favorites)
      ? [...new Set((raw.favorites as unknown[]).filter((key): key is string => typeof key === 'string' && present.has(key)))]
      : [];
    const validWish = (id: unknown): id is number =>
      typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < WISH_BY_ID.length;
    const cardWishes: Record<string, number> = Object.fromEntries(
      Object.entries(raw.cardWishes ?? {}).filter(
        (entry): entry is [string, number] => known.has(entry[0]) && validWish(entry[1]) && entry[1] > 0,
      ),
    );
    const wishHistory: number[] = Array.isArray(raw.wishHistory)
      ? raw.wishHistory.slice(-RECENT_WISH_LIMIT).map((id: unknown) => (validWish(id) ? id : 0))
      : keys
          .slice(-RECENT_WISH_LIMIT)
          .map((key) => applyWish(loadPerson(key), cardWishes[key]).wishId);
    const drama = dramaState(raw.drama);
    const packs: Record<string, number> = Object.fromEntries(
      Object.entries(raw.packs ?? {}).filter(
        ([key, count]) =>
          validPackKey(key) && typeof count === 'number' && Number.isInteger(count) && count > 0,
      ) as [string, number][],
    );
    if (raw.baseLimited !== true) packs['base:1'] = BASE_START;
    const currentPack =
      validPackKey(raw.currentPack) && packs[raw.currentPack]
        ? raw.currentPack
        : (Object.keys(packs)[0] ?? 'base:1');
    const rm = raw.market;
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 24) : '');
    const market: MarketState | null =
      rm && Array.isArray(rm.offers) && rm.offers.length === 6 && rm.offers.every(validPackKey)
        ? {
            slot: str(rm.slot),
            offers: rm.offers.slice(),
            claimed: Array.isArray(rm.claimed)
              ? rm.claimed.filter((i: unknown): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < 6)
              : [],
            goldClaimLevel: readGoldClaimLevel(rm),
            baseAt: Number.isFinite(rm.baseAt) ? Number(rm.baseAt) : 0,
          }
        : null;
    const rt = raw.trophy;
    const cnt = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);
    const cmap = (o: unknown, max: number): Record<string, number> =>
      Object.fromEntries(
        Object.entries(o && typeof o === 'object' ? o : {})
          .filter(
            ([k, v]) =>
              k.length < 12 && typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < max,
          )
          .slice(0, 80) as [string, number][],
      );
    const trophy: TrophySaveState | null =
      rt && typeof rt === 'object'
        ? {
            seen: cmap(rt.seen, 20),
            n: rt.n && typeof rt.n === 'object' ? cmap(rt.n, 1e9) : (undefined as unknown as Record<string, number>),
            legacy: rt.n
              ? undefined
              : {
                  market: cnt(rt.market),
                  gifts: cnt(rt.gifts),
                  ads: cnt(rt.ads),
                  streak: cnt(rt.streak),
                },
            kinds: Array.isArray(rt.kinds)
              ? rt.kinds.filter((k: unknown): k is string => typeof k === 'string' && !!PACK_KINDS[k]).slice(0, 200)
              : [],
            day: typeof rt.day === 'string' ? rt.day.slice(0, 12) : '',
          }
        : null;
    const level =
      raw.level &&
      Number.isSafeInteger(raw.level.lv) &&
      raw.level.lv >= 1 &&
      Number.isInteger(raw.level.charge) &&
      raw.level.charge >= 0 &&
      raw.level.charge < 10
        ? {
            lv: Number(raw.level.lv),
            charge: Number(raw.level.charge),
            tints: Array.isArray(raw.level.tints)
              ? raw.level.tints
                  .slice(0, raw.level.charge)
                  .map((t: unknown) => Math.max(0, Math.min(4, Number(t) | 0)))
              : [],
          }
        : { lv: 1, charge: 0, tints: [] };
    const freeUsed = Array.isArray(raw.freeUsed)
      ? raw.freeUsed.filter((k: unknown): k is string => typeof k === 'string' && k.length < 20).slice(0, 20)
      : [];
    const giftDay =
      raw.giftDay && typeof raw.giftDay.day === 'string' && Number.isInteger(raw.giftDay.count)
        ? { day: raw.giftDay.day.slice(0, 12), count: Math.max(0, Number(raw.giftDay.count)) }
        : null;
    const pastLives: Record<string, string> = Object.fromEntries(
      Object.entries(raw.pastLives ?? {})
        .filter(([key, name]) => known.has(key) && typeof name === 'string')
        .map(([key, name]) => [key, (name as string).slice(0, 20)]),
    );
    const nameOverrides: Record<string, string> = Object.fromEntries(
      Object.entries(raw.nameOverrides ?? {})
        .filter(([key, name]) => known.has(key) && typeof name === 'string')
        .map(([key, name]) => [key, (name as string).slice(0, 20)]),
    );
    const gifted = Array.isArray(raw.gifted)
      ? raw.gifted.filter((key: unknown): key is string => typeof key === 'string' && present.has(key))
      : [];
    const urPity = readUrPity(raw.urPity, codex, gifted);

    const readPending = (p: Record<string, unknown> | null | undefined): PendingPackState | null =>
      validPack(p?.cards)
        ? {
            cards: p!.cards.slice(0, 1),
            queue: validDramaQueue(p!.queue),
            name: typeof p!.name === 'string' ? p!.name.slice(0, 20) : undefined,
            wishId: Number(p!.wishId) || 0,
            pack: validPackKey(p!.pack) ? p!.pack : 'base:1',
            rest:
              Array.isArray(p!.rest) &&
              p!.rest.length < 10 &&
              p!.rest.every(
                (c: unknown) =>
                  c &&
                  typeof c === 'object' &&
                  validPack([(c as PendingCardRef).key]) &&
                  Number.isInteger((c as PendingCardRef).tier),
              )
                ? (p!.rest as PendingCardRef[]).map((c) => ({
                    key: c.key,
                    wishId: c.wishId,
                    queue: validDramaQueue(c.queue),
                    tier: c.tier,
                  }))
                : undefined,
          }
        : null;

    let pending = readPending(raw.pending);
    const parked: Record<string, PendingPackState> = Object.fromEntries(
      Object.entries(raw.parked && typeof raw.parked === 'object' ? raw.parked : {})
        .filter(([k]) => validPackKey(k))
        .map(([k, p]) => [k, readPending(p as Record<string, unknown>)] as const)
        .filter((entry): entry is [string, PendingPackState] => entry[1] !== null)
        .slice(0, 80),
    );
    if (pending) {
      const person = availableWish(
        applyWish(loadPerson(pending.cards[0]!), pending.wishId),
        new Set(wishHistory),
      );
      pending.wishId = person.wishId;
      if (!pending.rest && packCards(pending.pack) <= 1) pending.rest = [];
      if (
        !packKind(pending.pack).famous &&
        dramaScore(person) < requiredDrama(drama) &&
        !pending.rest?.length
      ) {
        const carried = pending.queue.concat(person.historical ? pending.cards : []);
        drama.queue = [...new Set([...drama.queue, ...carried])];
        pending = null;
      }
    }
    const parseLineup = (arr: unknown, requireOwned: boolean): PvpSlotCard[] => {
      if (!Array.isArray(arr)) return [];
      const usedSlots = new Set<number>();
      const out: PvpSlotCard[] = [];
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const c = item as Record<string, unknown>;
        if (!validKey(c.key)) continue;
        if (requireOwned && !present.has(c.key)) continue;
        const slot = typeof c.slot === 'number' && Number.isInteger(c.slot) && c.slot >= 0 && c.slot < 5 ? c.slot : -1;
        if (slot < 0 || usedSlots.has(slot)) continue;
        usedSlots.add(slot);
        out.push({
          key: c.key,
          slot,
          ...(typeof c.wishId === 'number' && Number.isInteger(c.wishId) && c.wishId > 0 ? { wishId: c.wishId } : {}),
          ...(typeof c.nameOverride === 'string' && c.nameOverride.trim()
            ? { nameOverride: c.nameOverride.slice(0, 20) }
            : {}),
        });
      }
      return out.sort((a, b) => a.slot - b.slot);
    };
    const rp = raw.pvp && typeof raw.pvp === 'object' ? (raw.pvp as Record<string, unknown>) : null;
    const pvpRating =
      rp && typeof rp.rating === 'number' && Number.isSafeInteger(rp.rating) && rp.rating >= 0 && rp.rating <= 99999
        ? rp.rating
        : 1000;
    const pvpHistory: PvpRecord[] =
      rp && Array.isArray(rp.history)
        ? (rp.history as unknown[])
            .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
            .slice(0, 30)
            .map((h) => ({
              id: typeof h.id === 'string' ? h.id.slice(0, 48) : String(Date.now()),
              at: typeof h.at === 'number' && Number.isFinite(h.at) ? h.at : Date.now(),
              seed: typeof h.seed === 'number' && Number.isSafeInteger(h.seed) ? h.seed : 1,
              opponentUid: typeof h.opponentUid === 'number' && Number.isSafeInteger(h.opponentUid) ? h.opponentUid : 0,
              opponentName: typeof h.opponentName === 'string' ? h.opponentName.slice(0, 32) : '旅人',
              opponentRating:
                typeof h.opponentRating === 'number' && Number.isSafeInteger(h.opponentRating) ? h.opponentRating : 1000,
              myLineup: parseLineup(h.myLineup, false),
              opponentLineup: parseLineup(h.opponentLineup, false),
              result: h.result === 'win' || h.result === 'loss' || h.result === 'draw' ? h.result : 'draw',
              ratingDelta: typeof h.ratingDelta === 'number' && Number.isSafeInteger(h.ratingDelta) ? h.ratingDelta : 0,
              ratingAfter:
                typeof h.ratingAfter === 'number' && Number.isSafeInteger(h.ratingAfter) ? h.ratingAfter : pvpRating,
              rounds: typeof h.rounds === 'number' && Number.isSafeInteger(h.rounds) ? h.rounds : 1,
              ...(h.direction === 'attack' || h.direction === 'defense' ? { direction: h.direction } : {}),
              ...(h.isFriendMatch === true ? { isFriendMatch: true } : {}),
            }))
        : [];
    const pvp: PvpSaveState = {
      rating: pvpRating,
      wins: rp && typeof rp.wins === 'number' && Number.isSafeInteger(rp.wins) && rp.wins >= 0 ? rp.wins : 0,
      losses: rp && typeof rp.losses === 'number' && Number.isSafeInteger(rp.losses) && rp.losses >= 0 ? rp.losses : 0,
      streak: rp && typeof rp.streak === 'number' && Number.isSafeInteger(rp.streak) && rp.streak >= 0 ? rp.streak : 0,
      bestRating:
        rp && typeof rp.bestRating === 'number' && Number.isSafeInteger(rp.bestRating) && rp.bestRating >= pvpRating
          ? rp.bestRating
          : pvpRating,
      attackLineup: rp ? parseLineup(rp.attackLineup, true) : [],
      defenseLineup: rp ? parseLineup(rp.defenseLineup, true) : [],
      history: pvpHistory,
    };
    const rtw = raw.tower && typeof raw.tower === 'object' ? (raw.tower as Record<string, unknown>) : null;
    const tower: TowerSaveState = rtw
      ? {
          bestFloor: typeof rtw.bestFloor === 'number' && Number.isSafeInteger(rtw.bestFloor) && rtw.bestFloor >= 0 ? rtw.bestFloor : 0,
          totalRuns: typeof rtw.totalRuns === 'number' && Number.isSafeInteger(rtw.totalRuns) && rtw.totalRuns >= 0 ? rtw.totalRuns : 0,
          totalWins: typeof rtw.totalWins === 'number' && Number.isSafeInteger(rtw.totalWins) && rtw.totalWins >= 0 ? rtw.totalWins : 0,
          bossesDefeated:
            typeof rtw.bossesDefeated === 'number' && Number.isSafeInteger(rtw.bossesDefeated) && rtw.bossesDefeated >= 0
              ? rtw.bossesDefeated
              : 0,
          activeRun: rtw.activeRun && typeof rtw.activeRun === 'object' ? (rtw.activeRun as TowerSaveState['activeRun']) : null,
        }
      : freshTowerState();

    return {
      keys,
      codex,
      favorites,
      wishHistory,
      cardWishes,
      pending,
      draws: Number.isSafeInteger(raw.draws) && raw.draws >= 0 ? Number(raw.draws) : 0,
      sound: raw.sound !== false,
      guideSeen: raw.guideSeen === true,
      drama,
      packs,
      currentPack,
      market,
      gifted,
      pastLives,
      nameOverrides,
      freeUsed,
      giftDay,
      trophy,
      level,
      parked,
      baseLimited: true,
      chests: Number.isSafeInteger(raw.chests) && raw.chests >= 0 ? Number(raw.chests) : 0,
      pity: readPity(raw.pity, 0.8, codex),
      pitySR: readPity(raw.pitySR, 0.5, codex),
      urPity,
      pvp,
      tower,
    };
  } catch {
    return fresh;
  }
}

export function load(): SaveData {
  try {
    const rawStr = localStorage.getItem(STORE);
    storageIssue = false;
    const raw: unknown = rawStr ? JSON.parse(rawStr) : null;
    return parseSaveData(raw);
  } catch {
    storageIssue = true;
    return freshSave();
  }
}

export const save: SaveData = load();

let ownedKeysSet = new Set<string>();
let ownedKeysSource: string[] | null = null;
let recentNamesList: string[] = [];
let recentNamesSet = new Set<string>();
let recentNamesSource: string[] | null = null;
let recentNamesLength = -1;

function syncOwnedKeysSet(): Set<string> {
  ownedKeysSet = new Set(save.keys.filter(validKey));
  ownedKeysSource = save.keys;
  return ownedKeysSet;
}

function getOwnedKeysSet(): Set<string> {
  if (ownedKeysSource !== save.keys || ownedKeysSet.size !== save.keys.length) {
    return syncOwnedKeysSet();
  }
  return ownedKeysSet;
}

function getRecentNamesSet(): Set<string> {
  if (recentNamesSource !== save.keys || recentNamesLength !== save.keys.length) {
    recentNamesList = save.keys
      .slice(-99)
      .map((item) => identityOf(Number(item.split(':')[0])).name);
    recentNamesSet = new Set(recentNamesList);
    recentNamesSource = save.keys;
    recentNamesLength = save.keys.length;
  }
  return recentNamesSet;
}

syncOwnedKeysSet();

export function serializeSave(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(save)) as Record<string, unknown>;
}

/** 切换到单机模式：与原始逻辑完全一致，使用 localStorage 读写 */
export function switchToOfflineSave(): void {
  playMode = 'offline';
  const local = load();
  Object.assign(save, local);
  syncOwnedKeysSet();
  applyLevel();
  applyDevPacks();
}

/** Dev-only URL helper (`?devPacks=base:1:100,superRare:10:2&devChests=3`) for standalone testing. */
function applyDevPacks(): void {
  if (!import.meta.env.DEV || typeof location === 'undefined') return;
  const params = new URLSearchParams(location.search);
  const raw = params.get('devPacks');
  const rawChests = params.get('devChests');
  if (!raw && !rawChests) return;
  let changed = false;
  let firstPack = '';
  if (raw) {
    for (const part of raw.split(',')) {
      const segs = part.trim().split(':');
      if (segs.length !== 3) continue;
      const packKey = `${segs[0]}:${segs[1]}`;
      const count = Math.floor(Number(segs[2]));
      if (!validPackKey(packKey) || !Number.isFinite(count) || count <= 0) continue;
      save.packs[packKey] = (save.packs[packKey] ?? 0) + count;
      if (!firstPack) firstPack = packKey;
      changed = true;
    }
    if (firstPack) save.currentPack = firstPack;
  }
  if (rawChests) {
    const chests = Math.floor(Number(rawChests));
    if (Number.isFinite(chests) && chests > 0) {
      save.chests = (save.chests ?? 0) + chests;
      changed = true;
    }
  }
  if (changed) flushOfflineSave();
  params.delete('devPacks');
  params.delete('devChests');
  const cleanSearch = params.toString();
  history.replaceState(
    null,
    '',
    `${location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${location.hash}`,
  );
}

/** 切换到在线模式：载入服务端下发的云端存档（为 null 时初始化新存档），不覆盖单机存档 */
export function switchToOnlineSave(remoteSave: Record<string, unknown> | null | undefined): boolean {
  playMode = 'online';
  storageIssue = false;
  const isNew = remoteSave === null || remoteSave === undefined;
  const next = isNew ? freshSave() : parseSaveData(remoteSave);
  Object.assign(save, next);
  syncOwnedKeysSet();
  applyLevel();
  return isNew;
}

let offlineSaveTimer: ReturnType<typeof setTimeout> | 0 = 0;
let offlineSaveDirty = false;

function writeOfflineSave(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(save));
    storageIssue = false;
    offlineSaveDirty = false;
  } catch {
    storageIssue = true;
  }
}

export function flushOfflineSave(): void {
  if (offlineSaveTimer) {
    clearTimeout(offlineSaveTimer);
    offlineSaveTimer = 0;
  }
  if (playMode === 'offline') writeOfflineSave();
}

function scheduleOfflineSave(): void {
  offlineSaveDirty = true;
  if (offlineSaveTimer) clearTimeout(offlineSaveTimer);
  offlineSaveTimer = setTimeout(() => {
    offlineSaveTimer = 0;
    if (offlineSaveDirty && playMode === 'offline') writeOfflineSave();
  }, 400);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const flushIfDirty = () => {
    if (offlineSaveDirty && playMode === 'offline') flushOfflineSave();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushIfDirty();
  });
  window.addEventListener('pagehide', flushIfDirty);
  window.addEventListener('beforeunload', flushIfDirty);
}

/** 提交单个触发点的存档变更：单机防抖写 localStorage，在线按对应独立增量 RPC 上报 */
export function commitSave(mutation: IncrementalMutation): void {
  if (playMode === 'online') {
    storageIssue = false;
    if (onlineMutationHandler) {
      onlineMutationHandler(mutation);
      return;
    }
    onlineSyncHandler?.(serializeSave());
    return;
  }
  scheduleOfflineSave();
}

export function storeSave(): void {
  if (playMode === 'online') {
    storageIssue = false;
    onlineSyncHandler?.(serializeSave());
    return;
  }
  flushOfflineSave();
}

export function applyLevel(): void {
  BASE_CARD_WEIGHTS.splice(0, 5, ...levelWeights(save.level.lv));
}
applyLevel();

export const isNamesakeCard = (key: string): boolean => Object.hasOwn(save.nameOverrides, key);

export const loadCollectedPerson = (key: string): PersonSnapshot => {
  const person = applyWish(loadPerson(key), save.cardWishes[key]);
  const name = save.nameOverrides?.[key];
  return name ? { ...person, name } : person;
};

export const isGifted = (key: string): boolean => (save.gifted ?? []).includes(key);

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

export function pityWeights(w: number[]): number[] {
  if (!w[0]) return w;
  const total = w.reduce((a, b) => a + b, 0);
  const out = w.slice();
  for (const [p, tier] of [
    [save.pity, 1],
    [save.pitySR, 2],
  ] as [PityCounter, number][]) {
    if (!p || p.off || !p.boost) continue;
    const move = Math.min(out[0]!, total * p.boost);
    out[0]! -= move;
    out[tier]! += move;
  }
  return out;
}

export function urPityWeights(weights: number[], lv: number): number[] {
  if (lv < LEVEL_REFERENCE || save.urPity <= 0) return weights;
  const total = weights.reduce((sum, w) => sum + w, 0);
  const ur = weights[4]!;
  const other = total - ur;
  if (other <= 0) return weights;
  const move = Math.min(other, (total * save.urPity) / 500);
  const scale = (other - move) / other;
  return weights.map((weight, tier) => (tier === 4 ? ur + move : weight * scale));
}

export function packPityProgress(): { lv: number; charge: number } {
  return { lv: save.level.lv, charge: save.level.charge };
}

export function advancePackPity(progress: { lv: number; charge: number }, tier: number): void {
  if (tier === 4) save.urPity = -1;
  else if (progress.lv >= LEVEL_REFERENCE && save.urPity >= 0) {
    save.urPity = Math.min(500, save.urPity + 1);
  }
  const charge = progress.charge + LEVEL_CHARGE[tier]!;
  progress.lv += Math.floor(charge / LEVEL_CELLS);
  progress.charge = charge % LEVEL_CELLS;
}

export function pityAfterPack(people: PersonSnapshot[]): void {
  const best = Math.max(...people.map((who) => who.tier));
  for (const [field, tier, step, cap] of [
    ['pity', 1, 0.2, 0.8],
    ['pitySR', 2, 0.02, 0.5],
  ] as ['pity' | 'pitySR', number, number, number][]) {
    const p = save[field];
    if (!p || p.off) continue;
    if (best >= tier) {
      save[field] = { off: true, boost: 0 };
      continue;
    }
    if (save.draws >= 2) p.boost = Math.min(cap, (p.boost ?? 0) + step);
  }
}

function drawFiltered(
  kind: PackKind,
  weights: number[],
  lv: number,
  keepUR: boolean,
): PersonSnapshot {
  const f = kind.filter!;
  const owned = getOwnedKeysSet();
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
  return drawFromPack('base:1', save.drama, lv).person;
}

export function drawFromPack(
  key: string,
  state = save.drama,
  lv = save.level.lv,
): { person: PersonSnapshot; queue: string[] } {
  const kind = packKind(key);
  if (kind.famous) return { person: drawFamousPack(kind), queue: state.queue.slice() };
  const baseWeights = pityWeights(kind.weights ?? BASE_CARD_WEIGHTS);
  const weights = urPityWeights(baseWeights, lv);
  const keepUR = weights !== baseWeights;
  if (kind.filter) {
    return {
      person: availableWish(drawFiltered(kind, weights, lv, keepUR), new Set(save.wishHistory)),
      queue: state.queue.slice(),
    };
  }
  const recentNames = getRecentNamesSet();
  if (!save.draws && !save.keys.length) {
    for (let i = 0; i < 12; i++) {
      const first = drawDramaticPack(
        state,
        save.wishHistory,
        [1, 0, 0, 0, 0],
        recentNames,
        new Set(),
        kind.groups,
      );
      if (first.person.tier === 0) return first;
    }
  }
  const owned = getOwnedKeysSet();
  const got = drawDramaticPack(
    state,
    save.wishHistory,
    weights,
    recentNames,
    owned,
    kind.groups,
    keepUR,
  );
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

export function collectCard(
  who: PersonSnapshot,
  queue: string[],
  defaultWishId?: number,
): void {
  const key = personKey(who);
  const owned = getOwnedKeysSet();
  const prevLen = save.keys.length;
  if (!owned.has(key)) {
    save.keys.push(key);
    if (validKey(key)) owned.add(key);
    if (recentNamesSource === save.keys && recentNamesLength === prevLen) {
      recentNamesList.push(who.name);
      if (recentNamesList.length > 99) {
        const removed = recentNamesList.shift()!;
        if (!recentNamesList.includes(removed)) recentNamesSet.delete(removed);
      }
      recentNamesSet.add(who.name);
      recentNamesLength = save.keys.length;
    }
  }
  if (validKey(key) && !save.codex.includes(key)) {
    save.codex.push(key);
  }
  save.wishHistory = rememberWish(save.wishHistory, who.wishId);
  const baseWishId = defaultWishId ?? (who.wishId ? loadPerson(key).wishId : undefined);
  if (who.wishId && who.wishId !== baseWishId) save.cardWishes[key] = who.wishId;
  else delete save.cardWishes[key];
  save.drama = advanceDrama(save.drama, who, queue);
}

export function drawPackRest(
  first: PersonSnapshot,
  queue: string[],
  packKey: string,
): PendingCardRef[] {
  const total = packCards(packKey);
  if (total <= 1) return [];
  const keep = {
    keys: save.keys.slice(),
    codex: save.codex.slice(),
    wishHistory: save.wishHistory.slice(),
    cardWishes: { ...save.cardWishes },
    drama: JSON.parse(JSON.stringify(save.drama)),
    urPity: save.urPity,
  };
  const rest: PendingCardRef[] = [];
  const progress = packPityProgress();
  try {
    collectCard(first, queue);
    advancePackPity(progress, first.tier);
    for (let n = 1; n < total; n++) {
      const next = drawFromPack(packKey, save.drama, progress.lv);
      const who = availableWish(next.person, new Set(save.wishHistory));
      collectCard(who, next.queue);
      advancePackPity(progress, who.tier);
      rest.push({ key: personKey(who), wishId: who.wishId, queue: next.queue, tier: who.tier });
    }
  } finally {
    Object.assign(save, keep);
  }
  return rest;
}

export const NAME_PACKS: Record<string, [string, string]> = {
  past: ['前世回忆包', '测一测你的前世是谁'],
  namesake: ['同名之缘包', '随机找到一个历史上和你同名同姓的人'],
};

export const namePackKind = (): 'past' | 'namesake' | null => {
  const k = save.currentPack.split(':')[0]!;
  return k === 'past' || k === 'namesake' ? k : null;
};

export const isPastPack = (): boolean => namePackKind() === 'past';

export function pastLife(name: string): PersonSnapshot {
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

export function nameProfiles(name: string): string[] {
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
    const lang = (navigator.language || '').toLowerCase();
    if (
      lang.startsWith('ja') &&
      !CHINA_PROFILES.some((k) => [...nameParts(k).family].some((f) => name.startsWith(f)))
    ) {
      return ['japan'];
    }
    if (lang.startsWith('ko')) return ['korea'];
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

export function namesake(name: string): PersonSnapshot {
  const owned = getOwnedKeysSet();
  {
    const id = FAMOUS_BY_NAME(name);
    if (id && Math.random() < 0.01) {
      const identity = identityOf(id);
      for (let n = 0; n < 12; n++) {
        const p = snapshot(identity, Math.floor(Math.random() * (identity.maxAge + 1)));
        if (!owned.has(personKey(p))) return p;
      }
    }
  }
  const want = new Set(nameProfiles(name));
  const weights = urPityWeights(NAME_PACK_WEIGHTS, save.level.lv);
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
  return drawFromPack('base:1').person;
}

export const SHELF_INTERVAL = 15 * 60 * 1000;
export const shelfSlot = (now: number): number => Math.floor(now / SHELF_INTERVAL);
export const slotKey = (now: number): string => '15m#' + shelfSlot(now);
export const SHELF_WEIGHTS: [number, ShelfCategory][] = [
  [30, 'normal'],
  [12, 'blue'],
  [6, 'purple'],
  [2, 'gold'],
];
export const shelfKinds = (shelf: string): string[] =>
  Object.keys(PACK_KINDS).filter((k) => PACK_KINDS[k]!.shelf === shelf);
export const SHELF_TIER: Record<ShelfCategory, number> = { normal: 0, blue: 1, purple: 2, gold: 3 };
export const shelfOf = (key: string): ShelfCategory => packKind(key).shelf ?? 'normal';

export function rollShelf(): string[] {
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

export function restock(market: MarketState): void {
  market.offers = rollShelf();
  market.claimed = [];
}

export function marketState(now = Date.now()): MarketState {
  const slot = slotKey(now);
  const m = (save.market ??= { slot: '', offers: [], claimed: [], goldClaimLevel: 0, baseAt: 0 });
  if (playMode === 'offline' && (m.slot !== slot || m.offers.length !== 6)) {
    m.slot = slot;
    restock(m);
    scheduleOfflineSave();
  }
  return m;
}

export function goldNeed(m: MarketState): number {
  const last = m.goldClaimLevel ?? 0;
  if (last < 10) return 10;
  if (last < 100) return Math.min(100, 20 * (Math.floor(last / 20) + 1));
  if (last < 250) return Math.min(250, 100 + 30 * (Math.floor((last - 100) / 30) + 1));
  if (last < 500) return Math.min(500, 250 + 50 * (Math.floor((last - 250) / 50) + 1));
  return 500 + 100 * (Math.floor((last - 500) / 100) + 1);
}

export const goldTaken = (m: MarketState): boolean => save.level.lv < goldNeed(m);

export const BASE_GIFT = 'base:1';
export const BASE_GIFT_N = 5;
export const BASE_CD = 5 * 60 * 1000;
export const baseLeft = (m: MarketState): number =>
  Math.max(0, (m.baseAt ?? 0) + BASE_CD - Date.now());
export const MARKET_FREE = 'goldFamous:1';
