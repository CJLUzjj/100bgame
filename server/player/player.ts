import type { PlayerDTO } from '../protocol.js';

export function createEmptySaveData(): Record<string, unknown> {
  return {
    keys: [],
    favorites: [],
    pending: null,
    draws: 0,
    sound: true,
    guideSeen: false,
    wishHistory: [],
    cardWishes: {},
    drama: { left: [], targets: [], queue: [] },
    packs: { 'base:1': 10 },
    baseLimited: true,
    chests: 0,
    pity: { off: false, boost: 0 },
    pitySR: { off: false, boost: 0 },
    urPity: 0,
    currentPack: 'base:1',
    market: null,
    gifted: [],
    pastLives: {},
    nameOverrides: {},
    freeUsed: [],
    giftDay: null,
    trophy: { seen: {}, n: {}, kinds: [], day: '' },
    level: { lv: 1, charge: 0, tints: [] },
    parked: {},
  };
}

/**
 * 玩家运行时对象（服务器在内存中通过 `uid` 索引在线玩家）。
 * - 登录时从 MongoDB 加载存档构建 Player；
 * - 在线期间接收客户端各触发点的增量 RPC（或兜底全量同步）实时更新内存存档；
 * - 下线（断线 / 登出 / 被顶号 / 关服）时将内存存档持久化回 MongoDB。
 */
export class Player {
  /** 是否存在尚未落盘的变更 */
  dirty = false;
  updatedAt: number;
  /** 存档版本号（每次全量或增量同步递增） */
  rev: number;

  constructor(
    /** 玩家全局唯一自增 ID（服务器主键索引） */
    readonly uid: number,
    public name: string,
    public saveData: Record<string, unknown> | null = null,
    updatedAt = Date.now(),
    rev = 0,
  ) {
    this.updatedAt = updatedAt;
    this.rev = Number.isSafeInteger(rev) && rev >= 0 ? rev : 0;
  }

  updateSave(saveData: Record<string, unknown>): void {
    this.saveData = saveData;
    this.rev += 1;
    this.updatedAt = Date.now();
    this.dirty = true;
  }

  /** 确保内存存档已初始化为对象（处理尚未全量初始化的新账号直接收到增量 RPC 的情况） */
  ensureSaveData(): Record<string, unknown> {
    if (!this.saveData || typeof this.saveData !== 'object' || Array.isArray(this.saveData)) {
      this.saveData = createEmptySaveData();
    }
    return this.saveData;
  }

  /** 对内存存档应用一次增量变更并递增版本号、刷新脏标记与时间戳 */
  mutateSave(mutator: (save: Record<string, unknown>) => void): void {
    const save = this.ensureSaveData();
    mutator(save);
    this.rev += 1;
    this.updatedAt = Date.now();
    this.dirty = true;
  }

  toDTO(): PlayerDTO {
    return {
      uid: this.uid,
      name: this.name,
      saveData: this.saveData,
      rev: this.rev,
    };
  }
}
