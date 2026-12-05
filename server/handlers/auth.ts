import type { AuthResult } from '../account/accountService.js';
import { getGmStore } from '../gm/gmServer.js';
import { createLogger } from '../logger.js';
import type { Handler, ServerContext } from '../router.js';
import type { Session } from '../session.js';
import { notifyFriendsPresence } from './social.js';

const log = createLogger('auth');

/** 滑动窗口登录失败限流：返回 true 表示当前会话已被限流 */
function isThrottled(ctx: ServerContext, session: Session): boolean {
  const cutoff = Date.now() - ctx.config.authFailureWindowMs;
  session.authFailures = session.authFailures.filter((t) => t > cutoff);
  return session.authFailures.length >= ctx.config.authMaxFailures;
}

/** 判断新登录指定 uid 是否会突破在线人数上限（同 uid 顶号或本会话切换账号不新增占用名额） */
function isServerFullFor(ctx: ServerContext, session: Session, targetUid?: number): boolean {
  const limit = ctx.config.maxOnlinePlayers;
  if (session.player) return false;
  if (targetUid !== undefined && ctx.sessions.getByUid(targetUid)) return false;
  return ctx.sessions.authenticatedCount >= limit;
}

function peekResumeUid(token: unknown): number | undefined {
  if (typeof token !== 'string') return undefined;
  const dot = token.indexOf('.');
  if (dot <= 0) return undefined;
  const uid = Number.parseInt(token.slice(0, dot), 10);
  return Number.isSafeInteger(uid) && uid > 0 ? uid : undefined;
}

/**
 * 认证公共流程：
 * 并发保护 → 限流 → 在线人数上限校验 → 校验/注册账号（生成 uid） → 顶号存档 → 按 uid 从 MongoDB 读档 → 原子人数复检 → 绑定会话 → 回包
 */
async function runAuth(
  ctx: ServerContext,
  session: Session,
  reqId: string | undefined,
  action: 'register' | 'login' | 'resume',
  exec: () => Promise<AuthResult>,
  preCheckUid?: number,
): Promise<void> {
  if (session.authInFlight) {
    session.sendError('INVALID_INPUT', 'another auth request is in progress', reqId);
    return;
  }
  if (isThrottled(ctx, session)) {
    session.sendError('RATE_LIMITED', 'too many failed attempts, try again later', reqId);
    return;
  }
  // 注册与免密恢复在消耗凭证/写库前先校验在线人数上限（登录需在校验账号后确认是否同 uid 顶号）
  if ((action === 'register' || action === 'resume') && isServerFullFor(ctx, session, preCheckUid)) {
    log.warn(
      `${action} rejected: server full (${ctx.sessions.authenticatedCount}/${ctx.config.maxOnlinePlayers}) on session ${session.id}`,
    );
    session.sendError(
      'SERVER_FULL',
      `server is full (${ctx.config.maxOnlinePlayers} players online)`,
      reqId,
    );
    return;
  }
  session.authInFlight = true;
  try {
    const result = await exec();
    if (!session.isOpen) return;
    if (!result.ok) {
      if (result.code !== 'INVALID_INPUT') session.authFailures.push(Date.now());
      session.sendError(result.code, result.message, reqId);
      return;
    }

    const { account } = result;

    // 校验通过后再次确认在线人数上限（同 uid 顶号放行，新占名额若满员则拒绝）
    if (isServerFullFor(ctx, session, account.uid)) {
      log.warn(
        `${action} rejected for uid=${account.uid}: server full (${ctx.sessions.authenticatedCount}/${ctx.config.maxOnlinePlayers})`,
      );
      session.sendError(
        'SERVER_FULL',
        `server is full (${ctx.config.maxOnlinePlayers} players online)`,
        reqId,
      );
      return;
    }

    // 若当前会话原本已登录其他账号，先解绑并下线存档
    const prevSelf = ctx.sessions.unbindPlayer(session);
    if (prevSelf) {
      await ctx.players.saveOnOffline(prevSelf);
      if (prevSelf.uid !== account.uid) void notifyFriendsPresence(ctx, prevSelf.uid, false);
    }

    // 若同 uid 已在其他会话在线，先顶下线并完成下线存档，确保下面读到最新存档
    const kicked = ctx.sessions.kickByUid(account.uid, 'logged in from another connection', session);
    if (kicked) await ctx.players.saveOnOffline(kicked);

    // 登录读档前先结算该玩家超时未领的暂存礼物，确保自动退回的卡片立即可见
    if (action !== 'register' && ctx.gifts) {
      await ctx.gifts.processExpiredForSender(account.uid).catch((err: unknown) => {
        log.warn(`failed to settle expired gifts for uid=${account.uid}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    // 登录时读档（注册则初始化空存档）
    const player =
      action === 'register'
        ? await ctx.players.createForAccount(account)
        : await ctx.players.loadForAccount(account);

    // 最终同步原子复检：防止多个并发登录在读档期间同时越过上限
    if (isServerFullFor(ctx, session, account.uid)) {
      log.warn(
        `${action} rejected on final check for uid=${account.uid}: server full (${ctx.sessions.authenticatedCount}/${ctx.config.maxOnlinePlayers})`,
      );
      session.sendError(
        'SERVER_FULL',
        `server is full (${ctx.config.maxOnlinePlayers} players online)`,
        reqId,
      );
      return;
    }

    const resumeToken = await ctx.accounts.issueToken(account.uid);
    if (!session.isOpen) {
      await ctx.players.saveOnOffline(player);
      return;
    }
    if (isServerFullFor(ctx, session, account.uid)) {
      await ctx.accounts.revokeToken(resumeToken).catch(() => undefined);
      session.sendError(
        'SERVER_FULL',
        `server is full (${ctx.config.maxOnlinePlayers} players online)`,
        reqId,
      );
      return;
    }

    ctx.sessions.bindPlayer(session, player);
    ctx.players.bindOnline(player);
    session.resumeToken = resumeToken;

    const gm = ctx.gm ?? getGmStore();
    const announcement = gm
      ? await gm.getActiveAnnouncement().catch(() => null)
      : null;

    log.info(
      `${action} ok: ${account.username} (uid=${account.uid}) on session ${session.id} (online=${ctx.sessions.authenticatedCount}/${ctx.config.maxOnlinePlayers})`,
    );
    session.send(
      'auth.ok',
      {
        sessionId: session.id,
        uid: account.uid,
        username: account.username,
        player: player.toDTO(),
        resumeToken,
        ...(announcement ? { announcement } : {}),
      },
      reqId,
    );
    void notifyFriendsPresence(ctx, account.uid, true);
  } finally {
    session.authInFlight = false;
  }
}

export const handleRegister: Handler<'auth.register'> = (ctx, session, payload, reqId) =>
  runAuth(ctx, session, reqId, 'register', () =>
    ctx.accounts.register(payload.username, payload.password, payload.playerName),
  );

export const handleLogin: Handler<'auth.login'> = (ctx, session, payload, reqId) =>
  runAuth(ctx, session, reqId, 'login', () => ctx.accounts.login(payload.username, payload.password));

export const handleResume: Handler<'auth.resume'> = (ctx, session, payload, reqId) =>
  runAuth(
    ctx,
    session,
    reqId,
    'resume',
    () => ctx.accounts.resume(payload.token),
    peekResumeUid(payload.token),
  );

export const handleLogout: Handler<'auth.logout'> = async (ctx, session, _payload, reqId) => {
  const token = session.resumeToken;
  const detached = ctx.sessions.unbindPlayer(session);
  if (detached) {
    await ctx.players.saveOnOffline(detached);
    void notifyFriendsPresence(ctx, detached.uid, false);
  }
  if (token) await ctx.accounts.revokeToken(token);
  log.info(`logout: uid=${detached?.uid ?? '?'} (${detached?.name ?? '?'}) on session ${session.id}`);
  session.send('auth.loggedOut', { sessionId: session.id }, reqId);
};
