import type { AuthResult } from '../account/accountService.js';
import { createLogger } from '../logger.js';
import type { Handler, ServerContext } from '../router.js';
import type { Session } from '../session.js';
import { isValidSaveObject } from './player.js';
import { notifyFriendsPresence } from './social.js';

const log = createLogger('auth');

/** 滑动窗口登录失败限流：返回 true 表示当前会话已被限流 */
function isThrottled(ctx: ServerContext, session: Session): boolean {
  const cutoff = Date.now() - ctx.config.authFailureWindowMs;
  session.authFailures = session.authFailures.filter((t) => t > cutoff);
  return session.authFailures.length >= ctx.config.authMaxFailures;
}

/**
 * 认证公共流程：
 * 并发保护 → 限流 → 校验/注册账号（生成 uid） → 顶号存档 → 按 uid 从 MongoDB 读档 → 绑定会话 → 回包
 */
async function runAuth(
  ctx: ServerContext,
  session: Session,
  reqId: string | undefined,
  action: 'register' | 'login' | 'resume',
  exec: () => Promise<AuthResult>,
): Promise<void> {
  if (session.authInFlight) {
    session.sendError('INVALID_INPUT', 'another auth request is in progress', reqId);
    return;
  }
  if (isThrottled(ctx, session)) {
    session.sendError('RATE_LIMITED', 'too many failed attempts, try again later', reqId);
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

    // 若当前会话原本已登录其他账号，先解绑并下线存档
    const prevSelf = ctx.sessions.unbindPlayer(session);
    if (prevSelf) {
      await ctx.players.saveOnOffline(prevSelf);
      if (prevSelf.uid !== account.uid) void notifyFriendsPresence(ctx, prevSelf.uid, false);
    }

    // 若同 uid 已在其他会话在线，先顶下线并完成下线存档，确保下面读到最新存档
    const kicked = ctx.sessions.kickByUid(account.uid, 'logged in from another connection', session);
    if (kicked) await ctx.players.saveOnOffline(kicked);

    // 登录时读档（注册则初始化空存档）
    const player =
      action === 'register'
        ? await ctx.players.createForAccount(account)
        : await ctx.players.loadForAccount(account);

    const resumeToken = await ctx.accounts.issueToken(account.uid);
    if (!session.isOpen) {
      await ctx.players.saveOnOffline(player);
      return;
    }

    ctx.sessions.bindPlayer(session, player);
    ctx.players.bindOnline(player);
    session.resumeToken = resumeToken;

    log.info(`${action} ok: ${account.username} (uid=${account.uid}) on session ${session.id}`);
    session.send(
      'auth.ok',
      {
        sessionId: session.id,
        uid: account.uid,
        username: account.username,
        player: player.toDTO(),
        resumeToken,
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
  runAuth(ctx, session, reqId, 'resume', () => ctx.accounts.resume(payload.token));

export const handleLogout: Handler<'auth.logout'> = async (ctx, session, payload, reqId) => {
  if (session.player && isValidSaveObject(payload.saveData)) {
    session.player.updateSave(payload.saveData);
  }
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
