import type { AccountRecord } from '../account/accountStore.js';
import type { MongoDatabase } from '../db/mongo.js';
import { createLogger } from '../logger.js';
import { createEmptySaveData, Player } from './player.js';

const log = createLogger('players');

/** MongoDB `players` 集合中的玩家持久化文档结构 */
export interface PlayerRecord {
  /** 玩家唯一自增 ID（唯一索引） */
  uid: number;
  /** 玩家显示名称 */
  name: string;
  /** 游戏完整存档（SaveData JSON 对象；新注册尚未存档时为 null） */
  saveData: Record<string, unknown> | null;
  /** 存档版本号（旧文档无此字段时默认为 0） */
  rev?: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * 玩家仓库与在线玩家索引管理器：
 * - 通过 `uid` 索引所有在线 `Player` 对象；
 * - 注册时在 MongoDB 初始化玩家记录；
 * - 登录时按 `uid` 从 MongoDB 读取存档（登录读档）；
 * - 下线时按 `uid` 将玩家最新存档写入 MongoDB（下线存档），并对同一 `uid` 串行化读写，防止刷新重连竞态。
 */
export class PlayerStore {
  /** 在线玩家表：uid -> Player */
  private readonly onlineByUid = new Map<number, Player>();
  /** 同一 uid 的异步存档写入链，保证下线存档完成后才允许下一次登录读档 */
  private readonly writeChains = new Map<number, Promise<void>>();

  constructor(private readonly mongo: MongoDatabase) {}

  /** 通过 uid 获取当前在线的 Player */
  getOnlineByUid(uid: number): Player | undefined {
    return this.onlineByUid.get(uid);
  }

  /** 获取当前全部在线的 Player 列表 */
  getOnlinePlayers(): Player[] {
    return Array.from(this.onlineByUid.values());
  }

  get onlineCount(): number {
    return this.onlineByUid.size;
  }

  /** 注册成功时初始化玩家文档并返回 Player */
  async createForAccount(account: AccountRecord): Promise<Player> {
    await this.waitPendingWrite(account.uid);
    const now = Date.now();
    const doc: PlayerRecord = {
      uid: account.uid,
      name: account.playerName,
      saveData: null,
      rev: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.mongo.players.updateOne(
      { uid: account.uid },
      { $setOnInsert: doc },
      { upsert: true },
    );
    log.info(`initialized player record uid=${account.uid} (${account.playerName})`);
    return new Player(account.uid, account.playerName, null, now, 0);
  }

  /** 登录/恢复会话时按 uid 从 MongoDB 读取玩家存档 */
  async loadForAccount(account: AccountRecord): Promise<Player> {
    await this.waitPendingWrite(account.uid);
    const doc = await this.mongo.players.findOne({ uid: account.uid });
    if (!doc) {
      return this.createForAccount(account);
    }
    const name = account.playerName || doc.name;
    const rev = typeof doc.rev === 'number' && Number.isSafeInteger(doc.rev) && doc.rev >= 0 ? doc.rev : 0;
    log.info(
      `loaded player save uid=${account.uid} (${name}, hasSave=${doc.saveData !== null}, rev=${rev})`,
    );
    return new Player(account.uid, name, doc.saveData ?? null, doc.updatedAt, rev);
  }

  /** 标记玩家上线并加入 uid 索引表 */
  bindOnline(player: Player): void {
    this.onlineByUid.set(player.uid, player);
  }

  /**
   * 玩家下线（断线 / 登出 / 被顶下线）：从在线表移除并将最新存档持久化到 MongoDB
   */
  saveOnOffline(player: Player): Promise<void> {
    if (this.onlineByUid.get(player.uid) === player) {
      this.onlineByUid.delete(player.uid);
    }
    return this.enqueueSave(player, 'offline');
  }

  /** 立即持久化指定玩家存档（如关服保存） */
  flushPlayer(player: Player): Promise<void> {
    return this.enqueueSave(player, 'flush');
  }

  /** 定时将所有存在未落盘变更（dirty）的在线玩家存档写入 MongoDB，降低异常强杀（如 SIGKILL）丢档风险 */
  async flushDirty(): Promise<number> {
    const tasks: Promise<void>[] = [];
    for (const player of this.onlineByUid.values()) {
      if (!player.dirty) continue;
      // 若该玩家已有写入任务在途，跳过本轮避免排队堆积
      if (this.writeChains.has(player.uid)) continue;
      tasks.push(this.enqueueSave(player, 'autosave'));
    }
    if (!tasks.length) return 0;
    await Promise.allSettled(tasks);
    return tasks.length;
  }

  /** 关服时将所有在线玩家存档落盘并等待全部写入完成 */
  async flushAll(reason = 'shutdown'): Promise<{ saved: number; failed: number }> {
    const tasks: Promise<boolean>[] = [];
    const queuedUids = new Set<number>();
    for (const player of this.onlineByUid.values()) {
      queuedUids.add(player.uid);
      tasks.push(
        this.enqueueSave(player, reason)
          .then(() => true)
          .catch(() => false),
      );
    }
    for (const [uid, chain] of this.writeChains.entries()) {
      if (queuedUids.has(uid)) continue;
      tasks.push(
        chain
          .then(() => true)
          .catch(() => false),
      );
    }
    const results = await Promise.all(tasks);
    const saved = results.filter(Boolean).length;
    const failed = results.length - saved;
    if (results.length > 0) {
      log.info(`flushAll(${reason}) completed: saved=${saved}, failed=${failed}`);
    }
    return { saved, failed };
  }

  /**
   * 赠送超时未领取时，将卡片安全退回给原持有者：
   * - 在线玩家：直接修改内存 Player 并立刻刷盘，返回最新 rev 供主动推送给客户端；
   * - 离线玩家：串行挂接到该 uid 的写入链上更新 MongoDB 存档并递增 rev，避免与下线写盘或重新登录读档竞态。
   */
  async returnGiftCard(
    uid: number,
    card: {
      cardKey: string;
      wishId?: number;
      pastLife?: string;
      wasFavorite: boolean;
      wasGifted: boolean;
    },
  ): Promise<{ online: boolean; rev: number; updatedAt: number }> {
    const applyCard = (save: Record<string, unknown>) => {
      const keys = Array.isArray(save.keys) ? (save.keys as string[]) : ((save.keys = []) as string[]);
      if (!keys.includes(card.cardKey)) keys.push(card.cardKey);

      if (card.wasFavorite) {
        const favs = Array.isArray(save.favorites)
          ? (save.favorites as string[])
          : ((save.favorites = []) as string[]);
        if (!favs.includes(card.cardKey)) favs.push(card.cardKey);
      }
      if (card.wasGifted) {
        const gifted = Array.isArray(save.gifted)
          ? (save.gifted as string[])
          : ((save.gifted = []) as string[]);
        if (!gifted.includes(card.cardKey)) gifted.push(card.cardKey);
      }
      if (card.wishId !== undefined && card.wishId > 0) {
        const wishes =
          save.cardWishes && typeof save.cardWishes === 'object' && !Array.isArray(save.cardWishes)
            ? (save.cardWishes as Record<string, number>)
            : ((save.cardWishes = {}) as Record<string, number>);
        wishes[card.cardKey] = card.wishId;
      }
      if (card.pastLife) {
        const pastLives =
          save.pastLives && typeof save.pastLives === 'object' && !Array.isArray(save.pastLives)
            ? (save.pastLives as Record<string, string>)
            : ((save.pastLives = {}) as Record<string, string>);
        pastLives[card.cardKey] = card.pastLife;
      }
    };

    const online = this.onlineByUid.get(uid);
    if (online) {
      online.mutateSave(applyCard);
      await this.flushPlayer(online);
      return { online: true, rev: online.rev, updatedAt: online.updatedAt };
    }

    const prev = this.writeChains.get(uid) ?? Promise.resolve();
    let result: { online: boolean; rev: number; updatedAt: number } = {
      online: false,
      rev: 0,
      updatedAt: Date.now(),
    };

    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const nowOnline = this.onlineByUid.get(uid);
        if (nowOnline) {
          nowOnline.mutateSave(applyCard);
          const now = Date.now();
          await this.mongo.players.updateOne(
            { uid },
            {
              $set: {
                name: nowOnline.name,
                saveData: nowOnline.saveData,
                rev: nowOnline.rev,
                updatedAt: now,
              },
            },
            { upsert: true },
          );
          nowOnline.dirty = false;
          result = { online: true, rev: nowOnline.rev, updatedAt: nowOnline.updatedAt };
          return;
        }

        const doc = await this.mongo.players.findOne({ uid });
        const saveData =
          doc?.saveData && typeof doc.saveData === 'object' && !Array.isArray(doc.saveData)
            ? ({ ...doc.saveData } as Record<string, unknown>)
            : createEmptySaveData();
        applyCard(saveData);
        const curRev =
          typeof doc?.rev === 'number' && Number.isSafeInteger(doc.rev) && doc.rev >= 0 ? doc.rev : 0;
        const nextRev = curRev + 1;
        const now = Date.now();
        await this.mongo.players.updateOne(
          { uid },
          {
            $set: {
              saveData,
              rev: nextRev,
              updatedAt: now,
            },
          },
        );
        result = { online: false, rev: nextRev, updatedAt: now };
        log.info(`returned expired gift card ${card.cardKey} to offline uid=${uid} (rev=${nextRev})`);
      })
      .finally(() => {
        if (this.writeChains.get(uid) === next) {
          this.writeChains.delete(uid);
        }
      });

    this.writeChains.set(uid, next);
    await next;
    return result;
  }

  private async waitPendingWrite(uid: number): Promise<void> {
    const pending = this.writeChains.get(uid);
    if (pending) await pending.catch(() => undefined);
  }

  private enqueueSave(player: Player, reason: string): Promise<void> {
    const uid = player.uid;
    const prev = this.writeChains.get(uid) ?? Promise.resolve();
    // 拷贝当前快照引用与版本号；若写盘期间又有新变更，不清除 dirty 标记
    const snapshot = player.saveData;
    const name = player.name;
    const rev = player.rev;
    const now = Date.now();

    const next = prev
      .catch(() => undefined)
      .then(async () => {
        await this.mongo.players.updateOne(
          { uid },
          {
            $set: {
              name,
              saveData: snapshot,
              rev,
              updatedAt: now,
            },
            $setOnInsert: {
              createdAt: now,
            },
          },
          { upsert: true },
        );
        if (player.rev === rev) {
          player.dirty = false;
        }
        log.info(
          `saved player uid=${uid} (${name}) on ${reason} (hasSave=${snapshot !== null}, rev=${rev})`,
        );
      })
      .catch((err: unknown) => {
        log.error(`failed to save player uid=${uid} on ${reason}`, err);
        throw err;
      })
      .finally(() => {
        if (this.writeChains.get(uid) === next) {
          this.writeChains.delete(uid);
        }
      });

    this.writeChains.set(uid, next);
    return next;
  }
}
