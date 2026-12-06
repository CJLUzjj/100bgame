import type { HistoricalRow } from '../types.js';
import {
  HISTORICAL_FAME_ORDER_ALL,
  HISTORICAL_OCCUPATION_CODES_ALL,
  HISTORICAL_OCCUPATION_NAMES,
  HISTORICAL_ROWS_ALL,
  RETIRED_HISTORICAL_IDS,
} from '../data/historicalData.js';
import { CHIANG_ID, HISTORICAL_BONUS, TOTAL } from './rng.js';

export const HISTORICAL_OCCUPATIONS = new Map<number, string>(
  HISTORICAL_ROWS_ALL.map((row, i) => [
    row[0],
    HISTORICAL_OCCUPATION_NAMES[HISTORICAL_OCCUPATION_CODES_ALL[i]!]!,
  ]),
);

const CHIANG_ROW: HistoricalRow = [
  CHIANG_ID,
  '蒋介石',
  3,
  '统帅',
  22653,
  10,
  31,
  23703,
  4,
  '中国',
  '东亚',
  'CN',
  0,
  0,
  'Q16574',
  [
    [214, 637, 4],
    [203, 873, 4],
    [190, 18427, 3],
    [211, 53681, 3],
    [215, 2137486, 2],
    [217, 3864219, 2],
    [86, 103728451, 1],
    [78, 257913682, 1],
  ],
  'Chiang Kai-shek',
  65,
  42,
];

export const HISTORICAL_ROWS: HistoricalRow[] = [
  ...HISTORICAL_ROWS_ALL.filter((row) => row[7] !== null),
  CHIANG_ROW,
];

HISTORICAL_OCCUPATIONS.set(CHIANG_ID, 'MILITARY PERSONNEL');

export const HISTORICAL_OCCUPATION_CODES: number[] = HISTORICAL_OCCUPATION_CODES_ALL.filter(
  (_, i) => HISTORICAL_ROWS_ALL[i]![7] !== null,
);

const activeRowIds = new Set(HISTORICAL_ROWS.map((row) => row[0]));

export const HISTORICAL_FAME_ORDER: number[] = [
  ...HISTORICAL_FAME_ORDER_ALL.filter((id) => activeRowIds.has(id)),
  CHIANG_ID,
];

export const historicalById = new Map<number, HistoricalRow>(
  HISTORICAL_ROWS.map((row) => [row[0], row]),
);

export const retiredHistoricalIds = new Set<number>(RETIRED_HISTORICAL_IDS);

export const DRAW_WEIGHT = TOTAL + HISTORICAL_BONUS * HISTORICAL_ROWS.length;
