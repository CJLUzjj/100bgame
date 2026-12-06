/**
 * MongoDB 核心持久化记录类型（基础设施层，不依赖任何业务模块）
 */

export interface ResumeTokenRecord {
  hash: string;
  expiresAt: number;
}

/** 持久化的账号记录（存储在 MongoDB `accounts` 集合，通过自增 `uid` 唯一标识） */
export interface AccountRecord {
  uid: number;
  username: string;
  passwordHash: string;
  playerName: string;
  createdAt: number;
  lastLoginAt: number;
  resumeTokens?: ResumeTokenRecord[];
}

/** MongoDB `players` 集合中的玩家持久化文档结构 */
export interface PlayerRecord {
  uid: number;
  name: string;
  saveData: Record<string, unknown> | null;
  rev?: number;
  createdAt: number;
  updatedAt: number;
}
