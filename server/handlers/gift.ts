import type { LevelDTO } from '../protocol.js';
import type { Handler } from '../router.js';
import type { Session } from '../session.js';
import type { Player } from '../player/player.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function requirePlayer(session: Session, reqId: string | undefined): Player | null {
  if (!session.player) {
    session.sendError('UNAUTHORIZED', 'login required', reqId);
    return null;
  }
  return session.player;
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function isString(v: unknown, maxLen = 64): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

function isSafeKey(v: string): boolean {
  return !FORBIDDEN_KEYS.has(v);
}

function isValidLevel(v: unknown): v is LevelDTO {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    isNonNegInt(o.lv) &&
    o.lv >= 1 &&
    isNonNegInt(o.charge) &&
    Array.isArray(o.tints) &&
    o.tints.length <= 200 &&
    o.tints.every((t) => isNonNegInt(t) && t <= 10)
  );
}

/** 1. 赠送卡片：扣卡并写入暂存表（有效期 1 小时，不可撤回，超时自动退回） */
export const handleGiftSend: Handler<'gift.send'> = async (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.key, 64) || !isSafeKey(payload.key)) {
    session.sendError('INVALID_INPUT', 'invalid gift.send payload', reqId);
    return;
  }
  const res = await ctx.gifts.sendGift(player, payload.key);
  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  session.send(
    'gift.send.ok',
    {
      transfer: res.transfer,
      rev: res.rev,
      updatedAt: res.updatedAt,
    },
    reqId,
  );
};

/** 2. 按赠送码查询卡片信息（领取前预览） */
export const handleGiftLookup: Handler<'gift.lookup'> = async (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.code, 64)) {
    session.sendError('INVALID_INPUT', 'invalid gift.lookup payload', reqId);
    return;
  }
  const res = await ctx.gifts.lookupGift(player, payload.code);
  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  session.send(
    'gift.lookup.ok',
    {
      transfer: res.transfer,
      alreadyOwned: res.alreadyOwned,
    },
    reqId,
  );
};

/** 3. 按赠送码原子领取卡片（无每日领取上限） */
export const handleGiftClaim: Handler<'gift.claim'> = async (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (
    !isString(payload.code, 64) ||
    (payload.level !== undefined && !isValidLevel(payload.level)) ||
    (payload.chests !== undefined && !isNonNegInt(payload.chests))
  ) {
    session.sendError('INVALID_INPUT', 'invalid gift.claim payload', reqId);
    return;
  }
  const res = await ctx.gifts.claimGift(player, payload.code, {
    ...(payload.level !== undefined ? { level: payload.level } : {}),
    ...(payload.chests !== undefined ? { chests: payload.chests } : {}),
  });
  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  session.send(
    'gift.claim.ok',
    {
      transfer: res.transfer,
      rev: res.rev,
      updatedAt: res.updatedAt,
    },
    reqId,
  );
};

/** 4. 查询我送出的暂存礼物与近期记录 */
export const handleGiftList: Handler<'gift.list'> = async (ctx, session, _payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  const list = await ctx.gifts.listMySentGifts(player.uid);
  session.send('gift.list.ok', list, reqId);
};
