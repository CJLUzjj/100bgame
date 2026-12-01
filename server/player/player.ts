import type { AccountRecord } from '../account/accountStore.js';
import type { PlayerDTO } from '../protocol.js';

/**
 * 玩家运行时对象。
 * 迁移阶段一：仅包含玩家名字；后续阶段将逐步迁入 `src/core/save.ts` 中的存档状态
 * （卡牌收藏、货币、保底计数、奖杯进度等），并在此处提供领域操作方法。
 */
export class Player {
  constructor(
    /** 所属账号 ID，同时作为玩家存档主键 */
    readonly accountId: string,
    public name: string,
  ) {}

  /** 从账号记录创建或加载 Player（阶段一数据全部来自账号记录） */
  static fromAccount(account: AccountRecord): Player {
    return new Player(account.id, account.playerName);
  }

  toDTO(): PlayerDTO {
    return { name: this.name };
  }
}
