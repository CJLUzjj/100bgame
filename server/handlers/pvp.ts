import {
  ARENA_BUDGET,
  calcRatingDelta,
  simulateBattle,
  type BattleTacticId,
} from '../../shared/rules/battle.js';
import { computeLineupTotalCost } from '../game/authority.js';
import type { PvpSlotCardDTO } from '../protocol.js';
import type { Handler } from '../router.js';

function sanitizeLineup(raw: unknown): PvpSlotCardDTO[] | null {
  if (!Array.isArray(raw) || raw.length > 5) return null;
  const usedSlots = new Set<number>();
  const out: PvpSlotCardDTO[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const c = item as Record<string, unknown>;
    if (typeof c.key !== 'string' || !/^\d{1,12}:\d{1,4}$/.test(c.key)) return null;
    if (typeof c.slot !== 'number' || !Number.isInteger(c.slot) || c.slot < 0 || c.slot > 4) return null;
    if (usedSlots.has(c.slot)) return null;
    usedSlots.add(c.slot);
    out.push({
      key: c.key,
      slot: c.slot,
      ...(typeof c.wishId === 'number' && Number.isInteger(c.wishId) && c.wishId > 0 ? { wishId: c.wishId } : {}),
      ...(typeof c.nameOverride === 'string' && c.nameOverride.trim()
        ? { nameOverride: c.nameOverride.slice(0, 20) }
        : {}),
    });
  }
  return out.sort((a, b) => a.slot - b.slot);
}

/** 拉取我的竞技场档案、排行榜 Top 20 与近期攻防战报 */
export const handlePvpState: Handler<'pvp.state'> = async (ctx, session, _payload, reqId) => {
  const player = session.player!;
  const profile = await ctx.pvp.ensureProfile(player);
  const [leaderboard, history] = await Promise.all([
    ctx.pvp.getLeaderboard(20),
    ctx.pvp.getHistory(player.uid, 20),
  ]);
  session.send('pvp.state.ok', { profile, leaderboard, history }, reqId);
};

/** 发布或更新异步防守阵容（服务端校验持卡并权威重算 totalCost） */
export const handlePvpDefenseSave: Handler<'pvp.defense.save'> = async (ctx, session, payload, reqId) => {
  const player = session.player!;
  const defenseLineup = sanitizeLineup(payload.defenseLineup);
  if (!defenseLineup || defenseLineup.length === 0) {
    session.sendError('INVALID_INPUT', 'invalid defenseLineup', reqId);
    return;
  }
  const save = player.ensureSaveData();
  const owned = new Set(Array.isArray(save.keys) ? (save.keys as string[]) : []);
  for (const slot of defenseLineup) {
    if (!owned.has(slot.key)) {
      session.sendError('INVALID_INPUT', `card not owned: ${slot.key}`, reqId);
      return;
    }
  }
  const totalCost = computeLineupTotalCost(defenseLineup);
  player.mutateSave((s) => {
    const pvpObj =
      s.pvp && typeof s.pvp === 'object' && !Array.isArray(s.pvp)
        ? (s.pvp as Record<string, unknown>)
        : {};
    pvpObj.defenseLineup = defenseLineup;
    s.pvp = pvpObj;
  });
  const profile = await ctx.pvp.saveDefense(player, defenseLineup, totalCost);
  session.send('pvp.defense.ok', { profile }, reqId);
};

/** 匹配同分段异步对手（最多返回 3 名真人，不足由客户端用旅人 AI 补齐） */
export const handlePvpMatch: Handler<'pvp.match'> = async (ctx, session, payload, reqId) => {
  const player = session.player!;
  const profile = await ctx.pvp.ensureProfile(player);
  const excludeUids = Array.isArray(payload.excludeUids)
    ? payload.excludeUids.filter((u): u is number => typeof u === 'number' && Number.isSafeInteger(u) && u > 0).slice(0, 30)
    : [];
  const opponents = await ctx.pvp.matchOpponents(player.uid, profile.rating, excludeUids, 3);
  session.send('pvp.match.ok', { opponents }, reqId);
};

/** 拉取指定玩家（好友/榜单）的异步防守快照 */
export const handlePvpOpponent: Handler<'pvp.opponent'> = async (ctx, session, payload, reqId) => {
  const uid = payload.uid;
  if (typeof uid !== 'number' || !Number.isSafeInteger(uid) || uid <= 0) {
    session.sendError('INVALID_INPUT', 'invalid uid', reqId);
    return;
  }
  const opponent = await ctx.pvp.getOpponentByUid(uid);
  session.send('pvp.opponent.ok', { opponent }, reqId);
};

/** 服务端按种子重放校验异步 PvP 对战结果 */
export const handlePvpReport: Handler<'pvp.report'> = async (ctx, session, payload, reqId) => {
  const player = session.player!;
  const myLineup = sanitizeLineup(payload.myLineup);
  const opponentLineup = sanitizeLineup(payload.opponentLineup);
  if (!myLineup || !myLineup.length || !opponentLineup || !opponentLineup.length) {
    session.sendError('INVALID_INPUT', 'invalid lineups', reqId);
    return;
  }
  const owned = new Set(Array.isArray(player.saveData?.keys) ? (player.saveData.keys as string[]) : []);
  if (myLineup.some((c) => !owned.has(c.key))) {
    session.sendError('INVALID_INPUT', 'unowned card in lineup', reqId);
    return;
  }
  if (computeLineupTotalCost(myLineup) > ARENA_BUDGET) {
    session.sendError('INVALID_INPUT', 'lineup exceeds budget', reqId);
    return;
  }
  const opponentUid =
    typeof payload.opponentUid === 'number' && Number.isSafeInteger(payload.opponentUid) && payload.opponentUid >= 0
      ? payload.opponentUid
      : 0;
  const opponentName =
    typeof payload.opponentName === 'string' && payload.opponentName.trim()
      ? payload.opponentName.slice(0, 32)
      : '旅人';
  const opponentRating =
    typeof payload.opponentRating === 'number' && Number.isSafeInteger(payload.opponentRating)
      ? payload.opponentRating
      : 1000;
  const seed =
    typeof payload.seed === 'number' && Number.isSafeInteger(payload.seed) ? payload.seed : 1;

  const tacticId =
    typeof payload.tacticId === 'string' && /^[a-z0-9_-]{1,32}$/i.test(payload.tacticId)
      ? payload.tacticId
      : undefined;
  const weekRuleId =
    typeof payload.weekRuleId === 'string' && /^[a-z0-9_-]{1,32}$/i.test(payload.weekRuleId)
      ? payload.weekRuleId
      : undefined;

  const isFriendMatch = payload.isFriendMatch === true;
  const report = simulateBattle(myLineup, opponentLineup, seed, undefined, undefined, {
    ...(tacticId ? { tacticId: tacticId as BattleTacticId } : {}),
    ...(weekRuleId ? { weekRuleId } : {}),
  });
  const result: 'win' | 'loss' | 'draw' =
    report.winner === 'A' ? 'win' : report.winner === 'B' ? 'loss' : 'draw';
  const mySavePvp = player.saveData?.pvp as { rating?: unknown } | undefined;
  const myRating =
    typeof mySavePvp?.rating === 'number' && Number.isSafeInteger(mySavePvp.rating)
      ? mySavePvp.rating
      : 1000;
  const attackerDelta = isFriendMatch ? 0 : calcRatingDelta(myRating, opponentRating, result);

  const res = await ctx.pvp.recordBattleReport(player, {
    opponentUid,
    opponentName,
    opponentRating,
    seed,
    myLineup,
    opponentLineup,
    result,
    attackerDelta,
    rounds: report.rounds,
    isFriendMatch,
    ...(tacticId ? { tacticId } : {}),
    ...(weekRuleId ? { weekRuleId } : {}),
  });

  session.send('pvp.report.ok', res, reqId);
};

export const handleTowerLeaderboard: Handler<'tower.leaderboard'> = async (ctx, session, _payload, reqId) => {
  const player = session.player!;
  const res = await ctx.pvp.getTowerLeaderboard(player, 20);
  session.send('tower.leaderboard.ok', res, reqId);
};
