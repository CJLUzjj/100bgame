import type { MongoDatabase } from '../db/mongo.js';
import { createLogger } from '../logger.js';
import type { PlayerStore } from '../player/playerStore.js';
import type { AnnouncementDTO } from '../protocol.js';

const log = createLogger('gm');
const ANNOUNCEMENT_DOC_ID = 'announcement';

interface GmConfigDoc {
  _id: string;
  enabled: boolean;
  title: string;
  content: string;
  updatedAt: number;
}

export type LeaderboardScope = 'all' | 'arena' | 'tower';

export interface GmPlayerRankSummary {
  uid: number;
  name: string;
  online: boolean;
  arena: {
    listed: boolean;
    rating: number;
    wins: number;
    losses: number;
  };
  tower: {
    listed: boolean;
    bestFloor: number;
    totalWins: number;
    bossesDefeated: number;
  };
}

export class GmStore {
  private cachedAnnouncement: AnnouncementDTO | null = null;

  constructor(
    private readonly db: MongoDatabase,
    private readonly players: PlayerStore,
  ) {}

  private get gmConfig() {
    return this.db.db.collection<GmConfigDoc>('gm_config');
  }

  async getAnnouncement(): Promise<AnnouncementDTO> {
    if (this.cachedAnnouncement) return this.cachedAnnouncement;
    const doc = await this.gmConfig.findOne({ _id: ANNOUNCEMENT_DOC_ID });
    const dto: AnnouncementDTO = doc
      ? {
          enabled: Boolean(doc.enabled),
          title: typeof doc.title === 'string' ? doc.title : '',
          content: typeof doc.content === 'string' ? doc.content : '',
          updatedAt: typeof doc.updatedAt === 'number' ? doc.updatedAt : 0,
        }
      : { enabled: false, title: '', content: '', updatedAt: 0 };
    this.cachedAnnouncement = dto;
    return dto;
  }

  async getActiveAnnouncement(): Promise<AnnouncementDTO | null> {
    const ann = await this.getAnnouncement();
    if (!ann.enabled) return null;
    if (!ann.title.trim() && !ann.content.trim()) return null;
    return ann;
  }

  async setAnnouncement(input: {
    enabled: boolean;
    title: string;
    content: string;
  }): Promise<AnnouncementDTO> {
    const dto: AnnouncementDTO = {
      enabled: Boolean(input.enabled),
      title: String(input.title ?? '').trim().slice(0, 100),
      content: String(input.content ?? '').trim().slice(0, 4000),
      updatedAt: Date.now(),
    };
    await this.gmConfig.updateOne(
      { _id: ANNOUNCEMENT_DOC_ID },
      {
        $set: {
          enabled: dto.enabled,
          title: dto.title,
          content: dto.content,
          updatedAt: dto.updatedAt,
        },
      },
      { upsert: true },
    );
    this.cachedAnnouncement = dto;
    log.info(
      `announcement updated: enabled=${dto.enabled} title="${dto.title}" len=${dto.content.length}`,
    );
    return dto;
  }

  async searchPlayersByName(keyword: string): Promise<
    Array<{
      uid: number;
      name: string;
      username: string;
      online: boolean;
      arenaRating: number | null;
      towerBestFloor: number;
    }>
  > {
    const clean = keyword.trim().slice(0, 64);
    if (!clean) return [];
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');

    const [matchedAccounts, matchedPlayers] = await Promise.all([
      this.db.accounts
        .find(
          { $or: [{ username: regex }, { usernameLower: regex }, { playerName: regex }] },
          { projection: { _id: 0, uid: 1, username: 1, playerName: 1 } },
        )
        .limit(20)
        .toArray(),
      this.db.players
        .find(
          { name: regex },
          { projection: { _id: 0, uid: 1, name: 1, 'saveData.tower.bestFloor': 1 } },
        )
        .limit(20)
        .toArray(),
    ]);

    const uidSet = new Set<number>();
    const accountByUid = new Map<number, { username: string; playerName: string }>();
    for (const a of matchedAccounts) {
      uidSet.add(a.uid);
      accountByUid.set(a.uid, { username: a.username, playerName: a.playerName });
    }
    const playerByUid = new Map<number, { name: string; bestFloor: number }>();
    for (const p of matchedPlayers) {
      uidSet.add(p.uid);
      const tw = (p.saveData?.tower ?? null) as Record<string, unknown> | null;
      const bf =
        tw && typeof tw.bestFloor === 'number' && Number.isSafeInteger(tw.bestFloor) ? tw.bestFloor : 0;
      playerByUid.set(p.uid, { name: p.name, bestFloor: bf });
    }

    const uids = [...uidSet].slice(0, 20);
    if (!uids.length) return [];

    const [extraPlayers, extraAccounts, arenas] = await Promise.all([
      this.db.players
        .find(
          { uid: { $in: uids } },
          { projection: { _id: 0, uid: 1, name: 1, 'saveData.tower.bestFloor': 1 } },
        )
        .toArray(),
      this.db.accounts
        .find(
          { uid: { $in: uids } },
          { projection: { _id: 0, uid: 1, username: 1, playerName: 1 } },
        )
        .toArray(),
      this.db.arenaProfiles
        .find({ uid: { $in: uids } }, { projection: { _id: 0, uid: 1, rating: 1 } })
        .toArray(),
    ]);

    for (const p of extraPlayers) {
      if (!playerByUid.has(p.uid)) {
        const tw = (p.saveData?.tower ?? null) as Record<string, unknown> | null;
        const bf =
          tw && typeof tw.bestFloor === 'number' && Number.isSafeInteger(tw.bestFloor) ? tw.bestFloor : 0;
        playerByUid.set(p.uid, { name: p.name, bestFloor: bf });
      }
    }
    for (const a of extraAccounts) {
      if (!accountByUid.has(a.uid)) {
        accountByUid.set(a.uid, { username: a.username, playerName: a.playerName });
      }
    }
    const arenaByUid = new Map<number, number>();
    for (const ar of arenas) {
      arenaByUid.set(ar.uid, ar.rating);
    }

    return uids.map((uid) => {
      const online = this.players.getOnlineByUid(uid);
      const pl = playerByUid.get(uid);
      const ac = accountByUid.get(uid);
      const onlineTw = (online?.saveData?.tower ?? null) as Record<string, unknown> | null;
      const onlineBf =
        onlineTw && typeof onlineTw.bestFloor === 'number' && Number.isSafeInteger(onlineTw.bestFloor)
          ? onlineTw.bestFloor
          : null;
      return {
        uid,
        name: online?.name ?? pl?.name ?? ac?.playerName ?? `旅人 #${uid}`,
        username: ac?.username ?? '',
        online: Boolean(online),
        arenaRating: arenaByUid.get(uid) ?? null,
        towerBestFloor: onlineBf ?? pl?.bestFloor ?? 0,
      };
    });
  }

  async inspectPlayerRankings(uid: number): Promise<GmPlayerRankSummary | null> {
    const online = this.players.getOnlineByUid(uid);
    const dbPlayer = online ? null : await this.db.players.findOne({ uid });
    const arenaDoc = await this.db.arenaProfiles.findOne({ uid });

    if (!online && !dbPlayer && !arenaDoc) {
      return null;
    }

    const saveData = online ? online.saveData : (dbPlayer?.saveData ?? null);
    const tower =
      saveData && typeof saveData.tower === 'object' && saveData.tower !== null
        ? (saveData.tower as Record<string, unknown>)
        : null;
    const bestFloor =
      tower && typeof tower.bestFloor === 'number' && Number.isSafeInteger(tower.bestFloor)
        ? tower.bestFloor
        : 0;
    const totalWins =
      tower && typeof tower.totalWins === 'number' && Number.isSafeInteger(tower.totalWins)
        ? tower.totalWins
        : 0;
    const bossesDefeated =
      tower && typeof tower.bossesDefeated === 'number' && Number.isSafeInteger(tower.bossesDefeated)
        ? tower.bossesDefeated
        : 0;

    return {
      uid,
      name: online?.name ?? dbPlayer?.name ?? arenaDoc?.name ?? `旅人 #${uid}`,
      online: Boolean(online),
      arena: {
        listed: Boolean(arenaDoc),
        rating: arenaDoc?.rating ?? 0,
        wins: arenaDoc?.wins ?? 0,
        losses: arenaDoc?.losses ?? 0,
      },
      tower: {
        listed: bestFloor > 0,
        bestFloor,
        totalWins,
        bossesDefeated,
      },
    };
  }

  async removeFromLeaderboard(
    uid: number,
    scope: LeaderboardScope,
  ): Promise<{
    found: boolean;
    arenaDeleted: boolean;
    towerCleared: boolean;
    summary: GmPlayerRankSummary | null;
  }> {
    const before = await this.inspectPlayerRankings(uid);
    if (!before) {
      return { found: false, arenaDeleted: false, towerCleared: false, summary: null };
    }

    let arenaDeleted = false;
    let towerCleared = false;

    if (scope === 'all' || scope === 'arena') {
      const del = await this.db.arenaProfiles.deleteOne({ uid });
      arenaDeleted = del.deletedCount > 0;
      const online = this.players.getOnlineByUid(uid);
      if (online && online.saveData && typeof online.saveData.pvp === 'object' && online.saveData.pvp !== null) {
        online.mutateSave((s) => {
          const p = s.pvp as Record<string, unknown>;
          p.rating = 1000;
          p.wins = 0;
          p.losses = 0;
          p.streak = 0;
          p.bestRating = 1000;
          p.defenseLineup = [];
        });
        await this.players.flushPlayer(online);
      } else {
        await this.db.players.updateOne(
          { uid, 'saveData.pvp': { $type: 'object' } },
          {
            $set: {
              'saveData.pvp.rating': 1000,
              'saveData.pvp.wins': 0,
              'saveData.pvp.losses': 0,
              'saveData.pvp.streak': 0,
              'saveData.pvp.bestRating': 1000,
              'saveData.pvp.defenseLineup': [],
            },
          },
        );
      }
    }

    if (scope === 'all' || scope === 'tower') {
      const online = this.players.getOnlineByUid(uid);
      if (online) {
        online.mutateSave((s) => {
          const tw =
            s.tower && typeof s.tower === 'object' && !Array.isArray(s.tower)
              ? (s.tower as Record<string, unknown>)
              : {};
          tw.bestFloor = 0;
          tw.totalWins = 0;
          tw.bossesDefeated = 0;
          s.tower = tw;
        });
        await this.players.flushPlayer(online);
        towerCleared = true;
      }
      const res = await this.db.players.updateOne(
        { uid, saveData: { $type: 'object' } },
        {
          $set: {
            'saveData.tower.bestFloor': 0,
            'saveData.tower.totalWins': 0,
            'saveData.tower.bossesDefeated': 0,
          },
        },
      );
      if (res.matchedCount > 0) towerCleared = true;
    }

    log.info(
      `gm leaderboard remove: uid=${uid} scope=${scope} arenaDeleted=${arenaDeleted} towerCleared=${towerCleared}`,
    );
    const summary = await this.inspectPlayerRankings(uid);
    return { found: true, arenaDeleted, towerCleared, summary };
  }
}
