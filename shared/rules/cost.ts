import { loadPerson } from '../gen/generator.js';
import type { PvpSlotCard } from '../types.js';

export function computeCardCost(key: string): number {
  const p = loadPerson(key);
  const base = Math.max(20, Math.round(p.score));
  return p.age < 72 ? Math.max(20, Math.round(base * 0.65)) : base;
}

export function computeLineupTotalCost(lineup: Pick<PvpSlotCard, 'key'>[]): number {
  let sum = 0;
  for (const slot of lineup) {
    try {
      sum += computeCardCost(slot.key);
    } catch {
      /* ignore */
    }
  }
  return sum;
}
