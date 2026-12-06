/**
 * WebSocket Client <-> Server 消息信封、请求/响应映射与原始消息解析
 */
import type { ForgeOutcome } from '../rules/forge.js';
import type { ForgeItemId, ForgeSaveState } from '../types.js';
export type { ForgeItemId };
import type {
  DramaDTO,
  LevelDTO,
  MarketDTO,
  OpenedCardDTO,
  PendingPackDTO,
  PityDTO,
  PlayerDTO,
  TrophySnapshotDTO,
  TrophyUnlockItemDTO,
} from './common.js';
import type { AuthSuccessPayload, ErrorCode } from './errors.js';
import type { GiftEventPayload, GiftTransferDTO } from './gift.js';
import type { MailItemDTO, MailNewPayload } from './mail.js';
import type {
  PvpOpponentDTO,
  PvpProfileDTO,
  PvpReportResultPayload,
  PvpSlotCardDTO,
  PvpStatePayload,
  TowerLeaderboardPayload,
} from './pvp.js';
import type {
  PlayerShowcaseDTO,
  PlayerSummaryDTO,
  SocialEventPayload,
  SocialListPayload,
  SocialSearchPayload,
  WorldBroadcastPayload,
} from './social.js';

export interface ClientPayloadMap {
  'session.ping': { clientTime: number };
  'auth.register': { username: string; password: string; playerName?: string };
  'auth.login': { username: string; password: string };
  'auth.resume': { token: string };
  'auth.logout': Record<string, never>;
  'player.sync': { initSettings?: { guideSeen?: boolean; sound?: boolean } };

  'pack.prepare': { packKey: string; name?: string };
  'pack.open': { packKey: string; count?: number; name?: string };
  'pack.select': { currentPack: string };
  'chest.open': { count?: number };
  'card.favorite': { key: string; favorite: boolean };
  'market.restock': Record<string, never>;
  'market.claim': { kind: 'gold' | 'base' | 'offer'; offerIndex?: number };
  'trophy.unlock': Record<string, never>;
  'trophy.bump': { field: 'shares' };
  'settings.guide': { guideSeen: boolean };
  'settings.sound': { sound: boolean };

  'gift.send': { key: string };
  'gift.lookup': { code: string };
  'gift.claim': { code: string };
  'gift.list': Record<string, never>;

  'social.list': Record<string, never>;
  'social.search': { uid: number };
  'social.request.send': { toUid: number };
  'social.request.respond': { fromUid: number; accept: boolean };
  'social.friend.remove': { friendUid: number };
  'social.showcase': { uid: number };
  'social.recommend': Record<string, never>;

  'pvp.save': { pvp: Record<string, unknown> };
  'pvp.state': Record<string, never>;
  'pvp.defense.save': { defenseLineup: PvpSlotCardDTO[]; totalCost?: number };
  'pvp.match': { excludeUids?: number[] };
  'pvp.opponent': { uid: number };
  'pvp.report': {
    opponentUid: number;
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
  'tower.leaderboard': Record<string, never>;
  'mail.list': Record<string, never>;
  'mail.read': { mailId: string };
  'mail.claim': { mailId: string };
  'mail.claimAll': Record<string, never>;
  'mail.delete': { mailId: string };
  'forge.convert': { keys: string[]; allowForged?: boolean };
  'forge.craft': { itemId: ForgeItemId; count?: number };
  'forge.strike': { cardKey: string; lucky?: boolean; steady?: boolean; protect?: boolean };
  'forge.spark': { cardKey: string };
  'forge.inherit': { sourceKey: string; targetKey: string };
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

export interface ServerPayloadMap {
  'session.welcome': { sessionId: string; serverTime: number };
  'session.pong': { clientTime: number; serverTime: number };
  'session.kicked': { reason: string };
  'auth.ok': AuthSuccessPayload;
  'auth.loggedOut': { sessionId: string };
  'player.synced': { updatedAt: number; rev: number; action?: IncrementalRpcType };
  'player.sync.ok': { player: PlayerDTO; updatedAt: number };
  'pack.prepare.ok': {
    currentPack: string;
    pending: PendingPackDTO;
    parked: Record<string, PendingPackDTO>;
    rev: number;
    updatedAt: number;
  };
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
  'pack.select.ok': {
    currentPack: string;
    pending: PendingPackDTO | null;
    parked: Record<string, PendingPackDTO>;
    rev: number;
    updatedAt: number;
  };
  'chest.open.ok': {
    openedPacks: string[];
    chests: number;
    packs: Record<string, number>;
    currentPack: string;
    rev: number;
    updatedAt: number;
  };
  'market.restock.ok': {
    market: MarketDTO;
    serverTime: number;
    rev: number;
    updatedAt: number;
  };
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
  'trophy.unlock.ok': {
    trophy: TrophySnapshotDTO;
    level: LevelDTO;
    chests: number;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  'trophy.bump.ok': {
    trophy: TrophySnapshotDTO;
    level: LevelDTO;
    chests: number;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  'gift.send.ok': { transfer: GiftTransferDTO; rev: number; updatedAt: number };
  'gift.lookup.ok': { transfer: GiftTransferDTO; alreadyOwned: boolean };
  'gift.claim.ok': {
    transfer: GiftTransferDTO;
    level: LevelDTO;
    chests: number;
    trophyN: Record<string, number>;
    unlockedTrophies: TrophyUnlockItemDTO[];
    rev: number;
    updatedAt: number;
  };
  'gift.list.ok': { pending: GiftTransferDTO[]; history: GiftTransferDTO[] };
  'gift.event': GiftEventPayload;
  'social.list.ok': SocialListPayload;
  'social.recommend.ok': { recommendations: PlayerSummaryDTO[] };
  'social.search.ok': SocialSearchPayload;
  'social.showcase.ok': PlayerShowcaseDTO;
  'social.ok': {
    action: 'request_sent' | 'friend_added' | 'request_declined' | 'friend_removed';
    uid: number;
    player?: PlayerSummaryDTO;
  };
  'world.broadcast': WorldBroadcastPayload;
  'social.event': SocialEventPayload;
  'pvp.state.ok': PvpStatePayload;
  'pvp.defense.ok': { profile: PvpProfileDTO };
  'pvp.match.ok': { opponents: PvpOpponentDTO[] };
  'pvp.opponent.ok': { opponent: PvpOpponentDTO | null };
  'pvp.report.ok': PvpReportResultPayload;
  'tower.leaderboard.ok': TowerLeaderboardPayload;
  'mail.list.ok': {
    mails: MailItemDTO[];
    unreadCount: number;
  };
  'mail.read.ok': {
    mailId: string;
    readAt: number;
    unreadCount: number;
  };
  'mail.claim.ok': {
    mailId: string;
    claimedAt: number;
    packs: Record<string, number>;
    chests: number;
    forgeMaterials?: number;
    currentPack: string;
    unreadCount: number;
    rev: number;
    updatedAt: number;
  };
  'mail.claimAll.ok': {
    claimedIds: string[];
    packs: Record<string, number>;
    chests: number;
    forgeMaterials?: number;
    currentPack: string;
    unreadCount: number;
    rev: number;
    updatedAt: number;
  };
  'mail.delete.ok': {
    mailId: string;
    unreadCount: number;
  };
  'mail.new': MailNewPayload;
  'forge.convert.ok': {
    removedKeys: string[];
    gainedMaterials: number;
    refundMaterials: number;
    forge: ForgeSaveState;
    rev: number;
    updatedAt: number;
  };
  'forge.craft.ok': {
    itemId: ForgeItemId;
    count: number;
    spentMaterials: number;
    forge: ForgeSaveState;
    rev: number;
    updatedAt: number;
  };
  'forge.strike.ok': {
    cardKey: string;
    outcome: ForgeOutcome;
    prevLevel: number;
    newLevel: number;
    spentMaterials: number;
    wasFrenzy: boolean;
    triggeredFrenzy: boolean;
    protectedBreak: boolean;
    steadiedDamage: boolean;
    forge: ForgeSaveState;
    rev: number;
    updatedAt: number;
  };
  'forge.spark.ok': {
    cardKey: string;
    streak: number;
    frenzyLeft: number;
    triggeredFrenzy: boolean;
    forge: ForgeSaveState;
    rev: number;
    updatedAt: number;
  };
  'forge.inherit.ok': {
    sourceKey: string;
    targetKey: string;
    transferredLevel: number;
    forge: ForgeSaveState;
    rev: number;
    updatedAt: number;
  };
  error: {
    code: ErrorCode;
    message: string;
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
