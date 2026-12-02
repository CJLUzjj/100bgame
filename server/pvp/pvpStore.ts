import { randomUUID } from 'node:crypto';
import type { ArenaBattleDoc, ArenaProfileDoc, MongoDatabase } from '../db/mongo.js';
import type { Player } from '../player/player.js';
import type { PlayerStore } from '../player/playerStore.js';
import type {
  PvpBattleLogDTO,
  PvpLeaderboardEntryDTO,
  PvpOpponentDTO,
  PvpProfileDTO,
  PvpSlotCardDTO,
  TowerLeaderboardEntryDTO,
  TowerLeaderboardPayload,
} from '../protocol.js';

const DEFAULT_RATING = 1000;
const MIN_RATING = 600;

function extractLevel(saveData: Record<string, unknown> | null): number {
  const lv = (saveData?.level as { lv?: unknown } | undefined)?.lv;
  return typeof lv === 'number' && Number.isFinite(lv) && lv >= 1 ? Math.floor(lv) : 1;
}

function fallbackLineupFromSave(saveData: Record<string, unknown> | null): PvpSlotCardDTO[] {
  if (!saveData || typeof saveData !== 'object') return [];
  const cardWishes = (saveData.cardWishes ?? {}) as Record<string, unknown>;
  const nameOverrides = (saveData.nameOverrides ?? {}) as Record<string, unknown>;
  const favorites = Array.isArray(saveData.favorites)
    ? saveData.favorites.filter((k): k is string => typeof k === 'string')
    : [];
  const keys = Array.isArray(saveData.keys)
    ? saveData.keys.filter((k): k is string => typeof k === 'string')
    : [];

  // 若 saveData.pvp 中已有防守或进攻阵容，优先采用
  const pvp = saveData.pvp as { defenseLineup?: unknown; attackLineup?: unknown } | undefined;
  const savedLineup = Array.isArray(pvp?.defenseLineup) && pvp.defenseLineup.length
    ? pvp.defenseLineup
    : Array.isArray(pvp?.attackLineup) && pvp.attackLineup.length
      ? pvp.attackLineup
      : null;
  if (savedLineup) {
    const out: PvpSlotCardDTO[] = [];
    for (const item of savedLineup) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      if (typeof c.key !== 'string' || typeof c.slot !== 'number') continue;
      out.push({
        key: c.key,
        slot: Math.max(0, Math.min(4, Math.floor(c.slot))),
        ...(typeof c.wishId === 'number' && c.wishId > 0 ? { wishId: c.wishId } : {}),
        ...(typeof c.nameOverride === 'string' && c.nameOverride ? { nameOverride: c.nameOverride.slice(0, 20) } : {}),
      });
      if (out.length >= 5) break;
    }
    if (out.length) return out;
  }

  // 否则从收藏 + 最近收录中拼出最多 5 张不同人物卡
  const pool = [...favorites.slice().reverse(), ...keys.slice().reverse()];
  const picked: PvpSlotCardDTO[] = [];
  const seenId = new Set<string>();
  for (const key of pool) {
    const idPart = key.split(':')[0] ?? key;
    if (seenId.has(idPart)) continue;
    seenId.add(idPart);
    const wishId = typeof cardWishes[key] === 'number' && (cardWishes[key] as number) > 0
      ? (cardWishes[key] as number)
      : undefined;
    const nameOverride =
      typeof nameOverrides[key] === 'string' && nameOverrides[key]
        ? (nameOverrides[key] as string).slice(0, 20)
        : undefined;
    picked.push({
      key,
      slot: picked.length,
      ...(wishId !== undefined ? { wishId } : {}),
      ...(nameOverride !== undefined ? { nameOverride } : {}),
    });
    if (picked.length >= 5) break;
  }
  return picked;
}

function toProfileDTO(doc: ArenaProfileDoc): PvpProfileDTO {
  return {
    uid: doc.uid,
    name: doc.name,
    lv: doc.lv,
    rating: doc.rating,
    wins: doc.wins,
    losses: doc.losses,
    bestRating: doc.bestRating,
    defenseLineup: doc.defenseLineup,
    totalCost: doc.totalCost,
    updatedAt: doc.updatedAt,
  };
}

function toOpponentDTO(doc: ArenaProfileDoc): PvpOpponentDTO {
  return {
    uid: doc.uid,
    name: doc.name,
    lv: doc.lv,
    rating: doc.rating,
    wins: doc.wins,
    losses: doc.losses,
    lineup: doc.defenseLineup,
    totalCost: doc.totalCost,
  };
}

/**
 * 异步 PvP 数据仓库（客户端权威结算 + MongoDB 持久化防守阵容、分段排行榜与攻防战报）
 */
export class PvpStore {
  constructor(
    private readonly db: MongoDatabase,
    private readonly players: PlayerStore,
  ) {}

  async ensureProfile(player: Player): Promise<PvpProfileDTO> {
    const existing = await this.db.arenaProfiles.findOne({ uid: player.uid });
    const lv = extractLevel(player.saveData);
    if (existing) {
      if (existing.name !== player.name || existing.lv !== lv) {
        const updatedAt = Date.now();
        await this.db.arenaProfiles.updateOne(
          { uid: player.uid },
          { $set: { name: player.name, lv, updatedAt } },
        );
        return toProfileDTO({ ...existing, name: player.name, lv, updatedAt });
      }
      return toProfileDTO(existing);
    }

    const savedPvp = (player.saveData?.pvp ?? null) as Record<string, unknown> | null;
    const rating =
      savedPvp && typeof savedPvp.rating === 'number' && Number.isSafeInteger(savedPvp.rating)
        ? Math.max(MIN_RATING, savedPvp.rating)
        : DEFAULT_RATING;
    const wins =
      savedPvp && typeof savedPvp.wins === 'number' && Number.isSafeInteger(savedPvp.wins) && savedPvp.wins >= 0
        ? savedPvp.wins
        : 0;
    const losses =
      savedPvp && typeof savedPvp.losses === 'number' && Number.isSafeInteger(savedPvp.losses) && savedPvp.losses >= 0
        ? savedPvp.losses
        : 0;
    const bestRating = Math.max(
      rating,
      savedPvp && typeof savedPvp.bestRating === 'number' && Number.isSafeInteger(savedPvp.bestRating)
        ? savedPvp.bestRating
        : rating,
    );
    const defenseLineup = fallbackLineupFromSave(player.saveData);
    const doc: ArenaProfileDoc = {
      uid: player.uid,
      name: player.name,
      lv,
      rating,
      wins,
      losses,
      bestRating,
      defenseLineup,
      totalCost: 0,
      updatedAt: Date.now(),
    };
    await this.db.arenaProfiles.updateOne({ uid: player.uid }, { $setOnInsert: doc }, { upsert: true });
    const fresh = await this.db.arenaProfiles.findOne({ uid: player.uid });
    return toProfileDTO(fresh ?? doc);
  }

  async saveDefense(
    player: Player,
    defenseLineup: PvpSlotCardDTO[],
    totalCost: number,
  ): Promise<PvpProfileDTO> {
    const base = await this.ensureProfile(player);
    const updatedAt = Date.now();
    const lv = extractLevel(player.saveData);
    await this.db.arenaProfiles.updateOne(
      { uid: player.uid },
      {
        $set: {
          name: player.name,
          lv,
          defenseLineup,
          totalCost,
          updatedAt,
        },
      },
    );
    return {
      ...base,
      name: player.name,
      lv,
      defenseLineup,
      totalCost,
      updatedAt,
    };
  }

  async matchOpponents(myUid: number, myRating: number, excludeUids: number[] = [], limit = 3): Promise<PvpOpponentDTO[]> {
    const sixHoursAgo = Date.now() - 6 * 3600 * 1000;
    const recentWins = await this.db.arenaBattles
      .find(
        {
          attackerUid: myUid,
          defenderUid: { $gt: 0 },
          result: 'win',
          isFriendMatch: false,
          at: { $gte: sixHoursAgo },
        },
        { projection: { defenderUid: 1 } },
      )
      .limit(30)
      .toArray();
    const recentBeatUids = recentWins.map((r) => r.defenderUid);

    const baseExclude = Array.from(new Set([myUid, ...excludeUids]));
    const exclude = Array.from(new Set([...baseExclude, ...recentBeatUids]));
    // 优先匹配已发布防守阵容、分段在 ±350 内且近期未击败过的真人玩家
    const nearDocs = await this.db.arenaProfiles
      .find({
        uid: { $nin: exclude },
        'defenseLineup.0': { $exists: true },
        rating: { $gte: myRating - 350, $lte: myRating + 350 },
      })
      .limit(24)
      .toArray();

    let pool = nearDocs;
    if (pool.length < limit) {
      const seen = new Set([...exclude, ...pool.map((d) => d.uid)]);
      const wideDocs = await this.db.arenaProfiles
        .find({
          uid: { $nin: [...seen] },
          'defenseLineup.0': { $exists: true },
        })
        .sort({ updatedAt: -1 })
        .limit(24)
        .toArray();
      pool = pool.concat(wideDocs);
    }

    // 若全服活跃对手不足，再放宽最近击败过的玩家
    if (pool.length < limit && recentBeatUids.length > 0) {
      const seen = new Set([...baseExclude, ...pool.map((d) => d.uid)]);
      const fallbackDocs = await this.db.arenaProfiles
        .find({
          uid: { $nin: [...seen] },
          'defenseLineup.0': { $exists: true },
        })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .toArray();
      pool = pool.concat(fallbackDocs);
    }

    // 随机打乱并按与自己积分接近度挑出最多 limit 名
    const shuffled = pool
      .map((d) => ({ d, score: Math.abs(d.rating - myRating) + Math.random() * 180 }))
      .sort((a, b) => a.score - b.score)
      .slice(0, limit)
      .map((x) => toOpponentDTO(x.d));

    return shuffled;
  }

  async getOpponentByUid(uid: number): Promise<PvpOpponentDTO | null> {
    const arena = await this.db.arenaProfiles.findOne({ uid });
    if (arena && arena.defenseLineup.length > 0) {
      return toOpponentDTO(arena);
    }

    // 尚未配置防守阵容时，从在线内存或 MongoDB players 存档自动组装快照（便于好友随时切磋）
    const online = this.players.getOnlineByUid(uid);
    const dbPlayer = online ? null : await this.db.players.findOne({ uid });
    const saveData = online ? online.saveData : (dbPlayer?.saveData ?? null);
    const name = online?.name ?? arena?.name ?? dbPlayer?.name;
    if (!name) return null;

    const lineup = fallbackLineupFromSave(saveData);
    if (!lineup.length) return null;

    return {
      uid,
      name,
      lv: extractLevel(saveData),
      rating: arena?.rating ?? DEFAULT_RATING,
      wins: arena?.wins ?? 0,
      losses: arena?.losses ?? 0,
      lineup,
      totalCost: arena?.totalCost ?? 0,
    };
  }

  async recordBattleReport(
    attacker: Player,
    input: {
      opponentUid: number;
      opponentName: string;
      opponentRating: number;
      seed: number;
      myLineup: PvpSlotCardDTO[];
      opponentLineup: PvpSlotCardDTO[];
      result: 'win' | 'loss' | 'draw';
      attackerDelta: number;
      rounds: number;
      isFriendMatch: boolean;
      tacticId?: string;
      weekRuleId?: string;
    },
  ): Promise<{ log: PvpBattleLogDTO; profile: PvpProfileDTO }> {
    const atkProfile = await this.ensureProfile(attacker);
    const ranked = !input.isFriendMatch;
    const now = Date.now();
    let clampedDelta = ranked ? Math.max(-50, Math.min(50, Math.round(input.attackerDelta))) : 0;
    let countWin = ranked && input.result === 'win';

    // 同对手防刷分衰减：12小时内反复击败同一对手，第2次50%分、第3次20%分、第4次起+0分且不计胜场
    if (ranked && input.result === 'win') {
      const windowStart = now - 12 * 3600 * 1000;
      const oppQuery =
        input.opponentUid > 0
          ? { defenderUid: input.opponentUid }
          : { defenderUid: 0, defenderName: input.opponentName.slice(0, 32) };
      const recentRepeatWins = await this.db.arenaBattles.countDocuments({
        attackerUid: attacker.uid,
        ...oppQuery,
        result: 'win',
        isFriendMatch: false,
        at: { $gte: windowStart },
      });
      if (recentRepeatWins >= 3) {
        clampedDelta = 0;
        countWin = false;
      } else if (recentRepeatWins === 2) {
        clampedDelta = clampedDelta > 0 ? Math.max(1, Math.round(clampedDelta * 0.2)) : 0;
      } else if (recentRepeatWins === 1) {
        clampedDelta = clampedDelta > 0 ? Math.max(1, Math.round(clampedDelta * 0.5)) : 0;
      }
    }

    const newAtkRating = Math.max(MIN_RATING, atkProfile.rating + clampedDelta);
    const newAtkWins = atkProfile.wins + (countWin ? 1 : 0);
    const newAtkLosses = atkProfile.losses + (ranked && input.result === 'loss' ? 1 : 0);
    const newAtkBest = Math.max(atkProfile.bestRating, newAtkRating);

    await this.db.arenaProfiles.updateOne(
      { uid: attacker.uid },
      {
        $set: {
          name: attacker.name,
          lv: extractLevel(attacker.saveData),
          rating: newAtkRating,
          wins: newAtkWins,
          losses: newAtkLosses,
          bestRating: newAtkBest,
          updatedAt: now,
        },
      },
    );

    // 若对手为真人玩家，同步更新其防守战绩（排位赛采用温和的 ±10 封顶积分变动，避免离线被连刷掉分）
    let defDelta = 0;
    let defRatingAfter = input.opponentRating;
    if (input.opponentUid > 0 && input.opponentUid !== attacker.uid) {
      const defProfile = await this.db.arenaProfiles.findOne({ uid: input.opponentUid });
      if (defProfile) {
        if (ranked && (input.result !== 'win' || countWin)) {
          defDelta =
            input.result === 'win'
              ? -Math.min(10, Math.max(2, Math.round(Math.abs(clampedDelta) * 0.35)))
              : input.result === 'loss'
                ? Math.min(12, Math.max(3, Math.round(Math.abs(clampedDelta) * 0.45)))
                : 0;
          defRatingAfter = Math.max(MIN_RATING, defProfile.rating + defDelta);
          await this.db.arenaProfiles.updateOne(
            { uid: input.opponentUid },
            {
              $set: {
                rating: defRatingAfter,
                bestRating: Math.max(defProfile.bestRating, defRatingAfter),
                wins: defProfile.wins + (input.result === 'loss' ? 1 : 0),
                losses: defProfile.losses + (input.result === 'win' ? 1 : 0),
                updatedAt: now,
              },
            },
          );
        } else {
          defRatingAfter = defProfile.rating;
        }
      }
    }

    const battleDoc: ArenaBattleDoc = {
      id: randomUUID(),
      at: now,
      seed: input.seed,
      attackerUid: attacker.uid,
      attackerName: attacker.name,
      defenderUid: input.opponentUid,
      defenderName: input.opponentName.slice(0, 32),
      attackerLineup: input.myLineup,
      defenderLineup: input.opponentLineup,
      result: input.result,
      attackerDelta: clampedDelta,
      defenderDelta: defDelta,
      attackerRatingAfter: newAtkRating,
      defenderRatingAfter: defRatingAfter,
      rounds: Math.max(1, Math.min(30, Math.round(input.rounds))),
      isFriendMatch: input.isFriendMatch,
      ...(input.tacticId ? { tacticId: input.tacticId } : {}),
      ...(input.weekRuleId ? { weekRuleId: input.weekRuleId } : {}),
    };

    await this.db.arenaBattles.insertOne(battleDoc);

    const updatedProfile: PvpProfileDTO = {
      ...atkProfile,
      name: attacker.name,
      lv: extractLevel(attacker.saveData),
      rating: newAtkRating,
      wins: newAtkWins,
      losses: newAtkLosses,
      bestRating: newAtkBest,
      updatedAt: now,
    };

    return { log: battleDoc, profile: updatedProfile };
  }

  async getLeaderboard(limit = 20): Promise<PvpLeaderboardEntryDTO[]> {
    const docs = await this.db.arenaProfiles
      .find({})
      .sort({ rating: -1, wins: -1, updatedAt: -1 })
      .limit(limit)
      .toArray();

    return docs.map((d, i) => ({
      rank: i + 1,
      uid: d.uid,
      name: d.name,
      lv: d.lv,
      rating: d.rating,
      wins: d.wins,
      losses: d.losses,
      totalCost: d.totalCost,
      lineupCount: d.defenseLineup.length,
    }));
  }

  async getHistory(uid: number, limit = 20): Promise<PvpBattleLogDTO[]> {
    const docs = await this.db.arenaBattles
      .find({ $or: [{ attackerUid: uid }, { defenderUid: uid }] })
      .sort({ at: -1 })
      .limit(limit)
      .toArray();
    return docs.map((d) => ({
      id: d.id,
      at: d.at,
      seed: d.seed,
      attackerUid: d.attackerUid,
      attackerName: d.attackerName,
      defenderUid: d.defenderUid,
      defenderName: d.defenderName,
      attackerLineup: d.attackerLineup,
      defenderLineup: d.defenderLineup,
      result: d.result,
      attackerDelta: d.attackerDelta,
      defenderDelta: d.defenderDelta,
      attackerRatingAfter: d.attackerRatingAfter,
      defenderRatingAfter: d.defenderRatingAfter,
      rounds: d.rounds,
      isFriendMatch: d.isFriendMatch,
    }));
  }

  async getTowerLeaderboard(me: Player, limit = 20): Promise<TowerLeaderboardPayload> {
    const docs = await this.db.players
      .find({ 'saveData.tower.bestFloor': { $gt: 0 } })
      .sort({
        'saveData.tower.bestFloor': -1,
        'saveData.tower.bossesDefeated': -1,
        'saveData.tower.totalWins': -1,
        updatedAt: -1,
      })
      .limit(limit + 10)
      .toArray();

    const byUid = new Map<number, Omit<TowerLeaderboardEntryDTO, 'rank'>>();
    for (const d of docs) {
      const tower = (d.saveData?.tower ?? null) as Record<string, unknown> | null;
      const bestFloor =
        tower && typeof tower.bestFloor === 'number' && Number.isSafeInteger(tower.bestFloor)
          ? tower.bestFloor
          : 0;
      if (bestFloor <= 0) continue;
      const lvObj = (d.saveData?.level ?? null) as { lv?: unknown } | null;
      const lv = typeof lvObj?.lv === 'number' && Number.isSafeInteger(lvObj.lv) ? lvObj.lv : 1;
      byUid.set(d.uid, {
        uid: d.uid,
        name: d.name || `旅人 #${d.uid}`,
        lv,
        bestFloor,
        totalWins:
          tower && typeof tower.totalWins === 'number' && Number.isSafeInteger(tower.totalWins)
            ? tower.totalWins
            : 0,
        bossesDefeated:
          tower && typeof tower.bossesDefeated === 'number' && Number.isSafeInteger(tower.bossesDefeated)
            ? tower.bossesDefeated
            : 0,
      });
    }

    // Merge current online player's live in-memory saveData
    const myTower = (me.saveData?.tower ?? null) as Record<string, unknown> | null;
    const myBest =
      myTower && typeof myTower.bestFloor === 'number' && Number.isSafeInteger(myTower.bestFloor)
        ? myTower.bestFloor
        : 0;
    const myLvObj = (me.saveData?.level ?? null) as { lv?: unknown } | null;
    const myLv = typeof myLvObj?.lv === 'number' && Number.isSafeInteger(myLvObj.lv) ? myLvObj.lv : 1;
    if (myBest > 0) {
      byUid.set(me.uid, {
        uid: me.uid,
        name: me.name || `旅人 #${me.uid}`,
        lv: myLv,
        bestFloor: myBest,
        totalWins:
          myTower && typeof myTower.totalWins === 'number' && Number.isSafeInteger(myTower.totalWins)
            ? myTower.totalWins
            : 0,
        bossesDefeated:
          myTower && typeof myTower.bossesDefeated === 'number' && Number.isSafeInteger(myTower.bossesDefeated)
            ? myTower.bossesDefeated
            : 0,
      });
    }

    const sorted = [...byUid.values()].sort(
      (a, b) =>
        b.bestFloor - a.bestFloor ||
        b.bossesDefeated - a.bossesDefeated ||
        b.totalWins - a.totalWins ||
        a.uid - b.uid,
    );

    const entries: TowerLeaderboardEntryDTO[] = sorted.slice(0, limit).map((e, i) => ({
      rank: i + 1,
      ...e,
    }));

    let myRank: TowerLeaderboardEntryDTO | null = entries.find((e) => e.uid === me.uid) ?? null;
    if (!myRank) {
      const idx = sorted.findIndex((e) => e.uid === me.uid);
      if (idx >= 0) {
        myRank = { rank: idx + 1, ...sorted[idx]! };
      } else {
        myRank = {
          rank: 0,
          uid: me.uid,
          name: me.name || `旅人 #${me.uid}`,
          lv: myLv,
          bestFloor: myBest,
          totalWins: 0,
          bossesDefeated: 0,
        };
      }
    }

    return { entries, myRank };
  }
}
