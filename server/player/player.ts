import type { PlayerDTO } from '../protocol.js';

/**
 * 玩家运行时对象（服务器在内存中通过 `uid` 索引在线玩家）。
 * - 登录时从 MongoDB 加载存档构建 Player；
 * - 在线期间接收客户端同步的最新存档状态保存在内存中；
 * - 下线（断线 / 登出 / 被顶号 / 关服）时将内存存档持久化回 MongoDB。
 */
export class Player {
  /** 是否存在尚未落盘的变更 */
  dirty = false;
  updatedAt: number;

  constructor(
    /** 玩家全局唯一自增 ID（服务器主键索引） */
    readonly uid: number,
    public name: string,
    public saveData: Record<string, unknown> | null = null,
    updatedAt = Date.now(),
  ) {
    this.updatedAt = updatedAt;
  }

  updateSave(saveData: Record<string, unknown>): void {
    this.saveData = saveData;
    this.updatedAt = Date.now();
    this.dirty = true;
  }

  toDTO(): PlayerDTO {
    return {
      uid: this.uid,
      name: this.name,
      saveData: this.saveData,
    };
  }
}
