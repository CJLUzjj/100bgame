import { loadPersonTier } from '../../shared/gen/generator.js';
import {
  applyForgeConvert,
  applyForgeCraft,
  applyForgeInherit,
  applyForgeSpark,
  applyForgeStrike,
  FORGE_ITEM_BY_ID,
  MAX_FORGE_CONVERT_COUNT,
} from '../../shared/rules/forge.js';
import type { ForgeItemId, SaveData } from '../../shared/types.js';
import type { Handler } from '../router.js';
import { isSafeKey, isString, requirePlayer } from './common.js';

const MAX_FORGE_CONVERT_PAYLOAD_KEYS = 5000;
const MAX_TIER_CACHE_SIZE = 50_000;
const serverTierCache = new Map<string, number>();

function getCachedPersonTier(key: string): number {
  const hit = serverTierCache.get(key);
  if (hit !== undefined) return hit;
  const tier = loadPersonTier(key);
  if (serverTierCache.size >= MAX_TIER_CACHE_SIZE) {
    serverTierCache.clear();
  }
  serverTierCache.set(key, tier);
  return tier;
}

function isValidForgeItemId(id: unknown): id is ForgeItemId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(FORGE_ITEM_BY_ID, id);
}

/** 1. 批量分解闲置卡片为淬火石 */
export const handleForgeConvert: Handler<'forge.convert'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;

  if (
    !Array.isArray(payload.keys) ||
    payload.keys.length === 0 ||
    payload.keys.length > MAX_FORGE_CONVERT_PAYLOAD_KEYS
  ) {
    session.sendError('INVALID_INPUT', 'invalid forge.convert keys', reqId);
    return;
  }
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const k of payload.keys) {
    if (!isString(k, 64) || !isSafeKey(k)) {
      session.sendError('INVALID_INPUT', 'invalid card key in forge.convert', reqId);
      return;
    }
    if (!seen.has(k) && keys.length < MAX_FORGE_CONVERT_COUNT) {
      seen.add(k);
      keys.push(k);
    }
  }

  const save = player.ensureSaveData() as unknown as SaveData;
  const res = applyForgeConvert(save, keys, getCachedPersonTier, {
    allowForged: Boolean(payload.allowForged),
  });

  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  player.mutateSave(() => {});

  session.send(
    'forge.convert.ok',
    {
      removedKeys: res.data.removedKeys,
      gainedMaterials: res.data.gainedMaterials,
      refundMaterials: res.data.refundMaterials,
      forge: res.data.forge,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 2. 使用淬火石兑换特殊锻造道具 */
export const handleForgeCraft: Handler<'forge.craft'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;

  if (!isValidForgeItemId(payload.itemId)) {
    session.sendError('INVALID_INPUT', 'invalid forge item id', reqId);
    return;
  }
  const count = payload.count === undefined ? 1 : payload.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0 || count > 999) {
    session.sendError('INVALID_INPUT', 'invalid forge craft count', reqId);
    return;
  }

  const save = player.ensureSaveData() as unknown as SaveData;
  const res = applyForgeCraft(save, payload.itemId, count);

  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  player.mutateSave(() => {});

  session.send(
    'forge.craft.ok',
    {
      itemId: res.data.itemId,
      count: res.data.count,
      spentMaterials: res.data.spentMaterials,
      forge: res.data.forge,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 3. 对目标卡片执行一次强化 */
export const handleForgeStrike: Handler<'forge.strike'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;

  if (!isString(payload.cardKey, 64) || !isSafeKey(payload.cardKey)) {
    session.sendError('INVALID_INPUT', 'invalid forge.strike cardKey', reqId);
    return;
  }

  const save = player.ensureSaveData() as unknown as SaveData;
  const res = applyForgeStrike(save, payload.cardKey, {
    lucky: Boolean(payload.lucky),
    steady: Boolean(payload.steady),
    protect: Boolean(payload.protect),
  });

  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  player.mutateSave(() => {});

  session.send(
    'forge.strike.ok',
    {
      cardKey: res.data.cardKey,
      outcome: res.data.outcome,
      prevLevel: res.data.prevLevel,
      newLevel: res.data.newLevel,
      spentMaterials: res.data.spentMaterials,
      wasFrenzy: res.data.wasFrenzy,
      triggeredFrenzy: res.data.triggeredFrenzy,
      protectedBreak: res.data.protectedBreak,
      steadiedDamage: res.data.steadiedDamage,
      forge: res.data.forge,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 4. 使用狂热火种注入 +4 格狂热进度 */
export const handleForgeSpark: Handler<'forge.spark'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;

  if (!isString(payload.cardKey, 64) || !isSafeKey(payload.cardKey)) {
    session.sendError('INVALID_INPUT', 'invalid forge.spark cardKey', reqId);
    return;
  }

  const save = player.ensureSaveData() as unknown as SaveData;
  const res = applyForgeSpark(save, payload.cardKey);

  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  player.mutateSave(() => {});

  session.send(
    'forge.spark.ok',
    {
      cardKey: res.data.cardKey,
      streak: res.data.streak,
      frenzyLeft: res.data.frenzyLeft,
      triggeredFrenzy: res.data.triggeredFrenzy,
      forge: res.data.forge,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};

/** 5. 使用传承铭石无损转移强化等级 */
export const handleForgeInherit: Handler<'forge.inherit'> = (_ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;

  if (
    !isString(payload.sourceKey, 64) ||
    !isSafeKey(payload.sourceKey) ||
    !isString(payload.targetKey, 64) ||
    !isSafeKey(payload.targetKey)
  ) {
    session.sendError('INVALID_INPUT', 'invalid forge.inherit keys', reqId);
    return;
  }

  const save = player.ensureSaveData() as unknown as SaveData;
  const res = applyForgeInherit(save, payload.sourceKey, payload.targetKey);

  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  player.mutateSave(() => {});

  session.send(
    'forge.inherit.ok',
    {
      sourceKey: res.data.sourceKey,
      targetKey: res.data.targetKey,
      transferredLevel: res.data.transferredLevel,
      forge: res.data.forge,
      rev: player.rev,
      updatedAt: player.updatedAt,
    },
    reqId,
  );
};
