import {
  MAX_CHEST_OPEN_COUNT,
  MAX_PACK_OPEN_COUNT,
  openChestsOnServer,
  openPackOnServer,
  preparePackOnServer,
  selectPackOnServer,
} from '../game/authority.js';
import type { Handler } from '../router.js';
import { isSafeKey, isString, requirePlayer } from './common.js';

/** 请求服务端生成或恢复待开卡包 */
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

/** 服务端权威开包（支持单包或基础包多开，并发放经验/宝箱/奖杯与全服 UR 播报） */
export const handlePackOpen: Handler<'pack.open'> = (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.packKey, 40) || !isSafeKey(payload.packKey)) {
    session.sendError('INVALID_INPUT', 'invalid packKey', reqId);
    return;
  }
  if (
    payload.count !== undefined &&
    (typeof payload.count !== 'number' || !Number.isSafeInteger(payload.count) || payload.count < 1)
  ) {
    session.sendError('INVALID_INPUT', 'invalid count', reqId);
    return;
  }
  if (payload.name !== undefined && (typeof payload.name !== 'string' || payload.name.length > 32)) {
    session.sendError('INVALID_INPUT', 'invalid name', reqId);
    return;
  }

  const count = payload.count === undefined ? 1 : Math.min(payload.count, MAX_PACK_OPEN_COUNT);
  let res!: ReturnType<typeof openPackOnServer>;
  player.mutateSave((save) => {
    res = openPackOnServer(save, payload.packKey, count, payload.name);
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

/** 切换当前卡包（服务端自动暂存未拆完的旧待开包） */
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

/** 服务端权威开启升级宝箱 */
export const handleChestOpen: Handler<'chest.open'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (
    payload.count !== undefined &&
    (typeof payload.count !== 'number' || !Number.isSafeInteger(payload.count) || payload.count < 1)
  ) {
    session.sendError('INVALID_INPUT', 'invalid chest count', reqId);
    return;
  }

  const count = payload.count === undefined ? undefined : Math.min(payload.count, MAX_CHEST_OPEN_COUNT);
  let res!: ReturnType<typeof openChestsOnServer>;
  player.mutateSave((save) => {
    res = openChestsOnServer(save, count);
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
