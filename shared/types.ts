export type RarityKey = 'N' | 'R' | 'SR' | 'SSR' | 'UR';

export type RarityTier = 0 | 1 | 2 | 3 | 4;

export interface RarityInfo {
  key: RarityKey;
  threshold: number;
  label: string;
  rank: string;
  short: string;
}

export interface RankSourceDef {
  name: string;
  multiplier: bigint;
  offset: bigint;
  _g?: number;
}

export interface AbilitySeedDef {
  seed: number;
  name: string;
  description: string;
  examples?: string;
  since?: number;
  until?: number;
  minAge?: number;
}

export interface AbilityDef extends AbilitySeedDef, RankSourceDef {}

export interface TalentTag {
  i: number;
  rank: number;
  tier: number;
  fromAge?: number;
  early?: boolean;
}

export interface PersonAttribute {
  name: string;
  rank: number;
  scoreRank?: number;
  score: number;
  tier: number;
  basis?: string | null;
  source?: string | null;
}

export type PersonAttributeList = PersonAttribute[] & {
  targetX?: number;
};

export type HistoricalRawTalent = [number, number, number];

export type HistoricalRow = [
  number, // id
  string, // name
  number, // categoryIndex
  string, // title
  number, // birthMonth
  number, // birthDetail
  number, // birthDay
  number | null, // deathMonth
  number, // deathDetail
  string, // place
  string, // region
  string, // country
  number, // female (0 | 1)
  number, // unused flag
  string, // qid
  HistoricalRawTalent[], // talents
  string, // originalName
  number | null, // looksEstimate
  number | null, // happyEstimate
];

export type HistoricalProfileTuple = [
  [number, number, number, number | null, number, number], // base attributes
  [number, number, number][], // age changes: [fromAge, axis, score]
  [string, number, number][], // talents: [name, rank, fromAge]
  [number, string, string][], // wishes: [fromAge, zh, en]
  string, // basis
  string, // source
];

export interface HistoricalMeta {
  category: string;
  categoryIndex: number;
  title: string;
  originalName: string;
  qid: string;
  country: string;
  birthDetail: number;
  birthDay: number;
  deathDetail: number;
  looksEstimate: number | null;
  happyEstimate: number | null;
  occupation: string | undefined;
  tags: TalentTag[];
  attributeTags: TalentTag[] | null;
}

export interface Identity {
  id: number;
  name: string;
  birth: number;
  month: number;
  birthMonth: number;
  maxAge: number;
  life: number | null;
  region: string;
  place: string;
  female: boolean;
  profile: string;
  birthPeriod?: number;
  historical?: HistoricalMeta;
}

export interface PersonSnapshot extends Identity {
  nation: string;
  era: string | null;
  year: number;
  age: number;
  remaining: number | null;
  role: string;
  wish: string | undefined;
  wishKind: string | undefined;
  wishId: number;
  attributes: PersonAttributeList;
  tags: TalentTag[];
  x: number;
  score: number;
  tier: number;
  art: string;
}

export interface WishItem {
  text: string;
  kind: string;
  goal?: string;
  id: number;
  common?: boolean;
}

export interface PlacementStats {
  above: number;
  below: number;
  tied: number;
  total: number;
}

export interface DramaWindow {
  minimum: number;
  maximum: number;
  low: number;
  high: number;
}

export interface DramaState {
  left: number[];
  targets: number[];
  queue: string[];
}

export type ShelfCategory = 'normal' | 'blue' | 'purple' | 'gold';

export interface PackFilter {
  profiles?: string[] | null;
  places?: string[] | null;
  countries?: string[] | null;
  from?: number | null;
  to?: number | null;
  age?: [number, number];
  female?: boolean;
  test?: (person: PersonSnapshot) => boolean;
}

export interface FamousPackOdds {
  regularTiers: number[];
  urChance: number;
}

export interface PackKind {
  name: string;
  groups: number[] | null;
  weights?: number[];
  lon?: number | null;
  sky?: string;
  filter?: PackFilter;
  shelf?: ShelfCategory;
  region?: string | null;
  famous?: FamousPackOdds;
  ad?: string;
}

export interface PityCounter {
  off: boolean;
  boost: number;
}

export interface LevelState {
  lv: number;
  charge: number;
  tints: number[];
}

export interface MarketState {
  slot: string;
  offers: string[];
  claimed: number[];
  goldClaimLevel: number;
  baseAt: number;
}

export interface GiftDayState {
  day: string;
  count: number;
}

export interface PendingCardRef {
  key: string;
  wishId: number;
  queue: string[];
  tier: number;
  name?: string;
}

export interface PendingPackState {
  cards: string[];
  wishId: number;
  queue: string[];
  pack: string;
  name?: string;
  rest?: PendingCardRef[];
}

export interface TrophySaveState {
  seen: Record<string, number>;
  n: Record<string, number>;
  legacy?: Record<string, number>;
  kinds: string[];
  day: string;
}

export interface PvpSlotCard {
  key: string;
  slot: number; // 0-1 前排, 2-4 后排
  wishId?: number;
  nameOverride?: string;
}

export interface PvpRecord {
  id: string;
  at: number;
  seed: number;
  opponentUid: number; // 0 表示系统旅人/AI
  opponentName: string;
  opponentRating: number;
  myLineup: PvpSlotCard[];
  opponentLineup: PvpSlotCard[];
  result: 'win' | 'loss' | 'draw';
  ratingDelta: number;
  ratingAfter: number;
  rounds: number;
  direction?: 'attack' | 'defense';
  isFriendMatch?: boolean;
  tacticId?: string;
  weekRuleId?: string;
}

export interface PvpSaveState {
  rating: number;
  wins: number;
  losses: number;
  streak: number;
  bestRating: number;
  attackLineup: PvpSlotCard[];
  defenseLineup: PvpSlotCard[];
  history: PvpRecord[];
}

export type ForgeItemId = 'lucky' | 'steady' | 'protect' | 'spark' | 'inherit';

export interface ForgeSaveState {
  materials: number;
  items: Record<ForgeItemId, number>;
  levels: Record<string, number>;
  streaks: Record<string, number>;
  frenzyLeft: Record<string, number>;
}

export interface SaveData {
  keys: string[];
  codex: string[];
  favorites: string[];
  wishHistory: number[];
  cardWishes: Record<string, number>;
  pending: PendingPackState | null;
  draws: number;
  sound: boolean;
  guideSeen: boolean;
  drama: DramaState;
  packs: Record<string, number>;
  currentPack: string;
  market: MarketState | null;
  gifted: string[];
  pastLives: Record<string, string>;
  nameOverrides: Record<string, string>;
  freeUsed: string[];
  giftDay: GiftDayState | null;
  trophy: TrophySaveState | null;
  level: LevelState;
  parked: Record<string, PendingPackState>;
  baseLimited: boolean;
  chests: number;
  pity: PityCounter;
  pitySR: PityCounter;
  urPity: number;
  pvp: PvpSaveState;
  tower?: TowerSaveState;
  forge?: ForgeSaveState;
}

export type TowerNodeType = 'battle' | 'elite' | 'camp' | 'event' | 'shop' | 'boss';

export type TowerPhase = 'map' | 'reward' | 'camp' | 'event' | 'shop' | 'gameover';

export interface TowerRosterUnit {
  card: PvpSlotCard;
  hpRatio: number;
  fatigue: number;
  isTemp?: boolean;
  promoted?: boolean;
}

export type WeeklyRuleId =
  | 'balanced'
  | 'frugal'
  | 'ancients'
  | 'modern_rush'
  | 'pierce_veil'
  | 'high_stakes';

export interface TowerNode {
  id: string;
  floor: number;
  type: TowerNodeType;
  title: string;
  subtitle: string;
  weekRuleId?: WeeklyRuleId;
  enemyLineup?: PvpSlotCard[];
  enemyScale?: number;
}

export interface TowerRelicDef {
  id: string;
  name: string;
  badge: string;
  desc: string;
  cost: number;
}

export interface TowerRewardChoice {
  id: string;
  kind: 'relic' | 'draft' | 'heal' | 'budget';
  title: string;
  subtitle: string;
  relicId?: string;
  draftCard?: PvpSlotCard;
  amount?: number;
}

export interface TowerShopItem {
  id: string;
  kind: 'relic' | 'heal_all' | 'revive_one' | 'draft' | 'budget';
  title: string;
  subtitle: string;
  cost: number;
  sold?: boolean;
  relicId?: string;
  draftCard?: PvpSlotCard;
  amount?: number;
}

export interface TowerEventChoice {
  id: string;
  label: string;
  desc: string;
}

export interface TowerEventDef {
  id: string;
  title: string;
  body: string;
  choices: TowerEventChoice[];
}

export interface TowerRunState {
  runSeed: number;
  floor: number;
  maxClearedFloor: number;
  coins: number;
  budget: number;
  roster: TowerRosterUnit[];
  activeSlots: string[];
  relicIds: string[];
  pendingPhase: TowerPhase;
  nodeChoices: TowerNode[];
  activeNodeId: string | null;
  rewardChoices?: TowerRewardChoice[];
  activeEventId?: string;
  shopItems?: TowerShopItem[];
  lastReportSummary?: {
    floor: number;
    nodeTitle: string;
    winner: 'A' | 'B' | 'draw';
    rounds: number;
    coinsGained: number;
  };
  log: string[];
}

export interface TowerSaveState {
  bestFloor: number;
  totalRuns: number;
  totalWins: number;
  bossesDefeated: number;
  activeRun: TowerRunState | null;
}

export interface TrophyComputedStats {
  tiers: number[];
  attr: number[];
  famous: number;
  old: number;
  now: number;
  elders: number;
  century: number;
  babies: number;
  gifted: number;
  genius: number;
  peak: number;
  hex: number;
  total: number;
  places: number;
  placeMax: number;
  eraMin: number;
  roles: number;
  talents: number;
}

export interface TrophyTrack {
  id: string;
  retired?: boolean;
  name: string;
  goal: (n: number) => string;
  steps: [number, number][];
  value: (stats: TrophyComputedStats) => number;
}

export interface TrophyState {
  track: TrophyTrack;
  value: number;
  reached: number;
  done: boolean;
  level: number;
  target: number;
  ratio: number;
}

export interface GiftDecodedCard {
  id: number;
  age: number;
  wish: number;
}

export type LangCode =
  | 'en'
  | 'zh'
  | 'zh-Hant'
  | 'ja'
  | 'ko'
  | 'es'
  | 'pt'
  | 'fr'
  | 'de'
  | 'it'
  | 'ru'
  | 'ar'
  | 'hi'
  | 'id'
  | 'tr'
  | 'vi'
  | 'th';

export type PatternTemplate = string | ((...args: string[]) => string);

export interface I18nPack {
  ready: boolean;
  words: Record<string, string>;
  pats: Record<string, PatternTemplate>;
  wishMap?: Record<string, string>;
  post?: (text: string) => string;
}

export type ScreenId =
  | 'home'
  | 'result'
  | 'bag'
  | 'binder'
  | 'market'
  | 'trophy'
  | 'social'
  | 'arena'
  | 'tower'
  | 'forge';
export type ScreenName = ScreenId;
