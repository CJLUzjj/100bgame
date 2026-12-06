import { loadPerson } from '../gen/generator.js';
import {
  dramaScore,
  dramaState,
  PACK_KINDS,
  packCards,
  packKind,
  requiredDrama,
  validDramaQueue,
  validKey,
  validPack,
  validPackKey,
} from '../gen/packs.js';
import { applyWish, availableWish, RECENT_WISH_LIMIT, WISH_BY_ID } from '../gen/wishes.js';
import { BASE_START, freshForgeState, freshSave, freshTowerState } from './fresh.js';
import type {
  ForgeItemId,
  ForgeSaveState,
  MarketState,
  PendingCardRef,
  PendingPackState,
  PityCounter,
  PvpRecord,
  PvpSaveState,
  PvpSlotCard,
  SaveData,
  TowerSaveState,
  TrophySaveState,
} from './save.js';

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

export function normalizeSave(input: unknown): SaveData {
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
            cards: (p!.cards as string[]).slice(0, 1),
            queue: validDramaQueue(p!.queue),
            name: typeof p!.name === 'string' ? p!.name.slice(0, 20) : undefined,
            wishId: Number(p!.wishId) || 0,
            pack: validPackKey(p!.pack) ? (p!.pack as string) : 'base:1',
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

    const rf = raw.forge && typeof raw.forge === 'object' && !Array.isArray(raw.forge) ? (raw.forge as Record<string, unknown>) : null;
    const forgeItemIds: ForgeItemId[] = ['lucky', 'steady', 'protect', 'spark', 'inherit'];
    const readForgeMap = (obj: unknown, min: number, max: number): Record<string, number> => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (!present.has(k)) continue;
        if (typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max) {
          out[k] = v;
        }
      }
      return out;
    };
    const forge: ForgeSaveState = rf
      ? {
          materials: typeof rf.materials === 'number' && Number.isSafeInteger(rf.materials) && rf.materials >= 0 ? rf.materials : 0,
          items: Object.fromEntries(
            forgeItemIds.map((id) => {
              const rawItems = rf.items && typeof rf.items === 'object' && !Array.isArray(rf.items) ? (rf.items as Record<string, unknown>) : null;
              const v = rawItems?.[id];
              return [id, typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0];
            }),
          ) as Record<ForgeItemId, number>,
          levels: readForgeMap(rf.levels, 1, Number.MAX_SAFE_INTEGER),
          streaks: readForgeMap(rf.streaks, 1, 9),
          frenzyLeft: readForgeMap(rf.frenzyLeft, 1, 5),
        }
      : freshForgeState();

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
      forge,
    };
  } catch {
    return fresh;
  }
}
