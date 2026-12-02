import { MongoClient, type Collection, type Db } from 'mongodb';
import type { AccountRecord } from '../account/accountStore.js';
import { redactMongoUri } from '../config.js';
import { createLogger } from '../logger.js';
import type { PlayerRecord } from '../player/playerStore.js';

const log = createLogger('mongo');

export interface CounterDoc {
  _id: string;
  seq: number;
}

export interface AccountDoc extends AccountRecord {
  /** 小写用户名，用于大小写不敏感唯一索引 */
  usernameLower: string;
}

const UID_COUNTER_ID = 'player_uid';

/**
 * MongoDB 数据库连接与集合管理：
 * - `counters`: 持久化自增 ID 生成器（原子 `$inc` 生成全局唯一自增 `uid`）
 * - `accounts`: 账号与登录凭证表（以 `uid` 与 `usernameLower` 建唯一索引）
 * - `players`:  玩家档案与游戏存档表（以 `uid` 为唯一主键索引）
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

  async connect(): Promise<void> {
    await this.client.connect();
    this.database = this.client.db(this.dbName);
    await this.database.command({ ping: 1 });

    await Promise.all([
      this.accounts.createIndex({ uid: 1 }, { unique: true }),
      this.accounts.createIndex({ usernameLower: 1 }, { unique: true }),
      this.players.createIndex({ uid: 1 }, { unique: true }),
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
