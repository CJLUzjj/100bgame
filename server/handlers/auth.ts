import type { AuthResult } from '../account/accountService.js';
import { createLogger } from '../logger.js';
import { Player } from '../player/player.js';
import type { Handler, ServerContext } from '../router.js';
import type { Session } from '../session.js';

const log = createLogger('auth');

/** 滑动窗口登录失败限流：返回 true 表示当前会话已被限流 */
function isThrottled(ctx: ServerContext, session: Session): boolean {
  const cutoff = Date.now() - ctx.config.authFailureWindowMs;
  session.authFailures = session.authFailures.filter((t) => t > cutoff);
  return session.authFailures.length >= ctx.config.authMaxFailures;
}

/**
 * 认证公共流程：并发保护 → 限流 → 执行认证 → 创建/加载 Player → 绑定 Session → 回包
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
    const player = Player.fromAccount(result.account);
    const resumeToken = await ctx.accounts.issueToken(result.account.id);
    if (!session.isOpen) return;
    ctx.sessions.bindPlayer(session, player);
    session.resumeToken = resumeToken;
    log.info(`${action} ok: ${result.account.username} (${result.account.id}) on session ${session.id}`);
    session.send(
      'auth.ok',
      { sessionId: session.id, username: result.account.username, player: player.toDTO(), resumeToken },
      reqId,
    );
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

export const handleLogout: Handler<'auth.logout'> = async (ctx, session, _payload, reqId) => {
  const name = session.player?.name;
  const token = session.resumeToken;
  ctx.sessions.unbindPlayer(session);
  if (token) await ctx.accounts.revokeToken(token);
  log.info(`logout: ${name ?? '?'} on session ${session.id}`);
  session.send('auth.loggedOut', { sessionId: session.id }, reqId);
};
