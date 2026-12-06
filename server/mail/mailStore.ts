import { randomUUID } from 'node:crypto';
import { freshForgeState } from '../../shared/model/fresh.js';
import { packCards, packKind, validPackKey } from '../../shared/gen/packs.js';
import type { MailAttachmentDTO, MailItemDTO, MailScope } from '../../shared/protocol/index.js';
import type { MailDoc, MongoDatabase } from '../db/mongo.js';
import { ensureChests } from '../game/authority.js';
import type { Notifier } from '../infra/notifier.js';
import { createLogger } from '../logger.js';
import type { Player } from '../player/player.js';
import type { PlayerStore } from '../player/playerStore.js';

const log = createLogger('mail');
const MAX_MAIL_LIST = 100;
const DEFAULT_TTL_DAYS = 30;

export interface SendMailInput {
  scope: MailScope;
  targetUid?: number;
  title: string;
  content: string;
  senderName?: string;
  attachments?: MailAttachmentDTO[];
  ttlDays?: number | null;
}

export type SendMailResult =
  | { ok: true; mail: MailItemDTO }
  | { ok: false; error: string };

export type ClaimMailResult =
  | {
      ok: true;
      mailId: string;
      claimedAt: number;
      packs: Record<string, number>;
      chests: number;
      forgeMaterials: number;
      currentPack: string;
      unreadCount: number;
      rev: number;
      updatedAt: number;
    }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'MAIL_CLAIMED' | 'MAIL_EXPIRED' | 'INVALID_INPUT';
      message: string;
    };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function sanitizeMailAttachments(raw: unknown): { ok: true; items: MailAttachmentDTO[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, items: [] };
  if (!Array.isArray(raw)) return { ok: false, error: '附件格式必须为数组' };
  if (raw.length > 20) return { ok: false, error: '单封邮件最多附带 20 项道具' };

  const items: MailAttachmentDTO[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) return { ok: false, error: '附件条目格式错误' };
    const count = typeof entry.count === 'number' ? Math.floor(entry.count) : Number(entry.count);
    if (entry.kind === 'forge_materials') {
      if (!Number.isSafeInteger(count) || count < 1 || count > 999999) {
        return { ok: false, error: '淬火石数量必须为 1~999999 的整数' };
      }
      items.push({ kind: 'forge_materials', count });
      continue;
    }
    if (!Number.isSafeInteger(count) || count < 1 || count > 999) {
      return { ok: false, error: '道具数量必须为 1~999 的整数' };
    }
    if (entry.kind === 'chest') {
      items.push({ kind: 'chest', count });
      continue;
    }
    if (entry.kind === 'pack') {
      const packKey = typeof entry.packKey === 'string' ? entry.packKey.trim() : '';
      if (!validPackKey(packKey)) {
        return { ok: false, error: `无效的卡包键: ${packKey}` };
      }
      const k = packKind(packKey);
      const cardsPerPack = packCards(packKey);
      const label = cardsPerPack > 1 ? `${k.name}(${cardsPerPack}张)` : k.name;
      items.push({ kind: 'pack', packKey, count, label });
      continue;
    }
    return { ok: false, error: `不支持的道具类型: ${String(entry.kind)}` };
  }
  return { ok: true, items };
}

function toDTO(
  doc: MailDoc,
  claim?: { readAt?: number; claimedAt?: number } | null,
): MailItemDTO {
  return {
    mailId: doc.mailId,
    scope: doc.scope,
    ...(doc.targetUid !== undefined ? { targetUid: doc.targetUid } : {}),
    title: doc.title,
    content: doc.content,
    senderName: doc.senderName,
    attachments: doc.attachments,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    readAt: claim?.readAt ?? null,
    claimedAt: claim?.claimedAt ?? null,
  };
}

function isMailUnread(item: MailItemDTO): boolean {
  if (item.readAt === null) return true;
  if (item.attachments.length > 0 && item.claimedAt === null) return true;
  return false;
}

function grantAttachmentsToSave(
  save: Record<string, unknown>,
  attachments: MailAttachmentDTO[],
): { packs: Record<string, number>; chests: number; forgeMaterials: number; currentPack: string } {
  const packsRaw = isPlainObject(save.packs) ? (save.packs as Record<string, number>) : {};
  save.packs = packsRaw;
  let chests = ensureChests(save);
  const forgeObj = isPlainObject(save.forge) ? (save.forge as Record<string, unknown>) : (freshForgeState() as unknown as Record<string, unknown>);
  save.forge = forgeObj;
  let forgeMaterials =
    typeof forgeObj.materials === 'number' && Number.isSafeInteger(forgeObj.materials) && forgeObj.materials >= 0
      ? forgeObj.materials
      : 0;

  for (const att of attachments) {
    if (att.kind === 'pack') {
      packsRaw[att.packKey] = (packsRaw[att.packKey] ?? 0) + att.count;
    } else if (att.kind === 'chest') {
      chests += att.count;
    } else if (att.kind === 'forge_materials') {
      forgeMaterials += att.count;
    }
  }
  save.chests = chests;
  forgeObj.materials = forgeMaterials;
  const currentPack =
    typeof save.currentPack === 'string' && packsRaw[save.currentPack]
      ? save.currentPack
      : (Object.keys(packsRaw).find((k) => (packsRaw[k] ?? 0) > 0) ?? 'base:1');
  save.currentPack = currentPack;
  return { packs: { ...packsRaw }, chests, forgeMaterials, currentPack };
}

export class MailStore {
  constructor(
    private readonly db: MongoDatabase,
    private readonly players: PlayerStore,
    private readonly notifier?: Notifier,
  ) {}

  async sendMail(input: SendMailInput): Promise<SendMailResult> {
    if (input.scope !== 'user' && input.scope !== 'global') {
      return { ok: false, error: '无效的邮件范围' };
    }
    const title = String(input.title ?? '').trim().slice(0, 80);
    const content = String(input.content ?? '').trim().slice(0, 2000);
    if (!title) return { ok: false, error: '邮件标题不能为空' };
    if (!content) return { ok: false, error: '邮件正文不能为空' };

    const attRes = sanitizeMailAttachments(input.attachments);
    if (!attRes.ok) return { ok: false, error: attRes.error };

    let targetUid: number | undefined;
    if (input.scope === 'user') {
      const uid = Number(input.targetUid);
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        return { ok: false, error: '请填写有效的目标玩家 UID' };
      }
      const acc = await this.db.accounts.findOne({ uid }, { projection: { _id: 1 } });
      if (!acc) {
        return { ok: false, error: `未找到 UID=${uid} 的玩家` };
      }
      targetUid = uid;
    }

    const now = Date.now();
    const ttlDays =
      input.ttlDays === null
        ? null
        : typeof input.ttlDays === 'number' && Number.isFinite(input.ttlDays)
          ? Math.max(0, Math.min(365, Math.floor(input.ttlDays)))
          : DEFAULT_TTL_DAYS;
    const expiresAt = ttlDays === null || ttlDays === 0 ? null : now + ttlDays * 86_400_000;

    const doc: MailDoc = {
      mailId: randomUUID(),
      scope: input.scope,
      ...(targetUid !== undefined ? { targetUid } : {}),
      title,
      content,
      senderName: (input.senderName ?? '系统管理员').trim().slice(0, 32) || '系统管理员',
      attachments: attRes.items,
      createdAt: now,
      expiresAt,
    };

    await this.db.mails.insertOne(doc);
    const dto = toDTO(doc, null);
    log.info(
      `mail sent: id=${doc.mailId} scope=${doc.scope} target=${targetUid ?? 'all'} atts=${doc.attachments.length}`,
    );

    if (this.notifier) {
      if (doc.scope === 'user' && targetUid !== undefined) {
        const unreadCount = await this.getUnreadCount(targetUid);
        this.notifier.notifyUser(targetUid, 'mail.new', { mail: dto, unreadCount });
      } else if (doc.scope === 'global') {
        this.notifier.broadcastAuthenticated('mail.new', { mail: dto, unreadCount: 1 });
      }
    }

    return { ok: true, mail: dto };
  }

  async listRecentGmMails(limit = 30): Promise<MailItemDTO[]> {
    const docs = await this.db.mails
      .find({}, { sort: { createdAt: -1 }, limit: Math.min(100, Math.max(1, limit)) })
      .toArray();
    return docs.map((d) => toDTO(d, null));
  }

  async listMails(uid: number): Promise<{ mails: MailItemDTO[]; unreadCount: number }> {
    const now = Date.now();
    const docs = await this.db.mails
      .find(
        {
          $and: [
            { $or: [{ scope: 'global' }, { scope: 'user', targetUid: uid }] },
            { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
          ],
        },
        { sort: { createdAt: -1 }, limit: MAX_MAIL_LIST },
      )
      .toArray();

    if (!docs.length) return { mails: [], unreadCount: 0 };

    const ids = docs.map((d) => d.mailId);
    const claimDocs = await this.db.mailClaims
      .find({ uid, mailId: { $in: ids } })
      .toArray();
    const claimMap = new Map(claimDocs.map((c) => [c.mailId, c]));

    const mails: MailItemDTO[] = [];
    let unreadCount = 0;
    for (const doc of docs) {
      const claim = claimMap.get(doc.mailId);
      if (claim?.deletedAt) continue;
      const dto = toDTO(doc, claim);
      mails.push(dto);
      if (isMailUnread(dto)) unreadCount++;
    }
    return { mails, unreadCount };
  }

  async getUnreadCount(uid: number): Promise<number> {
    const { unreadCount } = await this.listMails(uid);
    return unreadCount;
  }

  async markRead(
    uid: number,
    mailId: string,
  ): Promise<{ ok: true; readAt: number; unreadCount: number } | { ok: false; message: string }> {
    const mail = await this.db.mails.findOne({ mailId });
    if (!mail || (mail.scope === 'user' && mail.targetUid !== uid)) {
      return { ok: false, message: '邮件不存在' };
    }
    const now = Date.now();
    await this.db.mailClaims.updateOne(
      { mailId, uid },
      { $setOnInsert: { mailId, uid }, $min: { readAt: now } },
      { upsert: true },
    );
    const claim = await this.db.mailClaims.findOne({ mailId, uid });
    const unreadCount = await this.getUnreadCount(uid);
    return { ok: true, readAt: claim?.readAt ?? now, unreadCount };
  }

  async claimMail(player: Player, mailId: string): Promise<ClaimMailResult> {
    const mail = await this.db.mails.findOne({ mailId });
    if (!mail || (mail.scope === 'user' && mail.targetUid !== player.uid)) {
      return { ok: false, code: 'NOT_FOUND', message: '邮件不存在' };
    }
    const now = Date.now();
    if (mail.expiresAt !== null && mail.expiresAt <= now) {
      return { ok: false, code: 'MAIL_EXPIRED', message: '邮件已过期' };
    }
    if (!mail.attachments.length) {
      return { ok: false, code: 'INVALID_INPUT', message: '该邮件没有可领取的附件' };
    }

    // 原子抢占领取标记（防止并发重复领取）
    try {
      const prev = await this.db.mailClaims.findOneAndUpdate(
        { mailId, uid: player.uid, claimedAt: { $exists: false } },
        {
          $set: { claimedAt: now },
          $min: { readAt: now },
          $setOnInsert: { mailId, uid: player.uid },
        },
        { upsert: true, returnDocument: 'before' },
      );
      if (prev && prev.claimedAt !== undefined) {
        return { ok: false, code: 'MAIL_CLAIMED', message: '附件已被领取' };
      }
    } catch {
      return { ok: false, code: 'MAIL_CLAIMED', message: '附件已被领取' };
    }

    let granted!: { packs: Record<string, number>; chests: number; forgeMaterials: number; currentPack: string };
    player.mutateSave((save) => {
      granted = grantAttachmentsToSave(save, mail.attachments);
    });
    await this.players.flushPlayer(player);

    const unreadCount = await this.getUnreadCount(player.uid);
    log.info(`mail claimed: id=${mailId} uid=${player.uid} atts=${mail.attachments.length}`);
    return {
      ok: true,
      mailId,
      claimedAt: now,
      packs: granted.packs,
      chests: granted.chests,
      forgeMaterials: granted.forgeMaterials,
      currentPack: granted.currentPack,
      unreadCount,
      rev: player.rev,
      updatedAt: player.updatedAt,
    };
  }

  async claimAllMails(player: Player): Promise<{
    claimedIds: string[];
    packs: Record<string, number>;
    chests: number;
    forgeMaterials: number;
    currentPack: string;
    unreadCount: number;
    rev: number;
    updatedAt: number;
  }> {
    const { mails } = await this.listMails(player.uid);
    const targets = mails.filter((m) => m.attachments.length > 0 && m.claimedAt === null);
    const claimedIds: string[] = [];
    const allAtts: MailAttachmentDTO[] = [];
    const now = Date.now();

    for (const m of targets) {
      try {
        await this.db.mailClaims.findOneAndUpdate(
          { mailId: m.mailId, uid: player.uid, claimedAt: { $exists: false } },
          {
            $set: { claimedAt: now },
            $min: { readAt: now },
            $setOnInsert: { mailId: m.mailId, uid: player.uid },
          },
          { upsert: true },
        );
        claimedIds.push(m.mailId);
        allAtts.push(...m.attachments);
      } catch {
        /* 并发已被领则跳过 */
      }
    }

    let granted!: { packs: Record<string, number>; chests: number; forgeMaterials: number; currentPack: string };
    if (allAtts.length > 0) {
      player.mutateSave((save) => {
        granted = grantAttachmentsToSave(save, allAtts);
      });
      await this.players.flushPlayer(player);
    } else {
      const save = player.saveData ?? {};
      const packsRaw = isPlainObject(save.packs) ? (save.packs as Record<string, number>) : {};
      const forgeObj = isPlainObject(save.forge) ? (save.forge as Record<string, unknown>) : null;
      granted = {
        packs: { ...packsRaw },
        chests: typeof save.chests === 'number' ? save.chests : 0,
        forgeMaterials: forgeObj && typeof forgeObj.materials === 'number' ? forgeObj.materials : 0,
        currentPack: typeof save.currentPack === 'string' ? save.currentPack : 'base:1',
      };
    }

    const unreadCount = await this.getUnreadCount(player.uid);
    return {
      claimedIds,
      packs: granted.packs,
      chests: granted.chests,
      forgeMaterials: granted.forgeMaterials,
      currentPack: granted.currentPack,
      unreadCount,
      rev: player.rev,
      updatedAt: player.updatedAt,
    };
  }

  async deleteMail(
    uid: number,
    mailId: string,
  ): Promise<{ ok: true; unreadCount: number } | { ok: false; message: string }> {
    const mail = await this.db.mails.findOne({ mailId });
    if (!mail || (mail.scope === 'user' && mail.targetUid !== uid)) {
      return { ok: false, message: '邮件不存在' };
    }
    const existing = await this.db.mailClaims.findOne({ mailId, uid });
    if (mail.attachments.length > 0 && !existing?.claimedAt) {
      return { ok: false, message: '请先领取附件后再删除邮件' };
    }
    const now = Date.now();
    await this.db.mailClaims.updateOne(
      { mailId, uid },
      { $set: { deletedAt: now }, $min: { readAt: now }, $setOnInsert: { mailId, uid } },
      { upsert: true },
    );
    const unreadCount = await this.getUnreadCount(uid);
    return { ok: true, unreadCount };
  }
}
