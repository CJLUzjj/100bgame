import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { createLogger } from './logger.js';
import type { Player } from './player/player.js';
import type { ErrorCode, ServerEnvelope, ServerMessageType, ServerPayloadMap } from './protocol.js';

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
 * 连接建立即创建（state = connected），登录/注册成功后按 uid 绑定 Player（state = authenticated）。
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

  get uid(): number | null {
    return this.player?.uid ?? null;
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
 * 会话管理器：维护所有在线 Session，以及通过 `uid` 索引已登录会话（`uid -> Session` 单点登录绑定）。
 */
export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly byUid = new Map<number, Session>();

  create(socket: WebSocket, remoteAddress: string): Session {
    const session = new Session(socket, remoteAddress);
    this.sessions.set(session.id, session);
    log.info(`session ${session.id} opened from ${remoteAddress} (online=${this.sessions.size})`);
    return session;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  /** 通过玩家 uid 查找其在线会话 */
  getByUid(uid: number): Session | undefined {
    return this.byUid.get(uid);
  }

  /** 向指定在线玩家推送消息（离线时静默忽略） */
  sendToUid<K extends ServerMessageType>(uid: number, type: K, payload: ServerPayloadMap[K]): boolean {
    const target = this.byUid.get(uid);
    if (!target || !target.isOpen) return false;
    target.send(type, payload);
    return true;
  }

  /** 向所有已登录在线会话广播消息 */
  broadcastAuthenticated<K extends ServerMessageType>(
    type: K,
    payload: ServerPayloadMap[K],
    exclude?: Session,
  ): void {
    for (const session of this.byUid.values()) {
      if (session === exclude || !session.isOpen) continue;
      session.send(type, payload);
    }
  }

  all(): IterableIterator<Session> {
    return this.sessions.values();
  }

  get size(): number {
    return this.sessions.size;
  }

  get authenticatedCount(): number {
    return this.byUid.size;
  }

  /**
   * 若指定 uid 已在其他会话登录，则将其顶下线并返回被解绑的旧 Player（以便先执行下线存档）
   */
  kickByUid(uid: number, reason: string, exclude?: Session): Player | null {
    const previous = this.byUid.get(uid);
    if (!previous || previous === exclude) return null;
    log.info(`uid ${uid} logged in elsewhere, kicking session ${previous.id}`);
    previous.send('session.kicked', { reason });
    const detached = this.unbindPlayer(previous);
    previous.close(CloseCode.KICKED, 'kicked');
    return detached;
  }

  /** 将 Player 绑定到 Session，并按 uid 建立索引 */
  bindPlayer(session: Session, player: Player): void {
    if (session.player) this.unbindPlayer(session);
    session.player = player;
    session.state = 'authenticated';
    this.byUid.set(player.uid, session);
  }

  /** 解除 Session 与 Player 的绑定，返回被解绑的 Player（供调用方执行下线存档） */
  unbindPlayer(session: Session): Player | null {
    const prevPlayer = session.player;
    if (prevPlayer && this.byUid.get(prevPlayer.uid) === session) {
      this.byUid.delete(prevPlayer.uid);
    }
    session.player = null;
    session.resumeToken = null;
    if (session.state === 'authenticated') session.state = 'connected';
    return prevPlayer;
  }

  /** 移除断开的会话并返回其绑定的 Player（若有） */
  remove(session: Session): Player | null {
    const prevPlayer = this.unbindPlayer(session);
    session.state = 'closed';
    this.sessions.delete(session.id);
    log.info(`session ${session.id} closed (online=${this.sessions.size})`);
    return prevPlayer;
  }
}
