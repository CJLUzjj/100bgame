import type { AccountDoc, MongoDatabase } from '../db/mongo.js';
import { createLogger } from '../logger.js';

const log = createLogger('accounts');

/** 持久化的账号记录（存储在 MongoDB `accounts` 集合，通过自增 `uid` 唯一标识） */
export interface AccountRecord {
  /** 玩家全局唯一持久化自增 ID，服务器通过 uid 索引玩家 */
  uid: number;
  /** 登录用户名（保留原始大小写用于展示） */
  username: string;
  /** 密码哈希（scrypt，详见 password.ts） */
  passwordHash: string;
  /** 玩家显示名字 */
  playerName: string;
  createdAt: number;
  lastLoginAt: number;
  /** 免密登录凭证（仅存 SHA-256 哈希），最多保留若干条，过期自动清理 */
  resumeTokens?: ResumeTokenRecord[];
}

export interface ResumeTokenRecord {
  hash: string;
  expiresAt: number;
}

function toRecord(doc: AccountDoc): AccountRecord {
  return {
    uid: doc.uid,
    username: doc.username,
    passwordHash: doc.passwordHash,
    playerName: doc.playerName,
    createdAt: doc.createdAt,
    lastLoginAt: doc.lastLoginAt,
    ...(doc.resumeTokens ? { resumeTokens: doc.resumeTokens } : {}),
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

/**
 * 基于 MongoDB 的账号仓库：
 * - 注册时通过 `mongo.nextUid()` 分配持久化自增 `uid`；
 * - 支持通过 `uid` 或大小写不敏感的 `username` 查询账号。
 */
export class AccountStore {
  constructor(private readonly mongo: MongoDatabase) {}

  static usernameKey(username: string): string {
    return username.trim().toLowerCase();
  }

  async count(): Promise<number> {
    return this.mongo.accounts.estimatedDocumentCount();
  }

  async findByUsername(username: string): Promise<AccountRecord | null> {
    const doc = await this.mongo.accounts.findOne({
      usernameLower: AccountStore.usernameKey(username),
    });
    return doc ? toRecord(doc) : null;
  }

  async findByUid(uid: number): Promise<AccountRecord | null> {
    if (!Number.isSafeInteger(uid) || uid <= 0) return null;
    const doc = await this.mongo.accounts.findOne({ uid });
    return doc ? toRecord(doc) : null;
  }

  /** 创建账号并生成持久化自增 uid；用户名已存在时返回 null */
  async create(input: { username: string; passwordHash: string; playerName: string }): Promise<AccountRecord | null> {
    const cleanUsername = input.username.trim();
    const usernameLower = AccountStore.usernameKey(cleanUsername);
    const existing = await this.mongo.accounts.findOne({ usernameLower });
    if (existing) return null;

    const uid = await this.mongo.nextUid();
    const now = Date.now();
    const doc: AccountDoc = {
      uid,
      username: cleanUsername,
      usernameLower,
      passwordHash: input.passwordHash,
      playerName: input.playerName,
      createdAt: now,
      lastLoginAt: now,
      resumeTokens: [],
    };
    try {
      await this.mongo.accounts.insertOne(doc);
      log.info(`created account ${cleanUsername} with uid=${uid}`);
      return toRecord(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) return null;
      throw err;
    }
  }

  async update(
    uid: number,
    patch: Partial<Omit<AccountRecord, 'uid' | 'username'>>,
  ): Promise<AccountRecord | null> {
    const updated = await this.mongo.accounts.findOneAndUpdate(
      { uid },
      { $set: patch },
      { returnDocument: 'after' },
    );
    return updated ? toRecord(updated) : null;
  }
}
