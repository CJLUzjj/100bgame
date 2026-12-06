import { pick, weighted } from '../gen/rng.js';
import { CHEST_ODDS, shelfKinds } from './constants.js';

const CHEST_WEIGHTS: readonly (readonly [number, string])[] = CHEST_ODDS.map(([c, w]) => [w, c]);

export function rollChestPack(rng: () => number = Math.random): string {
  const cat = weighted(CHEST_WEIGHTS, rng);
  if (cat === 'base') return 'base:1';
  const kind = pick(shelfKinds(cat), rng);
  return (
    kind +
    ':' +
    (cat === 'normal' ? (rng() < 0.5 ? 3 : 5) : cat === 'blue' ? 3 : kind === 'mega' ? 10 : 1)
  );
}
