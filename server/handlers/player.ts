import {
  bumpTrophyOnServer,
  checkAndUnlockTrophies,
  claimMarketOnServer,
  createFreshServerSave,
  ensureChests,
  ensureLevel,
  ensureTrophy,
  openChestsOnServer,
  openPackOnServer,
  preparePackOnServer,
  restockMarketOnServer,
  selectPackOnServer,
} from '../game/authority.js';
import type { IncrementalRpcType } from '../protocol.js';
import type { Handler } from '../router.js';
import type { Session } from '../session.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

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

function isString(v: unknown, maxLen = 64): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

function ensureArray<T>(save: Record<string, unknown>, field: string): T[] {
  const cur = save[field];
  if (Array.isArray(cur)) return cur as T[];
  const arr: T[] = [];
  save[field] = arr;
  return arr;
}

function requirePlayer(session: Session, reqId: string | undefined) {
  const player = session.player;
  if (!player) {
    session.sendError('UNAUTHORIZED', 'login required', reqId);
    return null;
  }
  return player;
}

function ackPref(
  session: Session,
  player: { updatedAt: number; rev: number },
  action: IncrementalRpcType,
  reqId: string | undefined,
): void {
  session.send('player.synced', { updatedAt: player.updatedAt, rev: player.rev, action }, reqId);
}

/* ===================== 服务端权威全量拉取 / 新号初始化 ===================== */

export const handlePlayerSync: Handler<'player.sync'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (player.saveData === null) {
    const fresh = createFreshServerSave(payload.initSettings);
    player.updateSave(fresh);
  }
  session.send(
    'player.sync.ok',
    {
      player: player.toDTO(),
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/* ===================== P1 服务端权威业务命令 RPC ===================== */

/** 1. 请求服务端生成或恢复待开卡包 */
export const handlePackPrepare: Handler<'pack.prepare'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.packKey, 40) || !isSafeKey(payload.packKey)) {
    session.sendError('INVALID_INPUT', 'invalid packKey', reqId);
    return;
  }
  if (payload.name !== undefined && (typeof payload.name !== 'string' || payload.name.length > 32)) {
    session.sendError('INVALID_INPUT', 'invalid name', reqId);
    return;
  }

  let res!: ReturnType<typeof preparePackOnServer>;
  player.mutateSave((save) => {
    res = preparePackOnServer(save, payload.packKey, payload.name);
  });
  if (!res.ok) {
    session.sendError('INVALID_INPUT', res.message, reqId);
    return;
  }
  session.send(
    'pack.prepare.ok',
    {
      currentPack: res.currentPack,
      pending: res.pending,
      parked: res.parked,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 2. 服务端权威开包（支持单包或基础包多开，并发放经验/宝箱/奖杯与全服 UR 播报） */
export const handlePackOpen: Handler<'pack.open'> = (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.packKey, 40) || !isSafeKey(payload.packKey)) {
    session.sendError('INVALID_INPUT', 'invalid packKey', reqId);
    return;
  }
  if (
    payload.count !== undefined &&
    (typeof payload.count !== 'number' || !Number.isSafeInteger(payload.count) || payload.count < 1 || payload.count > 100)
  ) {
    session.sendError('INVALID_INPUT', 'invalid count', reqId);
    return;
  }
  if (payload.name !== undefined && (typeof payload.name !== 'string' || payload.name.length > 32)) {
    session.sendError('INVALID_INPUT', 'invalid name', reqId);
    return;
  }

  let res!: ReturnType<typeof openPackOnServer>;
  player.mutateSave((save) => {
    res = openPackOnServer(save, payload.packKey, payload.count ?? 1, payload.name);
  });
  if (!res.ok) {
    session.sendError('INVALID_INPUT', res.message, reqId);
    return;
  }

  const okRes = res;
  session.send(
    'pack.open.ok',
    {
      packKey: payload.packKey,
      openedCards: okRes.openedCards,
      remainingPackCount: okRes.remainingPackCount,
      currentPack: okRes.currentPack,
      draws: okRes.draws,
      wishHistory: okRes.wishHistory,
      cardWishesDelta: okRes.cardWishesDelta,
      drama: okRes.drama,
      pity: okRes.pity,
      pitySR: okRes.pitySR,
      urPity: okRes.urPity,
      level: okRes.level,
      chests: okRes.chests,
      ...(Object.keys(okRes.pastLivesDelta).length ? { pastLivesDelta: okRes.pastLivesDelta } : {}),
      ...(Object.keys(okRes.nameOverridesDelta).length ? { nameOverridesDelta: okRes.nameOverridesDelta } : {}),
      trophy: okRes.trophy,
      unlockedTrophies: okRes.unlockedTrophies,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );

  if (ctx.social && ctx.sessions && okRes.highlights.length > 0) {
    const now = Date.now();
    okRes.highlights.forEach((h, idx) => {
      const item = {
        id: `${now}-${player.uid}-${idx}`,
        uid: player.uid,
        playerName: player.name,
        key: h.key,
        ...(h.wishId !== undefined ? { wishId: h.wishId } : {}),
        tier: h.tier,
        score: h.score,
        cardName: h.name,
        role: h.role,
        historical: h.historical,
        at: now,
      };
      ctx.social.addBroadcast(item);
      ctx.sessions.broadcastAuthenticated('world.broadcast', item);
    });
  }
};

/** 3. 切换当前卡包（服务端自动暂存未拆完的旧待开包） */
export const handlePackSelect: Handler<'pack.select'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.currentPack, 40) || !isSafeKey(payload.currentPack)) {
    session.sendError('INVALID_INPUT', 'invalid currentPack', reqId);
    return;
  }

  let res!: ReturnType<typeof selectPackOnServer>;
  player.mutateSave((save) => {
    res = selectPackOnServer(save, payload.currentPack);
  });
  if (!res.ok) {
    session.sendError('INVALID_INPUT', res.message, reqId);
    return;
  }
  const okRes = res;
  session.send(
    'pack.select.ok',
    {
      currentPack: okRes.currentPack,
      pending: okRes.pending,
      parked: okRes.parked,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 4. 服务端权威开启升级宝箱 */
export const handleChestOpen: Handler<'chest.open'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (
    payload.count !== undefined &&
    (typeof payload.count !== 'number' || !Number.isSafeInteger(payload.count) || payload.count < 1 || payload.count > 200)
  ) {
    session.sendError('INVALID_INPUT', 'invalid chest count', reqId);
    return;
  }

  let res!: ReturnType<typeof openChestsOnServer>;
  player.mutateSave((save) => {
    res = openChestsOnServer(save, payload.count);
  });
  if (!res.ok) {
    session.sendError('INVALID_INPUT', res.message, reqId);
    return;
  }
  const okRes = res;
  session.send(
    'chest.open.ok',
    {
      openedPacks: okRes.openedPacks,
      chests: okRes.chests,
      packs: okRes.packs,
      currentPack: okRes.currentPack,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 5. 收藏 / 取消收藏单张卡片（偏好状态，校验持卡） */
export const handleCardFavorite: Handler<'card.favorite'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.key, 64) || typeof payload.favorite !== 'boolean') {
    session.sendError('INVALID_INPUT', 'invalid card.favorite payload', reqId);
    return;
  }
  player.mutateSave((save) => {
    const keys = ensureArray<string>(save, 'keys');
    if (payload.favorite && !keys.includes(payload.key)) return;
    const favs = ensureArray<string>(save, 'favorites');
    const idx = favs.indexOf(payload.key);
    if (payload.favorite && idx < 0) favs.push(payload.key);
    else if (!payload.favorite && idx >= 0) favs.splice(idx, 1);
  });
  ackPref(session, player, 'card.favorite', reqId);
};

/** 6. 服务端按服务器时间检查/刷新市场货架 */
export const handleMarketRestock: Handler<'market.restock'> = (_ctx, session, _payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  const now = Date.now();
  let market!: ReturnType<typeof restockMarketOnServer>;
  player.mutateSave((save) => {
    market = restockMarketOnServer(save, now);
  });
  session.send(
    'market.restock.ok',
    {
      market,
      serverTime: now,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 7. 服务端权威市场领取卡包 */
export const handleMarketClaim: Handler<'market.claim'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (payload.kind !== 'gold' && payload.kind !== 'base' && payload.kind !== 'offer') {
    session.sendError('INVALID_INPUT', 'invalid market.claim kind', reqId);
    return;
  }
  if (
    payload.kind === 'offer' &&
    (typeof payload.offerIndex !== 'number' || !Number.isInteger(payload.offerIndex) || payload.offerIndex < 0 || payload.offerIndex >= 6)
  ) {
    session.sendError('INVALID_INPUT', 'invalid offerIndex', reqId);
    return;
  }

  let res!: ReturnType<typeof claimMarketOnServer>;
  player.mutateSave((save) => {
    res = claimMarketOnServer(save, payload.kind, payload.offerIndex, Date.now());
  });
  if (!res.ok) {
    session.sendError('INVALID_INPUT', res.message, reqId);
    return;
  }
  const okRes = res;
  session.send(
    'market.claim.ok',
    {
      kind: okRes.kind,
      packKey: okRes.packKey,
      packAdded: okRes.packAdded,
      packCount: okRes.packCount,
      market: okRes.market,
      freeUsed: okRes.freeUsed,
      trophy: okRes.trophy,
      level: okRes.level,
      chests: okRes.chests,
      unlockedTrophies: okRes.unlockedTrophies,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 8. 服务端检查并解锁所有已达成奖杯 */
export const handleTrophyUnlock: Handler<'trophy.unlock'> = (_ctx, session, _payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  let unlockedTrophies: ReturnType<typeof checkAndUnlockTrophies> = [];
  let trophy!: ReturnType<typeof ensureTrophy>;
  let level!: ReturnType<typeof ensureLevel>;
  let chests = 0;

  player.mutateSave((save) => {
    unlockedTrophies = checkAndUnlockTrophies(save);
    trophy = ensureTrophy(save);
    level = ensureLevel(save);
    chests = ensureChests(save);
  });

  session.send(
    'trophy.unlock.ok',
    {
      trophy,
      level,
      chests,
      unlockedTrophies,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 9. 奖杯安全计数递增（仅允许白名单客户端动作，如 shares） */
export const handleTrophyBump: Handler<'trophy.bump'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (payload.field !== 'shares') {
    session.sendError('INVALID_INPUT', 'unsupported trophy.bump field', reqId);
    return;
  }
  let res!: ReturnType<typeof bumpTrophyOnServer>;
  player.mutateSave((save) => {
    res = bumpTrophyOnServer(save, 'shares');
  });
  session.send(
    'trophy.bump.ok',
    {
      trophy: res.trophy,
      level: res.level,
      chests: res.chests,
      unlockedTrophies: res.unlockedTrophies,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 10. 首次引导已读 */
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
  ackPref(session, player, 'settings.guide', reqId);
};

/** 11. 音效开关 */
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
  ackPref(session, player, 'settings.sound', reqId);
};

/** 12. 异步 PvP 偏好增量同步（仅允许更新进攻阵容，过滤积分/胜负等服务端托管字段） */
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
    const owned = new Set(ensureArray<string>(save, 'keys'));
    const curPvp = isPlainObject(save.pvp) ? (save.pvp as Record<string, unknown>) : {};
    if (Array.isArray(payload.pvp.attackLineup)) {
      curPvp.attackLineup = payload.pvp.attackLineup.filter(
        (item) =>
          isPlainObject(item) &&
          typeof item.key === 'string' &&
          owned.has(item.key) &&
          typeof item.slot === 'number' &&
          Number.isInteger(item.slot) &&
          item.slot >= 0 &&
          item.slot <= 4,
      );
    }
    save.pvp = curPvp;
  });
  ackPref(session, player, 'pvp.save', reqId);
};
