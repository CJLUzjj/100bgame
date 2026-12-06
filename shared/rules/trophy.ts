import { loadPerson } from '../gen/generator.js';
import type { TrophySnapshotDTO, TrophyUnlockItemDTO } from '../protocol/index.js';
import type { LevelState, SaveData, TrophyComputedStats } from '../types.js';
import { TROPHY_ERAS } from './constants.js';
import { applyExpForTiers } from './pity.js';

export interface TrophyTrackContext {
  save: Pick<SaveData, 'draws' | 'codex' | 'pastLives' | 'nameOverrides' | 'favorites'>;
  trophy: TrophySnapshotDTO;
  level: LevelState;
  stats: TrophyComputedStats;
}

export interface TrophyTrackDef {
  id: string;
  steps: [number, number][];
  retired?: boolean;
  value: (ctx: TrophyTrackContext) => number;
}

export const TW = 0;
export const TB = 1;
export const TP = 2;
export const TO = 3;
export const TX = 4;

const attrTrack = (id: string, i: number, steps: [number, number][]): TrophyTrackDef => ({
  id,
  steps,
  value: ({ stats }) => stats.attr[i]!,
});

export const TROPHY_TRACK_DEFS: TrophyTrackDef[] = [
  { id: 'open', steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: ({ save }) => save.draws || 0 },
  { id: 'cards', steps: [[50, TW], [300, TB], [1000, TP], [2500, TO], [3600, TX]], value: ({ save }) => save.codex.length },
  { id: 'level', steps: [[10, TW], [30, TB], [80, TP], [110, TO], [160, TX]], value: ({ level }) => level.lv },
  { id: 'r', steps: [[10, TW], [100, TB], [300, TP], [800, TO], [1200, TX]], value: ({ stats }) => stats.tiers[1]! },
  { id: 'sr', steps: [[1, TW], [20, TB], [80, TP], [250, TO], [350, TX]], value: ({ stats }) => stats.tiers[2]! },
  { id: 'ssr', steps: [[1, TB], [5, TP], [15, TO], [25, TX]], value: ({ stats }) => stats.tiers[3]! },
  { id: 'ur', steps: [[1, TP], [3, TO], [6, TX]], value: ({ stats }) => stats.tiers[4]! },
  { id: 'rainbow', steps: [[5, TP]], value: ({ stats }) => stats.tiers.filter(Boolean).length },
  { id: 'places', steps: [[20, TW], [40, TB], [55, TP], [63, TO], [66, TX]], value: ({ stats }) => stats.places },
  { id: 'home', steps: [[30, TW], [100, TB], [250, TP], [450, TO], [500, TX]], value: ({ stats }) => stats.placeMax },
  { id: 'eras', steps: [[10, TW], [50, TB], [150, TP], [350, TO], [480, TX]], value: ({ stats }) => stats.eraMin },
  { id: 'old', steps: [[10, TW], [50, TB], [150, TP], [400, TO], [480, TX]], value: ({ stats }) => stats.old },
  { id: 'now', steps: [[10, TW], [40, TB], [120, TP], [300, TO], [350, TX]], value: ({ stats }) => stats.now },
  { id: 'roles', steps: [[40, TW], [80, TB], [110, TP], [135, TO], [145, TX]], value: ({ stats }) => stats.roles },
  { id: 'elders', steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: ({ stats }) => stats.elders },
  { id: 'century', steps: [[1, TP], [3, TO], [5, TX]], value: ({ stats }) => stats.century },
  { id: 'babies', steps: [[30, TW], [150, TB], [500, TP], [1200, TO], [1500, TX]], value: ({ stats }) => stats.babies },
  { id: 'talents', steps: [[60, TW], [120, TB], [170, TP], [200, TO], [212, TX]], value: ({ stats }) => stats.talents },
  { id: 'gifted', steps: [[10, TW], [60, TB], [250, TP], [700, TO], [900, TX]], value: ({ stats }) => stats.gifted },
  { id: 'genius', steps: [[1, TB], [5, TP], [12, TO], [15, TX]], value: ({ stats }) => stats.genius },
  { id: 'peak', steps: [[1, TB], [10, TP], [40, TO], [60, TX]], value: ({ stats }) => stats.peak },
  { id: 'hex', steps: [[1, TB], [10, TP], [40, TO], [70, TX]], value: ({ stats }) => stats.hex },
  attrTrack('body', 0, [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('mind', 1, [[20, TW], [100, TB], [300, TP], [800, TO], [1200, TX]]),
  attrTrack('joy', 2, [[20, TW], [100, TB], [250, TP], [700, TO], [960, TX]]),
  attrTrack('fame', 3, [[1, TB], [3, TP], [8, TO], [12, TX]]),
  attrTrack('looks', 4, [[10, TW], [60, TB], [200, TP], [500, TO], [720, TX]]),
  attrTrack('luck', 5, [[5, TW], [20, TB], [60, TP], [150, TO], [210, TX]]),
  { id: 'kinds', steps: [[3, TW], [10, TB], [25, TP], [40, TO], [55, TX]], value: ({ trophy }) => trophy.kinds.length },
  { id: 'ten', steps: [[1, TB], [5, TP], [20, TO], [30, TX]], value: ({ trophy }) => trophy.n.ten ?? 0 },
  { id: 'gold', steps: [[1, TW], [5, TB], [15, TP], [30, TO], [36, TX]], value: ({ trophy }) => trophy.n.gold ?? 0 },
  { id: 'blue', steps: [[3, TW], [15, TB], [50, TP], [120, TO], [150, TX]], value: ({ trophy }) => trophy.n.blue ?? 0 },
  { id: 'twin', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ trophy }) => trophy.n.twin ?? 0 },
  { id: 'hot', steps: [[3, TW], [5, TB], [7, TP], [9, TO], [10, TX]], value: ({ trophy }) => trophy.n.hotMax ?? 0 },
  { id: 'dry', steps: [[8, TB], [12, TP], [15, TO], [16, TX]], value: ({ trophy }) => trophy.n.dryMax ?? 0 },
  { id: 'night', steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: ({ trophy }) => trophy.n.night ?? 0 },
  { id: 'dawn', steps: [[1, TB], [20, TP], [60, TO], [90, TX]], value: ({ trophy }) => trophy.n.dawn ?? 0 },
  { id: 'streak', steps: [[2, TW], [4, TB], [7, TP], [14, TO], [20, TX]], value: ({ trophy }) => trophy.n.streak ?? 0 },
  { id: 'market', steps: [[10, TW], [40, TB], [100, TP], [250, TO], [300, TX]], value: ({ trophy }) => trophy.n.market ?? 0 },
  { id: 'refresh', retired: true, steps: [[5, TW], [20, TB], [60, TP], [150, TO], [180, TX]], value: ({ trophy }) => trophy.n.refresh ?? 0 },
  { id: 'past', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ save }) => Object.keys(save.pastLives ?? {}).length },
  { id: 'namesake', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ save }) => Object.keys(save.nameOverrides ?? {}).length },
  { id: 'fav', steps: [[5, TW], [20, TB], [50, TP], [100, TO], [120, TX]], value: ({ save }) => save.favorites.length },
  { id: 'shares', steps: [[1, TW], [5, TB], [20, TP], [50, TO], [60, TX]], value: ({ trophy }) => trophy.n.shares ?? 0 },
  { id: 'gifts', steps: [[1, TB], [5, TP], [15, TO], [24, TX]], value: ({ trophy }) => trophy.n.gifts ?? 0 },
  { id: 'ads', retired: true, steps: [[3, TW], [10, TB], [30, TP], [80, TO], [120, TX]], value: ({ trophy }) => trophy.n.ads ?? 0 },
  { id: 'total', steps: [[20, TW], [50, TB], [90, TP], [140, TO], [190, TX]], value: ({ stats }) => stats.total },
];

export function computeTrophyStats(keys: string[]): TrophyComputedStats {
  const stats: TrophyComputedStats = {
    tiers: [0, 0, 0, 0, 0],
    attr: [0, 0, 0, 0, 0, 0],
    famous: 0,
    old: 0,
    now: 0,
    elders: 0,
    century: 0,
    babies: 0,
    gifted: 0,
    genius: 0,
    peak: 0,
    hex: 0,
    places: 0,
    placeMax: 0,
    eraMin: 0,
    roles: 0,
    talents: 0,
    total: 0,
  };
  const places = new Map<string, number>();
  const roles = new Set<string>();
  const talents = new Set<number>();
  const eras = [0, 0, 0, 0, 0];

  for (const key of keys) {
    try {
      const p = loadPerson(key);
      stats.tiers[p.tier]!++;
      if (p.historical) stats.famous++;
      places.set(p.place, (places.get(p.place) ?? 0) + 1);
      eras[TROPHY_ERAS.filter((y) => p.birth >= y).length]!++;
      roles.add(p.role);
      if (p.birth < -5000) stats.old++;
      if (p.birth >= 1950) stats.now++;
      if (p.life !== null && p.life >= 960) stats.elders++;
      if (p.life !== null && p.life >= 1200) stats.century++;
      if (p.age < 12) stats.babies++;
      const attrTiers = p.attributes.map((a) => a.tier);
      attrTiers.forEach((t, i) => {
        if (t >= 1) stats.attr[i]!++;
      });
      if (attrTiers.some((t) => t >= 3)) stats.peak++;
      if (Math.min(...p.attributes.map((a) => a.score)) >= 60) stats.hex++;
      if (p.tags.length >= 3) stats.gifted++;
      for (const tag of p.tags) {
        talents.add(tag.i);
        if (tag.tier >= 3) stats.genius++;
      }
    } catch {
      stats.tiers[0]!++;
    }
  }
  stats.places = places.size;
  stats.placeMax = Math.max(0, ...places.values());
  stats.eraMin = Math.min(...eras);
  stats.roles = roles.size;
  stats.talents = talents.size;
  return stats;
}

export function checkAndUnlockTrophiesForSave(
  save: Pick<SaveData, 'draws' | 'codex' | 'pastLives' | 'nameOverrides' | 'favorites'> & {
    chests: number;
    level: LevelState;
    trophy: TrophySnapshotDTO;
  },
): TrophyUnlockItemDTO[] {
  const stats = computeTrophyStats(save.codex);
  const { trophy, level } = save;

  const nonTotal = TROPHY_TRACK_DEFS.filter((t) => t.id !== 'total');
  let totalReached = 0;
  for (const track of nonTotal) {
    const val = track.value({ save, trophy, level, stats }) || 0;
    const reached = track.steps.filter(([n]) => val >= n).length;
    if (!track.retired || reached > 0) {
      totalReached += reached;
    }
  }
  stats.total = totalReached;

  const unlocked: TrophyUnlockItemDTO[] = [];
  const rewardTiers: number[] = [];

  for (const track of TROPHY_TRACK_DEFS) {
    const val = track.value({ save, trophy, level, stats }) || 0;
    const reached = track.steps.filter(([n]) => val >= n).length;
    if (track.retired && !reached) continue;
    const prevSeen = trophy.seen[track.id] ?? 0;
    if (reached > prevSeen) {
      trophy.seen[track.id] = reached;
      unlocked.push({ trackId: track.id, prevSeen, reached });
      for (let step = prevSeen; step < reached; step++) {
        rewardTiers.push(track.steps[step]![1]);
      }
    }
  }

  if (rewardTiers.length > 0) {
    const expRes = applyExpForTiers(save.level, save.chests, rewardTiers);
    save.chests = expRes.chests;
    for (const track of TROPHY_TRACK_DEFS) {
      if (track.id !== 'level' && track.id !== 'total') continue;
      if (track.id === 'total') {
        let sum = 0;
        for (const t2 of nonTotal) {
          const v2 = t2.value({ save, trophy, level: save.level, stats }) || 0;
          const r2 = t2.steps.filter(([n]) => v2 >= n).length;
          if (!t2.retired || r2 > 0) sum += r2;
        }
        stats.total = sum;
      }
      const val = track.value({ save, trophy, level: save.level, stats }) || 0;
      const reached = track.steps.filter(([n]) => val >= n).length;
      const prevSeen = trophy.seen[track.id] ?? 0;
      if (reached > prevSeen) {
        trophy.seen[track.id] = reached;
        unlocked.push({ trackId: track.id, prevSeen, reached });
        const extraRewards: number[] = [];
        for (let step = prevSeen; step < reached; step++) {
          extraRewards.push(track.steps[step]![1]);
        }
        if (extraRewards.length) {
          const extraRes = applyExpForTiers(save.level, save.chests, extraRewards);
          save.chests = extraRes.chests;
        }
      }
    }
  }

  return unlocked;
}
