import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import type { Player } from './player/player.js';
import type { ErrorCode, ServerEnvelope, ServerMessageType, ServerPayloadMap } from './protocol.js';
import { createLogger } from './logger.js';

const log = createLogger('session');

export type SessionState = 'connected' | 'authenticated' | 'closed';

/** WebSocket 自定义关闭码 */
export const CloseCode = {
  /** 同账号在别处登录，被顶下线 */
  KICKED: 4001,
  /** 未登录超时 */
  AUTH_TIMEOUT: 4002,
  /** 服务器关闭 */
  SHUTDOWN: 4003,
} as const;

/**
 * 一个 WebSocket 连接对应一个 Session。
 * 连接建立即创建（state = connected），登录/注册成功后绑定 Player（state = authenticated）。
 */
export class Session {
  readonly id = randomUUID();
  readonly createdAt = Date.now();
  state: SessionState = 'connected';
  player: Player | null = null;
  /** 协议层心跳：上一轮 ping 后是否收到 pong */
  alive = true;
  /** 登录失败时间戳（滑动窗口限流） */
  authFailures: number[] = [];
  /** 正在处理的认证请求，避免同一会话并发登录 */
  authInFlight = false;
  /** 本会话签发的免密凭证（登出时吊销） */
  resumeToken: string | null = null;

  constructor(
    readonly socket: WebSocket,
    readonly remoteAddress: string,
  ) {}

  get accountId(): string | null {
    return this.player?.accountId ?? null;
  }

  get isOpen(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }

  send<K extends ServerMessageType>(type: K, payload: ServerPayloadMap[K], reqId?: string): void {
    if (!this.isOpen) return;
    const msg = { type, payload, ...(reqId !== undefined ? { reqId } : {}) } as ServerEnvelope<K>;
    this.socket.send(JSON.stringify(msg));
  }

  sendError(code: ErrorCode, message: string, reqId?: string): void {
    this.send('error', { code, message }, reqId);
  }

  close(code: number, reason: string): void {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
      this.socket.close(code, reason);
    }
  }
}

/**
 * 会话管理器：维护所有在线 Session，以及 accountId -> Session 的唯一绑定（同账号单点登录）。
 */
export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly byAccount = new Map<string, Session>();

  create(socket: WebSocket, remoteAddress: string): Session {
    const session = new Session(socket, remoteAddress);
    this.sessions.set(session.id, session);
    log.info(`session ${session.id} opened from ${remoteAddress} (online=${this.sessions.size})`);
    return session;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  getByAccount(accountId: string): Session | undefined {
    return this.byAccount.get(accountId);
  }

  all(): IterableIterator<Session> {
    return this.sessions.values();
  }

  get size(): number {
    return this.sessions.size;
  }

  get authenticatedCount(): number {
    return this.byAccount.size;
  }

  /**
   * 将 Player 绑定到 Session。若该账号已在其他 Session 在线，则先将旧会话顶下线。
   */
  bindPlayer(session: Session, player: Player): void {
    if (session.player) this.unbindPlayer(session);
    const previous = this.byAccount.get(player.accountId);
    if (previous && previous !== session) {
      log.info(`account ${player.accountId} logged in elsewhere, kicking session ${previous.id}`);
      previous.send('session.kicked', { reason: 'logged in from another connection' });
      this.unbindPlayer(previous);
      previous.close(CloseCode.KICKED, 'kicked');
    }
    session.player = player;
    session.state = 'authenticated';
    this.byAccount.set(player.accountId, session);
  }

  /** 解除 Session 与 Player 的绑定（登出或断线） */
  unbindPlayer(session: Session): void {
    const accountId = session.accountId;
    if (accountId && this.byAccount.get(accountId) === session) {
      this.byAccount.delete(accountId);
    }
    session.player = null;
    session.resumeToken = null;
    if (session.state === 'authenticated') session.state = 'connected';
  }

  remove(session: Session): void {
    this.unbindPlayer(session);
    session.state = 'closed';
    this.sessions.delete(session.id);
    log.info(`session ${session.id} closed (online=${this.sessions.size})`);
  }
}
