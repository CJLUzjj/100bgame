import {
  bumpTrophyOnServer,
  checkAndUnlockTrophies,
  ensureChests,
  ensureLevel,
  ensureTrophy,
} from '../game/authority.js';
import type { Handler } from '../router.js';
import { requirePlayer } from './common.js';

/** 服务端检查并解锁所有已达成奖杯 */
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

/** 奖杯安全计数递增（仅允许白名单客户端动作，如 shares） */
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
