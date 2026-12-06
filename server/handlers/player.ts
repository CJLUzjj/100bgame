import { createFreshServerSave } from '../game/authority.js';
import type { Handler } from '../router.js';
import {
  ackPref,
  ensureArray,
  isPlainObject,
  isSafeKey,
  isString,
  requirePlayer,
} from './common.js';

/** 服务端权威全量拉取 / 新号初始化 */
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

/** 收藏 / 取消收藏单张卡片（偏好状态，校验持卡） */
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

/** 首次引导已读 */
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

/** 音效开关 */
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

/** 异步 PvP 偏好增量同步（仅允许更新进攻阵容，过滤积分/胜负等服务端托管字段） */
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
