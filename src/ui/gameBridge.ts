import type {
  AnnouncementDTO,
  ClientPayloadMap,
  ForgeItemId,
  GiftEventPayload,
  GiftTransferDTO,
  IncrementalMutation,
  PlayerDTO,
  PlayerShowcaseDTO,
  PlayerSummaryDTO,
  PvpOpponentDTO,
  PvpProfileDTO,
  PvpReportResultPayload,
  PvpSlotCardDTO,
  PvpStatePayload,
  ServerPayloadMap,
  SocialEventPayload,
  SocialListPayload,
  SocialSearchPayload,
  TowerLeaderboardPayload,
  WorldBroadcastPayload,
} from '../../shared/protocol/index.js';
import type { LangCode } from '../types';

export type BootStageKey = 'bundle' | 'lang' | 'world' | 'render' | 'sync' | 'ready';

export interface BootProgressEvent {
  /** 0 - 100 */
  percent: number;
  stage: BootStageKey;
}

export interface SocialActionResult {
  action: 'request_sent' | 'friend_added' | 'request_declined' | 'friend_removed';
  uid: number;
  player?: PlayerSummaryDTO;
}

export interface SocialTransport {
  isOnline: () => boolean;
  getMe: () => { uid: number; name: string; username: string | null } | null;
  openLoginGate: () => void;
  getSocialList: () => Promise<SocialListPayload>;
  getRecommendedFriends: () => Promise<PlayerSummaryDTO[]>;
  searchPlayer: (uid: number) => Promise<SocialSearchPayload>;
  sendFriendRequest: (toUid: number) => Promise<SocialActionResult>;
  respondFriendRequest: (fromUid: number, accept: boolean) => Promise<SocialActionResult>;
  removeFriend: (friendUid: number) => Promise<SocialActionResult>;
  getPlayerShowcase: (uid: number) => Promise<PlayerShowcaseDTO>;
  onWorldBroadcast: (fn: (payload: WorldBroadcastPayload) => void) => () => void;
  onSocialEvent: (fn: (payload: SocialEventPayload) => void) => () => void;
}

export interface PvpTransport {
  isOnline: () => boolean;
  getMe: () => { uid: number; name: string; username: string | null } | null;
  openLoginGate: () => void;
  getPvpState: () => Promise<PvpStatePayload>;
  savePvpDefense: (defenseLineup: PvpSlotCardDTO[], totalCost: number) => Promise<PvpProfileDTO>;
  matchPvpOpponents: (excludeUids?: number[]) => Promise<PvpOpponentDTO[]>;
  getPvpOpponent: (uid: number) => Promise<PvpOpponentDTO | null>;
  reportPvpBattle: (payload: ClientPayloadMap['pvp.report']) => Promise<PvpReportResultPayload>;
  getTowerLeaderboard?: () => Promise<TowerLeaderboardPayload>;
}

export interface AuthorityTransport {
  isOnline: () => boolean;
  pullSave: (initSettings?: { guideSeen?: boolean; sound?: boolean }) => Promise<PlayerDTO>;
  preparePack: (packKey: string, name?: string) => Promise<ServerPayloadMap['pack.prepare.ok']>;
  openPack: (packKey: string, count?: number, name?: string) => Promise<ServerPayloadMap['pack.open.ok']>;
  selectPack: (currentPack: string) => Promise<ServerPayloadMap['pack.select.ok']>;
  openChests: (count?: number) => Promise<ServerPayloadMap['chest.open.ok']>;
  restockMarket: () => Promise<ServerPayloadMap['market.restock.ok']>;
  claimMarket: (kind: 'gold' | 'base' | 'offer', offerIndex?: number) => Promise<ServerPayloadMap['market.claim.ok']>;
  unlockTrophies: () => Promise<ServerPayloadMap['trophy.unlock.ok']>;
  bumpTrophy: (field: 'shares') => Promise<ServerPayloadMap['trophy.bump.ok']>;
  forgeConvert: (keys: string[], allowForged?: boolean) => Promise<ServerPayloadMap['forge.convert.ok']>;
  forgeCraft: (itemId: ForgeItemId, count?: number) => Promise<ServerPayloadMap['forge.craft.ok']>;
  forgeStrike: (
    cardKey: string,
    opts?: { lucky?: boolean; steady?: boolean; protect?: boolean },
  ) => Promise<ServerPayloadMap['forge.strike.ok']>;
  forgeSpark: (cardKey: string) => Promise<ServerPayloadMap['forge.spark.ok']>;
  forgeInherit: (sourceKey: string, targetKey: string) => Promise<ServerPayloadMap['forge.inherit.ok']>;
}

export interface GiftTransport {
  isOnline: () => boolean;
  openLoginGate: () => void;
  sendGift: (key: string) => Promise<{ transfer: GiftTransferDTO; rev: number; updatedAt: number }>;
  lookupGift: (code: string) => Promise<{ transfer: GiftTransferDTO; alreadyOwned: boolean }>;
  claimGift: (code: string) => Promise<ServerPayloadMap['gift.claim.ok']>;
  listGifts: () => Promise<{ pending: GiftTransferDTO[]; history: GiftTransferDTO[] }>;
  onGiftEvent: (fn: (payload: GiftEventPayload) => void) => () => void;
}

export interface MailTransport {
  isOnline: () => boolean;
  openLoginGate: () => void;
  listMails: () => Promise<ServerPayloadMap['mail.list.ok']>;
  readMail: (mailId: string) => Promise<ServerPayloadMap['mail.read.ok']>;
  claimMail: (mailId: string) => Promise<ServerPayloadMap['mail.claim.ok']>;
  claimAllMails: () => Promise<ServerPayloadMap['mail.claimAll.ok']>;
  deleteMail: (mailId: string) => Promise<ServerPayloadMap['mail.delete.ok']>;
  onMailNew: (fn: (payload: ServerPayloadMap['mail.new']) => void) => () => void;
}

export interface GameRuntimeBridge {
  serializeSave: () => Record<string, unknown>;
  setOnlineSyncHandler: (handler: ((snapshot: Record<string, unknown>) => void) | null) => void;
  setOnlineMutationHandler: (handler: ((mutation: IncrementalMutation) => void) | null) => void;
  attachAuthorityTransport: (transport: AuthorityTransport) => void;
  attachSocialTransport: (transport: SocialTransport) => void;
  attachPvpTransport: (transport: PvpTransport) => void;
  attachGiftTransport: (transport: GiftTransport) => void;
  attachMailTransport: (transport: MailTransport) => void;
  onAuthStateChanged: () => void;
  showAnnouncement?: (announcement: AnnouncementDTO) => void;
  switchToOnlineSave: (remoteSave: Record<string, unknown> | null | undefined) => boolean;
  onSaveReloaded: () => void;
  openLanguageDialog: () => void;
  setLang: (code: LangCode) => Promise<void>;
  playSfx: (name: 'nav' | 'tick') => void;
}

export interface GameLoaderController {
  /** 获取当前进度快照 */
  getProgress: () => BootProgressEvent;
  /** 订阅加载进度变更，返回取消订阅函数 */
  onProgress: (listener: (ev: BootProgressEvent) => void) => () => void;
  /** 同步获取已就绪的 bridge（尚未加载完则返回 null） */
  getBridge: () => GameRuntimeBridge | null;
  /** 确保游戏主模块已下载并完成初始化（支持失败后重试） */
  ensureReady: () => Promise<GameRuntimeBridge>;
}
