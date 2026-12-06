import { randomBytes } from 'node:crypto';
import type { GiftTransferDoc, MongoDatabase } from '../db/mongo.js';
import { createLogger } from '../logger.js';
import type { Player } from '../player/player.js';
import type { PlayerStore } from '../player/playerStore.js';
import { loadPerson } from '../../shared/gen/generator.js';
import { applyExpForTiers, checkAndUnlockTrophies, ensureChests, ensureCodex, ensureLevel, ensureTrophy } from '../game/authority.js';
import type { Notifier } from '../infra/notifier.js';
import type { GiftTransferDTO, LevelDTO, TrophyUnlockItemDTO } from '../protocol.js';

const log = createLogger('gift');

/** 与前端 giftSeal 一致的无歧义 Base32 字符表（不含 0/1/I/O） */
const GIFT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const GIFT_CODE_LEN = 8;

/** 规范化用户输入的 8 位赠送码，合法返回 `XXXX-XXXX`，否则返回 null */
export function normalizeGiftCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');
  if (clean.length !== GIFT_CODE_LEN) return null;
  for (const ch of clean) {
    if (!GIFT_CODE_ALPHABET.includes(ch)) return null;
  }
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

function generateGiftCode(): string {
  const bytes = randomBytes(GIFT_CODE_LEN);
  let out = '';
  for (let i = 0; i < GIFT_CODE_LEN; i++) {
    out += GIFT_CODE_ALPHABET[bytes[i]! & 31]!;
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function toDTO(doc: GiftTransferDoc): GiftTransferDTO {
  return {
    code: doc.code,
    senderUid: doc.senderUid,
    senderName: doc.senderName,
    cardKey: doc.cardKey,
    ...(doc.wishId !== undefined ? { wishId: doc.wishId } : {}),
    ...(doc.pastLife !== undefined ? { pastLife: doc.pastLife } : {}),
    wasFavorite: doc.wasFavorite,
    wasGifted: doc.wasGifted,
    status: doc.status,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    ...(doc.claimedByUid !== undefined ? { claimedByUid: doc.claimedByUid } : {}),
    ...(doc.claimedByName !== undefined ? { claimedByName: doc.claimedByName } : {}),
    ...(doc.claimedAt !== undefined ? { claimedAt: doc.claimedAt } : {}),
    ...(doc.returnedAt !== undefined ? { returnedAt: doc.returnedAt } : {}),
  };
}

function ensureArray<T>(obj: Record<string, unknown>, key: string): T[] {
  const cur = obj[key];
  if (Array.isArray(cur)) return cur as T[];
  const arr: T[] = [];
  obj[key] = arr;
  return arr;
}

function ensureMap<T>(obj: Record<string, unknown>, key: string): Record<string, T> {
  const cur = obj[key];
  if (cur && typeof cur === 'object' && !Array.isArray(cur)) return cur as Record<string, T>;
  const map: Record<string, T> = {};
  obj[key] = map;
  return map;
}

function ensureTrophyN(save: Record<string, unknown>): Record<string, number> {
  let trophy = save.trophy as Record<string, unknown> | undefined;
  if (!trophy || typeof trophy !== 'object' || Array.isArray(trophy)) {
    trophy = { seen: {}, n: {}, kinds: [], day: '' };
    save.trophy = trophy;
  }
  if (!trophy.n || typeof trophy.n !== 'object' || Array.isArray(trophy.n)) {
    trophy.n = {};
  }
  return trophy.n as Record<string, number>;
}

/** 检查存档内的 PvP 攻防阵容是否包含指定卡片 */
function hasCardInSavePvpLineups(save: Record<string, unknown>, cardKey: string): boolean {
  const pvp = save.pvp;
  if (!pvp || typeof pvp !== 'object' || Array.isArray(pvp)) return false;
  const p = pvp as Record<string, unknown>;
  for (const field of ['attackLineup', 'defenseLineup'] as const) {
    const arr = p[field];
    if (!Array.isArray(arr)) continue;
    for (const slot of arr) {
      if (slot && typeof slot === 'object' && (slot as { key?: unknown }).key === cardKey) {
        return true;
      }
    }
  }
  return false;
}

export type GiftSendResult =
  | { ok: true; transfer: GiftTransferDTO; rev: number; updatedAt: number }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'INVALID_INPUT' | 'CARD_IN_LINEUP' | 'INTERNAL_ERROR';
      message: string;
    };

export type GiftLookupResult =
  | { ok: true; transfer: GiftTransferDTO; alreadyOwned: boolean }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'GIFT_CLAIMED' | 'GIFT_EXPIRED' | 'GIFT_SELF';
      message: string;
    };

export type GiftClaimResult =
  | {
      ok: true;
      transfer: GiftTransferDTO;
      level: LevelDTO;
      chests: number;
      trophyN: Record<string, number>;
      unlockedTrophies: TrophyUnlockItemDTO[];
      rev: number;
      updatedAt: number;
    }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'GIFT_CLAIMED' | 'GIFT_EXPIRED' | 'GIFT_SELF' | 'ALREADY_OWNED';
      message: string;
    };

/**
 * 卡片赠送暂存仓（MongoDB `gift_transfers`）：
 * - 赠送时扣除原持有者卡片并写入暂存表，有效期 1 小时（不允许手动撤回）；
 * - 允许二次转赠（获赠卡可继续赠送）；
 * - 禁止赠送正在竞技场攻防阵容中的卡片；
 * - 领取时使用 MongoDB 原子 findOneAndUpdate 防止并发刷卡或与过期退回冲突，且不限每日领取次数；
 * - 超时未领时自动退回原持有者（在线即时写内存并推送事件，离线串行落盘）。
 */
export class GiftStore {
  private sweepRunning = false;

  constructor(
    private readonly mongo: MongoDatabase,
    private readonly players: PlayerStore,
    private readonly notifier: Notifier,
    private readonly expireMs: number,
  ) {}

  /** 发起卡片赠送 */
  async sendGift(player: Player, cardKey: string): Promise<GiftSendResult> {
    const save = player.ensureSaveData();
    const keys = Array.isArray(save.keys) ? (save.keys as string[]) : [];
    if (!keys.includes(cardKey)) {
      return { ok: false, code: 'NOT_FOUND', message: 'card not owned' };
    }

    // 同名特殊卡不允许赠送
    const nameOverrides = save.nameOverrides;
    if (
      nameOverrides &&
      typeof nameOverrides === 'object' &&
      !Array.isArray(nameOverrides) &&
      Object.prototype.hasOwnProperty.call(nameOverrides, cardKey)
    ) {
      return { ok: false, code: 'INVALID_INPUT', message: 'namesake card cannot be gifted' };
    }

    // 必须先移出竞技场攻防阵容才能赠送（同时检查玩家存档与竞技场服务端防守池）
    if (hasCardInSavePvpLineups(save, cardKey)) {
      return {
        ok: false,
        code: 'CARD_IN_LINEUP',
        message: 'card is in arena lineup; remove it before gifting',
      };
    }
    const arenaProfile = await this.mongo.arenaProfiles.findOne(
      { uid: player.uid },
      { projection: { defenseLineup: 1 } },
    );
    if (
      arenaProfile &&
      Array.isArray(arenaProfile.defenseLineup) &&
      arenaProfile.defenseLineup.some((slot) => slot?.key === cardKey)
    ) {
      return {
        ok: false,
        code: 'CARD_IN_LINEUP',
        message: 'card is in published arena defense lineup; remove it before gifting',
      };
    }

    // 读取并校验该卡当前附带元数据（再检查一次防止 await 期间状态变化）
    const latestSave = player.ensureSaveData();
    const latestKeys = Array.isArray(latestSave.keys) ? (latestSave.keys as string[]) : [];
    if (!latestKeys.includes(cardKey)) {
      return { ok: false, code: 'NOT_FOUND', message: 'card not owned' };
    }
    if (hasCardInSavePvpLineups(latestSave, cardKey)) {
      return {
        ok: false,
        code: 'CARD_IN_LINEUP',
        message: 'card is in arena lineup; remove it before gifting',
      };
    }

    const cardWishes =
      latestSave.cardWishes && typeof latestSave.cardWishes === 'object' && !Array.isArray(latestSave.cardWishes)
        ? (latestSave.cardWishes as Record<string, unknown>)
        : {};
    const rawWish = cardWishes[cardKey];
    const wishId =
      typeof rawWish === 'number' && Number.isSafeInteger(rawWish) && rawWish > 0 ? rawWish : undefined;

    const pastLives =
      latestSave.pastLives && typeof latestSave.pastLives === 'object' && !Array.isArray(latestSave.pastLives)
        ? (latestSave.pastLives as Record<string, unknown>)
        : {};
    const rawPast = pastLives[cardKey];
    const pastLife = typeof rawPast === 'string' && rawPast.trim() ? rawPast.trim() : undefined;

    const favorites = Array.isArray(latestSave.favorites) ? (latestSave.favorites as string[]) : [];
    const gifted = Array.isArray(latestSave.gifted) ? (latestSave.gifted as string[]) : [];
    const wasFavorite = favorites.includes(cardKey);
    const wasGifted = gifted.includes(cardKey);

    const now = Date.now();
    const expiresAt = now + this.expireMs;

    // 写入暂存表（遇到极小概率重复码时自动重试）
    let createdDoc: GiftTransferDoc | null = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateGiftCode();
      const doc: GiftTransferDoc = {
        code,
        senderUid: player.uid,
        senderName: player.name,
        cardKey,
        ...(wishId !== undefined ? { wishId } : {}),
        ...(pastLife !== undefined ? { pastLife } : {}),
        wasFavorite,
        wasGifted,
        status: 'pending',
        createdAt: now,
        expiresAt,
      };
      try {
        await this.mongo.giftTransfers.insertOne(doc);
        createdDoc = doc;
        break;
      } catch (err: unknown) {
        const mongoCode = (err as { code?: number })?.code;
        if (mongoCode === 11000) continue;
        throw err;
      }
    }
    if (!createdDoc) {
      return { ok: false, code: 'INTERNAL_ERROR', message: 'failed to allocate unique gift code' };
    }

    // 暂存表落库成功后，原子扣除原持有者背包卡片并立即刷盘（图鉴 codex 及心愿/前世元数据保留）
    player.mutateSave((s) => {
      ensureCodex(s);
      const kArr = ensureArray<string>(s, 'keys');
      const kIdx = kArr.indexOf(cardKey);
      if (kIdx >= 0) kArr.splice(kIdx, 1);

      const fArr = ensureArray<string>(s, 'favorites');
      const fIdx = fArr.indexOf(cardKey);
      if (fIdx >= 0) fArr.splice(fIdx, 1);

      const gArr = ensureArray<string>(s, 'gifted');
      const gIdx = gArr.indexOf(cardKey);
      if (gIdx >= 0) gArr.splice(gIdx, 1);

      const forgeObj = s.forge;
      if (forgeObj && typeof forgeObj === 'object' && !Array.isArray(forgeObj)) {
        const f = forgeObj as Record<string, unknown>;
        for (const mapName of ['levels', 'streaks', 'frenzyLeft'] as const) {
          const m = f[mapName];
          if (m && typeof m === 'object' && !Array.isArray(m)) {
            delete (m as Record<string, unknown>)[cardKey];
          }
        }
      }

      const tn = ensureTrophyN(s);
      tn.shares = (typeof tn.shares === 'number' && Number.isFinite(tn.shares) ? tn.shares : 0) + 1;
    });

    await this.players.flushPlayer(player);
    log.info(
      `gift sent: code=${createdDoc.code} card=${cardKey} from uid=${player.uid} expiresAt=${new Date(expiresAt).toISOString()}`,
    );
    return {
      ok: true,
      transfer: toDTO(createdDoc),
      rev: player.rev,
      updatedAt: player.updatedAt,
    };
  }

  /** 按赠送码查询卡片预览 */
  async lookupGift(player: Player, rawCode: string): Promise<GiftLookupResult> {
    const code = normalizeGiftCode(rawCode);
    if (!code) {
      return { ok: false, code: 'NOT_FOUND', message: 'invalid gift code' };
    }
    const doc = await this.mongo.giftTransfers.findOne({ code });
    if (!doc) {
      return { ok: false, code: 'NOT_FOUND', message: 'gift code not found' };
    }
    if (doc.status === 'claimed') {
      return { ok: false, code: 'GIFT_CLAIMED', message: 'gift already claimed' };
    }
    const now = Date.now();
    if (doc.status === 'returned' || doc.expiresAt <= now) {
      if (doc.status === 'pending' && doc.expiresAt <= now) {
        await this.returnSingleExpired(doc);
      }
      return { ok: false, code: 'GIFT_EXPIRED', message: 'gift expired and returned to sender' };
    }
    if (doc.senderUid === player.uid) {
      return { ok: false, code: 'GIFT_SELF', message: 'cannot claim your own gift' };
    }
    const save = player.ensureSaveData();
    const keys = Array.isArray(save.keys) ? (save.keys as string[]) : [];
    return {
      ok: true,
      transfer: toDTO(doc),
      alreadyOwned: keys.includes(doc.cardKey),
    };
  }

  /** 按赠送码原子领取卡片（无每日领取上限，经验与宝箱由服务端权威结算） */
  async claimGift(player: Player, rawCode: string): Promise<GiftClaimResult> {
    const code = normalizeGiftCode(rawCode);
    if (!code) {
      return { ok: false, code: 'NOT_FOUND', message: 'invalid gift code' };
    }

    // 前置快速校验：避免已拥有该卡或本人误操作时误抢占暂存记录
    const existing = await this.mongo.giftTransfers.findOne({ code });
    if (!existing) {
      return { ok: false, code: 'NOT_FOUND', message: 'gift code not found' };
    }
    if (existing.status === 'claimed') {
      return { ok: false, code: 'GIFT_CLAIMED', message: 'gift already claimed' };
    }
    const now = Date.now();
    if (existing.status === 'returned' || existing.expiresAt <= now) {
      if (existing.status === 'pending' && existing.expiresAt <= now) {
        await this.returnSingleExpired(existing);
      }
      return { ok: false, code: 'GIFT_EXPIRED', message: 'gift expired and returned to sender' };
    }
    if (existing.senderUid === player.uid) {
      return { ok: false, code: 'GIFT_SELF', message: 'cannot claim your own gift' };
    }

    const preSave = player.ensureSaveData();
    const preKeys = Array.isArray(preSave.keys) ? (preSave.keys as string[]) : [];
    if (preKeys.includes(existing.cardKey)) {
      return { ok: false, code: 'ALREADY_OWNED', message: 'card already owned' };
    }

    // 原子抢占暂存表中的待领记录（防并发抢领 & 防与超时退回冲突）
    const claimed = await this.mongo.giftTransfers.findOneAndUpdate(
      {
        code,
        status: 'pending',
        expiresAt: { $gt: now },
        senderUid: { $ne: player.uid },
      },
      {
        $set: {
          status: 'claimed',
          claimedByUid: player.uid,
          claimedByName: player.name,
          claimedAt: now,
        },
      },
      { returnDocument: 'after' },
    );

    if (!claimed) {
      // 抢占失败：再查一次给出准确原因
      const latest = await this.mongo.giftTransfers.findOne({ code });
      if (!latest) return { ok: false, code: 'NOT_FOUND', message: 'gift code not found' };
      if (latest.status === 'claimed') {
        return { ok: false, code: 'GIFT_CLAIMED', message: 'gift already claimed' };
      }
      if (latest.senderUid === player.uid) {
        return { ok: false, code: 'GIFT_SELF', message: 'cannot claim your own gift' };
      }
      if (latest.status === 'pending' && latest.expiresAt <= Date.now()) {
        await this.returnSingleExpired(latest);
      }
      return { ok: false, code: 'GIFT_EXPIRED', message: 'gift expired and returned to sender' };
    }

    // 再次确认领取者此刻未拥有该卡（防止极小窗口并发开包恰好抽到同卡）
    const curSave = player.ensureSaveData();
    const curKeys = Array.isArray(curSave.keys) ? (curSave.keys as string[]) : [];
    if (curKeys.includes(claimed.cardKey)) {
      await this.mongo.giftTransfers.updateOne(
        { code, status: 'claimed', claimedByUid: player.uid },
        {
          $set: { status: 'pending' },
          $unset: { claimedByUid: '', claimedByName: '', claimedAt: '' },
        },
      );
      return { ok: false, code: 'ALREADY_OWNED', message: 'card already owned' };
    }

    let claimedTier = 0;
    try {
      claimedTier = loadPerson(claimed.cardKey).tier;
    } catch {
      claimedTier = 0;
    }

    let levelAfter: LevelDTO = { lv: 1, charge: 0, tints: [] };
    let chestsAfter = 0;
    let trophyNAfter: Record<string, number> = {};
    let unlockedTrophies: TrophyUnlockItemDTO[] = [];

    player.mutateSave((s) => {
      const codex = ensureCodex(s);
      const kArr = ensureArray<string>(s, 'keys');
      if (!kArr.includes(claimed.cardKey)) kArr.push(claimed.cardKey);
      if (!codex.includes(claimed.cardKey)) codex.push(claimed.cardKey);

      const gArr = ensureArray<string>(s, 'gifted');
      if (!gArr.includes(claimed.cardKey)) gArr.push(claimed.cardKey);

      if (claimed.wishId !== undefined && claimed.wishId > 0) {
        const wMap = ensureMap<number>(s, 'cardWishes');
        wMap[claimed.cardKey] = claimed.wishId;
      }
      if (claimed.pastLife) {
        const pMap = ensureMap<string>(s, 'pastLives');
        pMap[claimed.cardKey] = claimed.pastLife;
      }

      const tn = ensureTrophyN(s);
      tn.gifts = (typeof tn.gifts === 'number' && Number.isFinite(tn.gifts) ? tn.gifts : 0) + 1;

      applyExpForTiers(s, [claimedTier]);
      unlockedTrophies = checkAndUnlockTrophies(s);
      levelAfter = ensureLevel(s);
      chestsAfter = ensureChests(s);
      trophyNAfter = { ...ensureTrophy(s).n };
    });

    await this.players.flushPlayer(player);
    const dto = toDTO(claimed);
    log.info(
      `gift claimed: code=${claimed.code} card=${claimed.cardKey} from uid=${claimed.senderUid} to uid=${player.uid}`,
    );

    // 若原赠送者在线，实时推送已被领取事件
    this.notifier.notifyUser(claimed.senderUid, 'gift.event', {
      kind: 'claimed',
      transfer: dto,
    });

    return {
      ok: true,
      transfer: dto,
      level: levelAfter,
      chests: chestsAfter,
      trophyN: trophyNAfter,
      unlockedTrophies,
      rev: player.rev,
      updatedAt: player.updatedAt,
    };
  }

  /** 获取玩家自己送出的暂存中列表与近期记录（拉取前先结算该玩家的过期退回） */
  async listMySentGifts(uid: number): Promise<{ pending: GiftTransferDTO[]; history: GiftTransferDTO[] }> {
    await this.processExpiredForSender(uid);
    const [pendingDocs, historyDocs] = await Promise.all([
      this.mongo.giftTransfers
        .find({ senderUid: uid, status: 'pending' })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray(),
      this.mongo.giftTransfers
        .find({ senderUid: uid, status: { $in: ['claimed', 'returned'] } })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
    ]);
    return {
      pending: pendingDocs.map(toDTO),
      history: historyDocs.map(toDTO),
    };
  }

  /** 结算指定玩家全部已过期的暂存礼物（登录读档前 / 打开礼物面板时调用） */
  async processExpiredForSender(senderUid: number): Promise<number> {
    const now = Date.now();
    const expired = await this.mongo.giftTransfers
      .find({ senderUid, status: 'pending', expiresAt: { $lte: now } })
      .limit(50)
      .toArray();
    let count = 0;
    for (const doc of expired) {
      if (await this.returnSingleExpired(doc)) count++;
    }
    return count;
  }

  /** 定时任务：扫描全服所有超过 1 小时未领取的礼物并退回原持有者 */
  async sweepExpiredTransfers(): Promise<number> {
    if (this.sweepRunning) return 0;
    this.sweepRunning = true;
    try {
      const now = Date.now();
      const expired = await this.mongo.giftTransfers
        .find({ status: 'pending', expiresAt: { $lte: now } })
        .sort({ expiresAt: 1 })
        .limit(100)
        .toArray();
      let returnedCount = 0;
      for (const doc of expired) {
        if (await this.returnSingleExpired(doc)) returnedCount++;
      }
      if (returnedCount > 0) {
        log.info(`swept and returned ${returnedCount} expired gift transfer(s)`);
      }
      return returnedCount;
    } finally {
      this.sweepRunning = false;
    }
  }

  /** 对单条过期记录执行原子状态迁移 + 卡片退回 */
  private async returnSingleExpired(doc: GiftTransferDoc): Promise<boolean> {
    const now = Date.now();
    const updated = await this.mongo.giftTransfers.findOneAndUpdate(
      { code: doc.code, status: 'pending', expiresAt: { $lte: now } },
      { $set: { status: 'returned', returnedAt: now } },
      { returnDocument: 'after' },
    );
    if (!updated) return false;

    try {
      const res = await this.players.returnGiftCard(updated.senderUid, {
        cardKey: updated.cardKey,
        ...(updated.wishId !== undefined ? { wishId: updated.wishId } : {}),
        ...(updated.pastLife !== undefined ? { pastLife: updated.pastLife } : {}),
        wasFavorite: updated.wasFavorite,
        wasGifted: updated.wasGifted,
      });
      const dto = toDTO(updated);
      log.info(
        `gift returned on expiry: code=${updated.code} card=${updated.cardKey} to uid=${updated.senderUid} (online=${res.online}, rev=${res.rev})`,
      );
      if (res.online) {
        this.notifier.notifyUser(updated.senderUid, 'gift.event', {
          kind: 'returned',
          transfer: dto,
          rev: res.rev,
          updatedAt: res.updatedAt,
        });
      }
      return true;
    } catch (err) {
      // 若退回写盘异常，回滚暂存记录状态为 pending，等待下一轮扫描重试，绝不丢卡
      log.error(`failed to return expired gift ${updated.code} to uid=${updated.senderUid}`, err);
      await this.mongo.giftTransfers
        .updateOne(
          { code: updated.code, status: 'returned' },
          { $set: { status: 'pending' }, $unset: { returnedAt: '' } },
        )
        .catch(() => undefined);
      return false;
    }
  }
}
