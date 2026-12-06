import { claimMarketOnServer, restockMarketOnServer } from '../game/authority.js';
import type { Handler } from '../router.js';
import { requirePlayer } from './common.js';

/** 服务端按服务器时间检查/刷新市场货架 */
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

/** 服务端权威市场领取卡包 */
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
