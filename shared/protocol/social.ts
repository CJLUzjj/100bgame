/**
 * 社交、好友、展柜与全服欧皇播报协议数据结构
 */

export interface PackHighlightDTO {
  key: string;
  wishId?: number;
  tier: number;
  score: number;
  name: string;
  role: string;
  historical: boolean;
}

export interface WorldBroadcastPayload {
  id: string;
  uid: number;
  playerName: string;
  key: string;
  wishId?: number;
  tier: number;
  score: number;
  cardName: string;
  role: string;
  historical: boolean;
  at: number;
}

export interface PlayerSummaryDTO {
  uid: number;
  name: string;
  online: boolean;
  lv: number;
  draws: number;
  totalCards: number;
  favoriteCount: number;
  trophyCount: number;
  updatedAt: number;
}

export type SocialRelation = 'self' | 'friend' | 'incoming' | 'outgoing' | 'none';

export interface FriendRequestDTO {
  fromUid: number;
  toUid: number;
  player: PlayerSummaryDTO;
  createdAt: number;
}

export interface ShowcaseCardDTO {
  key: string;
  wishId?: number;
  nameOverride?: string;
  pastLife?: string;
}

export interface PlayerShowcaseDTO {
  profile: PlayerSummaryDTO;
  favorites: ShowcaseCardDTO[];
  recent: ShowcaseCardDTO[];
}

export interface SocialListPayload {
  me: PlayerSummaryDTO;
  friends: PlayerSummaryDTO[];
  incoming: FriendRequestDTO[];
  outgoing: FriendRequestDTO[];
  recentBroadcasts: WorldBroadcastPayload[];
  recommendations: PlayerSummaryDTO[];
}

export interface SocialSearchPayload {
  player: PlayerSummaryDTO | null;
  relation: SocialRelation;
}

export type SocialEventPayload =
  | { kind: 'request_received'; request: FriendRequestDTO }
  | { kind: 'friend_added'; friend: PlayerSummaryDTO }
  | { kind: 'friend_removed'; friendUid: number }
  | { kind: 'presence'; uid: number; online: boolean };
