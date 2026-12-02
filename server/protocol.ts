/**
 * WebSocket Client <-> Server 通信协议定义
 *
 * 所有消息均采用统一的 JSON 信封格式：
 * - 客户端请求可携带可选 `reqId`，服务端响应会原样回传 `reqId` 以便请求-响应配对；
 * - 服务端主动推送事件（如 `session.welcome`、`session.kicked`）不含 `reqId`；
 * - 在线游玩期间每个业务触发点均通过各自独立的增量 RPC 只上报变更字段，
 *   全量 `player.sync` 仅用于新账号初始化、断线重连补齐或兜底同步。
 */

export interface PlayerDTO {
  /** 玩家全局唯一持久化自增 ID */
  uid: number;
  /** 玩家显示名称 */
  name: string;
  /** 玩家云端存档数据（新注册尚未产生存档时为 null） */
  saveData: Record<string, unknown> | null;
  /** 服务端存档版本号（每次全量或增量同步单调递增，用于增量版本一致性校验） */
  rev: number;
}

/* ===================== 增量 RPC 共享数据结构 ===================== */

export interface PendingCardRefDTO {
  key: string;
  wishId: number;
  queue: string[];
  tier: number;
  name?: string;
}

export interface PendingPackDTO {
  cards: string[];
  wishId: number;
  queue: string[];
  pack: string;
  name?: string;
  rest?: PendingCardRefDTO[];
}

export interface PityDTO {
  off: boolean;
  boost: number;
}

export interface DramaDTO {
  left: number[];
  targets: number[];
  queue: string[];
}

export interface LevelDTO {
  lv: number;
  charge: number;
  tints: number[];
}

export interface MarketDTO {
  slot: string;
  offers: string[];
  claimed: number[];
  goldClaimLevel: number;
  baseAt: number;
}

export interface GiftDayDTO {
  day: string;
  count: number;
}

export interface TrophyPackDeltaDTO {
  day?: string;
  addedKinds?: string[];
  n?: Record<string, number>;
}

/* ===================== 社交与全服播报数据结构 ===================== */

/** 开包高光卡（用于触发全服 UR 欧皇播报） */
export interface PackHighlightDTO {
  key: string;
  wishId?: number;
  tier: number;
  score: number;
  name: string;
  role: string;
  historical: boolean;
}

/** 全服欧皇播报推送消息 */
export interface WorldBroadcastPayload {
  id: string;
  uid: number;
  playerName: string;
  key: string;
  wishId?: number;
  tier: number;
  score: number;
  cardName: string;
  role: string;
  historical: boolean;
  at: number;
}

/** 玩家档案名片摘要（只读展示） */
export interface PlayerSummaryDTO {
  uid: number;
  name: string;
  online: boolean;
  lv: number;
  draws: number;
  totalCards: number;
  favoriteCount: number;
  trophyCount: number;
  updatedAt: number;
}

export type SocialRelation = 'self' | 'friend' | 'incoming' | 'outgoing' | 'none';

export interface FriendRequestDTO {
  fromUid: number;
  toUid: number;
  player: PlayerSummaryDTO;
  createdAt: number;
}

export interface ShowcaseCardDTO {
  key: string;
  wishId?: number;
  nameOverride?: string;
  pastLife?: string;
}

export interface PlayerShowcaseDTO {
  profile: PlayerSummaryDTO;
  favorites: ShowcaseCardDTO[];
  recent: ShowcaseCardDTO[];
}

export interface SocialListPayload {
  me: PlayerSummaryDTO;
  friends: PlayerSummaryDTO[];
  incoming: FriendRequestDTO[];
  outgoing: FriendRequestDTO[];
  recentBroadcasts: WorldBroadcastPayload[];
  recommendations: PlayerSummaryDTO[];
}

export interface SocialSearchPayload {
  player: PlayerSummaryDTO | null;
  relation: SocialRelation;
}

export type SocialEventPayload =
  | { kind: 'request_received'; request: FriendRequestDTO }
  | { kind: 'friend_added'; friend: PlayerSummaryDTO }
  | { kind: 'friend_removed'; friendUid: number }
  | { kind: 'presence'; uid: number; online: boolean };

/* ===================== Client -> Server 请求负载 ===================== */

export interface ClientPayloadMap {
  /** 心跳保活 */
  'session.ping': {
    clientTime: number;
  };
  /** 注册新账号、分配自增 uid 并创建 Player */
  'auth.register': {
    username: string;
    password: string;
    playerName?: string;
  };
  /** 登录已有账号并按 uid 读取云端存档 */
  'auth.login': {
    username: string;
    password: string;
  };
  /** 使用登录凭证（resumeToken）免密恢复登录并按 uid 读取云端存档 */
  'auth.resume': {
    token: string;
  };
  /** 退出当前会话登录态，将最新存档持久化到数据库后解绑 Player */
  'auth.logout': {
    saveData?: Record<string, unknown>;
  };
  /** 全量存档同步（新账号初始化 / 断线重连补齐 / 兜底） */
  'player.sync': {
    saveData: Record<string, unknown>;
  };

  /* ---------- 各业务触发点的独立增量 RPC ---------- */

  /** 生成待开卡包 / 从暂存恢复待开卡包 */
  'pack.prepare': {
    pending: PendingPackDTO;
    unparkedKey?: string;
  };
  /** 开启卡包 / 抽卡（单包或基础包全部开启）：仅上报本包新增卡片与增量状态 */
  'pack.open': {
    packKey: string;
    remainingPackCount: number;
    currentPack: string;
    addedKeys: string[];
    cardWishesDelta: Record<string, number | null>;
    wishHistory: number[];
    draws: number;
    drama: DramaDTO;
    pity: PityDTO;
    pitySR: PityDTO;
    urPity: number;
    level: LevelDTO;
    chests: number;
    pastLife?: { key: string; name: string };
    nameOverride?: { key: string; name: string };
    trophyDelta?: TrophyPackDeltaDTO;
    /** 本次开出的 UR 高光卡（仅用于服务端触发全服欧皇实时播报） */
    highlights?: PackHighlightDTO[];
  };
  /** 切换当前卡包（可选同时暂存旧的待开包） */
  'pack.select': {
    currentPack: string;
    parked?: {
      key: string;
      pending: PendingPackDTO;
    };
  };
  /** 开启升级宝箱获得卡包 */
  'chest.open': {
    chests: number;
    updatedPacks: Record<string, number>;
  };
  /** 收藏 / 取消收藏单张卡片 */
  'card.favorite': {
    key: string;
    favorite: boolean;
  };
  /** 领取他人分享的礼物卡 */
  'gift.claim': {
    key: string;
    wishId?: number;
    giftDay: GiftDayDTO;
    level: LevelDTO;
    chests: number;
    trophyGifts: number;
  };
  /** 市场货架定时刷新 */
  'market.restock': {
    market: MarketDTO;
  };
  /** 市场领取卡包（免费黄金包 / 冷却基础包 / 货架常规包） */
  'market.claim': {
    kind: 'gold' | 'base' | 'offer';
    packKey: string;
    packCount: number;
    goldClaimLevel?: number;
    baseAt?: number;
    offerIndex?: number;
    freeUsedKind?: string;
  };
  /** 奖杯达成解锁（含奖杯升级经验与宝箱） */
  'trophy.unlock': {
    seenDelta: Record<string, number>;
    level: LevelDTO;
    chests: number;
  };
  /** 奖杯单项计数递增（如分享次数、市场领包次数） */
  'trophy.bump': {
    field: string;
    value: number;
  };
  /** 标记首次开包引导已读 */
  'settings.guide': {
    guideSeen: boolean;
  };
  /** 切换音效开关 */
  'settings.sound': {
    sound: boolean;
  };

  /* ---------- 社交、好友与展柜只读查询 RPC ---------- */

  /** 拉取个人档案名片、好友列表、收发好友申请及最近全服欧皇播报 */
  'social.list': Record<string, never>;
  /** 按 UID 搜索玩家名片与当前好友关系 */
  'social.search': {
    uid: number;
  };
  /** 发送好友申请（若对方已先申请自己则直接互为好友） */
  'social.request.send': {
    toUid: number;
  };
  /** 同意或拒绝收到的好友申请 */
  'social.request.respond': {
    fromUid: number;
    accept: boolean;
  };
  /** 删除好友 */
  'social.friend.remove': {
    friendUid: number;
  };
  /** 只读查询指定玩家的收藏展柜与最近收录（不写库） */
  'social.showcase': {
    uid: number;
  };
  /** 换一批推荐好友（最多 10 名在线随机玩家，不足从玩家表补齐） */
  'social.recommend': Record<string, never>;
}

export type ClientMessageType = keyof ClientPayloadMap;

export type IncrementalRpcType =
  | 'pack.prepare'
  | 'pack.open'
  | 'pack.select'
  | 'chest.open'
  | 'card.favorite'
  | 'gift.claim'
  | 'market.restock'
  | 'market.claim'
  | 'trophy.unlock'
  | 'trophy.bump'
  | 'settings.guide'
  | 'settings.sound';

export type IncrementalMutation = {
  [K in IncrementalRpcType]: {
    type: K;
    payload: ClientPayloadMap[K];
  };
}[IncrementalRpcType];

export type ClientEnvelope<T extends ClientMessageType = ClientMessageType> = {
  [K in ClientMessageType]: {
    type: K;
    reqId?: string;
    /** 增量 RPC 携带的客户端期望服务端版本号（与服务端 player.rev 不一致时触发 VERSION_CONFLICT） */
    baseRev?: number;
    payload: ClientPayloadMap[K];
  };
}[T];

/* ===================== Server -> Client 消息负载 ===================== */

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'UNKNOWN_TYPE'
  | 'INVALID_INPUT'
  | 'USERNAME_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'VERSION_CONFLICT'
  | 'INTERNAL_ERROR';

export interface AuthSuccessPayload {
  sessionId: string;
  uid: number;
  username: string;
  player: PlayerDTO;
  /** 免密登录凭证（客户端本地保存，下次通过 auth.resume 使用；每次登录/恢复都会签发新凭证） */
  resumeToken: string;
}

export interface ServerPayloadMap {
  /** WebSocket 握手成功后立即下发，通知客户端 Session 已创建 */
  'session.welcome': {
    sessionId: string;
    serverTime: number;
  };
  /** 心跳响应 */
  'session.pong': {
    clientTime: number;
    serverTime: number;
  };
  /** 同账号在其他连接登录时，旧连接收到被顶下线通知 */
  'session.kicked': {
    reason: string;
  };
  /** 登录或注册成功，已完成 Player 读档/创建并与当前 Session 绑定 */
  'auth.ok': AuthSuccessPayload;
  /** 登出成功（已完成下线存档） */
  'auth.loggedOut': {
    sessionId: string;
  };
  /** 存档状态（全量或增量）已同步到服务器会话内存 */
  'player.synced': {
    updatedAt: number;
    rev: number;
    action?: IncrementalRpcType | 'player.sync';
  };
  /** 社交主页数据返回 */
  'social.list.ok': SocialListPayload;
  /** 推荐好友列表返回 */
  'social.recommend.ok': {
    recommendations: PlayerSummaryDTO[];
  };
  /** UID 搜索返回 */
  'social.search.ok': SocialSearchPayload;
  /** 好友展柜只读查询返回 */
  'social.showcase.ok': PlayerShowcaseDTO;
  /** 好友申请/同意/拒绝/删除操作结果 */
  'social.ok': {
    action: 'request_sent' | 'friend_added' | 'request_declined' | 'friend_removed';
    uid: number;
    player?: PlayerSummaryDTO;
  };
  /** 全服欧皇实时播报推送（无 reqId） */
  'world.broadcast': WorldBroadcastPayload;
  /** 好友实时事件推送：新申请 / 通过 / 移除 / 上下线（无 reqId） */
  'social.event': SocialEventPayload;
  /** 统一错误响应 */
  error: {
    code: ErrorCode;
    message: string;
    /** VERSION_CONFLICT 时返回服务端当前版本号 */
    serverRev?: number;
  };
}

export type ServerMessageType = keyof ServerPayloadMap;

export type ServerEnvelope<T extends ServerMessageType = ServerMessageType> = {
  [K in ServerMessageType]: {
    type: K;
    reqId?: string;
    payload: ServerPayloadMap[K];
  };
}[T];

/**
 * 校验并解析客户端发来的原始 JSON 文本
 */
export function parseClientEnvelope(raw: string): ClientEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.type !== 'string') return null;
    if (obj.reqId !== undefined && typeof obj.reqId !== 'string') return null;
    if (
      obj.baseRev !== undefined &&
      (typeof obj.baseRev !== 'number' || !Number.isSafeInteger(obj.baseRev) || obj.baseRev < 0)
    ) {
      return null;
    }
    const payload =
      obj.payload && typeof obj.payload === 'object' && !Array.isArray(obj.payload)
        ? (obj.payload as Record<string, unknown>)
        : {};
    return {
      type: obj.type as ClientMessageType,
      ...(obj.reqId !== undefined ? { reqId: obj.reqId } : {}),
      ...(obj.baseRev !== undefined ? { baseRev: obj.baseRev } : {}),
      payload: payload as never,
    };
  } catch {
    return null;
  }
}
