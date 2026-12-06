import { dramaState } from '../gen/packs.js';
import type { ForgeSaveState, PvpSaveState, SaveData, TowerSaveState } from './save.js';

export const BASE_START = 10;

export function freshPvpState(): PvpSaveState {
  return {
    rating: 1000,
    wins: 0,
    losses: 0,
    streak: 0,
    bestRating: 1000,
    attackLineup: [],
    defenseLineup: [],
    history: [],
  };
}

export function freshTowerState(): TowerSaveState {
  return {
    bestFloor: 0,
    totalRuns: 0,
    totalWins: 0,
    bossesDefeated: 0,
    activeRun: null,
  };
}

export function freshForgeState(): ForgeSaveState {
  return {
    materials: 0,
    items: {
      lucky: 0,
      steady: 0,
      protect: 0,
      spark: 0,
      inherit: 0,
    },
    levels: {},
    streaks: {},
    frenzyLeft: {},
  };
}

export function freshSave(initSettings?: { guideSeen?: boolean; sound?: boolean }): SaveData {
  return {
    keys: [],
    codex: [],
    favorites: [],
    pending: null,
    draws: 0,
    sound: initSettings?.sound ?? true,
    guideSeen: initSettings?.guideSeen ?? false,
    wishHistory: [],
    cardWishes: {},
    drama: dramaState(),
    packs: { 'base:1': BASE_START },
    baseLimited: true,
    chests: 0,
    pity: { off: false, boost: 0 },
    pitySR: { off: false, boost: 0 },
    urPity: 0,
    currentPack: 'base:1',
    market: null,
    gifted: [],
    pastLives: {},
    nameOverrides: {},
    freeUsed: [],
    giftDay: null,
    trophy: null,
    level: { lv: 1, charge: 0, tints: [] },
    parked: {},
    pvp: freshPvpState(),
    tower: freshTowerState(),
    forge: freshForgeState(),
  };
}
