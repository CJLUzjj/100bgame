import { MongoClient, type Collection, type Db } from 'mongodb';
import { redactMongoUri } from '../config.js';
import { createLogger } from '../logger.js';
import type { AccountRecord, PlayerRecord } from './records.js';

const log = createLogger('mongo');

export interface CounterDoc {
  _id: string;
  seq: number;
}

export interface AccountDoc extends AccountRecord {
  /** 小写用户名，用于大小写不敏感唯一索引 */
  usernameLower: string;
}

export interface FriendRequestDoc {
  fromUid: number;
  toUid: number;
  createdAt: number;
}

export interface FriendshipDoc {
  /** 规范化：uidA < uidB */
  uidA: number;
  uidB: number;
  createdAt: number;
}

import type {
  MailAttachmentDTO,
  MailScope,
  PvpBattleLogDTO,
  PvpProfileDTO,
} from '../protocol.js';

export interface ArenaProfileDoc extends PvpProfileDTO {}

export interface ArenaBattleDoc extends PvpBattleLogDTO {}

/** 礼物赠送暂存表文档：送出后暂存于此，1 小时无人领取自动退回原持有者 */
export interface GiftTransferDoc {
  /** 唯一赠送码（例如 ABCD-EFGH，唯一索引） */
  code: string;
  senderUid: number;
  senderName: string;
  cardKey: string;
  wishId?: number;
  pastLife?: string;
  wasFavorite: boolean;
  wasGifted: boolean;
  status: 'pending' | 'claimed' | 'returned';
  createdAt: number;
  expiresAt: number;
  claimedByUid?: number;
  claimedByName?: string;
  claimedAt?: number;
  returnedAt?: number;
}

/** 系统邮件文档（指定玩家或全服邮件） */
export interface MailDoc {
  mailId: string;
  scope: MailScope;
  targetUid?: number;
  title: string;
  content: string;
  senderName: string;
  attachments: MailAttachmentDTO[];
  createdAt: number;
  expiresAt: number | null;
}

/** 玩家邮件状态文档（记录已读 / 已领取 / 已删除） */
export interface MailClaimDoc {
  mailId: string;
  uid: number;
  readAt?: number;
  claimedAt?: number;
  deletedAt?: number;
}

const UID_COUNTER_ID = 'player_uid';

/**
 * MongoDB 数据库连接与集合管理：
 * - `counters`:        持久化自增 ID 生成器（原子 `$inc` 生成全局唯一自增 `uid`）
 * - `accounts`:        账号与登录凭证表（以 `uid` 与 `usernameLower` 建唯一索引）
 * - `players`:         玩家档案与游戏存档表（以 `uid` 为唯一主键索引）
 * - `friend_requests`: 好友申请表
 * - `friendships`:     双向好友关系表（uidA < uidB 唯一索引）
 * - `arena_profiles`:  异步 PvP 竞技场防守阵容与积分表（uid 唯一索引，rating 降序索引）
 * - `arena_battles`:   异步 PvP 对战记录与回放种子表
 * - `gift_transfers`:  卡片赠送暂存表（code 唯一索引，1 小时超时自动退回原持有者）
 */
export class MongoDatabase {
  readonly client: MongoClient;
  private database: Db | null = null;

  constructor(
    private readonly uri: string,
    private readonly dbName: string,
    private readonly uidStart = 10001,
  ) {
    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
    });
  }

  get db(): Db {
    if (!this.database) throw new Error('MongoDatabase is not connected');
    return this.database;
  }

  get counters(): Collection<CounterDoc> {
    return this.db.collection<CounterDoc>('counters');
  }

  get accounts(): Collection<AccountDoc> {
    return this.db.collection<AccountDoc>('accounts');
  }

  get players(): Collection<PlayerRecord> {
    return this.db.collection<PlayerRecord>('players');
  }

  get friendRequests(): Collection<FriendRequestDoc> {
    return this.db.collection<FriendRequestDoc>('friend_requests');
  }

  get friendships(): Collection<FriendshipDoc> {
    return this.db.collection<FriendshipDoc>('friendships');
  }

  get arenaProfiles(): Collection<ArenaProfileDoc> {
    return this.db.collection<ArenaProfileDoc>('arena_profiles');
  }

  get arenaBattles(): Collection<ArenaBattleDoc> {
    return this.db.collection<ArenaBattleDoc>('arena_battles');
  }

  get giftTransfers(): Collection<GiftTransferDoc> {
    return this.db.collection<GiftTransferDoc>('gift_transfers');
  }

  get mails(): Collection<MailDoc> {
    return this.db.collection<MailDoc>('mails');
  }

  get mailClaims(): Collection<MailClaimDoc> {
    return this.db.collection<MailClaimDoc>('mail_claims');
  }

  async connect(): Promise<void> {
    await this.client.connect();
    this.database = this.client.db(this.dbName);
    await this.database.command({ ping: 1 });

    await Promise.all([
      this.accounts.createIndex({ uid: 1 }, { unique: true }),
      this.accounts.createIndex({ usernameLower: 1 }, { unique: true }),
      this.players.createIndex({ uid: 1 }, { unique: true }),
      this.friendRequests.createIndex({ fromUid: 1, toUid: 1 }, { unique: true }),
      this.friendRequests.createIndex({ toUid: 1, createdAt: -1 }),
      this.friendships.createIndex({ uidA: 1, uidB: 1 }, { unique: true }),
      this.friendships.createIndex({ uidA: 1 }),
      this.friendships.createIndex({ uidB: 1 }),
      this.arenaProfiles.createIndex({ uid: 1 }, { unique: true }),
      this.arenaProfiles.createIndex({ rating: -1, updatedAt: -1 }),
      this.arenaBattles.createIndex({ attackerUid: 1, at: -1 }),
      this.arenaBattles.createIndex({ defenderUid: 1, at: -1 }),
      this.giftTransfers.createIndex({ code: 1 }, { unique: true }),
      this.giftTransfers.createIndex({ status: 1, expiresAt: 1 }),
      this.giftTransfers.createIndex({ senderUid: 1, status: 1, createdAt: -1 }),
      this.mails.createIndex({ mailId: 1 }, { unique: true }),
      this.mails.createIndex({ scope: 1, createdAt: -1 }),
      this.mails.createIndex({ targetUid: 1, createdAt: -1 }),
      this.mailClaims.createIndex({ mailId: 1, uid: 1 }, { unique: true }),
      this.mailClaims.createIndex({ uid: 1 }),
    ]);

    // 初始化自增 UID 计数器（仅首次不存在时写入起始值 uidStart - 1，重启不会重置）
    await this.counters.updateOne(
      { _id: UID_COUNTER_ID },
      { $setOnInsert: { seq: Math.max(0, this.uidStart - 1) } },
      { upsert: true },
    );

    log.info(`connected to MongoDB ${redactMongoUri(this.uri)} (db: ${this.dbName})`);
  }

  /**
   * 原子获取下一个持久化自增玩家 UID
   */
  async nextUid(): Promise<number> {
    const doc = await this.counters.findOneAndUpdate(
      { _id: UID_COUNTER_ID },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    );
    if (!doc || typeof doc.seq !== 'number') {
      throw new Error('failed to allocate auto-increment uid');
    }
    return doc.seq;
  }

  async close(): Promise<void> {
    await this.client.close();
    this.database = null;
    log.info('MongoDB connection closed');
  }
}
