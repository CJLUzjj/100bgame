/**
 * 异步 PvP 自动对战与时空之塔协议数据结构
 */

export interface PvpSlotCardDTO {
  key: string;
  slot: number;
  wishId?: number;
  nameOverride?: string;
}

export interface PvpProfileDTO {
  uid: number;
  name: string;
  lv: number;
  rating: number;
  wins: number;
  losses: number;
  bestRating: number;
  defenseLineup: PvpSlotCardDTO[];
  totalCost: number;
  updatedAt: number;
}

export interface PvpOpponentDTO {
  uid: number;
  name: string;
  lv: number;
  rating: number;
  wins: number;
  losses: number;
  lineup: PvpSlotCardDTO[];
  totalCost: number;
}

export interface PvpBattleLogDTO {
  id: string;
  at: number;
  seed: number;
  attackerUid: number;
  attackerName: string;
  defenderUid: number;
  defenderName: string;
  attackerLineup: PvpSlotCardDTO[];
  defenderLineup: PvpSlotCardDTO[];
  result: 'win' | 'loss' | 'draw';
  attackerDelta: number;
  defenderDelta: number;
  attackerRatingAfter: number;
  defenderRatingAfter: number;
  rounds: number;
  isFriendMatch: boolean;
  tacticId?: string;
  weekRuleId?: string;
}

export interface PvpLeaderboardEntryDTO {
  rank: number;
  uid: number;
  name: string;
  lv: number;
  rating: number;
  wins: number;
  losses: number;
  totalCost: number;
  lineupCount: number;
}

export interface PvpStatePayload {
  profile: PvpProfileDTO;
  leaderboard: PvpLeaderboardEntryDTO[];
  history: PvpBattleLogDTO[];
}

export interface PvpReportResultPayload {
  log: PvpBattleLogDTO;
  profile: PvpProfileDTO;
}

export interface TowerLeaderboardEntryDTO {
  rank: number;
  uid: number;
  name: string;
  lv: number;
  bestFloor: number;
  totalWins: number;
  bossesDefeated: number;
}

export interface TowerLeaderboardPayload {
  entries: TowerLeaderboardEntryDTO[];
  myRank: TowerLeaderboardEntryDTO | null;
}
