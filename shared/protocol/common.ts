/**
 * 玩家档案与增量 RPC 共享基础数据结构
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
