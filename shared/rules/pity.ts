import { LEVEL_CELLS, LEVEL_CHARGE, LEVEL_REFERENCE } from '../gen/packs.js';
import type { LevelState, PersonSnapshot, PityCounter } from '../types.js';

export function pityWeights(
  pity: PityCounter | undefined,
  pitySR: PityCounter | undefined,
  w: number[],
): number[] {
  if (!w[0]) return w;
  const total = w.reduce((a, b) => a + b, 0);
  const out = w.slice();
  for (const [p, tier] of [
    [pity, 1],
    [pitySR, 2],
  ] as [PityCounter | undefined, number][]) {
    if (!p || p.off || !p.boost) continue;
    const move = Math.min(out[0]!, total * p.boost);
    out[0]! -= move;
    out[tier]! += move;
  }
  return out;
}

export function urPityWeights(urPity: number, weights: number[], lv: number): number[] {
  if (lv < LEVEL_REFERENCE || urPity <= 0) return weights;
  const total = weights.reduce((sum, w) => sum + w, 0);
  const ur = weights[4]!;
  const other = total - ur;
  if (other <= 0) return weights;
  const move = Math.min(other, (total * urPity) / 500);
  const scale = (other - move) / other;
  return weights.map((weight, tier) => (tier === 4 ? ur + move : weight * scale));
}

export function advanceUrPityAndProgress(
  urPity: number,
  progress: { lv: number; charge: number },
  tier: number,
): number {
  let nextUrPity = urPity;
  if (tier === 4) {
    nextUrPity = -1;
  } else if (progress.lv >= LEVEL_REFERENCE && urPity >= 0) {
    nextUrPity = Math.min(500, urPity + 1);
  }
  const charge = progress.charge + LEVEL_CHARGE[tier]!;
  progress.lv += Math.floor(charge / LEVEL_CELLS);
  progress.charge = charge % LEVEL_CELLS;
  return nextUrPity;
}

export function applyPityAfterPack(
  state: { draws: number; pity: PityCounter; pitySR: PityCounter },
  people: PersonSnapshot[],
): void {
  const best = Math.max(...people.map((who) => who.tier));
  for (const [field, tier, step, cap] of [
    ['pity', 1, 0.2, 0.8],
    ['pitySR', 2, 0.02, 0.5],
  ] as ['pity' | 'pitySR', number, number, number][]) {
    const p = state[field];
    if (!p || p.off) continue;
    if (best >= tier) {
      state[field] = { off: true, boost: 0 };
      continue;
    }
    if (state.draws >= 2) p.boost = Math.min(cap, (p.boost ?? 0) + step);
  }
}

export function applyExpForTiers(
  level: LevelState,
  chests: number,
  tiers: number[],
): { level: LevelState; chests: number } {
  let nextChests = chests;
  const up = () => {
    level.charge = 0;
    level.lv++;
    level.tints = [];
    nextChests++;
  };
  for (const tier of tiers) {
    for (let n = LEVEL_CHARGE[tier] ?? 0; n > 0; n--) {
      if (level.charge >= LEVEL_CELLS) up();
      level.charge++;
      level.tints.push(tier);
    }
    if (level.charge >= LEVEL_CELLS) up();
  }
  return { level, chests: nextChests };
}
