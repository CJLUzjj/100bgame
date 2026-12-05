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

export interface TrophySnapshotDTO {
  seen: Record<string, number>;
  n: Record<string, number>;
  kinds: string[];
  day: string;
}

export interface TrophyUnlockItemDTO {
  trackId: string;
  prevSeen: number;
  reached: number;
}

export interface OpenedCardDTO {
  key: string;
  wishId: number;
  queue: string[];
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

/* ===================== 异步 PvP 自动对战数据结构 ===================== */

export interface PvpSlotCardDTO {
  key: string;
  slot: number;
  wishId?: number;
  nameOverride?: string;
}

export interface PvpProfileDTO {
  uid: number;
  name: string;
  lv: number;
  rating: number;
  wins: number;
  losses: number;
  bestRating: number;
  defenseLineup: PvpSlotCardDTO[];
  totalCost: number;
  updatedAt: number;
}

export interface PvpOpponentDTO {
  uid: number;
  name: string;
  lv: number;
  rating: number;
  wins: number;
  losses: number;
  lineup: PvpSlotCardDTO[];
  totalCost: number;
}

export interface PvpBattleLogDTO {
  id: string;
  at: number;
  seed: number;
  attackerUid: number;
  attackerName: string;
  defenderUid: number;
  defenderName: string;
  attackerLineup: PvpSlotCardDTO[];
  defenderLineup: PvpSlotCardDTO[];
  result: 'win' | 'loss' | 'draw'; // 从攻击方视角
  attackerDelta: number;
  defenderDelta: number;
  attackerRatingAfter: number;
  defenderRatingAfter: number;
  rounds: number;
  isFriendMatch: boolean;
  tacticId?: string;
  weekRuleId?: string;
}

export interface PvpLeaderboardEntryDTO {
  rank: number;
  uid: number;
  name: string;
  lv: number;
  rating: number;
  wins: number;
  losses: number;
  totalCost: number;
  lineupCount: number;
}

export interface PvpStatePayload {
  profile: PvpProfileDTO;
  leaderboard: PvpLeaderboardEntryDTO[];
  history: PvpBattleLogDTO[];
}

export interface PvpReportResultPayload {
  log: PvpBattleLogDTO;
  profile: PvpProfileDTO;
}

export interface TowerLeaderboardEntryDTO {
  rank: number;
  uid: number;
  name: string;
  lv: number;
  bestFloor: number;
  totalWins: number;
  bossesDefeated: number;
}

export interface TowerLeaderboardPayload {
  entries: TowerLeaderboardEntryDTO[];
  myRank: TowerLeaderboardEntryDTO | null;
}

/* ===================== 卡片赠送暂存（1 小时超时退回）数据结构 ===================== */

export type GiftTransferStatus = 'pending' | 'claimed' | 'returned';

export interface GiftTransferDTO {
  code: string;
  senderUid: number;
  senderName: string;
  cardKey: string;
  wishId?: number;
  pastLife?: string;
  wasFavorite?: boolean;
  wasGifted?: boolean;
  status: GiftTransferStatus;
  createdAt: number;
  expiresAt: number;
  claimedByUid?: number;
  claimedByName?: string;
  claimedAt?: number;
  returnedAt?: number;
}

export interface GiftEventPayload {
  kind: 'claimed' | 'returned';
  transfer: GiftTransferDTO;
  /** kind === 'returned' 时携带服务端更新后的存档版本号，用于前端同步对齐 */
  rev?: number;
  updatedAt?: number;
}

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
  /** 退出当前会话登录态，将服务端权威存档持久化到数据库后解绑 Player */
  'auth.logout': Record<string, never>;
  /** 拉取服务端最新权威存档（新账号自动初始化 / 断线重连或版本冲突对齐） */
  'player.sync': {
    initSettings?: {
      guideSeen?: boolean;
      sound?: boolean;
    };
  };

  /* ---------- 服务端权威业务命令 RPC ---------- */

  /** 请求服务端生成/恢复待开卡包 */
  'pack.prepare': {
    packKey: string;
    name?: string;
  };
  /** 请求服务端权威开包（单包或基础包全部开启） */
  'pack.open': {
    packKey: string;
    count?: number;
    name?: string;
  };
  /** 切换当前卡包（由服务端自动暂存未拆的旧待开包） */
  'pack.select': {
    currentPack: string;
  };
  /** 请求服务端开启升级宝箱获得卡包 */
  'chest.open': {
    count?: number;
  };
  /** 收藏 / 取消收藏单张卡片 */
  'card.favorite': {
    key: string;
    favorite: boolean;
  };
  /** 请求服务端按服务器时间检查并刷新市场货架 */
  'market.restock': Record<string, never>;
  /** 请求服务端领取市场卡包（免费黄金包 / 冷却基础包 / 货架常规包） */
  'market.claim': {
    kind: 'gold' | 'base' | 'offer';
    offerIndex?: number;
  };
  /** 请求服务端检查并解锁已达成的奖杯 */
  'trophy.unlock': Record<string, never>;
  /** 奖杯单项计数递增（仅限服务端允许的客户端触发事件，如分享） */
  'trophy.bump': {
    field: 'shares';
  };
  /** 标记首次开包引导已读 */
  'settings.guide': {
    guideSeen: boolean;
  };
  /** 切换音效开关 */
  'settings.sound': {
    sound: boolean;
  };

  /* ---------- 卡片赠送暂存与凭证码领取 RPC（服务端权威） ---------- */

  /** 赠送卡片：扣除卡片并暂存 1 小时，返回唯一赠送码（不允许撤回，超时自动退回） */
  'gift.send': {
    key: string;
  };
  /** 按赠送码查询暂存卡片信息（领取前预览） */
  'gift.lookup': {
    code: string;
  };
  /** 按赠送码原子领取卡片（由服务端结算等级经验与宝箱） */
  'gift.claim': {
    code: string;
  };
  /** 拉取我送出的暂存礼物与近期记录 */
  'gift.list': Record<string, never>;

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

  /* ---------- 异步 PvP 自动对战 RPC（客户端权威结算 + 服务端异步数据托管） ---------- */

  /** 增量同步本地 PvP 存档字段（进攻阵容、防守阵容、本地战绩） */
  'pvp.save': {
    pvp: Record<string, unknown>;
  };
  /** 拉取我的竞技场档案、排行榜 Top 20 与近期攻防战报 */
  'pvp.state': Record<string, never>;
  /** 发布或更新异步防守阵容到竞技场池（totalCost 由服务端权威重算） */
  'pvp.defense.save': {
    defenseLineup: PvpSlotCardDTO[];
    totalCost?: number;
  };
  /** 匹配同分段异步真人对手（最多返回 3 名） */
  'pvp.match': {
    excludeUids?: number[];
  };
  /** 拉取指定玩家（好友或榜单玩家）的异步防守阵容（若未设置防守阵则自动从收藏/图鉴快照组装） */
  'pvp.opponent': {
    uid: number;
  };
  /** 上报客户端权威的异步对战结算结果，更新积分并写入双方战报日志 */
  'pvp.report': {
    opponentUid: number; // 0 表示系统旅人/AI
    opponentName: string;
    opponentRating: number;
    seed: number;
    myLineup: PvpSlotCardDTO[];
    opponentLineup: PvpSlotCardDTO[];
    result: 'win' | 'loss' | 'draw';
    attackerDelta: number;
    rounds: number;
    isFriendMatch?: boolean;
    tacticId?: string;
    weekRuleId?: string;
  };
  /** 拉取时空之塔排行榜 Top 20 */
  'tower.leaderboard': Record<string, never>;
}

export type ClientMessageType = keyof ClientPayloadMap;

export type IncrementalRpcType =
  | 'card.favorite'
  | 'settings.guide'
  | 'settings.sound'
  | 'pvp.save';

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
  | 'SERVER_FULL'
  | 'CARD_IN_LINEUP'
  | 'GIFT_CLAIMED'
  | 'GIFT_EXPIRED'
  | 'GIFT_SELF'
  | 'ALREADY_OWNED'
  | 'VERSION_CONFLICT'
  | 'INTERNAL_ERROR';

export interface AnnouncementDTO {
  enabled: boolean;
  title: string;
  content: string;
  updatedAt: number;
}

export interface AuthSuccessPayload {
  sessionId: string;
  uid: number;
  username: string;
  player: PlayerDTO;
  /** 免密登录凭证（客户端本地保存，下次通过 auth.resume 使用；每次登录/恢复都会签发新凭证） */
  resumeToken: string;
  /** 当前生效的全服登录公告（未启用或为空时为 null/undefined） */
  announcement?: AnnouncementDTO | null;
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
  /** 存档偏好增量状态已同步到服务器会话内存 */
  'player.synced': {
    updatedAt: number;
    rev: number;
    action?: IncrementalRpcType;
  };
  /** 服务端权威全量存档快照（新号初始化或断线对齐） */
  'player.sync.ok': {
    player: PlayerDTO;
    updatedAt: number;
  };
  /** 服务端生成/恢复待开卡包成功 */
  'pack.prepare.ok': {
    currentPack: string;
    pending: PendingPackDTO;
    parked: Record<string, PendingPackDTO>;
    rev: number;
    updatedAt: number;
  };
  /** 服务端权威开包结果 */
  'pack.open.ok': {
    packKey: string;
    openedCards: OpenedCardDTO[];
    remainingPackCount: number;
    currentPack: string;
    draws: number;
    wishHistory: number[];
    cardWishesDelta: Record<string, number | null>;
    drama: DramaDTO;
    pity: PityDTO;
    pitySR: PityDTO;
    urPity: number;
    level: LevelDTO;
    chests: number;
    pastLivesDelta?: Record<string, string>;
    nameOverridesDelta?: Record<string, string>;
    trophy: TrophySnapshotDTO;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  /** 切换当前卡包成功 */
  'pack.select.ok': {
    currentPack: string;
    pending: PendingPackDTO | null;
    parked: Record<string, PendingPackDTO>;
    rev: number;
    updatedAt: number;
  };
  /** 服务端开启升级宝箱结果 */
  'chest.open.ok': {
    openedPacks: string[];
    chests: number;
    packs: Record<string, number>;
    currentPack: string;
    rev: number;
    updatedAt: number;
  };
  /** 服务端市场刷新结果 */
  'market.restock.ok': {
    market: MarketDTO;
    serverTime: number;
    rev: number;
    updatedAt: number;
  };
  /** 服务端市场领取结果 */
  'market.claim.ok': {
    kind: 'gold' | 'base' | 'offer';
    packKey: string;
    packAdded: number;
    packCount: number;
    market: MarketDTO;
    freeUsed: string[];
    trophy: TrophySnapshotDTO;
    level: LevelDTO;
    chests: number;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  /** 服务端奖杯检查/解锁结果 */
  'trophy.unlock.ok': {
    trophy: TrophySnapshotDTO;
    level: LevelDTO;
    chests: number;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  /** 服务端奖杯计数递增结果 */
  'trophy.bump.ok': {
    trophy: TrophySnapshotDTO;
    level: LevelDTO;
    chests: number;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  /** 卡片赠送成功（已扣除原持有者卡片并写入暂存表） */
  'gift.send.ok': {
    transfer: GiftTransferDTO;
    rev: number;
    updatedAt: number;
  };
  /** 赠送码查询结果（领取前预览） */
  'gift.lookup.ok': {
    transfer: GiftTransferDTO;
    alreadyOwned: boolean;
  };
  /** 赠送卡片领取成功 */
  'gift.claim.ok': {
    transfer: GiftTransferDTO;
    level: LevelDTO;
    chests: number;
    trophyN: Record<string, number>;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  /** 我的赠送记录列表（暂存中 + 近期已领/已退回） */
  'gift.list.ok': {
    pending: GiftTransferDTO[];
    history: GiftTransferDTO[];
  };
  /** 礼物实时事件推送：我送出的卡被领取 / 1 小时超时自动退回（无 reqId） */
  'gift.event': GiftEventPayload;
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
  /** 异步 PvP 竞技场档案与榜单返回 */
  'pvp.state.ok': PvpStatePayload;
  /** 发布防守阵容成功 */
  'pvp.defense.ok': {
    profile: PvpProfileDTO;
  };
  /** 异步匹配对手列表返回 */
  'pvp.match.ok': {
    opponents: PvpOpponentDTO[];
  };
  /** 指定玩家异步对手快照返回 */
  'pvp.opponent.ok': {
    opponent: PvpOpponentDTO | null;
  };
  /** 战斗结果上报成功 */
  'pvp.report.ok': PvpReportResultPayload;
  /** 时空之塔排行榜返回 */
  'tower.leaderboard.ok': TowerLeaderboardPayload;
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
    } as ClientEnvelope;
  } catch {
    return null;
  }
}
