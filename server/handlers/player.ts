import type {
  DramaDTO,
  GiftDayDTO,
  IncrementalRpcType,
  LevelDTO,
  MarketDTO,
  PendingPackDTO,
  PityDTO,
} from '../protocol.js';
import type { Handler } from '../router.js';
import type { Session } from '../session.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 校验键名合法性，防止原型污染或 MongoDB `$` 操作符注入 */
function isSafeKey(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= 64 &&
    !key.startsWith('$') &&
    !key.includes('.') &&
    key !== '__proto__' &&
    key !== 'constructor' &&
    key !== 'prototype'
  );
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function isString(v: unknown, maxLen = 64): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

function isStringArray(v: unknown, maxItems = 2000, maxLen = 64): v is string[] {
  return (
    Array.isArray(v) &&
    v.length <= maxItems &&
    v.every((item) => typeof item === 'string' && item.length <= maxLen)
  );
}

function isNumberArray(v: unknown, maxItems = 100): v is number[] {
  return Array.isArray(v) && v.length <= maxItems && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function isValidLevel(v: unknown): v is LevelDTO {
  return (
    isPlainObject(v) &&
    typeof v.lv === 'number' &&
    Number.isSafeInteger(v.lv) &&
    v.lv >= 1 &&
    isNonNegInt(v.charge) &&
    v.charge < 10 &&
    isNumberArray(v.tints, 16)
  );
}

function isValidPity(v: unknown): v is PityDTO {
  return (
    isPlainObject(v) &&
    typeof v.off === 'boolean' &&
    typeof v.boost === 'number' &&
    Number.isFinite(v.boost) &&
    v.boost >= 0
  );
}

function isValidDrama(v: unknown): v is DramaDTO {
  return (
    isPlainObject(v) &&
    isNumberArray(v.left, 32) &&
    isNumberArray(v.targets, 32) &&
    isStringArray(v.queue, 100, 64)
  );
}

function isValidPendingPack(v: unknown): v is PendingPackDTO {
  if (!isPlainObject(v)) return false;
  if (!isStringArray(v.cards, 2, 64) || v.cards.length < 1) return false;
  if (typeof v.wishId !== 'number' || !Number.isFinite(v.wishId)) return false;
  if (!isStringArray(v.queue, 100, 64)) return false;
  if (!isString(v.pack, 40) || !isSafeKey(v.pack)) return false;
  if (v.name !== undefined && (typeof v.name !== 'string' || v.name.length > 32)) return false;
  if (v.rest !== undefined) {
    if (!Array.isArray(v.rest) || v.rest.length > 20) return false;
    for (const c of v.rest) {
      if (
        !isPlainObject(c) ||
        !isString(c.key, 64) ||
        typeof c.wishId !== 'number' ||
        !Number.isFinite(c.wishId) ||
        !isStringArray(c.queue, 100, 64) ||
        !isNonNegInt(c.tier)
      ) {
        return false;
      }
    }
  }
  return true;
}

function isValidMarket(v: unknown): v is MarketDTO {
  return (
    isPlainObject(v) &&
    typeof v.slot === 'string' &&
    v.slot.length <= 32 &&
    isStringArray(v.offers, 12, 40) &&
    isNumberArray(v.claimed, 12) &&
    isNonNegInt(v.goldClaimLevel) &&
    typeof v.baseAt === 'number' &&
    Number.isFinite(v.baseAt)
  );
}

function isValidGiftDay(v: unknown): v is GiftDayDTO {
  return isPlainObject(v) && typeof v.day === 'string' && v.day.length <= 16 && isNonNegInt(v.count);
}

export function isValidSaveObject(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false;
  // 防止顶层注入以 $ 开头的非法操作符键
  for (const key of Object.keys(value)) {
    if (key.startsWith('$')) return false;
  }
  return true;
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

interface TrophyDoc {
  seen: Record<string, number>;
  n: Record<string, number>;
  kinds: string[];
  day: string;
}

function ensureTrophy(save: Record<string, unknown>): TrophyDoc {
  const cur = save.trophy;
  if (isPlainObject(cur)) {
    if (!isPlainObject(cur.seen)) cur.seen = {};
    if (!isPlainObject(cur.n)) cur.n = {};
    if (!Array.isArray(cur.kinds)) cur.kinds = [];
    if (typeof cur.day !== 'string') cur.day = '';
    return cur as unknown as TrophyDoc;
  }
  const fresh: TrophyDoc = { seen: {}, n: {}, kinds: [], day: '' };
  save.trophy = fresh;
  return fresh;
}

function requirePlayer(session: Session, reqId: string | undefined) {
  const player = session.player;
  if (!player) {
    session.sendError('UNAUTHORIZED', 'login required', reqId);
    return null;
  }
  return player;
}

function ack(
  session: Session,
  player: { updatedAt: number; rev: number },
  action: IncrementalRpcType | 'player.sync',
  reqId: string | undefined,
): void {
  session.send('player.synced', { updatedAt: player.updatedAt, rev: player.rev, action }, reqId);
}

/* ===================== 兜底全量同步 ===================== */

/**
 * 全量存档同步：仅用于新账号首次初始化、断线重连补齐或兜底同步。
 * 实际数据库写入在玩家下线（断线 / 登出 / 被顶下线 / 关服）时执行。
 */
export const handlePlayerSync: Handler<'player.sync'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isValidSaveObject(payload.saveData)) {
    session.sendError('INVALID_INPUT', 'invalid saveData object', reqId);
    return;
  }
  player.updateSave(payload.saveData);
  ack(session, player, 'player.sync', reqId);
};

/* ===================== 12 个独立业务增量 RPC ===================== */

/** 1. 生成待开卡包 / 从暂存恢复待开卡包 */
export const handlePackPrepare: Handler<'pack.prepare'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isValidPendingPack(payload.pending)) {
    session.sendError('INVALID_INPUT', 'invalid pending pack', reqId);
    return;
  }
  if (payload.unparkedKey !== undefined && (!isString(payload.unparkedKey, 40) || !isSafeKey(payload.unparkedKey))) {
    session.sendError('INVALID_INPUT', 'invalid unparkedKey', reqId);
    return;
  }
  player.mutateSave((save) => {
    save.pending = payload.pending;
    if (payload.unparkedKey) {
      const parked = ensureMap<PendingPackDTO>(save, 'parked');
      delete parked[payload.unparkedKey];
    }
  });
  ack(session, player, 'pack.prepare', reqId);
};

/** 2. 开包 / 抽卡增量同步（仅同步本包新增卡片与变动字段，不传输完整图鉴；若抽到 UR 则触发全服欧皇播报） */
export const handlePackOpen: Handler<'pack.open'> = (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (
    !isString(payload.packKey, 40) ||
    !isSafeKey(payload.packKey) ||
    !isNonNegInt(payload.remainingPackCount) ||
    !isString(payload.currentPack, 40) ||
    !isSafeKey(payload.currentPack) ||
    !isStringArray(payload.addedKeys, 200, 64) ||
    !isPlainObject(payload.cardWishesDelta) ||
    !isNumberArray(payload.wishHistory, 100) ||
    !isNonNegInt(payload.draws) ||
    !isValidDrama(payload.drama) ||
    !isValidPity(payload.pity) ||
    !isValidPity(payload.pitySR) ||
    typeof payload.urPity !== 'number' ||
    !Number.isInteger(payload.urPity) ||
    payload.urPity < -1 ||
    payload.urPity > 500 ||
    !isValidLevel(payload.level) ||
    !isNonNegInt(payload.chests)
  ) {
    session.sendError('INVALID_INPUT', 'invalid pack.open payload', reqId);
    return;
  }

  for (const [k, v] of Object.entries(payload.cardWishesDelta)) {
    if (!isSafeKey(k) || (v !== null && !isNonNegInt(v))) {
      session.sendError('INVALID_INPUT', 'invalid cardWishesDelta entry', reqId);
      return;
    }
  }
  if (
    payload.pastLife !== undefined &&
    (!isPlainObject(payload.pastLife) ||
      !isSafeKey(payload.pastLife.key) ||
      typeof payload.pastLife.name !== 'string' ||
      payload.pastLife.name.length > 32)
  ) {
    session.sendError('INVALID_INPUT', 'invalid pastLife entry', reqId);
    return;
  }
  if (
    payload.nameOverride !== undefined &&
    (!isPlainObject(payload.nameOverride) ||
      !isSafeKey(payload.nameOverride.key) ||
      typeof payload.nameOverride.name !== 'string' ||
      payload.nameOverride.name.length > 32)
  ) {
    session.sendError('INVALID_INPUT', 'invalid nameOverride entry', reqId);
    return;
  }

  player.mutateSave((save) => {
    // 1) 增量追加新卡片 key（去重）
    const keys = ensureArray<string>(save, 'keys');
    const owned = new Set(keys);
    for (const k of payload.addedKeys) {
      if (!owned.has(k)) {
        keys.push(k);
        owned.add(k);
      }
    }

    // 2) 增量更新/删除卡片愿望覆盖
    const cardWishes = ensureMap<number>(save, 'cardWishes');
    for (const [k, v] of Object.entries(payload.cardWishesDelta)) {
      if (v === null) delete cardWishes[k];
      else cardWishes[k] = v;
    }

    // 3) 扣减/删除卡包数量并更新当前选中卡包、清空 pending
    const packs = ensureMap<number>(save, 'packs');
    if (payload.remainingPackCount <= 0) delete packs[payload.packKey];
    else packs[payload.packKey] = payload.remainingPackCount;
    save.currentPack = payload.currentPack;
    save.pending = null;

    // 4) 更新抽卡次数、愿望历史、保底、等级、宝箱
    save.draws = payload.draws;
    save.wishHistory = payload.wishHistory;
    save.drama = payload.drama;
    save.pity = payload.pity;
    save.pitySR = payload.pitySR;
    save.urPity = payload.urPity;
    save.level = payload.level;
    save.chests = payload.chests;

    // 5) 可选前世/同名覆盖记录
    if (payload.pastLife) {
      const pastLives = ensureMap<string>(save, 'pastLives');
      pastLives[payload.pastLife.key] = payload.pastLife.name;
    }
    if (payload.nameOverride) {
      const nameOverrides = ensureMap<string>(save, 'nameOverrides');
      nameOverrides[payload.nameOverride.key] = payload.nameOverride.name;
    }

    // 6) 可选奖杯开包统计增量
    const td = payload.trophyDelta;
    if (isPlainObject(td)) {
      const trophy = ensureTrophy(save);
      if (typeof td.day === 'string' && td.day.length <= 16) {
        trophy.day = td.day;
      }
      if (Array.isArray(td.addedKinds)) {
        for (const kind of td.addedKinds) {
          if (typeof kind === 'string' && kind.length <= 32 && !trophy.kinds.includes(kind)) {
            trophy.kinds.push(kind);
          }
        }
      }
      if (isPlainObject(td.n)) {
        for (const [field, val] of Object.entries(td.n)) {
          if (isSafeKey(field) && isNonNegInt(val)) {
            trophy.n[field] = val;
          }
        }
      }
    }
  });
  ack(session, player, 'pack.open', reqId);

  // 全服欧皇播报：仅对本次新增的 UR（tier === 4）卡片广播给所有在线已登录玩家
  if (ctx.social && ctx.sessions && Array.isArray(payload.highlights) && payload.highlights.length > 0) {
    const addedSet = new Set(payload.addedKeys);
    const now = Date.now();
    let sent = 0;
    for (const h of payload.highlights) {
      if (sent >= 3) break;
      if (
        !isPlainObject(h) ||
        !isString(h.key, 64) ||
        !addedSet.has(h.key) ||
        h.tier !== 4 ||
        !isNonNegInt(h.score) ||
        !isString(h.name, 48) ||
        typeof h.role !== 'string' ||
        h.role.length > 48 ||
        typeof h.historical !== 'boolean'
      ) {
        continue;
      }
      const wishId =
        typeof h.wishId === 'number' && Number.isSafeInteger(h.wishId) && h.wishId > 0
          ? h.wishId
          : undefined;
      const item = {
        id: `${now}-${player.uid}-${sent}`,
        uid: player.uid,
        playerName: player.name,
        key: h.key,
        ...(wishId !== undefined ? { wishId } : {}),
        tier: h.tier,
        score: h.score,
        cardName: h.name,
        role: h.role,
        historical: h.historical,
        at: now,
      };
      ctx.social.addBroadcast(item);
      ctx.sessions.broadcastAuthenticated('world.broadcast', item);
      sent++;
    }
  }
};

/** 3. 切换当前卡包（可选同时暂存旧待开卡包） */
export const handlePackSelect: Handler<'pack.select'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.currentPack, 40) || !isSafeKey(payload.currentPack)) {
    session.sendError('INVALID_INPUT', 'invalid currentPack', reqId);
    return;
  }
  if (payload.parked !== undefined) {
    if (
      !isPlainObject(payload.parked) ||
      !isString(payload.parked.key, 40) ||
      !isSafeKey(payload.parked.key) ||
      !isValidPendingPack(payload.parked.pending)
    ) {
      session.sendError('INVALID_INPUT', 'invalid parked pack', reqId);
      return;
    }
  }
  player.mutateSave((save) => {
    save.currentPack = payload.currentPack;
    if (payload.parked) {
      const parked = ensureMap<PendingPackDTO>(save, 'parked');
      parked[payload.parked.key] = payload.parked.pending;
      save.pending = null;
    }
  });
  ack(session, player, 'pack.select', reqId);
};

/** 4. 开启升级宝箱 */
export const handleChestOpen: Handler<'chest.open'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isNonNegInt(payload.chests) || !isPlainObject(payload.updatedPacks)) {
    session.sendError('INVALID_INPUT', 'invalid chest.open payload', reqId);
    return;
  }
  for (const [k, v] of Object.entries(payload.updatedPacks)) {
    if (!isSafeKey(k) || !isNonNegInt(v)) {
      session.sendError('INVALID_INPUT', 'invalid updatedPacks entry', reqId);
      return;
    }
  }
  player.mutateSave((save) => {
    save.chests = payload.chests;
    const packs = ensureMap<number>(save, 'packs');
    for (const [k, v] of Object.entries(payload.updatedPacks)) {
      if (v <= 0) delete packs[k];
      else packs[k] = v;
    }
  });
  ack(session, player, 'chest.open', reqId);
};

/** 5. 收藏 / 取消收藏单张卡片 */
export const handleCardFavorite: Handler<'card.favorite'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.key, 64) || typeof payload.favorite !== 'boolean') {
    session.sendError('INVALID_INPUT', 'invalid card.favorite payload', reqId);
    return;
  }
  player.mutateSave((save) => {
    const favs = ensureArray<string>(save, 'favorites');
    const idx = favs.indexOf(payload.key);
    if (payload.favorite && idx < 0) favs.push(payload.key);
    else if (!payload.favorite && idx >= 0) favs.splice(idx, 1);
  });
  ack(session, player, 'card.favorite', reqId);
};

/** 6. 领取他人分享的礼物卡 */
export const handleGiftClaim: Handler<'gift.claim'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (
    !isString(payload.key, 64) ||
    !isSafeKey(payload.key) ||
    (payload.wishId !== undefined && !isNonNegInt(payload.wishId)) ||
    !isValidGiftDay(payload.giftDay) ||
    !isValidLevel(payload.level) ||
    !isNonNegInt(payload.chests) ||
    !isNonNegInt(payload.trophyGifts)
  ) {
    session.sendError('INVALID_INPUT', 'invalid gift.claim payload', reqId);
    return;
  }
  player.mutateSave((save) => {
    const keys = ensureArray<string>(save, 'keys');
    if (!keys.includes(payload.key)) keys.push(payload.key);
    const gifted = ensureArray<string>(save, 'gifted');
    if (!gifted.includes(payload.key)) gifted.push(payload.key);
    if (payload.wishId !== undefined && payload.wishId > 0) {
      const cardWishes = ensureMap<number>(save, 'cardWishes');
      cardWishes[payload.key] = payload.wishId;
    }
    save.giftDay = payload.giftDay;
    save.level = payload.level;
    save.chests = payload.chests;
    const trophy = ensureTrophy(save);
    trophy.n.gifts = payload.trophyGifts;
  });
  ack(session, player, 'gift.claim', reqId);
};

/** 7. 市场货架定时刷新 */
export const handleMarketRestock: Handler<'market.restock'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isValidMarket(payload.market)) {
    session.sendError('INVALID_INPUT', 'invalid market state', reqId);
    return;
  }
  player.mutateSave((save) => {
    save.market = payload.market;
  });
  ack(session, player, 'market.restock', reqId);
};

/** 8. 市场领取卡包（免费黄金包 / 冷却基础包 / 货架常规包） */
export const handleMarketClaim: Handler<'market.claim'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (
    (payload.kind !== 'gold' && payload.kind !== 'base' && payload.kind !== 'offer') ||
    !isString(payload.packKey, 40) ||
    !isSafeKey(payload.packKey) ||
    !isNonNegInt(payload.packCount)
  ) {
    session.sendError('INVALID_INPUT', 'invalid market.claim payload', reqId);
    return;
  }
  if (payload.goldClaimLevel !== undefined && !isNonNegInt(payload.goldClaimLevel)) {
    session.sendError('INVALID_INPUT', 'invalid goldClaimLevel', reqId);
    return;
  }
  if (payload.baseAt !== undefined && (typeof payload.baseAt !== 'number' || !Number.isFinite(payload.baseAt))) {
    session.sendError('INVALID_INPUT', 'invalid baseAt', reqId);
    return;
  }
  if (payload.offerIndex !== undefined && (!isNonNegInt(payload.offerIndex) || payload.offerIndex >= 6)) {
    session.sendError('INVALID_INPUT', 'invalid offerIndex', reqId);
    return;
  }
  if (payload.freeUsedKind !== undefined && !isString(payload.freeUsedKind, 24)) {
    session.sendError('INVALID_INPUT', 'invalid freeUsedKind', reqId);
    return;
  }

  player.mutateSave((save) => {
    const packs = ensureMap<number>(save, 'packs');
    packs[payload.packKey] = payload.packCount;

    if (!isPlainObject(save.market)) {
      save.market = { slot: '', offers: [], claimed: [], goldClaimLevel: 0, baseAt: 0 };
    }
    const market = save.market as unknown as MarketDTO;
    if (payload.kind === 'gold' && payload.goldClaimLevel !== undefined) {
      market.goldClaimLevel = payload.goldClaimLevel;
    } else if (payload.kind === 'base' && payload.baseAt !== undefined) {
      market.baseAt = payload.baseAt;
    } else if (payload.kind === 'offer' && payload.offerIndex !== undefined) {
      if (!Array.isArray(market.claimed)) market.claimed = [];
      if (!market.claimed.includes(payload.offerIndex)) {
        market.claimed.push(payload.offerIndex);
      }
      if (payload.freeUsedKind) {
        const freeUsed = ensureArray<string>(save, 'freeUsed');
        if (!freeUsed.includes(payload.freeUsedKind)) freeUsed.push(payload.freeUsedKind);
      }
    }
  });
  ack(session, player, 'market.claim', reqId);
};

/** 9. 奖杯解锁（同步新增的 seen 进度与升级经验/宝箱） */
export const handleTrophyUnlock: Handler<'trophy.unlock'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isPlainObject(payload.seenDelta) || !isValidLevel(payload.level) || !isNonNegInt(payload.chests)) {
    session.sendError('INVALID_INPUT', 'invalid trophy.unlock payload', reqId);
    return;
  }
  for (const [k, v] of Object.entries(payload.seenDelta)) {
    if (!isSafeKey(k) || !isNonNegInt(v)) {
      session.sendError('INVALID_INPUT', 'invalid seenDelta entry', reqId);
      return;
    }
  }
  player.mutateSave((save) => {
    const trophy = ensureTrophy(save);
    for (const [k, v] of Object.entries(payload.seenDelta)) {
      trophy.seen[k] = v;
    }
    save.level = payload.level;
    save.chests = payload.chests;
  });
  ack(session, player, 'trophy.unlock', reqId);
};

/** 10. 奖杯单项计数递增 */
export const handleTrophyBump: Handler<'trophy.bump'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.field, 24) || !isSafeKey(payload.field) || !isNonNegInt(payload.value)) {
    session.sendError('INVALID_INPUT', 'invalid trophy.bump payload', reqId);
    return;
  }
  player.mutateSave((save) => {
    const trophy = ensureTrophy(save);
    trophy.n[payload.field] = payload.value;
  });
  ack(session, player, 'trophy.bump', reqId);
};

/** 11. 首次引导已读 */
export const handleSettingsGuide: Handler<'settings.guide'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (typeof payload.guideSeen !== 'boolean') {
    session.sendError('INVALID_INPUT', 'invalid guideSeen', reqId);
    return;
  }
  player.mutateSave((save) => {
    save.guideSeen = payload.guideSeen;
  });
  ack(session, player, 'settings.guide', reqId);
};

/** 12. 音效开关 */
export const handleSettingsSound: Handler<'settings.sound'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (typeof payload.sound !== 'boolean') {
    session.sendError('INVALID_INPUT', 'invalid sound', reqId);
    return;
  }
  player.mutateSave((save) => {
    save.sound = payload.sound;
  });
  ack(session, player, 'settings.sound', reqId);
};

/** 13. 异步 PvP 存档增量同步 */
export const handlePvpSave: Handler<'pvp.save'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isPlainObject(payload.pvp)) {
    session.sendError('INVALID_INPUT', 'invalid pvp save payload', reqId);
    return;
  }
  for (const k of Object.keys(payload.pvp)) {
    if (!isSafeKey(k)) {
      session.sendError('INVALID_INPUT', 'unsafe key in pvp save payload', reqId);
      return;
    }
  }
  player.mutateSave((save) => {
    save.pvp = payload.pvp;
  });
  ack(session, player, 'pvp.save', reqId);
};
