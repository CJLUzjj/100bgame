import { createLogger } from '../logger.js';
import type { Handler, ServerContext } from '../router.js';
import { MAX_FRIENDS } from '../social/socialStore.js';

const log = createLogger('social');

function isValidUid(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

/** 玩家上线/下线时向其在线好友推送实时状态变更 */
export async function notifyFriendsPresence(
  ctx: ServerContext,
  uid: number,
  online: boolean,
): Promise<void> {
  try {
    const friendUids = await ctx.social.getFriendUids(uid);
    for (const fid of friendUids) {
      ctx.sessions.sendToUid(fid, 'social.event', { kind: 'presence', uid, online });
    }
  } catch (err) {
    log.warn(`failed to broadcast presence for uid=${uid}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** 拉取我的名片、好友列表、推荐好友以及最近全服欧皇播报 */
export const handleSocialList: Handler<'social.list'> = async (ctx, session, _payload, reqId) => {
  const player = session.player!;
  const me = ctx.social.summaryFromOnline(player);
  const [friendUids, requests] = await Promise.all([
    ctx.social.getFriendUids(player.uid),
    ctx.social.getRequests(player.uid),
  ]);
  const [friendMap, recommendations] = await Promise.all([
    ctx.social.getPlayerSummaries(friendUids),
    ctx.social.getRecommendedPlayers(player.uid, friendUids, 10),
  ]);
  const friends = [...friendMap.values()].sort(
    (a, b) => Number(b.online) - Number(a.online) || b.lv - a.lv || a.uid - b.uid,
  );
  session.send(
    'social.list.ok',
    {
      me,
      friends,
      incoming: requests.incoming,
      outgoing: requests.outgoing,
      recentBroadcasts: ctx.social.getRecentBroadcasts(),
      recommendations,
    },
    reqId,
  );
};

/** 换一批推荐好友（最多 10 名随机在线玩家，不足从玩家表补齐） */
export const handleSocialRecommend: Handler<'social.recommend'> = async (
  ctx,
  session,
  _payload,
  reqId,
) => {
  const player = session.player!;
  const friendUids = await ctx.social.getFriendUids(player.uid);
  const recommendations = await ctx.social.getRecommendedPlayers(player.uid, friendUids, 10);
  session.send('social.recommend.ok', { recommendations }, reqId);
};

/** 按 UID 搜索玩家名片与当前好友关系 */
export const handleSocialSearch: Handler<'social.search'> = async (ctx, session, payload, reqId) => {
  const player = session.player!;
  if (!isValidUid(payload.uid)) {
    session.sendError('INVALID_INPUT', 'invalid uid', reqId);
    return;
  }
  const target = await ctx.social.getPlayerSummary(payload.uid);
  if (!target) {
    session.send('social.search.ok', { player: null, relation: 'none' }, reqId);
    return;
  }
  const relation = await ctx.social.getRelation(player.uid, target.uid);
  session.send('social.search.ok', { player: target, relation }, reqId);
};

/** 按 UID 添加好友（无需审批，添加后直接双向成为好友） */
export const handleSocialRequestSend: Handler<'social.request.send'> = async (
  ctx,
  session,
  payload,
  reqId,
) => {
  const player = session.player!;
  const toUid = payload.toUid;
  if (!isValidUid(toUid) || toUid === player.uid) {
    session.sendError('INVALID_INPUT', 'invalid target uid', reqId);
    return;
  }

  const target = await ctx.social.getPlayerSummary(toUid);
  if (!target) {
    session.sendError('NOT_FOUND', 'player not found', reqId);
    return;
  }

  if (await ctx.social.areFriends(player.uid, toUid)) {
    session.send('social.ok', { action: 'friend_added', uid: toUid, player: target }, reqId);
    return;
  }

  const [myFriends, targetFriends] = await Promise.all([
    ctx.social.getFriendUids(player.uid),
    ctx.social.getFriendUids(toUid),
  ]);
  if (myFriends.length >= MAX_FRIENDS) {
    session.sendError('INVALID_INPUT', 'friend list limit reached', reqId);
    return;
  }
  if (targetFriends.length >= MAX_FRIENDS) {
    session.sendError('INVALID_INPUT', 'target friend list limit reached', reqId);
    return;
  }

  await ctx.social.addFriendship(player.uid, toUid);
  const meSummary = ctx.social.summaryFromOnline(player);
  ctx.sessions.sendToUid(toUid, 'social.event', { kind: 'friend_added', friend: meSummary });
  session.send('social.ok', { action: 'friend_added', uid: toUid, player: target }, reqId);
  log.info(`uid=${player.uid} added friend uid=${toUid}`);
};

/** 同意或拒绝收到的好友申请 */
export const handleSocialRequestRespond: Handler<'social.request.respond'> = async (
  ctx,
  session,
  payload,
  reqId,
) => {
  const player = session.player!;
  const { fromUid, accept } = payload;
  if (!isValidUid(fromUid) || typeof accept !== 'boolean' || fromUid === player.uid) {
    session.sendError('INVALID_INPUT', 'invalid friend request response', reqId);
    return;
  }

  const removed = await ctx.social.deleteRequest(fromUid, player.uid);
  if (!removed) {
    session.sendError('NOT_FOUND', 'friend request not found', reqId);
    return;
  }

  if (!accept) {
    session.send('social.ok', { action: 'request_declined', uid: fromUid }, reqId);
    return;
  }

  const myFriends = await ctx.social.getFriendUids(player.uid);
  if (myFriends.length >= MAX_FRIENDS) {
    session.sendError('INVALID_INPUT', 'friend list limit reached', reqId);
    return;
  }

  await ctx.social.addFriendship(player.uid, fromUid);
  const [friendSummary, meSummary] = await Promise.all([
    ctx.social.getPlayerSummary(fromUid),
    Promise.resolve(ctx.social.summaryFromOnline(player)),
  ]);
  ctx.sessions.sendToUid(fromUid, 'social.event', { kind: 'friend_added', friend: meSummary });
  session.send(
    'social.ok',
    { action: 'friend_added', uid: fromUid, ...(friendSummary ? { player: friendSummary } : {}) },
    reqId,
  );
  log.info(`uid=${player.uid} accepted friend request from uid=${fromUid}`);
};

/** 删除好友 */
export const handleSocialFriendRemove: Handler<'social.friend.remove'> = async (
  ctx,
  session,
  payload,
  reqId,
) => {
  const player = session.player!;
  const { friendUid } = payload;
  if (!isValidUid(friendUid) || friendUid === player.uid) {
    session.sendError('INVALID_INPUT', 'invalid friendUid', reqId);
    return;
  }
  await ctx.social.removeFriendship(player.uid, friendUid);
  ctx.sessions.sendToUid(friendUid, 'social.event', { kind: 'friend_removed', friendUid: player.uid });
  session.send('social.ok', { action: 'friend_removed', uid: friendUid }, reqId);
  log.info(`uid=${player.uid} removed friend uid=${friendUid}`);
};

/** 纯只读查询好友（或自己的）收藏展柜与最近收录（不写库） */
export const handleSocialShowcase: Handler<'social.showcase'> = async (
  ctx,
  session,
  payload,
  reqId,
) => {
  if (!isValidUid(payload.uid)) {
    session.sendError('INVALID_INPUT', 'invalid uid', reqId);
    return;
  }
  const showcase = await ctx.social.getPlayerShowcase(payload.uid);
  if (!showcase) {
    session.sendError('NOT_FOUND', 'player not found', reqId);
    return;
  }
  session.send('social.showcase.ok', showcase, reqId);
};
