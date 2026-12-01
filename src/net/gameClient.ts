/**
 * 浏览器端 WebSocket 客户端连接器（迁移阶段一：会话 + 登录/注册）。
 *
 * 用法：
 * ```ts
 * const client = new GameClient();
 * await client.connect();
 * const { player } = await client.login('alice', 'secret123');
 * ```
 * 当前尚未接入 UI（游戏仍以 localStorage 单机模式运行），后续阶段将在 `src/ui/app.ts` 中接入。
 */
import type {
  AuthSuccessPayload,
  ClientMessageType,
  ClientPayloadMap,
  ErrorCode,
  PlayerDTO,
  ServerEnvelope,
  ServerMessageType,
  ServerPayloadMap,
} from '../../server/protocol.ts';

export class GameClientError extends Error {
  constructor(
    readonly code: ErrorCode | 'DISCONNECTED' | 'TIMEOUT',
    message: string,
  ) {
    super(message);
    this.name = 'GameClientError';
  }
}

type Listener<K extends ServerMessageType> = (payload: ServerPayloadMap[K]) => void;

interface Pending {
  resolve: (msg: ServerEnvelope) => void;
  reject: (err: GameClientError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'closed';

/** 默认 WebSocket 地址：同源 `/ws`（开发环境由 Vite 代理到本地服务器） */
export function defaultServerUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

export class GameClient {
  state: ConnectionState = 'idle';
  sessionId: string | null = null;
  username: string | null = null;
  player: PlayerDTO | null = null;

  private ws: WebSocket | null = null;
  private seq = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Map<ServerMessageType, Set<Listener<never>>>();
  private readonly closeListeners = new Set<(code: number) => void>();

  constructor(
    private readonly url: string = defaultServerUrl(),
    private readonly requestTimeoutMs = 10_000,
  ) {}

  /** 建立连接，在收到服务端 `session.welcome` 后 resolve */
  connect(): Promise<string> {
    if (this.ws && this.state !== 'closed') return Promise.reject(new Error('already connected'));
    this.state = 'connecting';
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let welcomed = false;

      ws.onmessage = (ev) => {
        let msg: ServerEnvelope;
        try {
          msg = JSON.parse(String(ev.data)) as ServerEnvelope;
        } catch {
          return;
        }
        if (msg.type === 'session.welcome' && !welcomed) {
          welcomed = true;
          this.state = 'open';
          this.sessionId = msg.payload.sessionId;
          resolve(msg.payload.sessionId);
        }
        this.handleMessage(msg);
      };

      ws.onclose = (ev) => {
        this.state = 'closed';
        this.ws = null;
        this.player = null;
        this.username = null;
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new GameClientError('DISCONNECTED', `connection closed (${ev.code})`));
          this.pending.delete(id);
        }
        if (!welcomed) reject(new GameClientError('DISCONNECTED', `connection failed (${ev.code})`));
        else for (const fn of this.closeListeners) fn(ev.code);
      };
    });
  }

  close(): void {
    this.ws?.close(1000, 'client close');
  }

  on<K extends ServerMessageType>(type: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn as Listener<never>);
    return () => set.delete(fn as Listener<never>);
  }

  async register(username: string, password: string, playerName?: string): Promise<AuthSuccessPayload> {
    const res = await this.request('auth.register', { username, password, ...(playerName ? { playerName } : {}) });
    return this.applyAuth(res);
  }

  async login(username: string, password: string): Promise<AuthSuccessPayload> {
    const res = await this.request('auth.login', { username, password });
    return this.applyAuth(res);
  }

  /** 使用本地保存的免密凭证恢复登录 */
  async resume(token: string): Promise<AuthSuccessPayload> {
    const res = await this.request('auth.resume', { token });
    return this.applyAuth(res);
  }

  /** 订阅连接断开事件（code 为 WebSocket 关闭码，如 4001 被顶下线） */
  onClose(fn: (code: number) => void): () => void {
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }

  async logout(): Promise<void> {
    await this.request('auth.logout', {});
    this.player = null;
    this.username = null;
  }

  /** 发送 ping 并返回往返时延（毫秒） */
  async ping(): Promise<number> {
    const clientTime = Date.now();
    await this.request('session.ping', { clientTime });
    return Date.now() - clientTime;
  }

  /** 发送请求并等待带相同 reqId 的响应；收到 `error` 时以 GameClientError reject */
  request<K extends ClientMessageType>(type: K, payload: ClientPayloadMap[K]): Promise<ServerEnvelope> {
    const ws = this.ws;
    if (!ws || this.state !== 'open') {
      return Promise.reject(new GameClientError('DISCONNECTED', 'not connected'));
    }
    const reqId = `r${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new GameClientError('TIMEOUT', `request ${type} timed out`));
      }, this.requestTimeoutMs);
      this.pending.set(reqId, { resolve, reject, timer });
      ws.send(JSON.stringify({ type, reqId, payload }));
    });
  }

  private applyAuth(res: ServerEnvelope): AuthSuccessPayload {
    if (res.type !== 'auth.ok') throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    this.username = res.payload.username;
    this.player = res.payload.player;
    return res.payload;
  }

  private handleMessage(msg: ServerEnvelope): void {
    if (msg.reqId) {
      const p = this.pending.get(msg.reqId);
      if (p) {
        this.pending.delete(msg.reqId);
        clearTimeout(p.timer);
        if (msg.type === 'error') p.reject(new GameClientError(msg.payload.code, msg.payload.message));
        else p.resolve(msg);
      }
    }
    if (msg.type === 'session.kicked') {
      this.player = null;
      this.username = null;
    }
    const set = this.listeners.get(msg.type);
    if (set) for (const fn of set) (fn as Listener<typeof msg.type>)(msg.payload as never);
  }
}
