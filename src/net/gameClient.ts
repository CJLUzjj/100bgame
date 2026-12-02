/**
 * 浏览器端 WebSocket 客户端连接器：
 * 负责会话建立、登录/注册/凭证恢复、在线存档同步以及下线前存档刷新。
 */
import type {
  AuthSuccessPayload,
  ClientMessageType,
  ClientPayloadMap,
  ErrorCode,
  GiftEventPayload,
  GiftTransferDTO,
  IncrementalMutation,
  LevelDTO,
  PlayerDTO,
  PlayerShowcaseDTO,
  PlayerSummaryDTO,
  PvpOpponentDTO,
  PvpProfileDTO,
  PvpReportResultPayload,
  PvpSlotCardDTO,
  PvpStatePayload,
  ServerEnvelope,
  ServerMessageType,
  ServerPayloadMap,
  SocialEventPayload,
  TowerLeaderboardPayload,
  SocialListPayload,
  SocialSearchPayload,
  WorldBroadcastPayload,
} from '../../server/protocol.ts';

export class GameClientError extends Error {
  constructor(
    readonly code: ErrorCode | 'DISCONNECTED' | 'TIMEOUT',
    message: string,
    readonly serverRev?: number,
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

export type { AuthSuccessPayload, PlayerDTO };
export type ConnectionState = 'idle' | 'connecting' | 'open' | 'closed';

/** 默认 WebSocket 地址：同源 `/ws`（开发环境由 Vite 代理到本地服务器） */
export function defaultServerUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

export class GameClient {
  state: ConnectionState = 'idle';
  sessionId: string | null = null;
  uid: number | null = null;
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
    private readonly connectTimeoutMs = 5_000,
  ) {}

  /** 建立连接，在收到服务端 `session.welcome` 后 resolve */
  connect(): Promise<string> {
    if (this.ws && this.state !== 'closed') return Promise.reject(new Error('already connected'));
    this.state = 'connecting';
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let welcomed = false;
      let settled = false;

      const connectTimer = setTimeout(() => {
        if (welcomed || settled) return;
        settled = true;
        this.state = 'closed';
        this.ws = null;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        reject(new GameClientError('TIMEOUT', 'connection timed out'));
      }, this.connectTimeoutMs);

      ws.onmessage = (ev) => {
        let msg: ServerEnvelope;
        try {
          msg = JSON.parse(String(ev.data)) as ServerEnvelope;
        } catch {
          return;
        }
        if (msg.type === 'session.welcome' && !welcomed) {
          welcomed = true;
          clearTimeout(connectTimer);
          if (settled) return;
          settled = true;
          this.state = 'open';
          this.sessionId = msg.payload.sessionId;
          resolve(msg.payload.sessionId);
        }
        this.handleMessage(msg);
      };

      ws.onclose = (ev) => {
        clearTimeout(connectTimer);
        if (this.ws === ws) {
          this.state = 'closed';
          this.ws = null;
        }
        this.uid = null;
        this.player = null;
        this.username = null;
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new GameClientError('DISCONNECTED', `connection closed (${ev.code})`));
          this.pending.delete(id);
        }
        if (!welcomed) {
          if (!settled) {
            settled = true;
            reject(new GameClientError('DISCONNECTED', `connection failed (${ev.code})`));
          }
        } else {
          for (const fn of this.closeListeners) fn(ev.code);
        }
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
    const res = await this.request('auth.register', {
      username,
      password,
      ...(playerName ? { playerName } : {}),
    });
    return this.applyAuth(res);
  }

  async login(username: string, password: string): Promise<AuthSuccessPayload> {
    const res = await this.request('auth.login', { username, password });
    return this.applyAuth(res);
  }

  /** 使用本地保存的免密凭证恢复登录并读取存档 */
  async resume(token: string): Promise<AuthSuccessPayload> {
    const res = await this.request('auth.resume', { token });
    return this.applyAuth(res);
  }

  /** 订阅连接断开事件（code 为 WebSocket 关闭码，如 4001 被顶下线） */
  onClose(fn: (code: number) => void): () => void {
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }

  /** 在线期间发送单个业务触发点的增量同步 RPC（携带 baseRev 进行版本校验），返回服务端最新 rev */
  async sendMutation(mutation: IncrementalMutation, baseRev?: number): Promise<number> {
    const res = await this.request(mutation.type, mutation.payload as never, baseRev);
    return res.type === 'player.synced' ? res.payload.rev : (baseRev ?? 0) + 1;
  }

  /** 在线期间向服务器全量同步存档状态（新账号初始化 / 版本冲突修复 / 断线重连补齐），返回服务端最新 rev */
  async syncSave(saveData: Record<string, unknown>): Promise<number> {
    const res = await this.request('player.sync', { saveData });
    return res.type === 'player.synced' ? res.payload.rev : 0;
  }

  /** 页面卸载/关闭前同步投递最新存档帧（无需等待响应，服务端在断线存档前串行消费） */
  flushSaveImmediate(saveData: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.player) return;
    try {
      this.ws.send(JSON.stringify({ type: 'player.sync', payload: { saveData } }));
    } catch {
      /* ignore */
    }
  }

  async logout(saveData?: Record<string, unknown>): Promise<void> {
    await this.request('auth.logout', saveData ? { saveData } : {});
    this.uid = null;
    this.player = null;
    this.username = null;
  }

  /** 发送 ping 并返回往返时延（毫秒） */
  async ping(): Promise<number> {
    const clientTime = Date.now();
    await this.request('session.ping', { clientTime });
    return Date.now() - clientTime;
  }

  /** 拉取个人名片、好友列表、推荐好友及最近欧皇播报 */
  async getSocialList(): Promise<SocialListPayload> {
    const res = await this.request('social.list', {});
    if (res.type !== 'social.list.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 换一批推荐好友（最多 10 名在线玩家，不足从玩家表补齐） */
  async getRecommendedFriends(): Promise<PlayerSummaryDTO[]> {
    const res = await this.request('social.recommend', {});
    if (res.type !== 'social.recommend.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload.recommendations;
  }

  /** 按 UID 搜索玩家名片与好友关系 */
  async searchPlayer(uid: number): Promise<SocialSearchPayload> {
    const res = await this.request('social.search', { uid });
    if (res.type !== 'social.search.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 发送好友申请 */
  async sendFriendRequest(
    toUid: number,
  ): Promise<{ action: 'request_sent' | 'friend_added' | 'request_declined' | 'friend_removed'; uid: number; player?: PlayerSummaryDTO }> {
    const res = await this.request('social.request.send', { toUid });
    if (res.type !== 'social.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 同意或拒绝好友申请 */
  async respondFriendRequest(
    fromUid: number,
    accept: boolean,
  ): Promise<{ action: 'request_sent' | 'friend_added' | 'request_declined' | 'friend_removed'; uid: number; player?: PlayerSummaryDTO }> {
    const res = await this.request('social.request.respond', { fromUid, accept });
    if (res.type !== 'social.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 删除好友 */
  async removeFriend(
    friendUid: number,
  ): Promise<{ action: 'request_sent' | 'friend_added' | 'request_declined' | 'friend_removed'; uid: number; player?: PlayerSummaryDTO }> {
    const res = await this.request('social.friend.remove', { friendUid });
    if (res.type !== 'social.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 只读查询好友（或自己）的收藏展柜与最近收录 */
  async getPlayerShowcase(uid: number): Promise<PlayerShowcaseDTO> {
    const res = await this.request('social.showcase', { uid });
    if (res.type !== 'social.showcase.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 拉取竞技场档案、排行榜与近期攻防战报 */
  async getPvpState(): Promise<PvpStatePayload> {
    const res = await this.request('pvp.state', {});
    if (res.type !== 'pvp.state.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 拉取时空之塔排行榜 */
  async getTowerLeaderboard(): Promise<TowerLeaderboardPayload> {
    const res = await this.request('tower.leaderboard', {});
    if (res.type !== 'tower.leaderboard.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 发布或更新异步防守阵容 */
  async savePvpDefense(defenseLineup: PvpSlotCardDTO[], totalCost: number): Promise<PvpProfileDTO> {
    const res = await this.request('pvp.defense.save', { defenseLineup, totalCost });
    if (res.type !== 'pvp.defense.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload.profile;
  }

  /** 匹配同分段异步真人对手 */
  async matchPvpOpponents(excludeUids: number[] = []): Promise<PvpOpponentDTO[]> {
    const res = await this.request('pvp.match', { excludeUids });
    if (res.type !== 'pvp.match.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload.opponents;
  }

  /** 拉取指定玩家（好友/榜单）的异步防守阵容 */
  async getPvpOpponent(uid: number): Promise<PvpOpponentDTO | null> {
    const res = await this.request('pvp.opponent', { uid });
    if (res.type !== 'pvp.opponent.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload.opponent;
  }

  /** 客户端权威上报异步对战结果 */
  async reportPvpBattle(payload: ClientPayloadMap['pvp.report']): Promise<PvpReportResultPayload> {
    const res = await this.request('pvp.report', payload);
    if (res.type !== 'pvp.report.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 赠送卡片（扣除卡片并暂存 1 小时，返回赠送码与最新存档版本号） */
  async sendGift(key: string): Promise<{ transfer: GiftTransferDTO; rev: number; updatedAt: number }> {
    const res = await this.request('gift.send', { key });
    if (res.type !== 'gift.send.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 按赠送码查询卡片预览 */
  async lookupGift(code: string): Promise<{ transfer: GiftTransferDTO; alreadyOwned: boolean }> {
    const res = await this.request('gift.lookup', { code });
    if (res.type !== 'gift.lookup.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 按赠送码领取卡片（原子抢占，无每日上限） */
  async claimGift(
    code: string,
    extra?: { level?: LevelDTO; chests?: number },
  ): Promise<{ transfer: GiftTransferDTO; rev: number; updatedAt: number }> {
    const res = await this.request('gift.claim', {
      code,
      ...(extra?.level !== undefined ? { level: extra.level } : {}),
      ...(extra?.chests !== undefined ? { chests: extra.chests } : {}),
    });
    if (res.type !== 'gift.claim.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 拉取我送出的暂存中礼物与近期记录 */
  async listGifts(): Promise<{ pending: GiftTransferDTO[]; history: GiftTransferDTO[] }> {
    const res = await this.request('gift.list', {});
    if (res.type !== 'gift.list.ok') {
      throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    }
    return res.payload;
  }

  /** 发送请求并等待带相同 reqId 的响应；收到 `error` 时以 GameClientError reject */
  request<K extends ClientMessageType>(
    type: K,
    payload: ClientPayloadMap[K],
    baseRev?: number,
  ): Promise<ServerEnvelope> {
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
      ws.send(
        JSON.stringify({
          type,
          reqId,
          ...(baseRev !== undefined ? { baseRev } : {}),
          payload,
        }),
      );
    });
  }

  private applyAuth(res: ServerEnvelope): AuthSuccessPayload {
    if (res.type !== 'auth.ok') throw new GameClientError('INTERNAL_ERROR', `unexpected response ${res.type}`);
    this.uid = res.payload.uid;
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
        if (msg.type === 'error') {
          p.reject(new GameClientError(msg.payload.code, msg.payload.message, msg.payload.serverRev));
        } else {
          p.resolve(msg);
        }
      }
    }
    if (msg.type === 'session.kicked') {
      this.uid = null;
      this.player = null;
      this.username = null;
    }
    const set = this.listeners.get(msg.type);
    if (set) for (const fn of set) (fn as Listener<typeof msg.type>)(msg.payload as never);
  }
}
