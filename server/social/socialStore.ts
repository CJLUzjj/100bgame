import type { MongoDatabase } from '../db/mongo.js';
import type { Player } from '../player/player.js';
import type { PlayerRecord, PlayerStore } from '../player/playerStore.js';
import type {
  FriendRequestDTO,
  PlayerShowcaseDTO,
  PlayerSummaryDTO,
  ShowcaseCardDTO,
  SocialRelation,
  WorldBroadcastPayload,
} from '../protocol.js';

const MAX_RECENT_BROADCASTS = 15;
const MAX_SHOWCASE_CARDS = 60;
export const MAX_FRIENDS = 100;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function readCodexKeys(s: Record<string, unknown>): string[] {
  const rawCodex = Array.isArray(s.codex) ? (s.codex as unknown[]) : [];
  const rawKeys = Array.isArray(s.keys) ? (s.keys as unknown[]) : [];
  if (!rawCodex.length) {
    return rawKeys.filter((k): k is string => typeof k === 'string' && k.length > 0);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of rawCodex) {
    if (typeof k === 'string' && k.length > 0 && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  for (const k of rawKeys) {
    if (typeof k === 'string' && k.length > 0 && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

function summarizeSave(
  uid: number,
  name: string,
  saveData: Record<string, unknown> | null,
  updatedAt: number,
  online: boolean,
): PlayerSummaryDTO {
  const s = isPlainObject(saveData) ? saveData : {};
  const levelObj = isPlainObject(s.level) ? s.level : null;
  const lv =
    levelObj && typeof levelObj.lv === 'number' && Number.isSafeInteger(levelObj.lv) && levelObj.lv >= 1
      ? levelObj.lv
      : 1;
  const draws = typeof s.draws === 'number' && Number.isSafeInteger(s.draws) && s.draws >= 0 ? s.draws : 0;
  const totalCards = readCodexKeys(s).length;
  const favoriteCount = Array.isArray(s.favorites) ? s.favorites.length : 0;
  let trophyCount = 0;
  if (isPlainObject(s.trophy) && isPlainObject(s.trophy.seen)) {
    for (const v of Object.values(s.trophy.seen)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) trophyCount += v;
    }
  }
  return {
    uid,
    name,
    online,
    lv,
    draws,
    totalCards,
    favoriteCount,
    trophyCount,
    updatedAt,
  };
}

function extractShowcaseCards(
  keys: string[],
  cardWishes: Record<string, unknown>,
  nameOverrides: Record<string, unknown>,
  pastLives: Record<string, unknown>,
): ShowcaseCardDTO[] {
  const result: ShowcaseCardDTO[] = [];
  for (const key of keys) {
    if (typeof key !== 'string' || !key) continue;
    const rawWish = cardWishes[key];
    const rawName = nameOverrides[key];
    const rawPast = pastLives[key];
    result.push({
      key,
      ...(typeof rawWish === 'number' && Number.isInteger(rawWish) && rawWish > 0 ? { wishId: rawWish } : {}),
      ...(typeof rawName === 'string' && rawName ? { nameOverride: rawName } : {}),
      ...(typeof rawPast === 'string' && rawPast ? { pastLife: rawPast } : {}),
    });
  }
  return result;
}

function pair(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
}

/**
 * 社交仓库：
 * - 管理好友关系（MongoDB `friendships`）与好友申请（MongoDB `friend_requests`）；
 * - 提供玩家名片摘要与好友只读展柜查询（优先读取在线内存 `PlayerStore`，离线回退 MongoDB `players`）；
 * - 维护全服最近 UR 欧皇播报环形缓冲。
 */
export class SocialStore {
  private readonly broadcasts: WorldBroadcastPayload[] = [];

  constructor(
    private readonly mongo: MongoDatabase,
    private readonly players: PlayerStore,
    initialBroadcasts?: WorldBroadcastPayload[],
  ) {
    if (initialBroadcasts?.length) {
      this.broadcasts.push(...initialBroadcasts.slice(0, MAX_RECENT_BROADCASTS));
    }
  }

  addBroadcast(item: WorldBroadcastPayload): void {
    this.broadcasts.unshift(item);
    if (this.broadcasts.length > MAX_RECENT_BROADCASTS) {
      this.broadcasts.length = MAX_RECENT_BROADCASTS;
    }
  }

  getRecentBroadcasts(): WorldBroadcastPayload[] {
    return this.broadcasts.slice();
  }

  summaryFromOnline(player: Player): PlayerSummaryDTO {
    return summarizeSave(player.uid, player.name, player.saveData, player.updatedAt, true);
  }

  /** 读取单个玩家的名片摘要（在线优先内存，离线读库） */
  async getPlayerSummary(uid: number): Promise<PlayerSummaryDTO | null> {
    const online = this.players.getOnlineByUid(uid);
    if (online) return this.summaryFromOnline(online);
    const doc = await this.mongo.players.findOne({ uid });
    if (!doc) return null;
    return summarizeSave(doc.uid, doc.name, doc.saveData ?? null, doc.updatedAt, false);
  }

  /** 批量读取多个玩家的名片摘要 */
  async getPlayerSummaries(uids: number[]): Promise<Map<number, PlayerSummaryDTO>> {
    const map = new Map<number, PlayerSummaryDTO>();
    const missing: number[] = [];
    for (const uid of new Set(uids)) {
      const online = this.players.getOnlineByUid(uid);
      if (online) map.set(uid, this.summaryFromOnline(online));
      else missing.push(uid);
    }
    if (missing.length > 0) {
      const docs = await this.mongo.players.find({ uid: { $in: missing } }).toArray();
      for (const doc of docs as PlayerRecord[]) {
        map.set(doc.uid, summarizeSave(doc.uid, doc.name, doc.saveData ?? null, doc.updatedAt, false));
      }
    }
    return map;
  }

  /** 纯只读查询玩家展柜（收藏卡 + 最近收录卡，不执行任何写操作） */
  async getPlayerShowcase(uid: number): Promise<PlayerShowcaseDTO | null> {
    const online = this.players.getOnlineByUid(uid);
    let name: string;
    let saveData: Record<string, unknown> | null;
    let updatedAt: number;
    let isOnline: boolean;

    if (online) {
      name = online.name;
      saveData = online.saveData;
      updatedAt = online.updatedAt;
      isOnline = true;
    } else {
      const doc = await this.mongo.players.findOne({ uid });
      if (!doc) return null;
      name = doc.name;
      saveData = doc.saveData ?? null;
      updatedAt = doc.updatedAt;
      isOnline = false;
    }

    const profile = summarizeSave(uid, name, saveData, updatedAt, isOnline);
    const s = isPlainObject(saveData) ? saveData : {};
    const allKeys = readCodexKeys(s);
    const favKeys = Array.isArray(s.favorites) ? (s.favorites as string[]) : [];
    const cardWishes = isPlainObject(s.cardWishes) ? s.cardWishes : {};
    const nameOverrides = isPlainObject(s.nameOverrides) ? s.nameOverrides : {};
    const pastLives = isPlainObject(s.pastLives) ? s.pastLives : {};

    // 收藏展柜按最新收藏倒序展示，最多 60 张；最近收录按最新抽到倒序展示，最多 60 张
    const favorites = extractShowcaseCards(
      favKeys.slice(-MAX_SHOWCASE_CARDS).reverse(),
      cardWishes,
      nameOverrides,
      pastLives,
    );
    const recent = extractShowcaseCards(
      allKeys.slice(-MAX_SHOWCASE_CARDS).reverse(),
      cardWishes,
      nameOverrides,
      pastLives,
    );

    return { profile, favorites, recent };
  }

  /** 获取指定玩家的好友 UID 列表 */
  async getFriendUids(uid: number): Promise<number[]> {
    const docs = await this.mongo.friendships
      .find({ $or: [{ uidA: uid }, { uidB: uid }] })
      .toArray();
    return docs.map((d) => (d.uidA === uid ? d.uidB : d.uidA));
  }

  /**
   * 推荐好友：随机选择最多 `limit`（默认 10）个在线玩家；
   * 若不足 `limit` 个，则从 MongoDB `players` 集合中随机补齐到 `limit` 个。
   * 自动排除自己和已是好友的玩家。
   */
  async getRecommendedPlayers(
    selfUid: number,
    friendUids: number[],
    limit = 10,
  ): Promise<PlayerSummaryDTO[]> {
    const exclude = new Set<number>([selfUid, ...friendUids]);
    const onlineCandidates = this.players
      .getOnlinePlayers()
      .filter((p) => !exclude.has(p.uid));

    for (let i = onlineCandidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [onlineCandidates[i], onlineCandidates[j]] = [onlineCandidates[j]!, onlineCandidates[i]!];
    }

    const picked: PlayerSummaryDTO[] = onlineCandidates
      .slice(0, limit)
      .map((p) => this.summaryFromOnline(p));

    const need = limit - picked.length;
    if (need <= 0) return picked;

    for (const p of picked) exclude.add(p.uid);
    const excludedUids = Array.from(exclude);

    let offlineDocs: PlayerRecord[] = [];
    if (typeof this.mongo.players.aggregate === 'function') {
      offlineDocs = (await this.mongo.players
        .aggregate<PlayerRecord>([
          { $match: { uid: { $nin: excludedUids } } },
          { $sample: { size: need } },
        ])
        .toArray()) as PlayerRecord[];
    } else {
      const pool = (await this.mongo.players
        .find({ uid: { $nin: excludedUids } })
        .limit(Math.max(need * 4, 40))
        .toArray()) as PlayerRecord[];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j]!, pool[i]!];
      }
      offlineDocs = pool.slice(0, need);
    }

    for (const doc of offlineDocs) {
      if (exclude.has(doc.uid)) continue;
      exclude.add(doc.uid);
      picked.push(summarizeSave(doc.uid, doc.name, doc.saveData ?? null, doc.updatedAt, false));
      if (picked.length >= limit) break;
    }

    return picked;
  }

  async areFriends(a: number, b: number): Promise<boolean> {
    const [uidA, uidB] = pair(a, b);
    const doc = await this.mongo.friendships.findOne({ uidA, uidB });
    return !!doc;
  }

  async getRelation(selfUid: number, targetUid: number): Promise<SocialRelation> {
    if (selfUid === targetUid) return 'self';
    if (await this.areFriends(selfUid, targetUid)) return 'friend';
    const [incoming, outgoing] = await Promise.all([
      this.mongo.friendRequests.findOne({ fromUid: targetUid, toUid: selfUid }),
      this.mongo.friendRequests.findOne({ fromUid: selfUid, toUid: targetUid }),
    ]);
    if (incoming) return 'incoming';
    if (outgoing) return 'outgoing';
    return 'none';
  }

  async getRequests(uid: number): Promise<{ incoming: FriendRequestDTO[]; outgoing: FriendRequestDTO[] }> {
    const [inDocs, outDocs] = await Promise.all([
      this.mongo.friendRequests.find({ toUid: uid }).sort({ createdAt: -1 }).limit(50).toArray(),
      this.mongo.friendRequests.find({ fromUid: uid }).sort({ createdAt: -1 }).limit(50).toArray(),
    ]);
    const otherUids = [
      ...inDocs.map((d) => d.fromUid),
      ...outDocs.map((d) => d.toUid),
    ];
    const summaries = await this.getPlayerSummaries(otherUids);
    const incoming: FriendRequestDTO[] = [];
    for (const d of inDocs) {
      const player = summaries.get(d.fromUid);
      if (player) incoming.push({ fromUid: d.fromUid, toUid: d.toUid, player, createdAt: d.createdAt });
    }
    const outgoing: FriendRequestDTO[] = [];
    for (const d of outDocs) {
      const player = summaries.get(d.toUid);
      if (player) outgoing.push({ fromUid: d.fromUid, toUid: d.toUid, player, createdAt: d.createdAt });
    }
    return { incoming, outgoing };
  }

  async createRequest(fromUid: number, toUid: number): Promise<number> {
    const now = Date.now();
    await this.mongo.friendRequests.updateOne(
      { fromUid, toUid },
      { $setOnInsert: { fromUid, toUid, createdAt: now } },
      { upsert: true },
    );
    return now;
  }

  async deleteRequest(fromUid: number, toUid: number): Promise<boolean> {
    const res = await this.mongo.friendRequests.deleteOne({ fromUid, toUid });
    return res.deletedCount > 0;
  }

  async addFriendship(a: number, b: number): Promise<void> {
    const [uidA, uidB] = pair(a, b);
    await Promise.all([
      this.mongo.friendships.updateOne(
        { uidA, uidB },
        { $setOnInsert: { uidA, uidB, createdAt: Date.now() } },
        { upsert: true },
      ),
      this.mongo.friendRequests.deleteMany({
        $or: [
          { fromUid: a, toUid: b },
          { fromUid: b, toUid: a },
        ],
      }),
    ]);
  }

  async removeFriendship(a: number, b: number): Promise<boolean> {
    const [uidA, uidB] = pair(a, b);
    const res = await this.mongo.friendships.deleteOne({ uidA, uidB });
    return res.deletedCount > 0;
  }
}
