import { PACK_KINDS, packKind } from '../gen/packs.js';
import type { ShelfCategory } from '../types.js';

export const BASE_START = 10;
export const BASE_GIFT = 'base:1';
export const BASE_GIFT_N = 5;
export const BASE_CD = 5 * 60 * 1000;
export const MARKET_FREE = 'goldFamous:1';
export const SHELF_INTERVAL = 15 * 60 * 1000;
/** 单次 pack.open 最多连续开启的基础卡包数 */
export const MAX_PACK_OPEN_COUNT = 100;
/** 单次 chest.open 最多开启的等级宝箱数 */
export const MAX_CHEST_OPEN_COUNT = 200;

export const SHELF_WEIGHTS: [number, ShelfCategory][] = [
  [30, 'normal'],
  [12, 'blue'],
  [6, 'purple'],
  [2, 'gold'],
];

export const SHELF_TIER: Record<ShelfCategory, number> = {
  normal: 0,
  blue: 1,
  purple: 2,
  gold: 3,
};

export const CHEST_ODDS: [string, number][] = [
  ['base', 35],
  ['normal', 35],
  ['blue', 20],
  ['purple', 5],
  ['gold', 5],
];

export const TROPHY_ERAS = [-1000, 500, 1500, 1900];

export const dayKey = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const shelfSlot = (now: number): number => Math.floor(now / SHELF_INTERVAL);
export const slotKey = (now: number): string => '15m#' + shelfSlot(now);
export const shelfKinds = (shelf: string): string[] =>
  Object.keys(PACK_KINDS).filter((k) => PACK_KINDS[k]!.shelf === shelf);
export const shelfOf = (key: string): ShelfCategory => packKind(key).shelf ?? 'normal';
