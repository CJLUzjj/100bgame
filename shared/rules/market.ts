import { pick, weighted } from '../gen/rng.js';
import type { MarketState } from '../types.js';
import { BASE_CD, SHELF_WEIGHTS, shelfKinds, slotKey } from './constants.js';

export function rollShelf(rng: () => number = Math.random): string[] {
  const offers: string[] = [];
  const used = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const cat = weighted(SHELF_WEIGHTS, rng);
    const pool = shelfKinds(cat);
    const unused = pool.filter((k) => !used.has(k));
    const kind = pick(unused.length ? unused : pool, rng);
    used.add(kind);
    offers.push(
      kind +
        ':' +
        (cat === 'normal' ? (rng() < 0.5 ? 3 : 5) : cat === 'blue' ? 3 : kind === 'mega' ? 10 : 1),
    );
  }
  return offers;
}

export function restockMarket(market: MarketState, now = Date.now(), rng: () => number = Math.random): MarketState {
  const slot = slotKey(now);
  if (market.slot !== slot || market.offers.length !== 6) {
    market.slot = slot;
    market.offers = rollShelf(rng);
    market.claimed = [];
  }
  return market;
}

export function goldNeed(m: MarketState): number {
  const last = m.goldClaimLevel ?? 0;
  if (last < 10) return 10;
  if (last < 100) return Math.min(100, 20 * (Math.floor(last / 20) + 1));
  if (last < 250) return Math.min(250, 100 + 30 * (Math.floor((last - 100) / 30) + 1));
  if (last < 500) return Math.min(500, 250 + 50 * (Math.floor((last - 250) / 50) + 1));
  return 500 + 100 * (Math.floor((last - 500) / 100) + 1);
}

export const isGoldLocked = (lv: number, m: MarketState): boolean => lv < goldNeed(m);

export const baseLeft = (m: MarketState, now = Date.now()): number =>
  Math.max(0, (m.baseAt ?? 0) + BASE_CD - now);
