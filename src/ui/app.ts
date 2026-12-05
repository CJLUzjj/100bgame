import '../styles/game.css';
import type {
  LangCode,
  MarketState,
  PersonSnapshot,
  PlacementStats,
  ScreenName,
  TalentTag,
  TrophyState,
  TrophyTrack,
} from '../types';
import {
  ABILITIES,
  ATTRIBUTES,
  historicalById,
  identityOf,
  lifespanPlacement,
  lifespanTier,
  loadPerson,
  personKey,
  RARITIES,
  scorePlacement,
  warmHistoricalTiers,
} from '../core/generator';
import { giftSeal } from '../core/giftSeal';
import { detectLang, LANG, LANG_ICON, LANGS, setLang, setLangAsync, tr, trNode } from '../core/i18n';
import { toHant } from '../core/names';
import {
  LEVEL_CELLS,
  LEVEL_CHARGE,
  levelWeights,
  packCards,
  packKind,
} from '../core/packs';
import { calendar, clamp, number, randomFor, TOTAL } from '../core/rng';
import {
  advancePackPity,
  applyLevel,
  BASE_GIFT,
  BASE_GIFT_N,
  baseLeft,
  collectCard,
  commitSave,
  dayKey,
  drawFromPack,
  drawPackRest,
  goldNeed,
  goldTaken,
  isNamesakeCard,
  isPastPack,
  loadCollectedPerson,
  MARKET_FREE,
  marketState,
  NAME_PACKS,
  namePackKind,
  namesake,
  packPityProgress,
  pastLife,
  pityAfterPack,
  playMode,
  save,
  serializeSave,
  setOnlineMutationHandler,
  setOnlineSyncHandler,
  SHELF_INTERVAL,
  SHELF_TIER,
  shelfKinds,
  shelfOf,
  shelfSlot,
  storageIssue,
  switchToOfflineSave,
  switchToOnlineSave,
} from '../core/save';
import {
  cupIcon,
  levelShown,
  stepGoal,
  stepGrade,
  syncTrophyFromSave,
  tn,
  TROPHY_TRACKS,
  trophyDay,
  trophyFirstRun,
  trophyOnPack,
  trophyStates,
} from '../core/trophies';
import { applyWish, availableWish, RECENT_WISH_LIMIT } from '../core/wishes';
import { byId, mixHex, mobileRender, motion, paperTexture, TAU } from '../render/art';
import {
  audio,
  bindAudioGlobalEvents,
  sfx,
  suspendAudioContext,
  tearDrive,
  tearStart,
  tearStop,
} from '../render/audio';
import {
  batchCardFx,
  burstFx,
  ceremony,
  clearTransientFx,
  DOT_COLORS,
  easeInOut,
  emit,
  endCeremony,
  floatDots,
  fxHooks,
  fxRuntime,
  fxState,
  mote,
  removeChestFlightFx,
  ring,
  ripples,
  setupTwinkles,
  sizeFx,
  startFx,
  TIER_COLORS,
  withChestEffectOwner,
} from '../render/fx';
import { giftPicture, readGiftPicture } from '../render/giftPicture';
import {
  bigPose,
  bindMiniPackGlobalEvents,
  clearMouthFx,
  clearWarmPackLabels,
  initPack3d,
  kickMini,
  miniCache,
  miniPack,
  miniPose,
  mountMiniPack,
  pack3d,
  packRuntime,
  paintPackTextures,
  runPackSwap,
  showPackFallback,
  swap3d,
  swapLayer,
  swapShadow,
  unmountMiniPack,
  uploadPackTexture,
  wakePack,
  warmPackLabels,
  type PackPose,
  type Swap3dLayer,
  type SwapBox,
} from '../render/pack3d';
import {
  drawCardBack,
  packLabelPair,
  packLabels,
  packSpin,
  packThumb,
  packThumbs,
} from '../render/packArt';
import type {
  AnnouncementDTO,
  GiftEventPayload,
  GiftTransferDTO,
  LevelDTO,
  ServerPayloadMap,
  TrophySnapshotDTO,
  TrophyUnlockItemDTO,
} from '../../server/protocol.ts';
import { GameClientError } from '../net/gameClient';
import { portrait, releasePortrait } from '../render/portrait';
import type {
  AuthorityTransport,
  BootProgressEvent,
  GameRuntimeBridge,
  GiftTransport,
} from './gameBridge';
import { icon, mountStaticIcons } from './icons';
import { createPvpController } from './pvp';
import { createTowerController } from './tower';
import { badge, exceededPercent, radarMarkup } from './radar';
import { createSocialController } from './social';

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));

export async function bootApp(
  onProgress?: (ev: BootProgressEvent) => void,
): Promise<GameRuntimeBridge> {
  const report = (percent: number, stage: BootProgressEvent['stage']) => {
    onProgress?.({ percent, stage });
  };

  report(50, 'lang');
  await setLangAsync(detectLang(), false);

  report(66, 'world');
  await nextFrame();

  mountStaticIcons();
  bindAudioGlobalEvents();
  bindMiniPackGlobalEvents();

  function formatAge(months: number): string {
    if (months < 12) return `<strong>${months}</strong>个月`;
    const years = Math.floor(months / 12);
    const rest = months % 12;
    return `<strong>${years}</strong>岁${rest ? rest + '个月' : ''}`;
  }

  function formatRemaining(months: number): string {
    if (months < 12) return `<strong>${months}</strong>个月`;
    return `<strong>${Math.floor(months / 12)}</strong>年${months % 12 ? (months % 12) + '个月' : ''}`;
  }

  const safe = (value: unknown): string =>
    String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');

  function birthLabel(p: PersonSnapshot): string {
    const hist = p.historical;
    if (!hist) return calendar(p.birth);
    return (
      calendar(p.birth) +
      (hist.birthDetail ? hist.birthDetail + '月' + (hist.birthDay ? hist.birthDay + '日' : '') : '')
    );
  }

  function cardGrade({ tier, score }: { tier: number; score: number }, key = ''): string {
    const grade = RARITIES[tier]!.key;
    return `<button type="button" class="rarity card-grade ${grade}" data-score-rank="${key}" aria-label="${grade} ${score}，查看卡片排名">${grade}<strong>${score}</strong></button>`;
  }

  const serial = (p: PersonSnapshot): string =>
    `<span class="serial">NO. ${String(p.id).padStart(11, '0')}</span>`;

  const views: Record<ScreenName, HTMLElement> = {
    home: byId('homeView'),
    result: byId('resultView'),
    bag: byId('binderView'),
    binder: byId('binderView'),
    market: byId('marketView'),
    trophy: byId('trophyView'),
    social: byId('socialView'),
    arena: byId('arenaView'),
    tower: byId('towerView'),
  };
  const stage = byId('stage');
  const pouch = byId<HTMLButtonElement>('pouch');
  const card = byId('personCard');
  const cardStage = byId('cardStage');
  const dialog = byId<HTMLDialogElement>('dialog');
  const packWrap = byId('packWrap');
  const ctaRow = document.querySelector<HTMLElement>('.cta-row')!;

  let authorityTransport: AuthorityTransport | null = null;
  const isAuthorityOnline = (): boolean =>
    playMode === 'online' && Boolean(authorityTransport?.isOnline());

  const packRpcLoadingEl = document.createElement('div');
  packRpcLoadingEl.className = 'pack-rpc-loading';
  packRpcLoadingEl.hidden = true;
  packRpcLoadingEl.innerHTML = '<span class="rpc-spin" aria-hidden="true"></span><span class="rpc-loading-text">正在开启卡包…</span>';
  document.body.appendChild(packRpcLoadingEl);

  function setPackRpcLoading(show: boolean, text = '正在开启卡包…'): void {
    const labelEl = packRpcLoadingEl.querySelector<HTMLElement>('.rpc-loading-text');
    if (labelEl && labelEl.textContent !== text) labelEl.textContent = text;
    packRpcLoadingEl.hidden = !show;
  }

  const rpcToastEl = document.createElement('div');
  rpcToastEl.className = 'rpc-toast';
  rpcToastEl.hidden = true;
  document.body.appendChild(rpcToastEl);
  let rpcToastTimer: ReturnType<typeof setTimeout> | 0 = 0;

  function showRpcNotice(msg: string): void {
    rpcToastEl.textContent = msg;
    rpcToastEl.hidden = false;
    if (rpcToastTimer) clearTimeout(rpcToastTimer);
    rpcToastTimer = setTimeout(() => {
      rpcToastEl.hidden = true;
      rpcToastTimer = 0;
    }, 2600);
  }

  let inFlightOpenRpc: {
    packKey: string;
    count: number;
    promise: Promise<ServerPayloadMap['pack.open.ok']>;
  } | null = null;

  type ResultSource =
    | 'home'
    | 'bag'
    | 'binder'
    | 'gift'
    | 'social'
    | 'broadcast'
    | 'arena'
    | 'tower'
    | 'batch-ceremony'
    | 'batch-detail';

  let screen: ScreenName = 'home';
  let viewed: PersonSnapshot | null = null;
  let resultSource: ResultSource = 'home';
  let broadcastReturnScreen: ScreenName = 'home';
  let opening = false;
  type BinderSortKey = 'score' | 'life' | `attr:${number}`;
  interface BinderCardStats {
    tier: number;
    score: number;
    x: number;
    life: number;
    attrScores: number[];
    attrRanks: number[];
    tagRanks: Map<number, { rank: number; tier: number }>;
  }

  type CollectionMode = 'bag' | 'binder';
  interface CollectionFilterState {
    filter: boolean;
    tier: number | null;
    sort: BinderSortKey | null;
    talents: number[];
    talentSort: number | null;
    query: string;
    page: number;
  }
  const freshCollectionFilter = (): CollectionFilterState => ({
    filter: false,
    tier: null,
    sort: null,
    talents: [],
    talentSort: null,
    query: '',
    page: 0,
  });
  let collectionMode: CollectionMode = 'bag';
  const collectionStates: Record<CollectionMode, CollectionFilterState> = {
    bag: freshCollectionFilter(),
    binder: freshCollectionFilter(),
  };
  const colState = (): CollectionFilterState => collectionStates[collectionMode];
  let returnFocus: Element | null = null;
  const BINDER_PAGE = 20;

  const tierFilter = byId('tierFilter');
  const statFilter = byId('statFilter');
  const talentSearch = byId('talentSearch');
  const talentSearchInput = byId<HTMLInputElement>('talentSearchInput');
  const talentSuggest = byId('talentSuggest');
  const talentChips = byId('talentChips');
  let talentSuggestItems: number[] = [];
  let talentSuggestIndex = 0;
  const statsOfKey = new Map<string, BinderCardStats>();
  tierFilter.innerHTML = RARITIES.map(
    (rarity, tier) =>
      `<button type="button" class="rarity ${rarity.key}" data-tier="${tier}" aria-pressed="false">${rarity.key}</button>`,
  ).join('');

  const BINDER_SORT_OPTIONS: { key: BinderSortKey; label: string }[] = [
    { key: 'score', label: '总分' },
    ...ATTRIBUTES.map((attr, idx) => ({ key: `attr:${idx}` as BinderSortKey, label: attr.name })),
    { key: 'life', label: '寿命' },
  ];
  statFilter.innerHTML = BINDER_SORT_OPTIONS.map(
    (opt) =>
      `<button type="button" class="stat-chip" data-sort="${opt.key}" aria-pressed="false">${opt.label}</button>`,
  ).join('');

  function keyStats(key: string): BinderCardStats {
    let cached = statsOfKey.get(key);
    if (!cached) {
      const p = loadCollectedPerson(key);
      const tagRanks = new Map<number, { rank: number; tier: number }>();
      for (const tag of p.tags) {
        const prev = tagRanks.get(tag.i);
        if (!prev || tag.rank < prev.rank) {
          tagRanks.set(tag.i, { rank: tag.rank, tier: tag.tier });
        }
      }
      cached = {
        tier: p.tier,
        score: p.score,
        x: p.x,
        life: p.life ?? -1,
        attrScores: p.attributes.map((a) => a.score),
        attrRanks: p.attributes.map((a) => a.rank),
        tagRanks,
      };
      statsOfKey.set(key, cached);
    }
    return cached;
  }

  function keyTier(key: string): number {
    return keyStats(key).tier;
  }

  function binderScopedKeys(): string[] {
    const st = colState();
    let keys: string[];
    if (collectionMode === 'binder') {
      keys = save.codex;
    } else {
      const favored = st.filter ? new Set(save.favorites) : null;
      keys = favored ? save.keys.filter((key) => favored.has(key)) : save.keys;
    }
    if (st.tier !== null) keys = keys.filter((key) => keyTier(key) === st.tier);
    if (st.talents.length) {
      keys = keys.filter((key) => {
        const tags = keyStats(key).tagRanks;
        return st.talents.every((idx) => tags.has(idx));
      });
    }
    return keys;
  }

  function fuzzyTalentScore(name: string, query: string): number {
    const target = name.toLowerCase();
    if (target === query) return 4;
    if (target.startsWith(query)) return 3;
    if (target.includes(query)) return 2;
    let qi = 0;
    for (let i = 0; i < target.length && qi < query.length; i++) {
      if (target[i] === query[qi]) qi++;
    }
    return qi === query.length ? 1 : 0;
  }

  function closeTalentSuggest(): void {
    talentSuggest.hidden = true;
    talentSuggest.replaceChildren();
    talentSuggestItems = [];
    talentSuggestIndex = 0;
    talentSearchInput.setAttribute('aria-expanded', 'false');
  }

  function updateTalentSuggestHighlight(): void {
    talentSuggest.querySelectorAll<HTMLButtonElement>('.talent-suggest-item').forEach((btn, i) => {
      btn.classList.toggle('active', i === talentSuggestIndex);
    });
  }

  function renderTalentSuggestions(): void {
    const raw = talentSearchInput.value.trim().toLowerCase();
    if (!raw) {
      closeTalentSuggest();
      return;
    }
    const scopeKeys = binderScopedKeys();
    const counts = new Map<number, number>();
    for (const key of scopeKeys) {
      for (const idx of keyStats(key).tagRanks.keys()) {
        counts.set(idx, (counts.get(idx) ?? 0) + 1);
      }
    }
    const selected = new Set(colState().talents);
    const matches: { idx: number; score: number; count: number }[] = [];
    for (let i = 0; i < ABILITIES.length; i++) {
      if (selected.has(i)) continue;
      const ability = ABILITIES[i]!;
      const score = Math.max(
        fuzzyTalentScore(ability.name, raw),
        fuzzyTalentScore(tr(ability.name), raw),
      );
      if (score > 0) {
        matches.push({ idx: i, score, count: counts.get(i) ?? 0 });
      }
    }
    matches.sort(
      (a, b) =>
        Number(b.count > 0) - Number(a.count > 0) ||
        b.score - a.score ||
        b.count - a.count ||
        a.idx - b.idx,
    );
    const top = matches.slice(0, 20);
    talentSuggestItems = top.map((m) => m.idx);
    talentSuggestIndex = 0;
    if (!top.length) {
      talentSuggest.innerHTML = '<div class="talent-suggest-empty">无匹配天赋</div>';
    } else {
      talentSuggest.innerHTML = top
        .map(
          (m, i) =>
            `<button type="button" class="talent-suggest-item${i === 0 ? ' active' : ''}" role="option" data-talent-pick="${m.idx}"><span>${safe(ABILITIES[m.idx]!.name)}</span><span class="talent-suggest-count">${m.count}</span></button>`,
        )
        .join('');
    }
    talentSuggest.hidden = false;
    talentSearchInput.setAttribute('aria-expanded', 'true');
  }

  function selectBinderTalent(idx: number): void {
    if (!ABILITIES[idx]) return;
    const st = colState();
    if (!st.talents.includes(idx)) st.talents.push(idx);
    st.talentSort = idx;
    st.sort = null;
    st.page = 0;
    st.query = '';
    talentSearchInput.value = '';
    closeTalentSuggest();
    sfx('tick');
    renderBinder();
  }

  function removeBinderTalent(idx: number): void {
    const st = colState();
    st.talents = st.talents.filter((t) => t !== idx);
    if (st.talentSort === idx) {
      st.talentSort = st.talents.length ? st.talents[st.talents.length - 1]! : null;
    }
    st.page = 0;
    sfx('tick');
    renderBinder();
  }

  function renderTalentChips(): void {
    const st = colState();
    talentChips.hidden = st.talents.length === 0;
    if (!st.talents.length) {
      talentChips.replaceChildren();
      return;
    }
    talentChips.innerHTML = st.talents
      .map((idx) => {
        const name = safe(ABILITIES[idx]!.name);
        const sorting = st.talentSort === idx && st.sort === null;
        return `<span class="talent-chip${sorting ? ' sorting' : ''}"><button type="button" class="talent-chip-label" data-talent-sort="${idx}" aria-pressed="${sorting}">${name}</button><button type="button" class="talent-chip-remove" data-talent-remove="${idx}" aria-label="移除天赋 ${name}">×</button></span>`;
      })
      .join('');
  }

  function compareBinderKeys(a: string, b: string, sort: BinderSortKey): number {
    const sa = keyStats(a);
    const sb = keyStats(b);
    if (sort === 'score') {
      return sb.score - sa.score || sb.x - sa.x;
    }
    if (sort === 'life') {
      return sb.life - sa.life;
    }
    const idx = Number(sort.slice(5));
    const scoreDiff = (sb.attrScores[idx] ?? 0) - (sa.attrScores[idx] ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return (sa.attrRanks[idx] ?? Infinity) - (sb.attrRanks[idx] ?? Infinity);
  }

  function compareBinderByTalent(a: string, b: string, talentIdx: number): number {
    const ra = keyStats(a).tagRanks.get(talentIdx)?.rank ?? Infinity;
    const rb = keyStats(b).tagRanks.get(talentIdx)?.rank ?? Infinity;
    return ra - rb;
  }

  function formatBinderSortValue(p: PersonSnapshot, sort: BinderSortKey): string {
    if (sort === 'score') return `总分 ${p.score}`;
    if (sort === 'life') {
      if (p.life === null) return '寿命 未详';
      const ageText = p.life >= 12 ? `${Math.floor(p.life / 12)}岁` : `${p.life}个月`;
      return `寿命 ${ageText}`;
    }
    const idx = Number(sort.slice(5));
    const attr = p.attributes[idx];
    return attr ? `${attr.name} ${attr.score}` : '';
  }

  function formatBinderTalentValue(p: PersonSnapshot, talentIdx: number): string {
    const ability = ABILITIES[talentIdx];
    const tag = p.tags.find((t) => t.i === talentIdx);
    if (!ability || !tag) return '';
    const grade = RARITIES[tag.tier]?.key ?? '';
    return `${grade ? `${grade} ` : ''}${ability.name} #${number(tag.rank)}`;
  }

  const savedPending = (): PersonSnapshot | null =>
    save.pending ? applyWish(loadPerson(save.pending.cards[0]!), save.pending.wishId) : null;

  let pending: PersonSnapshot | null = savedPending();
  let revealQueue: PersonSnapshot[] = [];
  let revealTotal = 1;
  let openAllPending = false;
  interface BatchRevealState {
    cards: PersonSnapshot[];
    nextIndex: number;
    phase: 'expanding' | 'ceremony' | 'done';
    timer: ReturnType<typeof setTimeout> | 0;
    skipRaf: number;
  }
  let batchState: BatchRevealState | null = null;
  let openedBatch: PersonSnapshot[] = [];
  let batchScrollTop = 0;
  const openAllButton = byId<HTMLButtonElement>('openAllButton');
  const revealAllButton = byId<HTMLButtonElement>('revealAllButton');
  const batchStage = byId('batchStage');
  const batchStatus = byId('batchStatus');
  const batchSummary = byId('batchSummary');
  const batchGrid = byId('batchGrid');
  const batchSkipButton = byId<HTMLButtonElement>('batchSkipButton');
  const batchDoneButton = byId<HTMLButtonElement>('batchDoneButton');
  const isBasePack = (key: string = save.currentPack): boolean =>
    String(key).split(':')[0] === 'base';
  let progress = 0;
  let tearFrame = 0;
  const dragThreshold = 6;

  interface GripState {
    id: number;
    x: number;
    y: number;
    start: number;
    control: HTMLElement;
    active: boolean;
    travel: number;
  }

  let grip: GripState | null = null;
  let clickBlocked = false;
  let swapping = false;
  let chestBusy = false;

  const mainViewport = document.querySelector<HTMLElement>('#frame>main')!;
  const sharedDock = byId('sharedDock');
  const dockDrawer = byId('dockDrawer');
  const dockMoreButton = byId<HTMLButtonElement>('dockMoreButton');
  const dockMoreDot = byId('dockMoreDot');
  const socialBadge = byId('socialBadge');
  const tabIds: Record<'home' | 'bag' | 'binder' | 'trophy' | 'market' | 'social' | 'arena' | 'tower', string> = {
    home: 'homeButton',
    bag: 'bagButton',
    binder: 'binderButton',
    trophy: 'trophyButton',
    market: 'marketButton',
    social: 'socialButton',
    arena: 'arenaButton',
    tower: 'towerButton',
  };
  const drawerTabs = new Set<ScreenName>(['binder', 'trophy', 'social', 'arena', 'tower']);
  const tabScroll: Record<string, number> = {
    home: 0,
    bag: 0,
    binder: 0,
    trophy: 0,
    market: 0,
    social: 0,
    arena: 0,
    tower: 0,
  };
  let dockOpen = false;

  function setDockOpen(open: boolean): void {
    if (dockOpen === open) return;
    dockOpen = open;
    dockDrawer.classList.toggle('open', open);
    dockDrawer.setAttribute('aria-hidden', String(!open));
    dockMoreButton.classList.toggle('open', open);
    dockMoreButton.setAttribute('aria-expanded', String(open));
    for (const btn of dockDrawer.querySelectorAll<HTMLButtonElement>('button')) {
      btn.tabIndex = open ? 0 : -1;
    }
  }

  dockMoreButton.addEventListener('click', () => {
    if (opening || chestBusy) return;
    sfx('tick');
    setDockOpen(!dockOpen);
  });

  document.addEventListener('pointerdown', (event) => {
    if (dockOpen && !sharedDock.contains(event.target as Node)) {
      setDockOpen(false);
    }
  });

  const tray = byId('tray');
  const trayWrap = byId('trayWrap');
  let chestIncoming: Record<string, number> = {};

  function updateSharedDock(target: ScreenName): void {
    const isTab = Object.prototype.hasOwnProperty.call(tabIds, target);
    document.documentElement.classList.toggle('tab-layout', isTab);
    sharedDock.hidden = !isTab;
    if (!isTab) setDockOpen(false);
    for (const [key, id] of Object.entries(tabIds)) {
      const button = byId(id);
      const active = key === target;
      button.classList.toggle('selected', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    dockMoreButton.classList.toggle('has-active', drawerTabs.has(target));
  }

  function show(target: ScreenName): void {
    setDockOpen(false);
    const previous = screen;
    if (target !== previous && Object.prototype.hasOwnProperty.call(tabIds, previous)) {
      tabScroll[previous] = mainViewport.scrollTop;
    }
    if (target !== screen) {
      clearTransientFx();
      if (screen === 'home') {
        clearTrophyText();
        swap3d.finish?.();
        clearMouthFx();
        cancelChestFlights();
      }
      if (screen === 'result') {
        endCeremony();
        clearBatchReveal();
      }
    }
    if (screen === 'home' && target !== 'home') {
      views.home.classList.add('home-entered');
      for (const slot of Array.from(tray.children)) slot.classList.remove('tray-new', 'landed');
      clearWarmPackLabels();
    }
    if (target === 'home' && screen !== 'home') {
      pack3d.spin = 1;
      pack3d.flyStart = 0;
    }
    screen = target;
    document.body.dataset.screen = target;
    const activeView = views[target];
    for (const key of Object.keys(views) as ScreenName[]) {
      views[key].hidden = views[key] !== activeView;
    }
    updateSharedDock(target);
    if (target !== previous) {
      window.scrollTo(0, 0);
      mainViewport.scrollTop = tabScroll[target] ?? 0;
    }
    if (target === 'home') wakePack();
    kickMini();
  }

  function updateSound(): void {
    const button = byId('soundButton');
    const label = save.sound ? '关闭音效' : '开启音效';
    button.innerHTML = icon(save.sound ? 'sound' : 'mute');
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  let freshTimer: ReturnType<typeof setTimeout> | 0 = 0;
  function counters(): void {
    const count = `已开启 <strong>${number(save.draws)}</strong> 包`;
    const suffix = storageIssue ? ' · 当前浏览器未能保存进度' : '';
    byId('homeCount').innerHTML = count + suffix;
    const fresh = !save.draws && !save.keys.length;
    const body = document.body.classList;
    if (fresh) body.add('fresh');
    else if (body.contains('fresh') && !freshTimer) {
      freshTimer = setTimeout(() => body.remove('fresh'), 2000);
    }
  }

  function updateFavoriteButton(button: HTMLElement, active: boolean): void {
    const label = active ? '取消收藏' : '收藏档案';
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  function favoriteState(): void {
    const button = byId('favoriteButton');
    updateFavoriteButton(button, !!viewed && save.favorites.includes(personKey(viewed)));
  }

  function toggleFavorite(key: string, button?: HTMLElement | null): boolean {
    const index = save.favorites.indexOf(key);
    const active = index === -1;
    if (active) {
      save.favorites.push(key);
      sfx('fav');
      if (button) {
        button.classList.remove('pop');
        void button.offsetWidth;
        button.classList.add('pop');
        const r = button.getBoundingClientRect();
        emit(r.x + r.width / 2, r.y + r.height / 2, 12, {
          colors: ['#ff8fb4', '#ffd0e0', '#ffffff'],
          spread: TAU,
          speed: [40, 170],
          life: [0.35, 0.75],
          size: [0.8, 1.8],
          gravity: 120,
          drag: 2.4,
        });
      }
    } else {
      save.favorites.splice(index, 1);
      sfx('unfav');
    }
    commitSave({ type: 'card.favorite', payload: { key, favorite: active } });
    counters();
    return active;
  }

  const cloneLevel = () => ({
    lv: save.level.lv,
    charge: save.level.charge,
    tints: (save.level.tints ?? []).slice(),
  });

  const clonePending = (p: NonNullable<typeof save.pending>) => ({
    cards: p.cards.slice(),
    wishId: p.wishId,
    queue: p.queue.slice(),
    pack: p.pack,
    ...(p.name !== undefined ? { name: p.name } : {}),
    ...(p.rest
      ? {
          rest: p.rest.map((c) => ({
            key: c.key,
            wishId: c.wishId,
            queue: c.queue.slice(),
            tier: c.tier,
            ...(c.name !== undefined ? { name: c.name } : {}),
          })),
        }
      : {}),
  });

  function fitCardText(): void {
    const content = card.querySelector<HTMLElement>('.record-content');
    if (!content?.clientHeight) return;
    const last = content.lastElementChild as HTMLElement | null;
    if (!last) return;
    const limit = content.clientHeight - parseFloat(getComputedStyle(content).paddingBottom);
    const fits = () => last.offsetTop + last.offsetHeight <= limit + 1;
    card.style.removeProperty('--card-font-scale');
    if (fits()) return;

    let low = 0;
    let high = 25;
    while (high - low > 1) {
      const step = Math.floor((low + high) / 2);
      card.style.setProperty('--card-font-scale', String(step / 25));
      if (fits()) low = step;
      else high = step;
    }
    card.style.setProperty('--card-font-scale', String(Math.max(1, low) / 25));
  }

  const tagMarkup = (tag: TalentTag): string => {
    const rarity = RARITIES[tag.tier]!.key;
    return `<button class="ability-tag ${rarity}" data-ability="${tag.i}"><b>${rarity}</b><span>${ABILITIES[tag.i]!.name}</span></button>`;
  };

  const tagsPerRow = (): number => (['zh', 'zh-Hant', 'ja', 'ko'].includes(LANG) ? 3 : 2);

  function allTags(): void {
    if (!viewed) return;
    openDialog(
      '天赋',
      `<div class="tag-row all-tags${tagsPerRow() === 2 ? ' two' : ''}">${viewed.tags.map(tagMarkup).join('')}</div>`,
    );
  }

  const UR_MOTES = Array.from({ length: 16 }, (_, i) => {
    const r = randomFor(77 + i, 0x51);
    return `<i class="${r() < 0.35 ? 'star' : ''}" style="--x:${(4 + r() * 92).toFixed(1)}%;--d:${(5 + r() * 5).toFixed(2)}s;--t:${(-r() * 10).toFixed(2)}s;--s:${(0.6 + r() * 0.9).toFixed(2)};--h:${Math.floor(r() * 360)}deg;--w:${((r() - 0.5) * 24).toFixed(1)}px"></i>`;
  }).join('');

  function nameOf(p: PersonSnapshot): string {
    if (
      (LANG === 'zh' || LANG === 'zh-Hant') &&
      p.profile === 'japan' &&
      !p.historical &&
      p.name !== save.nameOverrides?.[personKey(p)]
    ) {
      const [given, family] = p.name.split('·');
      if (family) return family + given!;
    }
    if (LANG === 'ja' && p.historical && /^(CN|JP|KR|KP|TW|HK|MO)$/.test(p.historical.country)) {
      return toHant(p.name);
    }
    return !LANG.startsWith('zh') && p.historical
      ? (historicalById.get(p.id)?.[16] ?? p.name)
      : p.name;
  }

  let lastPastOwnerOverride: string | undefined;

  function renderPerson(
    p: PersonSnapshot,
    source: ResultSource,
    animate = false,
    pastOwnerOverride?: string,
  ): void {
    viewed = p;
    resultSource = source;
    const readOnly = source === 'social' || source === 'broadcast' || source === 'arena' || source === 'tower';
    lastPastOwnerOverride = readOnly ? pastOwnerOverride : undefined;
    {
      const owner = readOnly ? pastOwnerOverride : save.pastLives?.[personKey(p)];
      const line = byId('pastLine');
      line.hidden = !owner;
      line.textContent = owner ? owner + '的前世是：' : '';
    }
    endCeremony();
    const reveal = animate && !motion.matches;
    const shown = tagsPerRow();
    const tags =
      p.tags.slice(0, shown).map(tagMarkup).join('') +
      (p.tags.length > shown ? `<button class="ability-more" data-more-tags>查看更多<b>${p.tags.length}</b></button>` : '');
    const lifeKnown = p.life !== null;
    const lifeTier = lifespanTier(p.life);
    const lifeRarity = RARITIES[lifeTier]!.key;
    const origin = safe(p.nation || p.place) + (p.era ? ' · ' + p.era : '');
    const role = p.role ? ' · ' + safe(p.role) : '';
    const grade = RARITIES[p.tier]!.key;
    cardStage.className = 'card-stage ' + grade + (reveal ? '' : ' lit');
    card.className = `card rarity-frame ${grade}${reveal ? ' hold' : ''}`;
    renderCardStack(source === 'home' && revealTotal > 1 ? revealTotal : 0, reveal);
    card.innerHTML = `<div class="card-body">${[1, 2, 3].map((z) => `<i class="edge" style="--z:-${z}px"></i>`).join('')}${reveal && p.tier ? '<div class="card-back" aria-hidden="true"></div>' : ''}<div class="card-inner">${reveal && p.tier === 4 ? '<div class="foil-skin" aria-hidden="true"><i></i></div>' : ''}${p.tier === 3 ? `<div class="twinkles" aria-hidden="true">${'<i></i>'.repeat(11)}</div>` : ''}${p.tier === 4 ? `<div class="ur-motes" aria-hidden="true">${UR_MOTES}</div>` : ''}<div class="portrait"><canvas width="672" height="352" aria-hidden="true"></canvas><div class="portrait-meta">${serial(p)}</div></div>
    <div class="record"><div class="record-content"><div class="name-row"><span class="rarity name-grade ${grade}">${grade}</span><h2 id="personName" tabindex="-1">${safe(nameOf(p))}</h2><span class="card-score" aria-label="${p.score} 分">${p.score}</span></div><p class="origin">${birthLabel(p)}出生 · ${origin}<br>${calendar(p.year)} · ${p.female ? '女' : '男'}${role}</p>
    <dl class="life"><div><dt>抽到时</dt><dd>${formatAge(p.age)}</dd></div><div><dt>还能活</dt><dd>${lifeKnown ? formatRemaining(p.remaining!) : '—'}</dd></div><div class="life-span ${lifeTier ? 'rare-life ' + lifeRarity : ''}"><dt><button type="button" class="life-rank-trigger" data-life-rank aria-label="一生寿命，查看寿命排名">一生寿命${badge(lifeTier)}</button></dt><dd>${lifeKnown ? formatAge(p.life!) : '未详'}</dd></div></dl>
    ${lifeKnown ? `<div class="life-line ${lifeTier ? lifeRarity : ''}" role="progressbar" aria-label="已度过的寿命" aria-valuenow="${Math.round((100 * p.age) / p.life!)}"><i style="width:${((100 * p.age) / p.life!).toFixed(2)}%"></i></div>` : ''}
    ${p.wish ? `<p class="wish"><b>此时的愿望</b>「${safe(p.wish)}」</p>` : ''}
    ${radarMarkup(p.attributes)}
    <div class="tags-heading"><strong>天赋</strong></div>${tags ? `<div class="tag-row${shown === 2 ? ' two' : ''}">${tags}</div>` : `<p class="no-rare">无</p>`}</div></div></div></div>`;

    if (LANG !== 'zh') trNode(card);
    if (reveal && p.tier) prepareCardBackArt();
    const portraitBox = card.querySelector('.portrait')!;
    const baseCanvas = portraitBox.querySelector('canvas')!;
    portrait(baseCanvas, p);
    byId('resultBackLabel').textContent =
      source === 'bag'
        ? '返回背包'
        : source === 'binder'
          ? '返回图鉴'
          : source === 'social'
            ? '返回展柜'
            : source === 'arena'
              ? '返回编队'
              : source === 'tower'
                ? '返回爬塔'
                : source === 'batch-detail'
                  ? '返回结果'
                  : source === 'gift' || source === 'broadcast'
                    ? '返回'
                    : '返回开包';
    updateAgain(source);
    ctaRow.hidden =
      source === 'bag' ||
      source === 'binder' ||
      source === 'gift' ||
      source === 'batch-detail' ||
      readOnly;
    byId('shareRow').hidden = source !== 'bag' || isNamesakeCard(personKey(p));
    const hideFavorite = readOnly || source === 'binder';
    byId('favoriteButton').hidden = hideFavorite;
    if (!hideFavorite) favoriteState();
    counters();
    show('result');
    fitCardText();
    byId('personName').focus({ preventScroll: true });
    setupTwinkles();
    ctaRow.classList.toggle('waiting', reveal);
    revealAllButton.classList.toggle('waiting', reveal && p.tier >= 3);
    if (reveal) ceremony(p);
    else if (source === 'home' && !revealQueue.length) checkTrophies();
  }

  if (typeof ResizeObserver === 'function') new ResizeObserver(fitCardText).observe(card);
  else window.addEventListener('resize', fitCardText);
  document.fonts?.addEventListener('loadingdone', fitCardText);

  let restTimer: ReturnType<typeof setTimeout> | 0 = 0;
  function tiltCard(event: PointerEvent): void {
    const bounds = card.getBoundingClientRect();
    const x = clamp((event.clientX - bounds.x) / bounds.width, 0, 1);
    const y = clamp((event.clientY - bounds.y) / bounds.height, 0, 1);
    if (restTimer) clearTimeout(restTimer);
    card.classList.remove('rest');
    card.classList.add('tilting');
    card.style.setProperty('--ry', ((x - 0.5) * 13).toFixed(2) + 'deg');
    card.style.setProperty('--rx', ((0.5 - y) * 8).toFixed(2) + 'deg');
    card.style.setProperty('--mx', (120 - x * 150).toFixed(1) + '%');
  }

  function resetTilt(): void {
    if (!card.classList.contains('tilting')) return;
    card.classList.remove('tilting');
    card.classList.add('rest');
    for (const name of ['--rx', '--ry', '--mx']) card.style.removeProperty(name);
    if (restTimer) clearTimeout(restTimer);
    restTimer = setTimeout(() => card.classList.remove('rest'), 460);
  }

  card.addEventListener('pointermove', (event) => {
    if (
      !mobileRender &&
      !motion.matches &&
      screen === 'result' &&
      !event.buttons &&
      !cardStage.classList.contains('advancing')
    ) {
      tiltCard(event);
    }
  });
  for (const type of ['pointerleave', 'pointerup', 'pointercancel'] as const) {
    card.addEventListener(type, resetTilt);
  }

  const PACK_GLOW: [number, number, number][] = [
    [0.72, 0.78, 0.9],
    [0.25, 0.5, 1],
    [0.6, 0.35, 1],
    [1, 0.62, 0.15],
    [1, 0.55, 0.8],
  ];

  const pendingTier = (): number =>
    Math.max(pending?.tier ?? 0, ...(save.pending?.rest ?? []).map((c) => c.tier ?? 0));
  const glowTier = pendingTier;

  function setTear(value: number): void {
    progress = clamp(value, 0, 1);
    const p = progress;
    packWrap.classList.toggle('torn', p > 0);
    packWrap.style.setProperty('--tear', (p * 100).toFixed(3) + '%');
    const tier = glowTier();
    const glow = Math.min(tier >= 2 ? 1 : 0.72, p * 3.2);
    packWrap.dataset.tier = String(tier);
    packWrap.style.setProperty('--shine', glow.toFixed(3));
    pack3d.glow = PACK_GLOW[tier]!;
    wakePack();
  }

  function tearPoint(): [number, number] {
    const rect = pouch.getBoundingClientRect();
    return [rect.x + rect.width * progress, rect.y + rect.height * 0.125];
  }

  let pastName = save.pending?.name ?? '';

  function needsPastName(): boolean {
    const kind = namePackKind();
    if (!kind || (pending && save.pending?.name)) return false;
    if (pastName && !pending) return false;
    openDialog(
      NAME_PACKS[kind]![0],
      `<p class="gift-lead">${NAME_PACKS[kind]![1]}</p><input class="gift-input" id="pastInput" maxlength="20" autocomplete="off" placeholder="你的名字"><div class="share-actions"><button type="button" class="claim" data-past>确定</button></div>`,
    );
    return true;
  }

  dialog.addEventListener('click', (event) => {
    if (!(event.target as Element | null)?.closest('[data-past]')) return;
    const name = byId<HTMLInputElement>('pastInput').value.trim();
    if (!name) return;
    pastName = name;
    pending = null;
    save.pending = null;
    dialog.close();
  });

  function parkPending(): { key: string; pending: NonNullable<typeof save.pending> } | null {
    if (!pending || !save.pending) return null;
    const parkedKey = save.pending.pack ?? 'base:1';
    const parkedPending = save.pending;
    (save.parked ??= {})[parkedKey] = parkedPending;
    pending = null;
    save.pending = null;
    return { key: parkedKey, pending: parkedPending };
  }

  let prepareInFlightPack: string | null = null;

  function createPending(): void {
    if (isAuthorityOnline()) {
      if (pending && (save.pending?.pack ?? 'base:1') === save.currentPack) return;
      const targetPack = save.currentPack;
      if ((save.packs[targetPack] ?? 0) <= 0) return;
      const parked = save.parked?.[targetPack];
      if (parked) {
        delete save.parked[targetPack];
        save.pending = parked;
        pending = savedPending();
        if (parked.name) pastName = parked.name;
      }
      if (prepareInFlightPack === targetPack) return;
      prepareInFlightPack = targetPack;
      const nameArg = namePackKind() ? pastName : undefined;
      void authorityTransport!
        .preparePack(targetPack, nameArg)
        .then((res) => {
          if (prepareInFlightPack === targetPack) prepareInFlightPack = null;
          if (save.currentPack !== res.currentPack) return;
          save.pending = res.pending;
          save.parked = res.parked;
          pending = savedPending();
          if (res.pending.name) pastName = res.pending.name;
          counters();
        })
        .catch(() => {
          if (prepareInFlightPack === targetPack) prepareInFlightPack = null;
        });
      counters();
      return;
    }
    if (pending && (save.pending?.pack ?? 'base:1') !== save.currentPack) {
      parkPending();
    }
    if (pending) return;
    const parked = save.parked?.[save.currentPack];
    if (parked) {
      delete save.parked[save.currentPack];
      save.pending = parked;
      pending = savedPending();
      if (parked.name) pastName = parked.name;
      counters();
      return;
    }
    if (isPastPack()) {
      pending = pastLife(pastName);
      save.pending = {
        cards: [personKey(pending)],
        queue: save.drama.queue.slice(),
        wishId: pending.wishId,
        pack: save.currentPack,
        name: pastName,
        rest: [],
      };
      counters();
      return;
    }
    if (namePackKind() === 'namesake') {
      pending = namesake(pastName);
      save.pending = {
        cards: [personKey(pending)],
        queue: save.drama.queue.slice(),
        wishId: pending.wishId,
        pack: save.currentPack,
        name: pastName,
        rest: [],
      };
      counters();
      return;
    }
    const next = drawFromPack(save.currentPack);
    pending = next.person;
    save.pending = {
      cards: [personKey(pending)],
      queue: next.queue,
      wishId: pending.wishId,
      pack: save.currentPack,
    };
    if (namePackKind() === 'namesake') save.pending.name = pastName;
    save.pending.rest = drawPackRest(pending, next.queue, save.currentPack);
    counters();
  }

  function cancelTearFrame(): void {
    if (tearFrame) cancelAnimationFrame(tearFrame);
    tearFrame = 0;
  }

  function springBack(): void {
    cancelTearFrame();
    if (progress === 0 || motion.matches) {
      setTear(0);
      return;
    }
    const start = performance.now();
    const distance = progress;
    const frequency = 16;
    function tick(now: number): void {
      const time = Math.max(0, (now - start) / 1000);
      const left = distance * (1 + frequency * time) * Math.exp(-frequency * time);
      if (left < 0.0015 || time > 0.56) {
        tearFrame = 0;
        setTear(0);
        return;
      }
      setTear(left);
      tearFrame = requestAnimationFrame(tick);
    }
    tearFrame = requestAnimationFrame(tick);
  }

  function dismissGuide(): void {
    if (save.guideSeen) return;
    save.guideSeen = true;
    packWrap.classList.add('has-interacted');
    commitSave({ type: 'settings.guide', payload: { guideSeen: true } });
  }

  function beginGrip(event: PointerEvent): void {
    if (
      opening ||
      swapping ||
      dialog.open ||
      screen !== 'home' ||
      grip ||
      event.button !== 0 ||
      !event.isPrimary
    ) {
      return;
    }
    if (!hasPack()) return;
    if (chestBusy && shownCount(save.currentPack) < 1) cancelChestFlights();
    if (needsPastName()) {
      clickBlocked = true;
      return;
    }
    cancelTearFrame();
    clickBlocked = false;
    dismissGuide();
    const control = event.currentTarget as HTMLElement;
    const width = control.getBoundingClientRect().width;
    grip = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: progress,
      control,
      active: false,
      travel: clamp(width * 0.72, 92, 170),
    };
    control.setPointerCapture(event.pointerId);
    control.classList.add('dragging');
    packWrap.classList.add('gripped');
    wakePack();
    audio();
  }

  function clearGrip(): void {
    if (!grip) return;
    const { control, id } = grip;
    grip = null;
    tearStop();
    control.classList.remove('dragging');
    packWrap.classList.remove('gripped');
    if (control.hasPointerCapture(id)) control.releasePointerCapture(id);
  }

  function gripProgress(clientX: number): number {
    if (!grip) return progress;
    const distance = grip.start * grip.travel + clientX - grip.x;
    const raw = distance >= grip.travel - 3 ? 1 : clamp(distance / grip.travel, 0, 1);
    return Math.max(progress, raw);
  }

  function moveGrip(event: PointerEvent): void {
    if (grip?.id !== event.pointerId || opening) return;
    const dx = event.clientX - grip.x;
    const dy = event.clientY - grip.y;
    if (Math.hypot(dx, dy) >= dragThreshold) clickBlocked = true;
    if (!grip.active) {
      if (Math.abs(dx) < dragThreshold || Math.abs(dx) < Math.abs(dy) * 0.58) return;
      if (dx < 0 && grip.start === 0) return;
      grip.active = true;
      if (isAuthorityOnline()) startOnlineOpenRpc();
      else createPending();
      tearStart();
    }
    const value = gripProgress(event.clientX);
    const delta = value - progress;
    tearDrive(Math.abs(delta), value);
    if (delta > 0.004) {
      const [x, y] = tearPoint();
      emit(x, y, delta > 0.03 ? 3 : 1, {
        colors: TIER_COLORS[glowTier()]!,
        angle: -Math.PI / 2.4,
        spread: 1.9,
        speed: [40, 220],
        life: [0.3, 0.7],
        size: [0.7, 1.9],
        gravity: 380,
        drag: 2.2,
      });
    }
    if (value >= 1) {
      cancelTearFrame();
      setTear(1);
      clearGrip();
      startOnlineOpenRpc();
      void finishPack();
      return;
    }
    cancelTearFrame();
    tearFrame = requestAnimationFrame(() => {
      tearFrame = 0;
      setTear(value);
    });
  }

  function endGrip(event: PointerEvent): void {
    if (grip?.id !== event.pointerId) return;
    const released = event.type === 'pointerup';
    const tap =
      released && !grip.active && Math.hypot(event.clientX - grip.x, event.clientY - grip.y) < 10;
    if (!tap) clickBlocked = true;
    if (released && grip.active) setTear(gripProgress(event.clientX));
    clearGrip();
    if (progress >= 1) {
      cancelTearFrame();
      startOnlineOpenRpc();
      void finishPack();
    } else if (tap) {
      clickBlocked = false;
      autoTear(event);
    } else if (progress > 0) {
      cancelTearFrame();
      if (isAuthorityOnline()) startOnlineOpenRpc();
      animateTear();
    } else {
      springBack();
    }
  }

  function startOnlineOpenRpc(): void {
    if (!isAuthorityOnline() || inFlightOpenRpc) return;
    const packKey = save.pending?.pack ?? save.currentPack;
    const ownedCount = save.packs[packKey] ?? 0;
    if (ownedCount <= 0) return;
    const count =
      openAllPending && isBasePack(packKey) && ownedCount > 1
        ? Math.min(ownedCount, Math.max(1, shownCount(packKey)))
        : 1;
    const nameArg = namePackKind() ? pastName : undefined;
    const promise = authorityTransport!.openPack(packKey, count, nameArg);
    inFlightOpenRpc = { packKey, count, promise };
  }

  function autoTear(event: MouseEvent | PointerEvent): void {
    if (
      opening ||
      swapping ||
      grip ||
      dialog.open ||
      screen !== 'home' ||
      (event.detail > 0 && clickBlocked)
    ) {
      return;
    }
    if (!hasPack()) return;
    if (needsPastName()) return;
    dismissGuide();
    cancelTearFrame();
    if (!isAuthorityOnline()) createPending();
    startOnlineOpenRpc();
    animateTear();
  }

  function animateTear(): void {
    sfx('tear');
    opening = true;
    pouch.setAttribute('aria-busy', 'true');
    const from = progress;
    const started = performance.now();
    const duration = (motion.matches ? 240 : 760) * (1 - from);
    let sparkAt = 0;
    function animate(now: number): void {
      try {
        const linear = duration > 0 ? clamp((now - started) / duration, 0, 1) : 1;
        const step =
          linear < 0.5 ? 2 * linear * linear : 1 - Math.pow(-2 * linear + 2, 2) / 2;
        setTear(from + (1 - from) * step);
        if (now - sparkAt > 28) {
          sparkAt = now;
          const [x, y] = tearPoint();
          emit(x, y, 2, {
            colors: TIER_COLORS[glowTier()]!,
            angle: -Math.PI / 2.4,
            spread: 1.9,
            speed: [50, 240],
            life: [0.3, 0.7],
            size: [0.7, 1.9],
            gravity: 380,
            drag: 2.2,
          });
        }
        if (linear < 1) {
          tearFrame = requestAnimationFrame(animate);
          return;
        }
        tearFrame = 0;
        opening = false;
        void finishPack();
      } catch (e) {
        console.warn('Pack animation interrupted', e);
        recoverPackInput();
      }
    }
    tearFrame = requestAnimationFrame(animate);
  }

  pouch.addEventListener('click', autoTear);
  pouch.addEventListener('pointerdown', beginGrip);
  pouch.addEventListener('pointermove', moveGrip);
  pouch.addEventListener('pointerup', endGrip);
  pouch.addEventListener('pointercancel', endGrip);
  pouch.addEventListener('lostpointercapture', endGrip);

  openAllButton.addEventListener('click', () => {
    if (opening || swapping || grip || chestBusy || dialog.open || screen !== 'home') return;
    if (!isBasePack(save.currentPack) || shownCount(save.currentPack) <= 1) return;
    if (needsPastName()) return;
    dismissGuide();
    cancelTearFrame();
    openAllPending = true;
    if (!isAuthorityOnline()) createPending();
    startOnlineOpenRpc();
    animateTear();
  });

  function prepareNext(): void {
    if (opening) return;
    openAllPending = false;
    endCeremony();
    clearBatchReveal();
    openedBatch = [];
    revealQueue = [];
    renderCardStack(0);
    show('home');
    syncCurrentPack();
    checkTrophies();
    if (trophyReady) {
      dockToQueue();
      updateMarketDot();
    }
    setTimeout(playCharge, 350);
    cancelTearFrame();
    setTear(0);
    if (!mobileRender) pouch.focus({ preventScroll: true });
  }

  function recoverPackInput(): void {
    cancelTearFrame();
    opening = false;
    openAllPending = false;
    clickBlocked = false;
    if (grip) {
      try {
        clearGrip();
      } catch {
        grip = null;
      }
    }
    stage.classList.remove('opening');
    pack3d.flyStart = 0;
    pouch.removeAttribute('aria-busy');
    try {
      setTear(0);
    } catch (e) {
      console.warn('Pack visual recovery interrupted', e);
    }
  }

  async function finishPack(): Promise<void> {
    const openAll = openAllPending;
    openAllPending = false;
    if (opening || progress < 1 || (!isAuthorityOnline() && !pending) || !hasPack()) return;
    opening = true;
    pouch.setAttribute('aria-busy', 'true');
    const packKey = save.pending?.pack ?? save.currentPack;
    const ownedCount = save.packs[packKey] ?? 0;
    const packsToOpen =
      openAll && isBasePack(packKey) && ownedCount > 1
        ? Math.min(ownedCount, Math.max(1, shownCount(packKey)))
        : 1;

    let person: PersonSnapshot;
    if (isAuthorityOnline()) {
      if (!inFlightOpenRpc) {
        const nameArg = namePackKind() ? pastName : undefined;
        inFlightOpenRpc = {
          packKey,
          count: packsToOpen,
          promise: authorityTransport!.openPack(packKey, packsToOpen, nameArg),
        };
      }
      const rpc = inFlightOpenRpc;
      let done = false;
      const loadingTimer = window.setTimeout(() => {
        if (!done) setPackRpcLoading(true, '正在开启卡包…');
      }, 30);

      let res: ServerPayloadMap['pack.open.ok'];
      try {
        res = await rpc.promise;
      } catch (err) {
        done = true;
        clearTimeout(loadingTimer);
        setPackRpcLoading(false);
        inFlightOpenRpc = null;
        recoverPackInput();
        showRpcNotice(err instanceof GameClientError ? err.message : '开启卡包失败，请稍后重试');
        return;
      } finally {
        done = true;
        clearTimeout(loadingTimer);
        setPackRpcLoading(false);
        if (inFlightOpenRpc === rpc) inFlightOpenRpc = null;
      }

      const ownedSet = new Set(save.keys);
      const codexSet = new Set(save.codex);
      const allOpened: PersonSnapshot[] = [];
      for (const item of res.openedCards) {
        if (!ownedSet.has(item.key)) {
          ownedSet.add(item.key);
          save.keys.push(item.key);
        }
        if (!codexSet.has(item.key)) {
          codexSet.add(item.key);
          save.codex.push(item.key);
        }
        let p = applyWish(loadPerson(item.key), item.wishId);
        if (res.nameOverridesDelta?.[item.key]) {
          p = { ...p, name: res.nameOverridesDelta[item.key]! };
        }
        allOpened.push(p);
      }
      for (const [k, v] of Object.entries(res.cardWishesDelta)) {
        if (v === null) delete save.cardWishes[k];
        else save.cardWishes[k] = v;
      }
      if (res.pastLivesDelta) {
        Object.assign((save.pastLives ??= {}), res.pastLivesDelta);
        pastName = '';
      }
      if (res.nameOverridesDelta) {
        Object.assign((save.nameOverrides ??= {}), res.nameOverridesDelta);
        pastName = '';
      }
      save.wishHistory = res.wishHistory.slice();
      save.draws = res.draws;
      save.drama = {
        left: res.drama.left.slice(),
        targets: res.drama.targets.slice(),
        queue: res.drama.queue.slice(),
      };
      save.pity = { ...res.pity };
      save.pitySR = { ...res.pitySR };
      save.urPity = res.urPity;
      if (res.remainingPackCount <= 0) {
        delete save.packs[res.packKey];
      } else {
        save.packs[res.packKey] = res.remainingPackCount;
      }
      save.currentPack = res.currentPack;
      save.pending = null;

      person = allOpened[0]!;
      revealQueue = allOpened.slice(1);
      revealTotal = allOpened.length;
      openedBatch = allOpened.slice();

      const beforeLv = levelShown.lv;
      save.level = { lv: res.level.lv, charge: res.level.charge, tints: res.level.tints.slice() };
      save.chests = res.chests;
      applyLevel();
      if (save.level.lv > beforeLv) levelFrom ??= beforeLv;
      enqueueChargeVisual(allOpened.map((p) => p.tier));
      applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, false);
    } else {
      let localPerson = pending!;
      revealQueue = [];
      const total = packCards(packKey);
      const pityProgress = packPityProgress();
      const rest = save.pending?.rest;
      const wishHistorySet = new Set(save.wishHistory);
      const collect = (who: PersonSnapshot, queue: string[], defaultWishId?: number) => {
        const evicted = save.wishHistory.length >= RECENT_WISH_LIMIT ? save.wishHistory[0] : undefined;
        collectCard(who, queue, defaultWishId);
        const nextWish = who.wishId || 0;
        wishHistorySet.add(nextWish);
        if (evicted !== undefined && evicted !== nextWish && !save.wishHistory.includes(evicted)) {
          wishHistorySet.delete(evicted);
        }
        advancePackPity(pityProgress, who.tier);
      };
      if (save.pending?.name && packKey.split(':')[0] === 'past') {
        const pk = personKey(localPerson);
        (save.pastLives ??= {})[pk] = save.pending.name;
        pastName = '';
      }
      if (save.pending?.name && packKey.split(':')[0] === 'namesake') {
        const pk = personKey(localPerson);
        (save.nameOverrides ??= {})[pk] = save.pending.name;
        localPerson = { ...localPerson, name: save.pending.name };
        pastName = '';
      }
      save.draws++;
      trophyDay();
      const firstPackPeople: PersonSnapshot[] = [localPerson];
      collect(localPerson, save.pending?.queue ?? save.drama.queue);
      if (rest) {
        for (const c of rest) {
          const who = applyWish(loadPerson(c.key), c.wishId);
          collect(who, c.queue);
          revealQueue.push(who);
          firstPackPeople.push(who);
        }
      } else {
        for (let n = 1; n < total; n++) {
          const next = drawFromPack(packKey, save.drama, pityProgress.lv);
          const who = availableWish(next.person, wishHistorySet);
          collect(who, next.queue, next.person.wishId);
          revealQueue.push(who);
          firstPackPeople.push(who);
        }
      }
      trophyOnPack(packKey, firstPackPeople);
      pityAfterPack(firstPackPeople);
      for (let packIndex = 1; packIndex < packsToOpen; packIndex++) {
        save.draws++;
        const packPeople: PersonSnapshot[] = [];
        for (let n = 0; n < total; n++) {
          const next = drawFromPack(packKey, save.drama, pityProgress.lv);
          const who = availableWish(next.person, wishHistorySet);
          collect(who, next.queue, next.person.wishId);
          revealQueue.push(who);
          packPeople.push(who);
        }
        trophyOnPack(packKey, packPeople);
        pityAfterPack(packPeople);
      }
      revealTotal = 1 + revealQueue.length;
      if (save.packs[packKey]) {
        save.packs[packKey] -= packsToOpen;
        if (save.packs[packKey] <= 0) {
          delete save.packs[packKey];
          save.currentPack = ownedPacks()[0] ?? 'base:1';
        }
      }
      save.pending = null;
      const allOpened = [localPerson, ...revealQueue];
      openedBatch = allOpened.slice();
      addCharge(allOpened.map((p) => p.tier));
      person = localPerson;
    }

    counters();
    const rect = pouch.getBoundingClientRect();
    stage.classList.add('opening');
    pack3d.flyStart = performance.now();
    wakePack();
    const best = Math.max(person.tier, ...revealQueue.map((who) => who.tier));
    window.setTimeout(
      () => {
        stage.classList.remove('opening');
        pack3d.flyStart = 0;
        pending = null;
        opening = false;
        pouch.removeAttribute('aria-busy');
        try {
          setTear(0);
        } catch (e) {
          console.warn('Pack reset interrupted', e);
        }
        try {
          renderPerson(person, 'home', true);
        } catch (e) {
          console.warn('Card presentation interrupted', e);
          recoverPackInput();
        }
      },
      motion.matches ? 45 : 470,
    );
    try {
      burstFx(rect, best);
      sfx('burst', best);
    } catch (e) {
      console.warn('Pack burst interrupted', e);
    }
  }

  function updateBinderCount(): void {
    if (collectionMode === 'binder') {
      byId('binderCount').textContent = `已收录 ${number(save.codex.length)} 张卡`;
    } else {
      byId('binderCount').textContent = `已拥有 ${number(save.keys.length)} 张卡 · ${number(save.favorites.length)} 张已收藏`;
    }
  }

  function renderBinder(): void {
    const isCodex = collectionMode === 'binder';
    const st = colState();
    views.binder.classList.toggle('is-codex', isCodex);
    byId('binderTitle').textContent = isCodex ? '图鉴' : '背包';
    byId('binderTabs').hidden = isCodex;
    const list = byId('binderList');
    const favored = isCodex ? null : new Set(save.favorites);
    const keys = binderScopedKeys();
    tierFilter.classList.toggle('active', st.tier !== null);
    tierFilter.querySelectorAll<HTMLButtonElement>('button').forEach((button) =>
      button.setAttribute('aria-pressed', String(Number(button.dataset.tier) === st.tier)),
    );
    statFilter.classList.toggle('active', st.sort !== null);
    statFilter.querySelectorAll<HTMLButtonElement>('button').forEach((button) =>
      button.setAttribute('aria-pressed', String(button.dataset.sort === st.sort)),
    );
    renderTalentChips();
    if (!isCodex) {
      byId('allTab').setAttribute('aria-pressed', String(!st.filter));
      byId('favoritesTab').setAttribute('aria-pressed', String(st.filter));
    }
    updateBinderCount();
    const pages = Math.max(1, Math.ceil(keys.length / BINDER_PAGE));
    st.page = Math.min(st.page, pages - 1);
    const pager = byId('binderPager');
    pager.hidden = pages <= 1;
    pager.innerHTML = `<button type="button" data-page="-1" aria-label="上一页" ${st.page ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span><b>${st.page + 1}</b> / ${pages}</span><button type="button" data-page="1" aria-label="下一页" ${st.page < pages - 1 ? '' : 'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
    if (keys.length === 0) {
      list.innerHTML = `<p class="empty">${!isCodex && st.filter ? '暂无收藏' : '暂无卡片'}</p>`;
      return;
    }
    let pageKeys: string[];
    if (st.sort !== null) {
      const sort = st.sort;
      const sorted = keys.slice().reverse().sort((a, b) => compareBinderKeys(a, b, sort));
      const start = st.page * BINDER_PAGE;
      pageKeys = sorted.slice(start, start + BINDER_PAGE);
    } else if (st.talentSort !== null) {
      const talentIdx = st.talentSort;
      const sorted = keys.slice().reverse().sort((a, b) => compareBinderByTalent(a, b, talentIdx));
      const start = st.page * BINDER_PAGE;
      pageKeys = sorted.slice(start, start + BINDER_PAGE);
    } else {
      const end = keys.length - st.page * BINDER_PAGE;
      pageKeys = keys.slice(Math.max(0, end - BINDER_PAGE), end).reverse();
    }
    const people = pageKeys.map(loadCollectedPerson);
    list.innerHTML = people
      .map((p, i) => {
        const key = personKey(p);
        const sortText =
          st.sort !== null
            ? formatBinderSortValue(p, st.sort)
            : st.talentSort !== null
              ? formatBinderTalentValue(p, st.talentSort)
              : '';
        const sortTag = sortText ? `<b class="binder-stat-val">${safe(sortText)}</b> · ` : '';
        const favBtn = favored
          ? (() => {
              const active = favored.has(key);
              const label = active ? '取消收藏' : '收藏档案';
              return `<button type="button" class="binder-favorite favorite" data-favorite="${key}" aria-pressed="${active}" aria-label="${label}" title="${label}">${icon('heart')}</button>`;
            })()
          : '';
        return `<article class="binder-card${isCodex ? ' is-codex' : ''} rarity-frame ${RARITIES[p.tier]!.key}" style="--i:${Math.min(i, 12)}">
      <button type="button" class="binder-open" data-person="${key}">
        <span class="thumb"><canvas width="336" height="176" aria-hidden="true"></canvas></span>
        <span class="binder-meta"><strong>${safe(nameOf(p))}</strong><small>${sortTag}${safe(p.place)} · ${Math.floor(p.age / 12) || p.age}${p.age >= 12 ? '岁' : '个月'}</small></span>
      </button>
      <div class="portrait-meta binder-portrait-meta">${serial(p)}${cardGrade(p, key)}</div>
      ${favBtn}
    </article>`;
      })
      .join('');
    list.querySelectorAll('canvas').forEach((canvas, i) => portrait(canvas, people[i]!));
  }

  function showBag(): void {
    collectionMode = 'bag';
    talentSearchInput.value = colState().query;
    closeTalentSuggest();
    renderBinder();
    show('bag');
  }

  function showBinder(): void {
    collectionMode = 'binder';
    talentSearchInput.value = colState().query;
    closeTalentSuggest();
    renderBinder();
    show('binder');
  }

  let dialogBack: (() => void) | null = null;
  function openDialog(title: string, html: string, back: (() => void) | null = null): void {
    dialogBack = back;
    const heading = byId('dialogTitle');
    heading.textContent = title;
    byId('dialogBody').innerHTML = html;
    if (!dialog.open) {
      returnFocus = document.activeElement;
      dialog.showModal();
      heading.focus({ preventScroll: true });
      sfx('sheet');
    }
    dialog.scrollTop = 0;
  }

  function rankPanel(tier: number, value: string, place: string): string {
    const rarity = RARITIES[tier]!;
    const head = tier ? `<div class="rank-head">${badge(tier)}<span>全人类排名${rarity.rank}</span></div>` : '';
    return `<div class="rank-panel ${rarity.key}">${head}<strong>${value}</strong><small>${place}</small></div>`;
  }

  function placementDetails(
    title: string,
    tier: number,
    value: string,
    placement: PlacementStats,
  ): void {
    openDialog(
      title,
      rankPanel(tier, value, `第 ${number(1 + Math.round(placement.above))} 名 / ${number(placement.total)} 人`),
    );
  }

  function cardScoreDetails(person: PersonSnapshot | null): void {
    if (!person) return;
    placementDetails('卡片排名', person.tier, `${person.score} 分`, scorePlacement(person.score));
  }

  function lifeDetails(person: PersonSnapshot | null): void {
    if (!person) return;
    if (person.life === null) {
      openDialog('寿命排名', '<p>暂无排名</p>');
      return;
    }
    placementDetails(
      '寿命排名',
      lifespanTier(person.life),
      formatAge(person.life).replace(/<\/?strong>/g, ''),
      lifespanPlacement(person.life),
    );
  }

  function attributeDetails(index: number): void {
    const item = viewed?.attributes[index];
    if (!item) return;
    const percentile = exceededPercent(item.rank);
    openDialog(
      item.name,
      rankPanel(item.tier, `${item.score} 分`, `第 ${number(item.rank)} 名 / ${number(TOTAL)} 人`) +
        `<p>超越了 ${percentile}% 的人类。</p>`,
    );
  }

  function abilityDetails(i: number, back: (() => void) | null = null): void {
    const tag = viewed?.tags.find((item) => item.i === i);
    if (!tag) return;
    const ability = ABILITIES[i]!;
    openDialog(
      ability.name,
      rankPanel(tag.tier, `第 ${number(tag.rank)} 名`, `${number(TOTAL)} 人`) +
        `${tag.early ? `<p><b>生得太早</b>　${ability.name}要到 ${ability.since} 年前后才出现。</p>` : ''}<p>${ability.description}</p>${ability.examples ? `<p><b>可体现于</b>　${ability.examples}</p>` : ''}`,
      back,
    );
  }

  const cardStack = byId('cardStack');
  let cardBackArtStarted = false;
  function prepareCardBackArt(): void {
    if (cardBackArtStarted) return;
    cardBackArtStarted = true;
    const texture = document.createElement('canvas');
    texture.width = 1440;
    texture.height = 2880;
    drawCardBack(texture);
    texture.toBlob((blob) => {
      if (!blob) {
        cardBackArtStarted = false;
        return;
      }
      cardStage.style.setProperty('--card-back-art', `url(${URL.createObjectURL(blob)})`);
    });
  }

  const MAX_DISPLAY_CARDS = 10;
  const MAX_STACK_SHEETS = MAX_DISPLAY_CARDS - 1;

  function renderCardStack(total: number, faceDown = false): void {
    const hasStack = total > 1;
    const behind = hasStack ? revealQueue.length : 0;
    const visible = Math.min(behind, MAX_STACK_SHEETS);
    const maxVisible = Math.min(total - 1, MAX_STACK_SHEETS);
    cardStage.classList.toggle('with-stack', hasStack);
    cardStage.classList.toggle('stack-pending', hasStack && faceDown);
    if (!hasStack) {
      cardStage.style.removeProperty('--stack-overhang');
      cardStack.replaceChildren();
      return;
    }
    prepareCardBackArt();
    const stepX = Math.min(8, 28 / maxVisible);
    const stepY = Math.min(12, 40 / maxVisible);
    cardStage.style.setProperty('--stack-step-x', `${stepX}px`);
    cardStage.style.setProperty('--stack-step-y', `${stepY}px`);
    cardStage.style.setProperty('--stack-overhang', `${visible * stepY}px`);
    if (cardStack.childElementCount === visible) return;
    while (cardStack.childElementCount > visible) {
      cardStack.firstElementChild?.remove();
    }
    while (cardStack.childElementCount < visible) {
      const sheet = document.createElement('div');
      sheet.className = 'stack-sheet';
      cardStack.appendChild(sheet);
    }
    for (let i = 0; i < visible; i++) {
      (cardStack.children[i] as HTMLElement).style.setProperty('--stack-depth', String(visible - i));
    }
  }

  function updateBatchGridColumns(): void {
    if (!batchState) return;
    const avail = Math.max(280, Math.min(window.innerWidth - 32, 1160));
    const cols =
      avail < 500
        ? 2
        : avail < 700
          ? 3
          : avail < 900
            ? 4
            : avail < 1100
              ? 5
              : 6;
    const effective = Math.max(2, Math.min(cols, batchState.cards.length));
    batchGrid.style.setProperty('--batch-cols', String(effective));
    batchGrid.style.maxWidth = effective < cols ? `${effective * 204}px` : '';
  }

  function enterBatchMode(): void {
    views.result.classList.add('batch-mode');
    document.body.classList.add('batch-mode');
    batchStage.hidden = false;
    updateBatchGridColumns();
  }

  function exitBatchMode(): void {
    views.result.classList.remove('batch-mode');
    document.body.classList.remove('batch-mode');
    batchStage.hidden = true;
  }

  let batchPortraitObserver: IntersectionObserver | null = null;

  function ensureBatchPortrait(tile: HTMLElement): void {
    if (!batchState) return;
    const person = batchState.cards[Number(tile.dataset.batchIndex)];
    const canvas = tile.querySelector('canvas');
    if (!person || !canvas || canvas.dataset.drawn === '1') return;
    canvas.dataset.drawn = '1';
    portrait(canvas, person);
  }

  function releaseBatchPortrait(tile: HTMLElement): void {
    const canvas = tile.querySelector('canvas');
    if (!canvas || canvas.dataset.drawn !== '1') return;
    delete canvas.dataset.drawn;
    releasePortrait(canvas);
  }

  function observeBatchTile(tile: HTMLElement): void {
    if (batchPortraitObserver) batchPortraitObserver.observe(tile);
    else ensureBatchPortrait(tile);
  }

  function clearBatchReveal(): void {
    if (batchState?.timer) clearTimeout(batchState.timer);
    if (batchState?.skipRaf) cancelAnimationFrame(batchState.skipRaf);
    batchState = null;
    if (batchPortraitObserver) {
      batchPortraitObserver.disconnect();
      batchPortraitObserver = null;
    }
    for (const canvas of batchGrid.querySelectorAll('canvas')) {
      releasePortrait(canvas);
    }
    batchGrid.replaceChildren();
    batchStatus.textContent = '';
    batchSummary.replaceChildren();
    batchStage.classList.remove('is-done');
    batchSkipButton.hidden = true;
    batchDoneButton.hidden = true;
    exitBatchMode();
  }

  function updateBatchHeader(): void {
    if (!batchState) return;
    const revealed = batchState.nextIndex;
    const total = batchState.cards.length;
    batchStatus.textContent =
      batchState.phase === 'done'
        ? `共开启 ${total} 张`
        : `已展开 ${revealed} / ${total}`;
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < revealed; i++) {
      counts[batchState.cards[i]!.tier]!++;
    }
    const pills: string[] = [];
    for (let tier = 4; tier >= 0; tier--) {
      if (!counts[tier]) continue;
      const grade = RARITIES[tier]!.key;
      pills.push(`<span class="batch-pill ${grade}">${grade} ×${counts[tier]}</span>`);
    }
    batchSummary.innerHTML = pills.join('');
  }

  function buildBatchCard(
    p: PersonSnapshot,
    index: number,
    animate: boolean,
    ceremonyLanded = false,
  ): HTMLElement {
    const grade = RARITIES[p.tier]!.key;
    const key = personKey(p);
    const active = save.favorites.includes(key);
    const favLabel = active ? '取消收藏' : '收藏档案';
    const tile = document.createElement('article');
    tile.className = `batch-card rarity-frame ${grade}${animate ? (ceremonyLanded ? ' ceremony-landed' : ' entering') : ''}`;
    tile.setAttribute('role', 'listitem');
    tile.dataset.batchIndex = String(index);
    tile.dataset.personKey = key;
    tile.innerHTML = `<button type="button" class="binder-open" data-batch-open="${index}">
      <span class="thumb"><canvas width="0" height="0" aria-hidden="true"></canvas></span>
      <span class="binder-meta"><strong>${safe(nameOf(p))}</strong><small>${safe(p.place)} · ${Math.floor(p.age / 12) || p.age}${p.age >= 12 ? '岁' : '个月'}</small></span>
    </button>
    <div class="portrait-meta binder-portrait-meta">${serial(p)}<span class="rarity card-grade ${grade}">${grade}<strong>${p.score}</strong></span></div>
    <button type="button" class="binder-favorite favorite" data-batch-fav="${key}" aria-pressed="${active}" aria-label="${favLabel}" title="${favLabel}">${icon('heart')}</button>`;
    if (LANG !== 'zh') trNode(tile);
    return tile;
  }

  function appendBatchCard(
    p: PersonSnapshot,
    index: number,
    animate: boolean,
    ceremonyLanded = false,
  ): HTMLElement {
    const tile = buildBatchCard(p, index, animate, ceremonyLanded);
    batchGrid.appendChild(tile);
    ensureBatchPortrait(tile);
    observeBatchTile(tile);
    return tile;
  }

  function finishBatchExpansion(): void {
    if (!batchState) return;
    batchState.phase = 'done';
    batchState.timer = 0;
    batchStage.classList.add('is-done');
    batchSkipButton.hidden = true;
    batchDoneButton.hidden = false;
    updateBatchHeader();
    checkTrophies();
  }

  function batchStepDelay(tier: number, remaining: number): number {
    if (motion.matches) return 20;
    const fast = remaining > 12;
    if (tier === 0) return fast ? 55 : 105;
    if (tier === 1) return fast ? 95 : 165;
    return fast ? 160 : 240;
  }

  function scrollBatchTileIfNearBottom(tile: HTMLElement): void {
    const distanceToBottom =
      mainViewport.scrollHeight - mainViewport.scrollTop - mainViewport.clientHeight;
    if (distanceToBottom < 260) {
      tile.scrollIntoView({ block: 'nearest', behavior: motion.matches ? 'auto' : 'smooth' });
    }
  }

  function stepBatchReveal(): void {
    if (!batchState || screen !== 'result') return;
    batchState.timer = 0;
    if (batchState.nextIndex >= batchState.cards.length) {
      finishBatchExpansion();
      return;
    }
    const p = batchState.cards[batchState.nextIndex]!;
    if (p.tier >= 3) {
      batchScrollTop = mainViewport.scrollTop;
      batchState.phase = 'ceremony';
      exitBatchMode();
      renderPerson(p, 'batch-ceremony', true);
      return;
    }
    const tile = appendBatchCard(p, batchState.nextIndex, true);
    scrollBatchTileIfNearBottom(tile);
    batchCardFx(tile.getBoundingClientRect(), p.tier);
    sfx('reveal', p.tier);
    batchState.nextIndex++;
    updateBatchHeader();
    if (batchState.nextIndex >= batchState.cards.length) {
      finishBatchExpansion();
      return;
    }
    const remaining = batchState.cards.length - batchState.nextIndex;
    batchState.timer = setTimeout(stepBatchReveal, batchStepDelay(p.tier, remaining));
  }

  function startBatchReveal(cards: PersonSnapshot[], startIndex = 0): void {
    if (screen !== 'result') show('result');
    clearBatchReveal();
    batchState = {
      cards: cards.slice(),
      nextIndex: Math.min(startIndex, cards.length),
      phase: 'expanding',
      timer: 0,
      skipRaf: 0,
    };
    enterBatchMode();
    mainViewport.scrollTop = 0;
    batchPortraitObserver =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const tile = entry.target as HTMLElement;
                if (entry.isIntersecting) ensureBatchPortrait(tile);
                else releaseBatchPortrait(tile);
              }
            },
            { root: mainViewport, rootMargin: '240px 0px' },
          )
        : null;
    if (batchState.nextIndex > 0) {
      const frag = document.createDocumentFragment();
      const tiles: HTMLElement[] = [];
      for (let i = 0; i < batchState.nextIndex; i++) {
        const p = batchState.cards[i]!;
        const tile = buildBatchCard(p, i, false);
        frag.appendChild(tile);
        tiles.push(tile);
      }
      batchGrid.appendChild(frag);
      for (const tile of tiles) observeBatchTile(tile);
    }
    batchSkipButton.hidden = batchState.nextIndex >= batchState.cards.length;
    batchDoneButton.hidden = true;
    updateBatchHeader();
    if (batchState.nextIndex >= batchState.cards.length) {
      finishBatchExpansion();
    } else {
      batchState.timer = setTimeout(stepBatchReveal, motion.matches ? 20 : 120);
    }
  }

  function resumeBatchAfterCeremony(): void {
    if (!batchState) {
      prepareNext();
      return;
    }
    endCeremony();
    const p = batchState.cards[batchState.nextIndex]!;
    enterBatchMode();
    mainViewport.scrollTop = batchScrollTop;
    const tile = appendBatchCard(p, batchState.nextIndex, true, true);
    scrollBatchTileIfNearBottom(tile);
    batchCardFx(tile.getBoundingClientRect(), p.tier);
    batchState.nextIndex++;
    batchState.phase = 'expanding';
    batchSkipButton.hidden = batchState.nextIndex >= batchState.cards.length;
    batchDoneButton.hidden = true;
    updateBatchHeader();
    if (batchState.nextIndex >= batchState.cards.length) {
      finishBatchExpansion();
    } else {
      batchState.timer = setTimeout(stepBatchReveal, motion.matches ? 20 : 220);
    }
  }

  function skipBatchRemaining(): void {
    if (!batchState || batchState.phase !== 'expanding' || batchState.skipRaf) return;
    if (batchState.timer) {
      clearTimeout(batchState.timer);
      batchState.timer = 0;
    }
    batchSkipButton.hidden = true;
    let maxTier = -1;
    let lastChunkTile: HTMLElement | null = null;
    const stepChunk = () => {
      if (!batchState || batchState.phase !== 'expanding' || screen !== 'result') return;
      batchState.skipRaf = 0;
      const wasNearBottom =
        mainViewport.scrollHeight - mainViewport.scrollTop - mainViewport.clientHeight < 260;
      const chunkStart = performance.now();
      const frag = document.createDocumentFragment();
      const tiles: HTMLElement[] = [];
      let tile: HTMLElement | null = null;
      while (batchState.nextIndex < batchState.cards.length) {
        const p = batchState.cards[batchState.nextIndex]!;
        if (p.tier >= 3) break;
        tile = buildBatchCard(p, batchState.nextIndex, false);
        frag.appendChild(tile);
        tiles.push(tile);
        if (p.tier > maxTier) maxTier = p.tier;
        batchState.nextIndex++;
        if (tiles.length >= 32 || performance.now() - chunkStart >= 8) break;
      }
      if (frag.childNodes.length) {
        batchGrid.appendChild(frag);
        for (const t of tiles) observeBatchTile(t);
        lastChunkTile = tile;
        updateBatchHeader();
        if (wasNearBottom && lastChunkTile) {
          lastChunkTile.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        }
      }
      if (
        batchState.nextIndex < batchState.cards.length &&
        batchState.cards[batchState.nextIndex]!.tier < 3
      ) {
        batchState.skipRaf = requestAnimationFrame(stepChunk);
        return;
      }
      if (lastChunkTile && maxTier >= 0) {
        batchCardFx(lastChunkTile.getBoundingClientRect(), maxTier);
        sfx('reveal', maxTier);
      }
      if (batchState.nextIndex < batchState.cards.length) {
        stepBatchReveal();
      } else {
        finishBatchExpansion();
      }
    };
    batchState.skipRaf = requestAnimationFrame(stepChunk);
  }

  window.addEventListener('resize', updateBatchGridColumns);

  function canAdvanceResult(): boolean {
    return (
      screen === 'result' &&
      resultSource !== 'binder' &&
      resultSource !== 'batch-detail' &&
      !views.result.classList.contains('batch-mode') &&
      !dialog.open &&
      !ctaRow.classList.contains('waiting') &&
      !cardStage.classList.contains('advancing')
    );
  }

  function resetCardSwipe(settle = false): void {
    card.classList.toggle('swipe-reset', settle);
    card.classList.remove('swiping');
    for (const property of ['--swipe-x', '--swipe-y', '--swipe-angle']) {
      card.style.removeProperty(property);
    }
  }

  async function advanceResult(direction = -1): Promise<void> {
    if (!canAdvanceResult()) return;
    if (!revealQueue.length && resultSource !== 'home' && resultSource !== 'batch-ceremony') {
      sfx('tick');
      prepareNext();
      return;
    }
    cardStage.classList.add('advancing');
    sfx(
      revealQueue.length || (resultSource === 'batch-ceremony' && batchState)
        ? 'flip'
        : 'tick',
    );
    try {
      if (!motion.matches && typeof card.animate === 'function') {
        const start = getComputedStyle(card).transform;
        const exit = (direction * (innerWidth + card.offsetWidth)) / 2;
        const slide = card.animate(
          [
            { transform: start, opacity: 1 },
            {
              transform: `translate3d(${exit}px,16px,0) rotate(${direction * 13}deg)`,
              opacity: 0,
            },
          ],
          { duration: 220, easing: 'cubic-bezier(.18,.65,.37,1)', fill: 'forwards' },
        );
        try {
          await slide.finished;
        } catch {} finally {
          slide.cancel();
        }
      }
    } finally {
      resetCardSwipe();
      cardStage.classList.remove('advancing');
      if (screen === 'result') {
        if (resultSource === 'batch-ceremony' && batchState) {
          resumeBatchAfterCeremony();
        } else if (revealQueue.length) {
          renderPerson(revealQueue.shift()!, 'home', true);
        } else {
          prepareNext();
        }
      }
    }
  }

  byId('againButton').addEventListener('click', () => {
    void advanceResult();
  });

  revealAllButton.addEventListener('click', () => {
    if (screen !== 'result' || !revealQueue.length || !openedBatch.length) return;
    if (revealAllButton.classList.contains('waiting') || cardStage.classList.contains('advancing')) return;
    const wasWaiting = ctaRow.classList.contains('waiting');
    const shownCountNow = Math.max(0, openedBatch.length - revealQueue.length);
    const startIndex = wasWaiting ? Math.max(0, shownCountNow - 1) : shownCountNow;
    sfx('tick');
    endCeremony();
    revealQueue = [];
    startBatchReveal(openedBatch, startIndex);
  });

  batchSkipButton.addEventListener('click', () => {
    sfx('tick');
    skipBatchRemaining();
  });

  batchDoneButton.addEventListener('click', () => {
    sfx('tick');
    clearBatchReveal();
    prepareNext();
  });

  batchGrid.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const fav = target?.closest<HTMLButtonElement>('[data-batch-fav]');
    if (fav && fav.dataset.batchFav) {
      const active = toggleFavorite(fav.dataset.batchFav, fav);
      updateFavoriteButton(fav, active);
      return;
    }
    if (!batchState || batchState.phase !== 'done') return;
    const open = target?.closest<HTMLButtonElement>('[data-batch-open]');
    if (!open || open.dataset.batchOpen === undefined) return;
    const person = batchState.cards[Number(open.dataset.batchOpen)];
    if (!person) return;
    batchScrollTop = mainViewport.scrollTop;
    sfx('flip');
    exitBatchMode();
    renderPerson(person, 'batch-detail', false);
  });

  {
    const view = views.result;
    let gesture: { id: number; x: number; y: number; horizontal: boolean } | null = null;
    let blockClickUntil = 0;
    view.addEventListener(
      'pointerdown',
      (e) => {
        if (!e.isPrimary || e.button !== 0 || !canAdvanceResult()) return;
        blockClickUntil = 0;
        resetCardSwipe();
        gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false };
      },
      { passive: true },
    );
    window.addEventListener(
      'pointermove',
      (e) => {
        if (gesture?.id !== e.pointerId) return;
        const dx = e.clientX - gesture.x;
        const dy = e.clientY - gesture.y;
        if (!gesture.horizontal) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
          if (Math.abs(dx) <= Math.abs(dy) * 1.25) {
            gesture = null;
            return;
          }
          gesture.horizontal = true;
        }
        if (motion.matches) return;
        card.classList.add('swiping');
        card.style.setProperty('--swipe-x', `${dx}px`);
        card.style.setProperty('--swipe-y', `${dy * 0.25}px`);
        card.style.setProperty('--swipe-angle', `${clamp(dx * 0.075, -12, 12)}deg`);
      },
      { passive: true },
    );
    const endSwipe = (e: PointerEvent) => {
      if (gesture?.id !== e.pointerId) return;
      const { x, y, horizontal } = gesture;
      const dx = e.clientX - x;
      const dy = e.clientY - y;
      gesture = null;
      const horizontalRelease = e.type === 'pointerup' && Math.abs(dx) > Math.abs(dy) * 1.5;
      if (horizontal || (horizontalRelease && Math.abs(dx) > 50)) {
        blockClickUntil = performance.now() + 400;
      }
      if (horizontalRelease && Math.abs(dx) > 50 && canAdvanceResult()) {
        void advanceResult(Math.sign(dx));
      } else {
        resetCardSwipe(horizontal);
      }
    };
    window.addEventListener('pointerup', endSwipe, { passive: true });
    window.addEventListener('pointercancel', endSwipe, { passive: true });
    view.addEventListener(
      'click',
      (e) => {
        if (e.detail && performance.now() < blockClickUntil) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
  }

  const pvp = createPvpController({
    container: byId('arenaView'),
    onPreviewCard(person) {
      renderPerson(person, 'arena', false);
    },
    sfx,
    nameOf,
  });

  const tower = createTowerController({
    container: byId('towerView'),
    onPreviewCard(person) {
      renderPerson(person, 'tower', false);
    },
    sfx,
    nameOf,
  });

  function showTower(): void {
    if (opening || chestBusy) return;
    if (screen === 'tower') {
      setDockOpen(false);
      return;
    }
    sfx('nav');
    show('tower');
    tower.open();
  }

  function showArena(): void {
    if (opening || chestBusy) return;
    if (screen === 'arena') {
      setDockOpen(false);
      return;
    }
    sfx('nav');
    show('arena');
    pvp.open();
  }

  const social = createSocialController({
    container: byId('socialView'),
    banner: byId<HTMLButtonElement>('broadcastBanner'),
    onBadgeChange(count) {
      socialBadge.hidden = count <= 0;
      socialBadge.textContent = count > 99 ? '99+' : String(count);
      dockMoreDot.hidden = count <= 0;
    },
    onPreviewCard(person, source, pastOwner) {
      if (source === 'broadcast') {
        broadcastReturnScreen = screen === 'result' ? broadcastReturnScreen : screen;
      }
      renderPerson(person, source, false, pastOwner);
    },
    onChallengeFriend(uid, name) {
      show('arena');
      pvp.open();
      void pvp.challengePlayer(uid, name);
    },
    sfx,
    nameOf,
  });

  function showSocial(): void {
    if (opening || chestBusy) return;
    if (screen === 'social') {
      setDockOpen(false);
      return;
    }
    sfx('nav');
    show('social');
    social.open();
  }

  byId('resultBack').addEventListener('click', () => {
    sfx('nav');
    if (resultSource === 'bag') {
      showBag();
    } else if (resultSource === 'binder') {
      showBinder();
    } else if (resultSource === 'social') {
      show('social');
      social.reopen();
    } else if (resultSource === 'arena') {
      show('arena');
      pvp.reopen();
    } else if (resultSource === 'tower') {
      show('tower');
      tower.reopen();
    } else if (resultSource === 'broadcast') {
      const target = broadcastReturnScreen;
      if (target === 'bag') showBag();
      else if (target === 'binder') showBinder();
      else if (target === 'social') {
        show('social');
        social.reopen();
      } else if (target === 'arena') {
        show('arena');
        pvp.reopen();
      } else if (target === 'market' || target === 'trophy') {
        show(target);
      } else {
        prepareNext();
      }
    } else if (resultSource === 'batch-detail' && batchState) {
      endCeremony();
      enterBatchMode();
      batchGrid.querySelectorAll<HTMLButtonElement>('[data-batch-fav]').forEach((btn) => {
        const key = btn.dataset.batchFav;
        if (key) updateFavoriteButton(btn, save.favorites.includes(key));
      });
      updateBatchHeader();
      mainViewport.scrollTop = batchScrollTop;
    } else {
      prepareNext();
    }
  });
  byId('homeButton').addEventListener('click', () => {
    setDockOpen(false);
    if (opening || chestBusy || screen === 'home') return;
    sfx('nav');
    prepareNext();
  });
  byId('bagButton').addEventListener('click', () => {
    setDockOpen(false);
    if (opening || chestBusy || screen === 'bag') return;
    sfx('nav');
    showBag();
  });
  byId('binderButton').addEventListener('click', () => {
    if (opening || chestBusy) return;
    if (screen === 'binder') {
      setDockOpen(false);
      return;
    }
    sfx('nav');
    showBinder();
  });
  byId('arenaButton').addEventListener('click', showArena);
  byId('towerButton').addEventListener('click', showTower);
  byId('socialButton').addEventListener('click', showSocial);
  byId('allTab').addEventListener('click', () => {
    if (collectionMode === 'binder') return;
    sfx('tick');
    const st = colState();
    st.filter = false;
    st.page = 0;
    renderBinder();
  });
  byId('favoritesTab').addEventListener('click', () => {
    if (collectionMode === 'binder') return;
    sfx('tick');
    const st = colState();
    st.filter = true;
    st.page = 0;
    renderBinder();
  });
  tierFilter.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-tier]');
    if (!button) return;
    const tier = Number(button.dataset.tier);
    sfx('tick');
    const st = colState();
    st.tier = st.tier === tier ? null : tier;
    st.page = 0;
    renderBinder();
  });
  statFilter.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-sort]');
    if (!button) return;
    const sort = button.dataset.sort as BinderSortKey;
    sfx('tick');
    const st = colState();
    if (st.sort === sort) {
      st.sort = null;
    } else {
      st.sort = sort;
      st.talentSort = null;
    }
    st.page = 0;
    renderBinder();
  });
  let talentComposing = false;
  talentSearchInput.addEventListener('compositionstart', () => {
    talentComposing = true;
  });
  talentSearchInput.addEventListener('compositionend', () => {
    talentComposing = false;
    colState().query = talentSearchInput.value;
    renderTalentSuggestions();
  });
  talentSearchInput.addEventListener('input', (event) => {
    colState().query = talentSearchInput.value;
    if (talentComposing || (event as InputEvent).isComposing) return;
    renderTalentSuggestions();
  });
  talentSearchInput.addEventListener('focus', () => {
    if (talentSearchInput.value.trim()) renderTalentSuggestions();
  });
  talentSearchInput.addEventListener('keydown', (event) => {
    if (talentComposing || event.isComposing || event.keyCode === 229) return;
    if (talentSuggest.hidden || !talentSuggestItems.length) {
      if (event.key === 'Escape') closeTalentSuggest();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      talentSuggestIndex = (talentSuggestIndex + 1) % talentSuggestItems.length;
      updateTalentSuggestHighlight();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      talentSuggestIndex =
        (talentSuggestIndex - 1 + talentSuggestItems.length) % talentSuggestItems.length;
      updateTalentSuggestHighlight();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const idx = talentSuggestItems[talentSuggestIndex];
      if (idx !== undefined) selectBinderTalent(idx);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeTalentSuggest();
    }
  });
  talentSuggest.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>(
      '[data-talent-pick]',
    );
    if (!button) return;
    selectBinderTalent(Number(button.dataset.talentPick));
  });
  document.addEventListener('pointerdown', (event) => {
    if (!talentSuggest.hidden && !talentSearch.contains(event.target as Node)) {
      closeTalentSuggest();
    }
  });
  talentChips.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const removeBtn = target?.closest<HTMLButtonElement>('[data-talent-remove]');
    if (removeBtn) {
      removeBinderTalent(Number(removeBtn.dataset.talentRemove));
      return;
    }
    const sortBtn = target?.closest<HTMLButtonElement>('[data-talent-sort]');
    if (sortBtn) {
      const idx = Number(sortBtn.dataset.talentSort);
      sfx('tick');
      const st = colState();
      if (st.talentSort === idx && st.sort === null) {
        st.talentSort = null;
      } else {
        st.talentSort = idx;
        st.sort = null;
      }
      st.page = 0;
      renderBinder();
    }
  });
  byId('binderPager').addEventListener('click', (event) => {
    const b = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-page]');
    if (!b || b.disabled) return;
    sfx('tick');
    colState().page += Number(b.dataset.page);
    renderBinder();
    mainViewport.scrollTop = 0;
    tabScroll[collectionMode] = 0;
  });
  byId('binderList').addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const favorite = target?.closest<HTMLButtonElement>('[data-favorite]');
    if (favorite && favorite.dataset.favorite) {
      if (collectionMode === 'binder') return;
      const active = toggleFavorite(favorite.dataset.favorite, favorite);
      if (colState().filter && !active) {
        renderBinder();
        byId('favoritesTab').focus({ preventScroll: true });
      } else {
        updateFavoriteButton(favorite, active);
        updateBinderCount();
      }
      return;
    }
    const scoreRank = target?.closest<HTMLButtonElement>('[data-score-rank]');
    if (scoreRank && scoreRank.dataset.scoreRank) {
      cardScoreDetails(loadCollectedPerson(scoreRank.dataset.scoreRank));
      return;
    }
    const entry = target?.closest<HTMLButtonElement>('[data-person]');
    if (entry && entry.dataset.person) {
      sfx('flip');
      renderPerson(loadCollectedPerson(entry.dataset.person), collectionMode);
    }
  });
  byId('favoriteButton').addEventListener('click', (event) => {
    if (
      !viewed ||
      resultSource === 'binder' ||
      resultSource === 'social' ||
      resultSource === 'broadcast' ||
      resultSource === 'arena' ||
      resultSource === 'tower'
    ) {
      return;
    }
    toggleFavorite(personKey(viewed), event.currentTarget as HTMLElement);
    favoriteState();
  });
  byId('soundButton').addEventListener('click', () => {
    save.sound = !save.sound;
    commitSave({ type: 'settings.sound', payload: { sound: save.sound } });
    updateSound();
    counters();
    if (save.sound) sfx('tick');
    else suspendAudioContext();
  });

  function cardTarget(event: MouseEvent): Element {
    const rawTarget = event.target as Element;
    if (rawTarget.closest('button')) return rawTarget;
    const x = event.clientX;
    const y = event.clientY;
    let best: HTMLButtonElement | null = null;
    let area = Infinity;
    for (const button of Array.from(card.querySelectorAll('button'))) {
      const r = button.getBoundingClientRect();
      if (
        x >= r.left - 3 &&
        x <= r.right + 3 &&
        y >= r.top - 3 &&
        y <= r.bottom + 3 &&
        r.width * r.height < area
      ) {
        best = button;
        area = r.width * r.height;
      }
    }
    return best ?? rawTarget;
  }

  card.addEventListener('click', (event) => {
    const target = cardTarget(event);
    if (target.closest('[data-more-tags]')) {
      allTags();
      return;
    }
    if (target.closest('[data-life-rank]')) {
      lifeDetails(viewed);
      return;
    }
    const tag = target.closest<HTMLElement>('[data-ability]');
    if (tag) abilityDetails(Number(tag.dataset.ability));
    const attribute = target.closest<HTMLElement>('[data-attribute]');
    if (attribute) attributeDetails(Number(attribute.dataset.attribute));
  });

  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    ) {
      if (dialogBack) {
        const back = dialogBack;
        dialogBack = null;
        back();
      } else {
        dialog.close();
      }
    }
  });
  dialog.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const tag = target?.closest<HTMLElement>('#dialogBody [data-ability]');
    if (tag) {
      const fromList = !!target?.closest('.all-tags');
      abilityDetails(Number(tag.dataset.ability), fromList ? allTags : null);
    }
  });
  dialog.addEventListener('cancel', (event) => {
    if (dialogBack) {
      event.preventDefault();
      const back = dialogBack;
      dialogBack = null;
      back();
    }
  });
  dialog.addEventListener('close', () => {
    if (returnFocus?.isConnected && returnFocus instanceof HTMLElement) {
      returnFocus.focus({ preventScroll: true });
    }
  });

  function updateAgain(source: ResultSource): void {
    const label = byId('againLabel');
    const dots = byId('againDots');
    byId('resultBack').hidden = source === 'home' || source === 'batch-ceremony';
    const resultProgress = byId('resultProgress');
    if (source === 'batch-ceremony' && batchState) {
      byId('againButton').classList.remove('pack-progress');
      resultProgress.hidden = false;
      const shown = batchState.nextIndex + 1;
      const total = batchState.cards.length;
      resultProgress.textContent = `${shown} / ${total}`;
      label.textContent = shown < total ? '继续展开' : '查看全部';
      dots.innerHTML = '';
      revealAllButton.hidden = true;
      return;
    }
    const multiCard = source === 'home' && revealTotal > 1;
    byId('againButton').classList.toggle('pack-progress', multiCard);
    resultProgress.hidden = !multiCard;
    revealAllButton.hidden = !(source === 'home' && revealQueue.length > 0);
    if (multiCard) {
      const shown = revealTotal - revealQueue.length;
      resultProgress.textContent = `${shown} / ${revealTotal}`;
      label.textContent = revealQueue.length ? '下一张' : '下一包';
      dots.innerHTML =
        revealTotal <= 12
          ? Array.from(
              { length: revealTotal },
              (_, i) => `<i class="${i < shown ? 'on' : ''}"></i>`,
            ).join('')
          : '';
      return;
    }
    label.textContent = '下一包';
    dots.innerHTML = '';
  }

  /* ---------- market ---------- */
  function updateMarketDot(): void {
    const m = marketState();
    const free =
      (goldTaken(m) ? 0 : 1) +
      (baseLeft(m) ? 0 : 1) +
      m.offers.length -
      m.claimed.length;
    const button = byId('marketButton');
    let badgeEl = button.querySelector<HTMLElement>('.entry-badge');
    if (!badgeEl) {
      badgeEl = document.createElement('i');
      badgeEl.className = 'entry-badge';
      button.querySelector('.entry-icon')!.appendChild(badgeEl);
    }
    badgeEl.textContent = String(free);
    badgeEl.hidden = !free;
    button.classList.toggle('nudge', free > 0);
  }
  setInterval(() => {
    if (screen === 'home') updateMarketDot();
  }, 60000);

  let marketTimer: ReturnType<typeof setInterval> | 0 = 0;
  let marketRestockInFlight = false;
  let marketClaimInFlight = false;

  function syncMarketFromServer(): void {
    if (!isAuthorityOnline() || marketRestockInFlight) return;
    marketRestockInFlight = true;
    void authorityTransport!
      .restockMarket()
      .then((res) => {
        marketRestockInFlight = false;
        save.market = res.market;
        if (screen === 'market') renderMarket(res.market);
        updateMarketDot();
      })
      .catch(() => {
        marketRestockInFlight = false;
      });
  }

  function tickMarket(): void {
    const now = Date.now();
    const m = marketState(now);
    if (isAuthorityOnline() && (m.slot !== '15m#' + shelfSlot(now) || m.offers.length !== 6)) {
      syncMarketFromServer();
      return;
    }
    if (byId('marketGrid').dataset.slot !== m.slot) {
      renderMarket(m);
      return;
    }
    const shelfEnd = (shelfSlot(now) + 1) * SHELF_INTERVAL;
    const padTime = (s: number) =>
      [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
        .map((v) => String(v).padStart(2, '0'))
        .join(':');
    byId('marketTimer').innerHTML = `货架重置 <b>${padTime(Math.ceil((shelfEnd - now) / 1000))}</b>`;
    const left = baseLeft(m);
    const box = document.getElementById('baseOffer');
    if (box && box.classList.contains('taken') !== left > 0) renderBaseOffer();
    else if (left) {
      const baseTimer = document.getElementById('baseTimer');
      if (baseTimer) baseTimer.innerHTML = `重置 <b>${padTime(Math.ceil(left / 1000))}</b>`;
    }
  }

  const FREE_CLAIM_LABEL = '免费领取<i class="entry-badge" aria-hidden="true">1</i>';

  function renderBaseOffer(): void {
    const left = baseLeft(marketState());
    let box = document.getElementById('baseOffer');
    if (!box) {
      box = document.createElement('div');
      box.id = 'baseOffer';
      byId('marketFree').after(box);
    }
    const oldCanvas = box.querySelector('canvas');
    if (oldCanvas) unmountMiniPack(oldCanvas);
    box.className = 'offer free base' + (left ? ' taken' : '');
    box.innerHTML = `<div class="offer-pack"><canvas data-mini="${BASE_GIFT}" aria-hidden="true"></canvas></div><div class="free-side"><div class="offer-name">${packKind(BASE_GIFT).name}<span> ×${BASE_GIFT_N}</span></div><p class="market-timer free-timer" id="baseTimer">${left ? '' : '&nbsp;'}</p><button type="button" class="claim" data-base ${left ? 'disabled' : ''}>${left ? '已领取' : FREE_CLAIM_LABEL}</button></div>`;
    mountMiniPack(box.querySelector('canvas')!, BASE_GIFT, 1.1, 0.05);
  }

  function renderMarket(state: MarketState = marketState()): void {
    const gold = goldTaken(state);
    const free = byId('marketFree');
    const grid = byId('marketGrid');
    free.querySelectorAll('canvas').forEach(unmountMiniPack);
    grid.querySelectorAll('canvas').forEach(unmountMiniPack);
    free.innerHTML = `<div class="offer free famous-offer${gold ? ' locked' : ''}"><div class="offer-pack"><canvas data-mini="${MARKET_FREE}" aria-hidden="true"></canvas></div><div class="free-side"><div class="offer-name">${packKind(MARKET_FREE).name}</div><p class="market-timer free-timer" id="freeTimer">${goldNeed(state)}级可免费领取</p><button type="button" class="claim" data-free ${gold ? 'disabled' : ''}>${FREE_CLAIM_LABEL}</button></div></div>`;
    mountMiniPack(free.querySelector('canvas')!, MARKET_FREE, 0.4, -0.05);
    renderBaseOffer();
    grid.dataset.slot = state.slot;
    grid.innerHTML = state.offers
      .map((key, i) => {
        const taken = state.claimed.includes(i);
        const kind = packKind(key);
        return `<div class="offer shelf-${shelfOf(key)}${kind.famous ? ' famous-offer' : ''}${taken ? ' taken' : ''}" style="--i:${i}"><div class="offer-pack"><canvas data-mini="${key}" aria-hidden="true"></canvas></div><div class="offer-name">${kind.name}</div><button type="button" class="claim" data-claim="${i}" ${taken ? 'disabled' : ''}>${taken ? '已领取' : '领取'}</button></div>`;
      })
      .join('');
    grid.querySelectorAll<HTMLCanvasElement>('[data-mini]').forEach((c, i) =>
      mountMiniPack(c, c.dataset.mini!, i * 1.3, i % 2 ? 0.06 : -0.06),
    );
    tickMarket();
    updateMarketDot();
  }

  function animateMarketClaim(button: HTMLElement, tier: number): HTMLElement {
    const offer = button.closest<HTMLElement>('.offer')!;
    offer.classList.add('claiming');
    const r = offer.querySelector('.offer-pack')!.getBoundingClientRect();
    floatDots(r.x + r.width / 2, r.y + r.height / 2, tier, 26, r.width * 0.4);
    return offer;
  }

  async function claimGoldPack(button: HTMLButtonElement, state: MarketState): Promise<void> {
    if (goldTaken(state) || marketClaimInFlight) return;
    if (isAuthorityOnline()) {
      marketClaimInFlight = true;
      const origHtml = button.innerHTML;
      button.disabled = true;
      button.classList.add('is-loading');
      button.textContent = '领取中…';
      try {
        const res = await authorityTransport!.claimMarket('gold');
        save.packs[res.packKey] = res.packCount;
        save.market = res.market;
        save.freeUsed = res.freeUsed;
        applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
        sfx('claim');
        const offer = animateMarketClaim(button, SHELF_TIER.gold);
        button.classList.remove('is-loading');
        button.innerHTML = origHtml;
        byId('freeTimer').textContent = goldNeed(res.market) + '级可免费领取';
        setTimeout(() => {
          offer.classList.remove('claiming');
          const locked = goldTaken(res.market);
          offer.classList.toggle('locked', locked);
          button.disabled = locked;
        }, 520);
        updateMarketDot();
        counters();
      } catch (err) {
        button.classList.remove('is-loading');
        button.innerHTML = origHtml;
        button.disabled = goldTaken(marketState());
        showRpcNotice(err instanceof GameClientError ? err.message : '领取失败，请重试');
      } finally {
        marketClaimInFlight = false;
      }
      return;
    }
    state.goldClaimLevel = goldNeed(state);
    save.packs[MARKET_FREE] = (save.packs[MARKET_FREE] ?? 0) + 1;
    sfx('claim');
    trophyBump('market');
    const offer = animateMarketClaim(button, SHELF_TIER.gold);
    button.disabled = true;
    byId('freeTimer').textContent = goldNeed(state) + '级可免费领取';
    setTimeout(() => {
      offer.classList.remove('claiming');
      const locked = goldTaken(state);
      offer.classList.toggle('locked', locked);
      button.disabled = locked;
    }, 520);
    updateMarketDot();
  }

  function showMarket(): void {
    setDockOpen(false);
    if (opening || chestBusy || screen === 'market') return;
    sfx('nav');
    renderMarket();
    show('market');
    if (isAuthorityOnline()) syncMarketFromServer();
    if (marketTimer) clearInterval(marketTimer);
    marketTimer = setInterval(() => {
      if (screen === 'market') tickMarket();
      else if (marketTimer) clearInterval(marketTimer);
    }, 1000);
  }

  byId('marketButton').addEventListener('click', showMarket);
  byId('marketView').addEventListener('click', async (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>(
      '[data-claim],[data-free],[data-base]',
    );
    if (!button || button.disabled || marketClaimInFlight) return;
    const state = marketState();
    if ('free' in button.dataset) {
      void claimGoldPack(button, state);
      return;
    }
    if ('base' in button.dataset) {
      if (baseLeft(state)) return;
      if (isAuthorityOnline()) {
        marketClaimInFlight = true;
        const origHtml = button.innerHTML;
        button.disabled = true;
        button.classList.add('is-loading');
        button.textContent = '领取中…';
        try {
          const res = await authorityTransport!.claimMarket('base');
          save.packs[res.packKey] = res.packCount;
          save.market = res.market;
          applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
          sfx('claim');
          const offer = animateMarketClaim(button, 0);
          button.classList.remove('is-loading');
          button.textContent = '已领取';
          setTimeout(() => {
            offer.classList.add('taken');
            tickMarket();
          }, 520);
          updateMarketDot();
          counters();
        } catch (err) {
          button.classList.remove('is-loading');
          button.innerHTML = origHtml;
          button.disabled = false;
          showRpcNotice(err instanceof GameClientError ? err.message : '领取失败，请重试');
        } finally {
          marketClaimInFlight = false;
        }
        return;
      }
      state.baseAt = Date.now();
      save.packs[BASE_GIFT] = (save.packs[BASE_GIFT] ?? 0) + BASE_GIFT_N;
      sfx('claim');
      trophyBump('market');
      const offer = animateMarketClaim(button, 0);
      button.disabled = true;
      button.textContent = '已领取';
      setTimeout(() => {
        offer.classList.add('taken');
        tickMarket();
      }, 520);
      updateMarketDot();
      return;
    }
    if (button.closest<HTMLElement>('#marketGrid')?.dataset.slot !== state.slot) {
      if (isAuthorityOnline()) syncMarketFromServer();
      else renderMarket(state);
      return;
    }
    const i = Number(button.dataset.claim);
    const key = state.offers[i];
    if (!key || state.claimed.includes(i)) return;
    if (isAuthorityOnline()) {
      marketClaimInFlight = true;
      const origText = button.textContent ?? '领取';
      button.disabled = true;
      button.classList.add('is-loading');
      button.textContent = '领取中…';
      try {
        const res = await authorityTransport!.claimMarket('offer', i);
        save.packs[res.packKey] = res.packCount;
        save.market = res.market;
        save.freeUsed = res.freeUsed;
        applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
        sfx('claim');
        const offer = animateMarketClaim(button, SHELF_TIER[shelfOf(res.packKey)] ?? 0);
        button.classList.remove('is-loading');
        button.textContent = '已领取';
        setTimeout(() => offer.classList.add('taken'), 520);
        updateMarketDot();
        counters();
      } catch (err) {
        button.classList.remove('is-loading');
        button.textContent = origText;
        button.disabled = false;
        showRpcNotice(err instanceof GameClientError ? err.message : '领取失败，请重试');
      } finally {
        marketClaimInFlight = false;
      }
      return;
    }
    state.claimed.push(i);
    const k = key.split(':')[0]!;
    if ((k === 'past' || k === 'namesake') && !save.freeUsed.includes(k)) {
      save.freeUsed.push(k);
    }
    save.packs[key] = (save.packs[key] ?? 0) + 1;
    sfx('claim');
    trophyBump('market');
    const offer = animateMarketClaim(button, SHELF_TIER[shelfOf(key)] ?? 0);
    button.disabled = true;
    button.textContent = '已领取';
    setTimeout(() => offer.classList.add('taken'), 520);
    updateMarketDot();
  });

  /* ---------- pack tray ---------- */
  const shownCount = (key: string): number =>
    Math.max(0, (save.packs[key] ?? 0) - (chestIncoming[key] ?? 0));
  const packCountLabel = (key: string): string => '×' + shownCount(key);

  function ownedPacks(): string[] {
    const keys = Object.keys(save.packs).filter((key) => (save.packs[key] ?? 0) > 0);
    return keys.includes('base:1') ? ['base:1', ...keys.filter((k) => k !== 'base:1')] : keys;
  }

  const hasPack = (): boolean => (save.packs[save.currentPack] ?? 0) > 0;

  function renderTray(): void {
    const others = ownedPacks().filter((key) => key !== save.currentPack);
    const wanted = new Set(others);
    const existing = new Map(
      Array.from(tray.children).map((slot) => [
        (slot as HTMLElement).dataset.pack!,
        slot as HTMLElement,
      ]),
    );
    let added = false;
    trayWrap.hidden = false;
    trayWrap.classList.toggle('tray-none', !others.length);
    for (const [key, slot] of existing) {
      if (wanted.has(key)) continue;
      const canvas = slot.querySelector('canvas');
      unmountMiniPack(canvas);
      slot.remove();
      existing.delete(key);
    }
    for (let i = 0; i < others.length; i++) {
      const key = others[i]!;
      let slot = existing.get(key);
      if (!slot) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tray-pack tray-new';
        btn.setAttribute('role', 'listitem');
        btn.dataset.pack = key;
        btn.setAttribute('aria-label', packKind(key).name + ' ' + packCards(key) + '张');
        btn.innerHTML = `<span class="tray-art"><canvas data-mini="${key}" aria-hidden="true"></canvas></span><b class="tray-count"></b>`;
        btn.addEventListener('animationend', (e) => {
          if (e.target === btn && e.animationName === 'tray-pack-in') {
            btn.classList.remove('tray-new');
          }
        });
        btn.addEventListener('animationend', (e) => {
          if (e.target === btn && e.animationName === 'tray-landed') {
            btn.classList.remove('landed');
          }
        });
        tray.insertBefore(btn, tray.children[i] || null);
        mountMiniPack(btn.querySelector('canvas')!, key, i * 1.7, i % 2 ? 0.07 : -0.07);
        slot = btn;
        added = true;
      } else if (tray.children[i] !== slot) {
        tray.insertBefore(slot, tray.children[i] || null);
      }
      if (slot.style.getPropertyValue('--i') !== String(i)) {
        slot.style.setProperty('--i', String(i));
      }
      const count = slot.querySelector<HTMLElement>('.tray-count')!;
      const label = packCountLabel(key);
      const visibility = shownCount(key) ? '' : 'hidden';
      if (count.textContent !== label) count.textContent = label;
      if (slot.style.visibility !== visibility) slot.style.visibility = visibility;
    }
    if (added) warmPackLabels(ownedPacks());
    renderPile();
    kickMini();
  }

  function renderPile(): void {
    const key = save.currentPack;
    const total = shownCount(key);
    const chip = byId('pileCount');
    chip.hidden = false;
    if (chip.textContent !== '×' + total) chip.textContent = '×' + total;
    stage.classList.toggle('no-packs', total < 1);
    const canOpenAll = isBasePack(key) && total > 1;
    openAllButton.hidden = !canOpenAll;
    if (canOpenAll) {
      const text = `全部开启 ×${total}`;
      if (openAllButton.textContent !== text) openAllButton.textContent = text;
    }
  }

  function syncCurrentPack(): void {
    if (!save.packs[save.currentPack]) {
      const next = ownedPacks()[0] ?? 'base:1';
      if (next !== save.currentPack) {
        save.currentPack = next;
        if (isAuthorityOnline()) {
          void authorityTransport!.selectPack(next).catch(() => undefined);
        }
      }
    }
    if (pack3d.packKey !== save.currentPack) {
      pack3d.packKey = save.currentPack;
      paintPackTextures();
      wakePack();
    }
    renderTray();
  }

  let trayDrag: { id: number; startX: number; startScroll: number; moved: boolean } | null = null;
  let traySuppressClick = false;

  tray.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    if (tray.scrollWidth <= tray.clientWidth) return;
    trayDrag = {
      id: event.pointerId,
      startX: event.clientX,
      startScroll: tray.scrollLeft,
      moved: false,
    };
  });

  tray.addEventListener('pointermove', (event) => {
    if (!trayDrag || trayDrag.id !== event.pointerId) return;
    const dx = event.clientX - trayDrag.startX;
    if (!trayDrag.moved) {
      if (Math.abs(dx) < 5) return;
      trayDrag.moved = true;
      tray.classList.add('dragging');
      try {
        tray.setPointerCapture(event.pointerId);
      } catch {}
    }
    tray.scrollLeft = trayDrag.startScroll - dx;
  });

  const endTrayDrag = (event: PointerEvent): void => {
    if (!trayDrag || trayDrag.id !== event.pointerId) return;
    const moved = trayDrag.moved;
    trayDrag = null;
    tray.classList.remove('dragging');
    if (tray.hasPointerCapture(event.pointerId)) {
      try {
        tray.releasePointerCapture(event.pointerId);
      } catch {}
    }
    if (moved) {
      traySuppressClick = true;
      window.setTimeout(() => {
        traySuppressClick = false;
      }, 0);
    }
  };
  tray.addEventListener('pointerup', endTrayDrag);
  tray.addEventListener('pointercancel', endTrayDrag);
  tray.addEventListener('lostpointercapture', endTrayDrag);

  tray.addEventListener(
    'wheel',
    (event) => {
      if (tray.scrollWidth <= tray.clientWidth) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        tray.scrollLeft += event.deltaY;
        event.preventDefault();
      }
    },
    { passive: false },
  );

  tray.addEventListener('click', (event) => {
    if (traySuppressClick) {
      traySuppressClick = false;
      event.preventDefault();
      return;
    }
    const item = (event.target as Element | null)?.closest<HTMLElement>('[data-pack]');
    if (!item || swapping || opening || grip || progress > 0) return;
    const key = item.dataset.pack!;
    const old = save.currentPack;
    const trayCanvas = item.querySelector('canvas')!;
    swapping = true;
    sfx('flip');
    try {
      const fromMini =
        [...miniPack.items].find((m) => m.canvas === trayCanvas) || { phase: 0, roll: 0 };
      const trayRect = trayCanvas.getBoundingClientRect();
      save.currentPack = key;
      if (isAuthorityOnline()) {
        if (pending) parkPending();
        void authorityTransport!
          .selectPack(key)
          .then((res) => {
            save.currentPack = res.currentPack;
            save.pending = res.pending;
            save.parked = res.parked;
            pending = savedPending();
          })
          .catch(() => undefined);
      } else {
        if (pending) parkPending();
      }
      const reveal = () => {
        stage.classList.remove('swapping');
        trayCanvas.style.visibility = '';
        swapping = false;
      };
      item.dataset.pack = old;
      trayCanvas.dataset.mini = old;
      item.querySelector('.tray-count')!.textContent = packCountLabel(old);
      item.setAttribute('aria-label', packKind(old).name + ' ' + packCards(old) + '张');
      if ('canvas' in fromMini) {
        fromMini.key = old;
        fromMini.drawnAt = null;
        kickMini();
      }
      pack3d.packKey = key;
      paintPackTextures();
      wakePack();
      renderPile();
      const toMini = fromMini;
      const ok =
        !motion.matches &&
        pack3d.ok &&
        pack3d.canvas &&
        runPackSwap({
          outKey: old,
          inKey: key,
          bigCanvas: pack3d.canvas,
          trayCanvas,
          trayRect,
          fromMini: { phase: fromMini.phase, roll: fromMini.roll },
          toMini,
          onStart: () => {
            stage.classList.add('swapping');
            trayCanvas.style.visibility = 'hidden';
          },
          onEnd: reveal,
        });
      if (!ok) reveal();
    } catch (e) {
      console.warn('Pack selection interrupted', e);
      swap3d.finish?.();
      swapping = false;
      stage.classList.remove('swapping');
      trayCanvas.style.visibility = '';
      try {
        syncCurrentPack();
      } catch {}
    }
  });

  /* ---------- gift transfer (赠送暂存 · 1小时超时退回 · 赠送码/图片领取) ---------- */
  const shareButton = byId('shareButton');
  shareButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="10" width="17" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M2.5 7.5h19v2.5h-19zM12 7.5v13M12 7.5c-2.6 0-4.5-1.2-4.5-2.8 0-1.1.9-1.9 2-1.9 1.5 0 2.5 1.8 2.5 4.7zm0 0c2.6 0 4.5-1.2 4.5-2.8 0-1.1-.9-1.9-2-1.9-1.5 0-2.5 1.8-2.5 4.7z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg><span>赠送</span>`;
  let sharePicture: HTMLCanvasElement | null = null;
  let giftTransport: GiftTransport | null = null;
  let unsubGiftEvent: (() => void) | null = null;
  let giftDialogMode: 'none' | 'send-confirm' | 'poster' | 'claim' | 'sent' | 'claim-preview' = 'none';
  let giftSendTarget: { key: string; person: PersonSnapshot; displayName: string } | null = null;
  let giftClaimPreview: { transfer: GiftTransferDTO; alreadyOwned: boolean } | null = null;
  let giftSentCache: GiftTransferDTO[] = [];
  let giftCountdownTimer: ReturnType<typeof setInterval> | null = null;

  const giftToastEl = document.createElement('div');
  giftToastEl.className = 'gift-toast';
  giftToastEl.setAttribute('role', 'status');
  giftToastEl.hidden = true;
  document.body.appendChild(giftToastEl);
  let giftToastTimer: ReturnType<typeof setTimeout> | null = null;

  function showGiftToast(text: string): void {
    giftToastEl.textContent = text;
    giftToastEl.hidden = false;
    void giftToastEl.offsetWidth;
    giftToastEl.classList.add('in');
    if (giftToastTimer) clearTimeout(giftToastTimer);
    giftToastTimer = setTimeout(() => {
      giftToastEl.classList.remove('in');
      giftToastTimer = setTimeout(() => {
        giftToastEl.hidden = true;
        giftToastTimer = null;
      }, 240);
    }, 3800);
  }

  function escHtml(s: string): string {
    return String(s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
    );
  }

  function formatGiftRemain(expiresAt: number): string {
    const leftMs = Math.max(0, expiresAt - Date.now());
    if (leftMs <= 0) return '即将退回';
    const totalSec = Math.ceil(leftMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function isCardInArenaLineup(key: string): boolean {
    const atk = save.pvp?.attackLineup ?? [];
    const def = save.pvp?.defenseLineup ?? [];
    return atk.some((s) => s.key === key) || def.some((s) => s.key === key);
  }

  function giftErrorText(err: unknown): string {
    if (err instanceof GameClientError) {
      switch (err.code) {
        case 'CARD_IN_LINEUP':
          return '该卡正在竞技场阵容中，请先移出阵容再赠送';
        case 'GIFT_CLAIMED':
          return '该赠送码已被其他人领取';
        case 'GIFT_EXPIRED':
          return '该赠送码已超过 1 小时，卡片已退回原主人';
        case 'GIFT_SELF':
          return '不能领取自己赠送的卡片';
        case 'ALREADY_OWNED':
          return '你已经拥有这张卡了';
        case 'NOT_FOUND':
          return '未找到该赠送码，请核对后重试';
        case 'UNAUTHORIZED':
          return '请先登录在线账号';
        case 'DISCONNECTED':
        case 'TIMEOUT':
          return '网络连接中断，请稍后再试';
        default:
          return '操作失败，请稍后再试';
      }
    }
    return '操作失败，请稍后再试';
  }

  function clearGiftCountdown(): void {
    if (giftCountdownTimer) {
      clearInterval(giftCountdownTimer);
      giftCountdownTimer = null;
    }
  }

  function startGiftCountdown(): void {
    clearGiftCountdown();
    giftCountdownTimer = setInterval(() => {
      if (!dialog.open) {
        clearGiftCountdown();
        return;
      }
      const nodes = dialog.querySelectorAll<HTMLElement>('[data-gift-exp]');
      if (!nodes.length) return;
      let anyExpired = false;
      nodes.forEach((el) => {
        const exp = Number(el.dataset.giftExp || 0);
        if (exp <= Date.now()) anyExpired = true;
        const prefix = el.dataset.giftPrefix ?? '';
        el.textContent = `${prefix}${formatGiftRemain(exp)}`;
      });
      if (anyExpired && giftDialogMode === 'sent') {
        void loadSentGiftsPanel();
      }
    }, 1000);
  }

  dialog.addEventListener('close', () => {
    clearGiftCountdown();
    giftDialogMode = 'none';
  });

  function resolveTransferPerson(transfer: GiftTransferDTO): PersonSnapshot {
    return applyWish(loadPerson(transfer.cardKey), transfer.wishId ?? 0);
  }

  function simulateExpForTier(tier: number): { level: LevelDTO; chests: number } {
    const lv = save.level?.lv ?? 1;
    let charge = save.level?.charge ?? 0;
    let tints = [...(save.level?.tints ?? [])];
    let nextLv = lv;
    let chests = save.chests ?? 0;
    const up = () => {
      charge = 0;
      nextLv++;
      tints = [];
      chests++;
    };
    for (let n = LEVEL_CHARGE[tier] ?? 0; n > 0; n--) {
      if (charge >= LEVEL_CELLS) up();
      charge++;
      tints.push(tier);
    }
    if (charge >= LEVEL_CELLS) up();
    return { level: { lv: nextLv, charge, tints }, chests };
  }

  function openGiftOnlineRequired(title: string, msg: string): void {
    giftDialogMode = 'none';
    openDialog(
      title,
      `<p class="gift-lead">${escHtml(msg)}</p><div class="share-actions"><button type="button" class="claim" data-gift="login">登录在线账号</button></div>`,
    );
  }

  function openSentGiftPoster(transfer: GiftTransferDTO, back: (() => void) | null = null): void {
    const person = resolveTransferPerson(transfer);
    const displayName = tr(nameOf(person));
    sharePicture = giftPicture(person, transfer.code, displayName);
    giftDialogMode = 'poster';
    openDialog(
      '赠送码已生成',
      `<p class="share-sub">将图片或赠送码发给好友，对方领取后将获得这张卡</p><img class="share-picture" alt="" src="${sharePicture.toDataURL('image/png')}"><p class="share-code">${escHtml(transfer.code)}</p><p class="gift-meta" data-gift-exp="${transfer.expiresAt}" data-gift-prefix="剩余有效时间：">剩余有效时间：${formatGiftRemain(transfer.expiresAt)}</p><div class="share-actions"><button type="button" class="claim" data-share="save">保存图片</button><button type="button" data-share="copy" data-code="${escHtml(transfer.code)}">复制赠送码</button></div><p class="share-note">卡片已暂存，期间不可撤回；超过 1 小时无人领取将自动退回你的背包，可随时在首页「礼物 → 我送出的」查看</p>`,
      back,
    );
    startGiftCountdown();
  }

  function openGiftSendConfirm(person: PersonSnapshot): void {
    const key = personKey(person);
    const displayName = byId('personName').textContent || tr(nameOf(person));
    giftSendTarget = { key, person, displayName };
    giftDialogMode = 'send-confirm';
    openDialog(
      '确认赠送卡片',
      `<div class="gift-confirm-card"><strong>${escHtml(displayName)}</strong><span>${RARITIES[person.tier]!.key} · ${person.score}</span></div><div class="gift-warn-box"><p>• 赠送后该卡将立即从你的背包中移出（图鉴记录仍会保留），并暂存在礼物系统中。</p><p>• 暂存期间<strong>不允许撤回</strong>，仅限 1 名其他玩家凭赠送码或分享图领取。</p><p>• 若超过 <strong>1 小时</strong>无人领取，卡片会自动退回你的背包。</p></div><div class="share-actions"><button type="button" class="claim" data-gift="cancel-dialog" style="background:#efe8d8;color:var(--ink)">取消</button><button type="button" class="claim" data-gift="confirm-send">确认赠送</button></div><p class="gift-message" id="giftMessage" role="status"></p>`,
    );
  }

  async function executeGiftSend(button: HTMLButtonElement): Promise<void> {
    const target = giftSendTarget;
    if (!target || !giftTransport?.isOnline() || button.disabled) return;
    button.disabled = true;
    const msgEl = document.getElementById('giftMessage');
    if (msgEl) msgEl.textContent = '正在生成赠送码…';
    try {
      const res = await giftTransport.sendGift(target.key);
      giftSendTarget = null;
      // 同步移除本地存档背包中的该卡（图鉴 codex 保留，服务端已权威扣卡并更新 rev，此处不重复 commitSave）
      if (!save.codex.includes(target.key)) save.codex.push(target.key);
      const kIdx = save.keys.indexOf(target.key);
      if (kIdx >= 0) save.keys.splice(kIdx, 1);
      const fIdx = save.favorites.indexOf(target.key);
      if (fIdx >= 0) save.favorites.splice(fIdx, 1);
      const gIdx = (save.gifted ?? []).indexOf(target.key);
      if (gIdx >= 0) save.gifted.splice(gIdx, 1);
      save.trophy!.n.shares = (save.trophy!.n.shares ?? 0) + 1;
      syncTrophyFromSave();
      counters();
      if (screen === 'result' && viewed && personKey(viewed) === target.key) {
        viewed = null;
        showBag();
      } else if (screen === 'bag' || screen === 'binder') {
        renderBinder();
      }
      pvp.onSaveReloaded();
      sfx('flip');
      openSentGiftPoster(res.transfer);
    } catch (err) {
      button.disabled = false;
      if (msgEl) msgEl.textContent = giftErrorText(err);
    }
  }

  shareButton.addEventListener('click', () => {
    if (!viewed) return;
    const key = personKey(viewed);
    if (isNamesakeCard(key)) return;
    if (!giftTransport?.isOnline()) {
      openGiftOnlineRequired('赠送', '卡片赠送功能需要登录在线账号后使用，请先登录。');
      return;
    }
    if (isCardInArenaLineup(key)) {
      giftDialogMode = 'none';
      openDialog(
        '无法赠送',
        `<p class="gift-lead">这张卡正在竞技场阵容中</p><div class="gift-warn-box"><p>请先前往「更多 → 对战 → 编队」将其从进攻与防守阵容中移出，然后再进行赠送。</p></div><div class="share-actions"><button type="button" class="claim" data-gift="go-arena">前往编队</button></div>`,
      );
      return;
    }
    openGiftSendConfirm(viewed);
  });

  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    dialog.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {}
    area.remove();
    return ok;
  }

  function savePicture(canvas: HTMLCanvasElement, button: HTMLButtonElement): void {
    const failed = () => {
      button.textContent = '长按图片保存';
    };
    canvas.toBlob(async (blob) => {
      if (!blob) {
        failed();
        return;
      }
      const file = new File([blob], 'card.png', { type: 'image/png' });
      try {
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file] });
          return;
        }
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === 'AbortError') return;
      }
      if (window.self !== window.top) {
        failed();
        return;
      }
      try {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'card.png';
        dialog.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch {
        failed();
      }
    }, 'image/png');
  }

  function giftTabsHtml(active: 'claim' | 'sent'): string {
    return `<div class="gift-tabs" role="tablist"><button type="button" class="gift-tab${active === 'claim' ? ' is-active' : ''}" data-gift-tab="claim">领取礼物</button><button type="button" class="gift-tab${active === 'sent' ? ' is-active' : ''}" data-gift-tab="sent">我送出的</button></div>`;
  }

  function openGift(tab: 'claim' | 'sent' = 'claim'): void {
    giftClaimPreview = null;
    if (!giftTransport?.isOnline()) {
      openGiftOnlineRequired('礼物', '赠送与领取礼物需要登录在线账号，请先登录。');
      return;
    }
    if (tab === 'sent') {
      giftDialogMode = 'sent';
      openDialog('礼物', `${giftTabsHtml('sent')}<p class="gift-sent-empty">正在加载赠送记录…</p>`);
      void loadSentGiftsPanel();
      return;
    }
    giftDialogMode = 'claim';
    openDialog(
      '礼物',
      `${giftTabsHtml('claim')}<p class="gift-lead">输入他人赠送的 8 位代码，或导入赠送图片领取卡片</p><textarea class="gift-input" id="giftInput" rows="2" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="粘贴赠送码，例如 ABCD-EFGH"></textarea><div class="share-actions"><button type="button" class="claim" data-gift="photo">从相册导入</button><button type="button" class="claim" data-gift="claim">查询领取</button></div><p class="gift-quota">不限每日领取次数 · 同一赠送码仅限 1 人领取</p><p class="gift-message" id="giftMessage" role="status"></p><input type="file" id="giftFile" accept="image/*" hidden>`,
    );
  }

  async function loadSentGiftsPanel(): Promise<void> {
    if (!giftTransport?.isOnline()) return;
    try {
      const { pending, history } = await giftTransport.listGifts();
      if (!dialog.open || giftDialogMode !== 'sent') return;
      giftSentCache = pending;
      const parts: string[] = [giftTabsHtml('sent'), '<div class="gift-sent-list">'];
      if (pending.length) {
        parts.push('<div class="gift-sent-section">暂存中（超过 1 小时无人领取自动退回，不可撤回）</div>');
        for (const item of pending) {
          const p = resolveTransferPerson(item);
          const cname = tr(nameOf(p));
          parts.push(
            `<div class="gift-sent-item"><div class="gift-sent-top"><span class="gift-sent-name">${escHtml(cname)} · ${RARITIES[p.tier]!.key}</span><span class="gift-sent-badge is-pending" data-gift-exp="${item.expiresAt}" data-gift-prefix="剩余 ">剩余 ${formatGiftRemain(item.expiresAt)}</span></div><div class="gift-sent-code">${escHtml(item.code)}</div><div class="gift-sent-actions"><button type="button" data-share="copy" data-code="${escHtml(item.code)}">复制赠送码</button><button type="button" data-gift-poster="${escHtml(item.code)}">查看/保存图片</button></div></div>`,
          );
        }
      } else {
        parts.push('<div class="gift-sent-empty">当前没有暂存中的赠送卡<br>可在背包打开任意卡片点击「赠送」</div>');
      }
      if (history.length) {
        parts.push('<div class="gift-sent-section">近期记录</div>');
        for (const item of history.slice(0, 10)) {
          const p = resolveTransferPerson(item);
          const cname = tr(nameOf(p));
          const badgeHtml =
            item.status === 'claimed'
              ? `<span class="gift-sent-badge is-claimed">已被 ${escHtml(item.claimedByName || '他人')} 领取</span>`
              : '<span class="gift-sent-badge is-returned">超时已退回</span>';
          parts.push(
            `<div class="gift-sent-item"><div class="gift-sent-top"><span class="gift-sent-name">${escHtml(cname)} · ${RARITIES[p.tier]!.key}</span>${badgeHtml}</div><div class="gift-sent-code">${escHtml(item.code)}</div></div>`,
          );
        }
      }
      parts.push('</div>');
      openDialog('礼物', parts.join(''));
      giftDialogMode = 'sent';
      if (pending.length) startGiftCountdown();
    } catch (err) {
      if (!dialog.open || giftDialogMode !== 'sent') return;
      openDialog('礼物', `${giftTabsHtml('sent')}<p class="gift-message">${escHtml(giftErrorText(err))}</p>`);
    }
  }

  async function redeemGift(text: string): Promise<void> {
    const say = (t: string) => {
      const el = document.getElementById('giftMessage');
      if (el) el.textContent = t;
    };
    if (!giftTransport?.isOnline()) {
      openGiftOnlineRequired('礼物', '领取礼物需要登录在线账号，请先登录。');
      return;
    }
    const norm = giftSeal.normalizeTransferCode(text);
    if (!norm) {
      say('赠送码格式不正确，请输入 8 位赠送码');
      return;
    }
    say('正在查询卡片…');
    try {
      const res = await giftTransport.lookupGift(norm);
      const { transfer, alreadyOwned } = res;
      const person = resolveTransferPerson(transfer);
      const displayName = tr(nameOf(person));
      giftClaimPreview = { transfer, alreadyOwned };
      giftDialogMode = 'claim-preview';
      sfx('flip');
      openDialog(
        '礼物',
        `<p class="share-sub">来自 ${escHtml(transfer.senderName || '旅人')} 的赠卡</p><img class="share-picture" alt="" src="${giftPicture(person, transfer.code, displayName).toDataURL('image/png')}"><p class="gift-meta" data-gift-exp="${transfer.expiresAt}" data-gift-prefix="剩余领取时间：">剩余领取时间：${formatGiftRemain(transfer.expiresAt)}</p><div class="share-actions"><button type="button" class="claim" data-gift="confirm" ${alreadyOwned ? 'disabled' : ''}>${alreadyOwned ? '已拥有这张卡' : '确认领取'}</button></div><p class="gift-message" id="giftMessage" role="status">${alreadyOwned ? '你的背包中已拥有这张卡' : ''}</p>`,
        () => openGift('claim'),
      );
      startGiftCountdown();
    } catch (err) {
      say(giftErrorText(err));
    }
  }

  async function confirmGift(button: HTMLButtonElement): Promise<void> {
    const current = giftClaimPreview;
    if (!current || !giftTransport?.isOnline() || button.disabled) return;
    if (current.alreadyOwned || save.keys.includes(current.transfer.cardKey)) {
      const el = document.getElementById('giftMessage');
      if (el) el.textContent = '你已经拥有这张卡了';
      return;
    }
    button.disabled = true;
    const msgEl = document.getElementById('giftMessage');
    if (msgEl) msgEl.textContent = '正在领取…';
    const person = resolveTransferPerson(current.transfer);
    try {
      const res = await giftTransport.claimGift(current.transfer.code);
      giftClaimPreview = null;
      const key = res.transfer.cardKey;
      if (!save.keys.includes(key)) save.keys.push(key);
      if (!save.codex.includes(key)) save.codex.push(key);
      if (res.transfer.wishId && res.transfer.wishId > 0) {
        save.cardWishes[key] = res.transfer.wishId;
      }
      if (res.transfer.pastLife) {
        (save.pastLives ??= {})[key] = res.transfer.pastLife;
      }
      const giftedArr = (save.gifted ??= []);
      if (!giftedArr.includes(key)) giftedArr.push(key);
      const beforeLv = levelShown.lv;
      save.level = { lv: res.level.lv, charge: res.level.charge, tints: res.level.tints.slice() };
      save.chests = res.chests;
      applyLevel();
      if (save.level.lv > beforeLv) levelFrom ??= beforeLv;
      enqueueChargeVisual([person.tier]);
      applyServerTrophyUnlocks(
        res.unlockedTrophies,
        res.level,
        res.chests,
        {
          seen: save.trophy?.seen ?? {},
          n: res.trophyN,
          kinds: save.trophy?.kinds ?? [],
          day: save.trophy?.day ?? '',
        },
        false,
      );
      syncTrophyFromSave();
      counters();
      if (screen === 'bag' || screen === 'binder') renderBinder();
      pvp.onSaveReloaded();
      dialog.close();
      revealQueue = [];
      renderPerson(loadCollectedPerson(key), 'gift', true);
    } catch (err) {
      button.disabled = false;
      if (msgEl) msgEl.textContent = giftErrorText(err);
    }
  }

  function handleGiftEvent(ev: GiftEventPayload): void {
    const p = resolveTransferPerson(ev.transfer);
    const cname = tr(nameOf(p));
    if (ev.kind === 'returned') {
      const key = ev.transfer.cardKey;
      if (!save.keys.includes(key)) save.keys.push(key);
      if (!save.codex.includes(key)) save.codex.push(key);
      if (ev.transfer.wasFavorite && !save.favorites.includes(key)) {
        save.favorites.push(key);
      }
      if (ev.transfer.wasGifted) {
        const gArr = (save.gifted ??= []);
        if (!gArr.includes(key)) gArr.push(key);
      }
      if (ev.transfer.wishId && ev.transfer.wishId > 0) {
        save.cardWishes[key] = ev.transfer.wishId;
      }
      if (ev.transfer.pastLife) {
        (save.pastLives ??= {})[key] = ev.transfer.pastLife;
      }
      counters();
      if (screen === 'bag' || screen === 'binder') renderBinder();
      pvp.onSaveReloaded();
      showGiftToast(`赠送超时未领，「${cname}」已退回你的背包`);
    } else if (ev.kind === 'claimed') {
      showGiftToast(`你赠送的「${cname}」已被 ${ev.transfer.claimedByName || '他人'} 领取`);
    }
    if (dialog.open && giftDialogMode === 'sent') {
      void loadSentGiftsPanel();
    }
  }

  function attachGiftTransport(transport: GiftTransport): void {
    unsubGiftEvent?.();
    giftTransport = transport;
    unsubGiftEvent = transport.onGiftEvent(handleGiftEvent);
  }

  byId('giftButton').addEventListener('click', () => {
    sfx('nav');
    openGift('claim');
  });

  dialog.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const share = target?.closest<HTMLButtonElement>('[data-share]');
    const gift = target?.closest<HTMLButtonElement>('[data-gift]');
    const tabBtn = target?.closest<HTMLButtonElement>('[data-gift-tab]');
    const posterBtn = target?.closest<HTMLButtonElement>('[data-gift-poster]');
    if (tabBtn?.dataset.giftTab === 'claim' || tabBtn?.dataset.giftTab === 'sent') {
      sfx('nav');
      openGift(tabBtn.dataset.giftTab);
      return;
    }
    if (posterBtn?.dataset.giftPoster) {
      const found = giftSentCache.find((x) => x.code === posterBtn.dataset.giftPoster);
      if (found) {
        sfx('flip');
        openSentGiftPoster(found, () => openGift('sent'));
      }
      return;
    }
    if (share?.dataset.share === 'copy' && share.dataset.code) {
      void copyText(share.dataset.code).then((ok) => {
        share.textContent = ok ? '已复制' : '复制失败';
      });
    }
    if (share?.dataset.share === 'save' && sharePicture) savePicture(sharePicture, share);
    if (gift?.dataset.gift === 'login') {
      dialog.close();
      giftTransport?.openLoginGate();
      return;
    }
    if (gift?.dataset.gift === 'go-arena') {
      dialog.close();
      show('arena');
      pvp.open();
      return;
    }
    if (gift?.dataset.gift === 'cancel-dialog') {
      dialog.close();
      return;
    }
    if (gift?.dataset.gift === 'confirm-send') {
      void executeGiftSend(gift);
      return;
    }
    if (gift?.dataset.gift === 'claim') {
      void redeemGift(byId<HTMLTextAreaElement>('giftInput').value);
      return;
    }
    if (gift?.dataset.gift === 'photo') {
      byId<HTMLInputElement>('giftFile').click();
      return;
    }
    if (gift?.dataset.gift === 'confirm') {
      void confirmGift(gift);
    }
  });

  dialog.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement | null;
    if (input?.id !== 'giftFile') return;
    const file = input.files?.[0];
    if (!file) return;
    const image = new Image();
    const url = URL.createObjectURL(file);
    input.value = '';
    const active = () => dialog.open && document.getElementById('giftFile') === input;
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (!active()) return;
      const code = readGiftPicture(image);
      if (code) void redeemGift(code);
      else byId('giftMessage').textContent = '无法识别图片中的赠送码';
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      if (active()) byId('giftMessage').textContent = '无法识别图片中的赠送码';
    };
    image.src = url;
  });

  /* ---------- level bar & EXP animation ---------- */
  const levelRow = byId('levelRow');
  const levelBar = byId('levelBar');
  const levelNum = byId('levelNum');
  const levelDialog = byId('levelDialog');
  levelBar.innerHTML = '<i></i>'.repeat(LEVEL_CELLS);
  save.level.tints ??= [];

  const EXP_NAMES = ['普通卡', '稀有卡', '超稀有卡', 'SSR卡', 'UR卡'];
  const EXP_BASE = [
    ['#9aa6ba'],
    ['#2f7bff'],
    ['#8b4dff'],
    ['#ff9412'],
    ['#ff3d7f', '#ff9f0a', '#f5c400', '#18c98f', '#2f9bff', '#a855f7'],
  ];
  const EXP_SHADES = EXP_BASE.map((list) =>
    list.flatMap((c) => [
      mixHex(c, '#ffffff', 0.5),
      mixHex(c, '#ffffff', 0.25),
      c,
      c,
      mixHex(c, '#000000', 0.18),
      mixHex(c, '#000000', 0.34),
    ]),
  );
  const EXP_FILL = [
    'linear-gradient(180deg,#e6ebf3,#aab4c6)',
    'linear-gradient(180deg,#8cc0ff,#2f6fe0)',
    'linear-gradient(180deg,#c9a3ff,#7a3fe0)',
    'linear-gradient(180deg,#ffd27a,#f08a12)',
    'linear-gradient(90deg,#ff3d7f,#ff9f0a,#f5c400,#18c98f,#2f9bff,#a855f7)',
  ];

  interface ChargeParticle {
    sx: number;
    sy: number;
    vx?: number;
    vy?: number;
    reach?: number;
    spin?: number;
    phase?: number;
    orbit?: number;
    size: number;
    color: string;
    star: boolean;
    leave: number;
    bend: number;
    hist: number[];
    done: boolean;
    fx?: number;
    fy?: number;
  }

  interface ChargeItem {
    tier: number;
    from?: 'pack' | 'dock';
    label: string;
    credited?: boolean;
    filled?: number;
    arrived?: number;
    start?: number;
    count?: number;
    parts?: ChargeParticle[] | null;
    done?: boolean;
    el?: HTMLElement | null;
    stack?: HTMLElement[];
    gx?: number;
    gy?: number;
    gw?: number;
    timer?: ReturnType<typeof setTimeout>;
  }

  let chargeQueue: ChargeItem[] = [];
  let chargeBusy = false;
  let chargeEpoch = 0;
  let activeChargeItems: ChargeItem[] = [];
  let fastTrophyItems: ChargeItem[] = [];
  let fastTrophyRunning = false;
  let trophyUpgradePending = false;
  let trophyFlushTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let dockCharges: ChargeItem[] = [];
  let levelFrom: number | null = null;
  let levelSoon: ReturnType<typeof setTimeout> | null = null;
  let levelDialogFrom: number | null = null;
  let levelDialogTo: number | null = null;

  const cellTimers = new Map<Element, ReturnType<typeof setTimeout>>();
  function clearTint(cell: Element): void {
    const t = cellTimers.get(cell);
    if (t) clearTimeout(t);
    cellTimers.delete(cell);
    (cell as HTMLElement).style.background = '';
    cell.classList.remove('tint', 'ur');
  }

  const paintCell = (cell: Element, tier: number): void => {
    cell.classList.toggle('ur', tier === 4);
    (cell as HTMLElement).style.background = tier === 4 ? '' : EXP_FILL[tier]!;
  };

  let dockReady = false;
  function renderDock(): void {
    let changed = !dockReady;
    const shown = (
      [
        ['marketButton', 2],
        ['giftButton', 3],
      ] as [string, number][]
    ).map(([id, need]) => {
      const el = byId(id);
      const open = levelShown.lv >= need;
      if (el.hidden === open) {
        changed = true;
        if (open && dockReady) el.classList.add('unlock');
        el.hidden = !open;
      }
      return open;
    });
    if (changed) {
      document.querySelector<HTMLElement>('.home-entries')!.style.gridTemplateColumns = `repeat(${3 + Number(shown[0])},1fr)`;
      dockReady = true;
      requestAnimationFrame(fitDock);
    }
  }

  let lastRenderedLv = -1;
  function renderLevel(): void {
    renderDock();
    renderChest();
    if (lastRenderedLv !== levelShown.lv) {
      lastRenderedLv = levelShown.lv;
      levelNum.textContent = levelShown.lv + ' 级';
    }
    Array.from(levelBar.children).forEach((cell, i) => {
      const on = i < levelShown.charge;
      cell.classList.toggle('on', on);
      if (!cellTimers.has(cell)) {
        cell.classList.remove('tint');
        if (on) paintCell(cell, levelShown.tints[i] ?? 0);
        else {
          (cell as HTMLElement).style.background = '';
          cell.classList.remove('ur');
        }
      }
    });
  }

  function gainExp(tier: number): void {
    const L = save.level;
    L.tints ??= [];
    const up = () => {
      L.charge = 0;
      L.lv++;
      L.tints = [];
      save.chests = (save.chests ?? 0) + 1;
    };
    for (let n = LEVEL_CHARGE[tier] ?? 0; n > 0; n--) {
      if (L.charge >= LEVEL_CELLS) up();
      L.charge++;
      L.tints.push(tier);
    }
    if (L.charge >= LEVEL_CELLS) up();
    applyLevel();
  }

  const chargeItem = (tier: number, from: 'pack' | 'dock', name?: string): ChargeItem => ({
    tier,
    from,
    label: (name ?? EXP_NAMES[tier]!) + ' exp+' + LEVEL_CHARGE[tier]!,
  });

  function enqueueChargeVisual(tiers: number[]): void {
    const visualTiers =
      tiers.length > MAX_DISPLAY_CARDS
        ? tiers.slice().sort((a, b) => b - a).slice(0, MAX_DISPLAY_CARDS)
        : tiers;
    for (const tier of visualTiers) {
      chargeQueue.push(chargeItem(tier, 'pack'));
    }
  }

  function applyServerTrophyUnlocks(
    unlocked: TrophyUnlockItemDTO[],
    serverLevel: LevelDTO,
    serverChests: number,
    serverTrophy: TrophySnapshotDTO,
    flushNow = true,
  ): void {
    save.trophy = {
      seen: { ...serverTrophy.seen },
      n: { ...serverTrophy.n },
      kinds: serverTrophy.kinds.slice(),
      day: serverTrophy.day,
    };
    const beforeLv = levelShown.lv;
    save.level = { lv: serverLevel.lv, charge: serverLevel.charge, tints: serverLevel.tints.slice() };
    save.chests = serverChests;
    applyLevel();
    if (save.level.lv > beforeLv) {
      if (flushNow) trophyUpgradePending = true;
      else levelFrom ??= beforeLv;
    }
    if (unlocked.length > 0) {
      for (const u of unlocked) {
        const track = TROPHY_TRACKS.find((t) => t.id === u.trackId);
        if (!track) continue;
        for (let step = u.prevSeen; step < u.reached; step++) {
          const tier = stepGrade(track, step);
          dockCharges.push(chargeItem(tier, 'dock', '奖杯'));
        }
        bannerQueue.push({ track, level: u.reached - 1 });
      }
      nextBanner();
      if (flushNow) flushTrophyExp();
    }
  }

  function addCharge(tiers: number[]): void {
    const beforeLv = levelShown.lv;
    for (const tier of tiers) {
      gainExp(tier);
    }
    if (save.level.lv > beforeLv) levelFrom ??= beforeLv;
    enqueueChargeVisual(tiers);
  }

  function levelUpFx(): void {
    levelRow.classList.remove('up');
    void levelRow.offsetWidth;
    levelRow.classList.add('up');
    sfx('levelUp');
    const bar = levelBar.getBoundingClientRect();
    const num = levelNum.getBoundingClientRect();
    const cx = bar.x + bar.width / 2;
    const cy = bar.y + bar.height / 2;
    const gold = ['#ffe9a6', '#f6c84e', '#ffffff', '#8fe07a', '#35b04f'];
    for (let i = 0; i < LEVEL_CELLS; i++) {
      emit(bar.x + (bar.width * (i + 0.5)) / LEVEL_CELLS, cy, 7, {
        colors: gold,
        angle: -Math.PI / 2,
        spread: Math.PI * 1.2,
        speed: [90, 360],
        life: [0.6, 1.3],
        size: [1.6, 4],
        gravity: 380,
        drag: 1.6,
        delay: i * 0.018,
      });
    }
    ring(cx, cy, '#f6c84e', bar.width * 0.75, 0.8);
    ring(cx, cy, '#8fe07a', bar.width * 1.1, 1, 0.08);
    ring(num.x + num.width / 2, num.y + num.height / 2, '#ffe9a6', 60, 0.7, 0.05);
    const splash = byId('levelSplash');
    splash.textContent = levelShown.lv + ' 级';
    splash.classList.remove('go');
    void splash.offsetWidth;
    splash.classList.add('go');
  }

  function levelUnit(tier: number): void {
    if (levelShown.charge >= LEVEL_CELLS) {
      levelShown.charge = 0;
      levelShown.tints = [];
      levelShown.lv++;
      Array.from(levelBar.children).forEach(clearTint);
      renderLevel();
      levelUpFx();
    }
    const cell = levelBar.children[levelShown.charge]!;
    levelShown.charge++;
    levelShown.tints.push(tier);
    clearTint(cell);
    cell.classList.add('on', 'tint');
    paintCell(cell, tier);
    cell.classList.remove('pop');
    void (cell as HTMLElement).offsetWidth;
    cell.classList.add('pop');
    cellTimers.set(
      cell,
      setTimeout(() => {
        cellTimers.delete(cell);
        cell.classList.remove('tint');
      }, 1000),
    );
  }

  const CHARGE_T = { burst: 0.42, gather: 0.34, hold: 0.26, depart: 0.42, fly: 0.5, gap: 0.5 };
  const expStack: HTMLElement[] = [];

  function chargeSource(from?: string) {
    const targetId =
      from === 'pack' ? 'bagButton' : dockOpen ? 'trophyButton' : 'dockMoreButton';
    const r = byId(targetId).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, top: r.y };
  }

  function expBubble(item: ChargeItem, src: { x: number; top: number }): void {
    const stack = expStack;
    const el = document.createElement('div');
    const cut = item.label.lastIndexOf(' ');
    el.className = 'exp-tag t' + item.tier;
    el.innerHTML = `<i></i><span>${item.label.slice(0, cut)}</span><b>${item.label.slice(cut + 1)}</b>`;
    document.body.appendChild(el);
    const half = el.offsetWidth / 2 + 8;
    el.style.left = Math.max(half, Math.min(innerWidth - half, src.x)) + 'px';
    el.style.top = src.top - 8 + 'px';
    stack.unshift(el);
    stack.forEach((b, i) => b.style.setProperty('--slot', String(i)));
    void el.offsetWidth;
    el.classList.add('in');
    item.el = el;
    item.stack = stack;
  }

  function expBubbleGone(item: ChargeItem, quick?: boolean): void {
    const el = item.el;
    if (!el) return;
    item.el = null;
    if (item.stack) {
      const i = item.stack.indexOf(el);
      if (i >= 0) item.stack.splice(i, 1);
    }
    if (quick) {
      el.remove();
      return;
    }
    el.classList.add('out');
    setTimeout(() => el.remove(), 460);
  }

  const trophyTextItems = new Set<ChargeItem>();
  function showTrophyText(item: ChargeItem, src: { x: number; top: number }): void {
    const label: ChargeItem = { tier: item.tier, label: item.label };
    expBubble(label, src);
    label.el!.classList.add('trophy-exp-tag');
    trophyTextItems.add(label);
    label.timer = setTimeout(
      () => {
        trophyTextItems.delete(label);
        expBubbleGone(label);
      },
      (CHARGE_T.burst + CHARGE_T.gather + CHARGE_T.hold + CHARGE_T.depart) * 1000,
    );
  }

  function clearTrophyText(): void {
    for (const label of trophyTextItems) {
      if (label.timer) clearTimeout(label.timer);
      expBubbleGone(label, true);
    }
    trophyTextItems.clear();
    document.querySelectorAll('.trophy-exp-tag').forEach((el) => el.remove());
  }

  function shownFromSave(): void {
    const L = save.level;
    let lv = L.lv;
    let charge = L.charge;
    let tints = (L.tints ??= []).slice();
    const pendingItems = [
      ...chargeQueue,
      ...activeChargeItems,
      ...dockCharges,
      ...fastTrophyItems,
    ].filter((item) => !item.credited);
    for (const item of pendingItems.reverse()) {
      for (
        let n = Math.max(0, (LEVEL_CHARGE[item.tier] ?? 0) - (item.filled ?? 0));
        n > 0;
        n--
      ) {
        if (charge === 0) {
          if (lv <= 1) break;
          lv--;
          charge = LEVEL_CELLS;
          tints = Array<number>(LEVEL_CELLS).fill(0);
        }
        charge--;
        tints.pop();
      }
    }
    levelShown.lv = lv;
    levelShown.charge = charge;
    levelShown.tints = tints;
  }

  function announceTrophyUpgrade(): void {
    if (!trophyUpgradePending || screen !== 'home' || opening || grip) return;
    trophyUpgradePending = false;
    const before = levelShown.lv;
    for (const item of [...chargeQueue, ...activeChargeItems, ...dockCharges, ...fastTrophyItems]) {
      item.credited = true;
      item.filled = LEVEL_CHARGE[item.tier] ?? 0;
    }
    if (levelSoon) clearTimeout(levelSoon);
    levelSoon = null;
    for (const cell of Array.from(levelBar.children)) clearTint(cell);
    shownFromSave();
    renderLevel();
    if (levelShown.lv > before) {
      levelFrom = levelFrom === null ? before : Math.min(levelFrom, before);
      levelUpFx();
      levelUpDialog();
      levelFrom = levelShown.lv;
    } else if (levelFrom !== null) {
      levelUpDialog();
    }
  }

  function flushTrophyExp(): void {
    if (screen !== 'home' || opening) return;
    if (!dockCharges.length && !trophyUpgradePending) return;
    if (grip) {
      if (!trophyFlushTimer) {
        trophyFlushTimer = setTimeout(() => {
          trophyFlushTimer = 0;
          flushTrophyExp();
        }, 80);
      }
      return;
    }
    if (trophyFlushTimer) clearTimeout(trophyFlushTimer);
    trophyFlushTimer = 0;
    announceTrophyUpgrade();
    if (!dockCharges.length) return;
    const exp = dockCharges.splice(0);
    if (motion.matches) {
      const before = levelShown.lv;
      shownFromSave();
      renderLevel();
      if (levelShown.lv > before) {
        levelFrom ??= before;
        levelUpFx();
        levelUpDialog();
      }
      return;
    }
    const now = performance.now();
    const src = chargeSource('dock');
    for (const item of exp) {
      const units = LEVEL_CHARGE[item.tier] ?? 0;
      const count = Math.min(mobileRender ? 28 : 54, 18 + units * 2);
      const shades = EXP_SHADES[item.tier]!;
      item.start = now;
      item.filled = item.credited ? units : 0;
      item.arrived = 0;
      item.parts = Array.from({ length: count }, (_, i) => ({
        sx: src.x + (Math.random() - 0.5) * src.w * 0.35,
        sy: src.y + (Math.random() - 0.5) * 8,
        leave: (CHARGE_T.depart * 0.5 * i) / count,
        bend: (Math.random() - 0.5) * 110,
        size: (1.8 + Math.random() * 2.4) * (item.tier >= 3 ? 1.2 : 1),
        color: shades[Math.floor(Math.random() * shades.length)]!,
        star: i % 3 === 0,
        hist: [],
        done: false,
      }));
      showTrophyText(item, src);
      fastTrophyItems.push(item);
    }
    if (fastTrophyRunning) return;
    fastTrophyRunning = true;
    fxHooks.push(() => {
      if (screen !== 'home') {
        for (const item of fastTrophyItems) expBubbleGone(item, true);
        fastTrophyItems = [];
        fastTrophyRunning = false;
        shownFromSave();
        renderLevel();
        return false;
      }
      const time = performance.now();
      for (const item of fastTrophyItems) {
        const t = (time - (item.start ?? time)) / 1000;
        const units = LEVEL_CHARGE[item.tier] ?? 0;
        const cell = levelBar.children[
          Math.min(LEVEL_CELLS - 1, levelShown.charge >= LEVEL_CELLS ? 0 : levelShown.charge)
        ]!.getBoundingClientRect();
        const tx = cell.x + cell.width / 2;
        const ty = cell.y + cell.height / 2;
        const parts = item.parts!;
        for (const p of parts) {
          if (p.done || t < p.leave) continue;
          const k = Math.min(1, (t - p.leave) / (CHARGE_T.fly * 0.5));
          const e = easeInOut(k);
          const u = 1 - e;
          const cx = (p.sx + tx) / 2 + p.bend;
          const cy = Math.min(p.sy, ty) - 60 - Math.abs(p.bend) * 0.3;
          const x = u * u * p.sx + 2 * u * e * cx + e * e * tx;
          const y = u * u * p.sy + 2 * u * e * cy + e * e * ty;
          const size = p.size * (1 - 0.5 * e);
          if (k >= 1) {
            p.done = true;
            item.arrived = (item.arrived ?? 0) + 1;
            continue;
          }
          p.hist.push(x, y);
          if (p.hist.length > 8) p.hist.splice(0, 2);
          for (let h = 0; h < p.hist.length - 2; h += 2) {
            const f = (h / 2 + 1) / (p.hist.length / 2);
            mote(p.hist[h]!, p.hist[h + 1]!, size * f * 0.7, p.color, f * 0.35, false);
          }
          mote(x, y, size, p.color, Math.min(1, k * 8), p.star);
        }
        const due = Math.floor(((item.arrived ?? 0) / parts.length) * units + 1e-6);
        while ((item.filled ?? 0) < due) {
          item.filled = (item.filled ?? 0) + 1;
          levelUnit(item.tier);
          sfx('cell', (levelShown.charge + LEVEL_CELLS - 1) % LEVEL_CELLS);
        }
        item.done = (item.arrived ?? 0) >= parts.length;
      }
      fastTrophyItems = fastTrophyItems.filter((item) => !item.done);
      if (fastTrophyItems.length) return true;
      fastTrophyRunning = false;
      const before = levelShown.lv;
      shownFromSave();
      renderLevel();
      if (levelShown.lv > before) {
        levelFrom ??= before;
        levelUpFx();
        levelUpDialog();
      }
      return false;
    });
    startFx();
  }

  function blockForLevel(_on: boolean): void {
    byId('levelBlock').hidden = true;
  }

  function playCharge(): void {
    flushTrophyExp();
    if (chargeBusy || opening) return;
    if (!chargeQueue.length) {
      if (levelFrom !== null && levelDialog.hidden) levelUpDialog();
      return;
    }
    levelFrom ??= levelShown.lv;
    const settle = () => {
      shownFromSave();
      renderLevel();
      checkTrophies();
    };
    if (motion.matches || screen !== 'home') {
      chargeQueue = [];
      settle();
      levelUpDialog();
      return;
    }
    chargeBusy = true;
    const epoch = ++chargeEpoch;
    if (save.level.lv > levelShown.lv) blockForLevel(true);
    const T = CHARGE_T;
    const streamAt = T.burst + T.gather + T.hold;
    const items: ChargeItem[] = [];
    activeChargeItems = items;
    let clock = 0;

    const take = () => {
      const gap = chargeQueue.length >= 3 ? T.gap * 0.35 : T.gap;
      while (chargeQueue.length) {
        const item = chargeQueue.shift()!;
        items.push({
          ...item,
          start: Math.max(clock, items.length ? (items.at(-1)!.start ?? 0) + gap : 0),
          parts: null,
          done: false,
          filled: item.credited ? LEVEL_CHARGE[item.tier]! : 0,
          arrived: 0,
        });
      }
    };

    const finish = () => {
      if (epoch !== chargeEpoch) return;
      for (const item of items) expBubbleGone(item, true);
      activeChargeItems = [];
      chargeBusy = false;
      settle();
      if (chargeQueue.length) playCharge();
      else levelUpDialog();
    };

    take();
    let last = performance.now();
    fxHooks.push(() => {
      if (epoch !== chargeEpoch) return false;
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      clock += dt;
      take();
      if (screen !== 'home') {
        for (const item of items) expBubbleGone(item, true);
        activeChargeItems = [];
        chargeQueue = [];
        chargeBusy = false;
        settle();
        blockForLevel(false);
        return false;
      }
      const tipCell = levelBar.children[
        Math.min(LEVEL_CELLS - 1, levelShown.charge >= LEVEL_CELLS ? 0 : levelShown.charge)
      ]!.getBoundingClientRect();
      const tx = tipCell.x + tipCell.width / 2;
      const ty = tipCell.y + tipCell.height / 2;

      for (const item of items) {
        const t = clock - (item.start ?? 0);
        if (t < 0 || item.done) continue;
        if (!item.parts) {
          const src = chargeSource(item.from);
          const units = LEVEL_CHARGE[item.tier]!;
          const count = Math.min(54, 18 + units * 2);
          const shades = EXP_SHADES[item.tier]!;
          item.parts = Array.from({ length: count }, (_, i) => {
            const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
            return {
              sx: src.x + (Math.random() - 0.5) * src.w * 0.4,
              sy: src.y,
              vx: Math.cos(ang),
              vy: Math.sin(ang),
              reach: 40 + Math.random() * 60,
              spin: (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.random() * 1.4),
              phase: Math.random() * TAU,
              orbit: 0.75 + Math.random() * 0.55,
              size: (1.8 + Math.random() * 2.4) * (item.tier >= 3 ? 1.2 : 1),
              color: shades[Math.floor(Math.random() * shades.length)]!,
              star: i % 3 === 0,
              leave: streamAt + T.depart * (i / count) + Math.random() * 0.05,
              bend: (Math.random() - 0.5) * 120,
              hist: [],
              done: false,
            };
          });
          item.count = count;
          expBubble(item, src);
        }
        const tag = item.el?.getBoundingClientRect();
        if (tag) {
          item.gx = tag.x + tag.width / 2;
          item.gy = tag.y + tag.height / 2;
          item.gw = tag.width * 0.56;
        }
        if (t >= streamAt && item.el && !item.el.classList.contains('drain')) {
          item.el.classList.add('drain');
        }
        const gw = item.gw ?? 50;
        const gx = item.gx ?? tx;
        const gy = item.gy ?? ty;
        for (const p of item.parts) {
          if (p.done) continue;
          const k1 = Math.min(1, t / T.burst);
          const e1 = 1 - Math.pow(1 - k1, 3);
          const ax = p.sx + (p.vx ?? 0) * (p.reach ?? 40) * e1;
          const ay = p.sy + (p.vy ?? 0) * (p.reach ?? 40) * e1;
          const ao = (p.phase ?? 0) + t * (p.spin ?? 1) * 2.2;
          const bx = gx + Math.cos(ao) * gw * (p.orbit ?? 1);
          const by = gy + Math.sin(ao) * 14 * (p.orbit ?? 1);
          let x = ax;
          let y = ay;
          let size = p.size;
          const alpha = Math.min(1, t * 8);
          if (t > T.burst) {
            const k2 = Math.min(1, (t - T.burst) / T.gather);
            const e2 = k2 * k2 * (3 - 2 * k2);
            x = ax + (bx - ax) * e2;
            y = ay + (by - ay) * e2;
          }
          if (t > p.leave) {
            if (p.fx === undefined) {
              p.fx = x;
              p.fy = y;
            }
            const k3 = Math.min(1, (t - p.leave) / T.fly);
            const e3 = k3 < 0.5 ? 4 * k3 * k3 * k3 : 1 - Math.pow(-2 * k3 + 2, 3) / 2;
            const cx = (p.fx + tx) / 2 + p.bend;
            const cy = Math.min(p.fy!, ty) - 60 - Math.abs(p.bend) * 0.3;
            const u = 1 - e3;
            x = u * u * p.fx + 2 * u * e3 * cx + e3 * e3 * tx;
            y = u * u * p.fy! + 2 * u * e3 * cy + e3 * e3 * ty;
            size = p.size * (1 - 0.5 * e3);
            if (k3 >= 1) {
              p.done = true;
              item.arrived = (item.arrived ?? 0) + 1;
              continue;
            }
          }
          p.hist.push(x, y);
          if (p.hist.length > 10) p.hist.splice(0, 2);
          for (let h = 0; h < p.hist.length - 2; h += 2) {
            const f = (h / 2 + 1) / (p.hist.length / 2);
            mote(p.hist[h]!, p.hist[h + 1]!, size * f * 0.7, p.color, alpha * f * 0.35, false);
          }
          mote(
            x,
            y,
            size,
            p.color,
            alpha * (0.85 + 0.15 * Math.sin(clock * 10 + (p.phase ?? 0))),
            p.star,
          );
        }
        const units = LEVEL_CHARGE[item.tier]!;
        const count = item.count ?? 1;
        const due = Math.floor(((item.arrived ?? 0) / count) * units + 1e-6);
        while ((item.filled ?? 0) < Math.min(units, due)) {
          item.filled = (item.filled ?? 0) + 1;
          levelUnit(item.tier);
          sfx('cell', (levelShown.charge + LEVEL_CELLS - 1) % LEVEL_CELLS);
          const c = levelBar.children[
            (levelShown.charge + LEVEL_CELLS - 1) % LEVEL_CELLS
          ]!.getBoundingClientRect();
          emit(c.x + c.width / 2, c.y + c.height / 2, 6, {
            colors: EXP_SHADES[item.tier]!,
            spread: TAU,
            speed: [40, 140],
            life: [0.25, 0.5],
            size: [1, 2.4],
            gravity: 40,
            drag: 3,
          });
        }
        if (item.el && item.parts.every((p) => p.done || p.fx !== undefined)) expBubbleGone(item);
        if ((item.arrived ?? 0) >= count) {
          while ((item.filled ?? 0) < units) {
            item.filled = (item.filled ?? 0) + 1;
            levelUnit(item.tier);
          }
          item.done = true;
          expBubbleGone(item);
        }
      }
      if (levelShown.charge >= LEVEL_CELLS && save.level.lv > levelShown.lv && !levelSoon) {
        levelSoon = setTimeout(() => {
          levelSoon = null;
          if (screen !== 'home' || levelShown.charge < LEVEL_CELLS) return;
          levelShown.charge = 0;
          levelShown.tints = [];
          levelShown.lv++;
          Array.from(levelBar.children).forEach(clearTint);
          renderLevel();
          levelUpFx();
          levelFrom ??= levelShown.lv - 1;
          levelUpDialog();
          levelFrom = levelShown.lv;
        }, 250);
      }
      if (items.length && items.every((item) => item.done) && !chargeQueue.length) {
        setTimeout(finish, 1050);
        return false;
      }
      return true;
    });
    startFx();
  }

  function recoverChargeFx(): void {
    clearTrophyText();
    if (!chargeBusy && !fastTrophyRunning) return;
    fastTrophyItems = [];
    fastTrophyRunning = false;
    ++chargeEpoch;
    chargeBusy = false;
    chargeQueue = [];
    activeChargeItems = [];
    if (levelSoon) clearTimeout(levelSoon);
    levelSoon = null;
    for (const el of expStack) el.remove();
    expStack.length = 0;
    document.querySelectorAll('.exp-tag').forEach((el) => el.remove());
    blockForLevel(false);
    try {
      shownFromSave();
      renderLevel();
      checkTrophies();
      levelUpDialog();
    } catch (e) {
      console.warn('Level visual recovery interrupted', e);
    }
  }

  function oddsPct(weights: number[], i: number): string {
    const p = (100 * weights[i]!) / weights.reduce((a, b) => a + b, 0);
    const rounded = p.toFixed(4);
    return p > 0 && rounded === '0.0000' ? '&lt;0.0001%' : rounded + '%';
  }

  function levelUpDialog(): void {
    if (screen !== 'home' || opening || grip) {
      blockForLevel(false);
      return;
    }
    const open = !levelDialog.hidden && levelDialogFrom !== null;
    const from = open ? levelDialogFrom : levelFrom;
    const to = levelShown.lv;
    levelFrom = null;
    if (from === null || to <= from) {
      if (!open) blockForLevel(false);
      return;
    }
    if (open && to === levelDialogTo) return;
    levelDialogFrom = from;
    levelDialogTo = to;
    const before = levelWeights(from);
    const after = levelWeights(to);
    byId('levelDialogBody').innerHTML = `<div class="lu-rays" aria-hidden="true"></div>
    <p class="lu-title">升级</p>
    <div class="lu-levels"><span class="lu-old">${from}</span><svg viewBox="0 0 40 16" aria-hidden="true"><path d="M2 8h30M26 2l8 6-8 6" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="lu-new">${to}</span><i>级</i></div>
    <div class="lu-rows">${RARITIES.map((r, i) => {
      const a = oddsPct(before, i);
      const b = oddsPct(after, i);
      const up =
        after[i]! / after.reduce((x, y) => x + y, 0) >
        before[i]! / before.reduce((x, y) => x + y, 0);
      return `<div class="lu-row${a === b ? ' same' : up ? ' up' : ' down'}" style="--i:${i}"><span class="rarity ${r.key}">${r.key}</span><span class="lu-a">${a}</span><svg viewBox="0 0 16 10" aria-hidden="true"><path d="M1 5h11M9 1.500l4 3.500-4 3.500" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round"/></svg><b class="lu-b">${b}</b></div>`;
    }).join('')}</div>
    <button type="button" class="lu-ok" id="levelDialogOk">太棒了！</button>`;
    if (!open) {
      levelDialog.hidden = false;
      void levelDialog.offsetWidth;
      levelDialog.classList.add('in');
      sfx('levelParty');
    }
    byId('levelDialogOk').focus({ preventScroll: true });
  }

  levelDialog.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (!target?.closest('#levelDialogOk') && target?.closest('#levelDialogBody')) return;
    sfx('nav');
    levelDialogFrom = levelDialogTo = null;
    levelDialog.classList.remove('in');
    levelDialog.hidden = true;
    blockForLevel(false);
  });

  function showOdds(): void {
    const weights = levelWeights(save.level.lv);
    sfx('nav');
    openDialog(
      '抽卡几率',
      `<p class="odds-sub">升级后提升</p><div class="odds">${RARITIES.map((r, i) => `<div class="odds-row"><span class="rarity ${r.key}">${r.key}</span><b>${oddsPct(weights, i)}</b></div>`).join('')}</div><p class="odds-note">注意：清理浏览器记录可能会导致游戏进度丢失！</p>`,
    );
  }
  byId('levelInfo').addEventListener('click', showOdds);

  /* ---------- level chest ---------- */
  const levelChest = byId<HTMLButtonElement>('levelChest');
  const chestBadge = byId('chestBadge');
  let chestSeen: number | null = null;
  let chestUnlaunched = 0;

  const chestShown = (): number =>
    Math.max(0, (save.chests ?? 0) - Math.max(0, save.level.lv - levelShown.lv));

  function renderChest(): void {
    if (!levelChest) return;
    const n = chestShown() + (chestUnlaunched || 0);
    if (n === chestSeen) return;
    levelChest.classList.toggle('has', n > 0);
    chestBadge.hidden = !n;
    chestBadge.textContent = String(n);
    if (chestSeen !== null && n > chestSeen) {
      levelChest.classList.remove('got');
      void levelChest.offsetWidth;
      levelChest.classList.add('got');
      setTimeout(() => levelChest.classList.remove('got'), 620);
    }
    chestSeen = n;
  }

  const CHEST_ODDS: [string, number][] = [
    ['base', 60],
    ['normal', 20],
    ['blue', 10],
    ['purple', 5],
    ['gold', 5],
  ];

  function chestPack(): string {
    let x = Math.random() * 100;
    let cat = 'base';
    for (const [c, w] of CHEST_ODDS) {
      if ((x -= w) < 0) {
        cat = c;
        break;
      }
    }
    if (cat === 'base') return 'base:1';
    const pool = shelfKinds(cat);
    const kind = pool[Math.floor(Math.random() * pool.length)]!;
    return (
      kind +
      ':' +
      (cat === 'normal' ? (Math.random() < 0.5 ? 3 : 5) : cat === 'blue' ? 3 : kind === 'mega' ? 10 : 1)
    );
  }

  interface ChestFlight {
    key: string;
    tier: number;
    halo: HTMLElement | null;
    img: HTMLImageElement | null;
    tex: WebGLTexture[] | null;
    start: number;
    from: SwapBox;
    mid: SwapBox;
    side: number;
    peak?: boolean;
  }

  const chestFx: {
    layer: Swap3dLayer | false | null;
    flights: ChestFlight[];
    raf: number;
    queue: { key: string; earliest: number }[];
    timer: ReturnType<typeof setTimeout> | 0;
    nextAt: number;
  } = {
    layer: null,
    flights: [],
    raf: 0,
    queue: [],
    timer: 0,
    nextAt: 0,
  };

  const CHEST_T = 1700;
  const CHEST_GAP = 500;
  const chestTier = (key: string): number =>
    key === 'base:1' ? 0 : (SHELF_TIER[shelfOf(key)] ?? 0);

  function chestLayer(): Swap3dLayer | null {
    if (chestFx.layer === null) {
      try {
        chestFx.layer = swapLayer(true) || false;
      } catch {
        chestFx.layer = false;
      }
    }
    return chestFx.layer || null;
  }

  function getChestTex(L: Swap3dLayer, f: ChestFlight): WebGLTexture[] {
    if (!f.tex) {
      const gl = L.gl;
      f.tex = [];
      try {
        packLabelPair(f.key).forEach((c, i) => {
          const t = gl.createTexture();
          if (!t) throw new Error('Chest texture unavailable');
          f.tex!.push(t);
          gl.activeTexture(gl.TEXTURE0 + i);
          uploadPackTexture(gl, t, c);
        });
      } catch (e) {
        chestReleaseTex(f);
        throw e;
      }
    }
    return f.tex;
  }

  function chestReleaseTex(f: ChestFlight): void {
    const L = chestFx.layer;
    if (f.tex && L) {
      const gl = L.gl;
      for (let i = 0; i < f.tex.length; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.deleteTexture(f.tex[i]!);
      }
    }
    f.tex = null;
  }

  function chestResetTex(): void {
    for (const f of chestFx.flights) chestReleaseTex(f);
  }

  function chestReleaseFlight(f: ChestFlight): void {
    chestReleaseTex(f);
    f.halo?.remove();
    f.img?.remove();
    f.halo = f.img = null;
    removeChestFlightFx(f);
  }

  function chestHideLayer(): void {
    const L = chestFx.layer;
    if (L) {
      L.canvas.hidden = true;
      L.canvas.width = L.canvas.height = 1;
    }
  }

  function chestDraw(
    L: Swap3dLayer,
    rect: SwapBox,
    aspect: number,
    pose: PackPose,
    f: ChestFlight,
  ): void {
    const { gl, u, canvas } = L;
    const lr = canvas.getBoundingClientRect();
    const cssW = lr.width || document.documentElement.clientWidth || innerWidth;
    const cssH = lr.height || document.documentElement.clientHeight || innerHeight;
    const scaleX = canvas.width / Math.max(1, cssW);
    const scaleY = canvas.height / Math.max(1, cssH);
    const pair = getChestTex(L, f);
    const key = f.key;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pair[0]!);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pair[1]!);
    const { yaw, pitch, roll } = pose;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cx = Math.cos(pitch);
    const sx = Math.sin(pitch);
    const cz = Math.cos(roll);
    const sz = Math.sin(roll);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.viewport(
      Math.round((rect.x - lr.left) * scaleX),
      Math.round(canvas.height - (rect.y - lr.top + rect.h) * scaleY),
      Math.max(1, Math.round(rect.w * scaleX)),
      Math.max(1, Math.round(rect.h * scaleY)),
    );
    gl.uniformMatrix3fv(u.uM, false, [
      cy * cz + sy * sx * sz,
      cx * sz,
      -sy * cz + cy * sx * sz,
      -cy * sz + sy * sx * cz,
      cx * cz,
      sy * sz + cy * sx * cz,
      sy * cx,
      -sx,
      cy * cx,
    ]);
    gl.uniform1f(u.uAspect, aspect);
    gl.uniform1f(u.uTear, 0);
    gl.uniform1f(u.uKappa, 0.55);
    gl.uniform1f(u.uScale, pose.scale);
    gl.uniform1f(u.uTime, pose.time % 628.3185);
    gl.uniform3f(u.uGlow, 0, 0, 0);
    gl.uniform1f(u.uPass, 0);
    gl.uniform1f(u.uFly, 0);
    gl.uniform1f(u.uAlpha, 1);
    gl.uniform1f(u.uSpin, packSpin(key));
    gl.drawArrays(gl.TRIANGLES, 0, L.count);
  }

  interface ChestTargetInfo {
    rect: SwapBox;
    pose: (t: number) => PackPose;
    slot?: HTMLElement | null;
    big?: boolean;
  }

  function chestTarget(key: string): ChestTargetInfo {
    if (key !== save.currentPack) {
      const canvas = tray.querySelector<HTMLCanvasElement>(`[data-pack="${CSS.escape(key)}"] canvas`);
      if (canvas) {
        const r = canvas.getBoundingClientRect();
        const tr = tray.getBoundingClientRect();
        const clampedX =
          tr.width > r.width
            ? clamp(r.x, tr.left + 4, Math.max(tr.left + 4, tr.right - r.width - 4))
            : r.x;
        const mini = [...miniPack.items].find((m) => m.canvas === canvas) || { phase: 0, roll: 0 };
        return {
          rect: { x: clampedX, y: r.y, w: r.width, h: r.height },
          pose: (t) => miniPose(t, mini, 0),
          slot: canvas.closest<HTMLElement>('[data-pack]'),
        };
      }
    }
    const r = (pack3d.canvas ?? byId('pack3d')).getBoundingClientRect();
    return {
      rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      pose: (t) => bigPose(t),
      big: true,
    };
  }

  const lerpBox = (a: SwapBox, b: SwapBox, e: number): SwapBox => ({
    x: a.x + (b.x - a.x) * e,
    y: a.y + (b.y - a.y) * e,
    w: a.w + (b.w - a.w) * e,
    h: a.h + (b.h - a.h) * e,
  });
  const chestEase = (x: number) =>
    x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const chestOut = (x: number) => 1 - Math.pow(1 - x, 3);

  function chestBurst(x: number, y: number, tier: number, big: boolean): void {
    const colors = DOT_COLORS[tier]!;
    if (!tier) {
      emit(x, y, big ? 18 : 14, {
        colors,
        spread: TAU,
        speed: [30, 150],
        life: [0.4, 0.9],
        size: [1, 2.6],
        gravity: 120,
        drag: 2,
      });
      return;
    }
    const k = big ? 1 : 0.7;
    emit(x, y, Math.round((30 + tier * 28) * k), {
      colors,
      spread: TAU,
      speed: [60, 220 + tier * 90],
      life: [0.6, 1.1 + tier * 0.25],
      size: [1.2, 3 + tier * 0.5],
      gravity: 60,
      drag: 1.8,
    });
    ripples(x, y, TIER_COLORS[tier]!, 1 + tier, (70 + tier * 40) * k, 1 + tier * 0.15, 0.12);
    if (tier >= 3) {
      emit(x, y, Math.round(40 * k), {
        colors: ['#fff6d0', '#ffe9a6', '#ffffff'],
        spread: TAU,
        speed: [160, 420],
        life: [0.4, 0.8],
        size: [0.8, 2],
        gravity: 0,
        drag: 2.6,
      });
    }
  }

  function chestLoop(now: number): void {
    try {
      chestLoopFrame(now);
    } catch (e) {
      console.warn('Chest animation interrupted', e);
      cancelChestFlights();
    }
  }

  function chestLoopFrame(now: number): void {
    chestFx.raf = 0;
    const L = chestFx.layer || null;
    const t = now / 1000;
    if (document.hidden || screen !== 'home' || (L && L.gl.isContextLost())) {
      cancelChestFlights();
      return;
    }
    if (L) {
      const { gl, canvas } = L;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || document.documentElement.clientWidth || innerWidth;
      const cssH = canvas.clientHeight || document.documentElement.clientHeight || innerHeight;
      const w = Math.max(1, Math.round(cssW * dpr));
      const h = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    for (const f of chestFx.flights.slice()) {
      const p = Math.min(1, Math.max(0, (now - f.start) / CHEST_T));
      const to = chestTarget(f.key);
      const goal = to.pose(t);
      if (p >= 1) {
        chestFx.flights.splice(chestFx.flights.indexOf(f), 1);
        chestReleaseFlight(f);
        chestLand(f.key, to, f.tier);
        continue;
      }
      let r: SwapBox;
      let aspect = 0.75;
      if (p < 0.32) {
        r = lerpBox(f.from, f.mid, chestOut(p / 0.32));
      } else if (p < 0.5) {
        r = { ...f.mid, y: f.mid.y - Math.sin(((p - 0.32) / 0.18) * Math.PI) * 6 };
        if (!f.peak) {
          f.peak = true;
          if (f.tier) {
            withChestEffectOwner(f, () => chestBurst(r.x + r.w / 2, r.y + r.h / 2, f.tier, true));
            sfx('reveal', Math.min(4, f.tier + 1));
            if (f.tier >= 3) {
              const flash = byId('flash');
              flash.className = 'flash ' + RARITIES[3]!.key;
              void flash.offsetWidth;
              flash.classList.add('go');
            }
          }
        }
      } else {
        const e = chestEase((p - 0.5) / 0.5);
        r = lerpBox(f.mid, to.rect, e);
        r.x += Math.sin(Math.PI * e) * Math.min(70, innerWidth * 0.15) * f.side;
        aspect = 0.75 + (to.rect.w / to.rect.h - 0.75) * e;
      }
      const k = Math.max(0, (p - 0.5) / 0.5);
      if (f.halo) {
        const s = r.w * (1.9 + f.tier * 0.25) * (p < 0.5 ? Math.min(1, p / 0.3) : 1 - 0.55 * k);
        f.halo.style.transform = `translate(${r.x + r.w / 2 - s / 2}px,${r.y + r.h / 2 - s / 2}px)`;
        f.halo.style.width = f.halo.style.height = s + 'px';
      }
      if (f.img) {
        const scale = 0.82 + 0.18 * Math.abs(Math.cos(TAU * chestOut(p)));
        f.img.style.width = r.w + 'px';
        f.img.style.height = r.h + 'px';
        f.img.style.transform = `translate(${r.x}px,${r.y}px) scaleX(${scale}) rotate(${Math.sin(p * Math.PI) * 10 * f.side}deg)`;
      } else if (L) {
        try {
          chestDraw(
            L,
            r,
            aspect,
            {
              yaw: goal.yaw * p + TAU * 3 * chestOut(p),
              pitch: goal.pitch * k,
              roll: goal.roll * k,
              scale: 1.32 + (goal.scale - 1.32) * k,
              time: goal.time,
            },
            f,
          );
        } catch {
          chestReleaseTex(f);
          const img = document.createElement('img');
          img.className = 'chest-flight';
          img.alt = '';
          img.src = packThumb(f.key);
          document.body.appendChild(img);
          f.img = img;
        }
      }
      if (f.tier && Math.random() < 0.35 + f.tier * 0.2) {
        withChestEffectOwner(f, () =>
          emit(r.x + r.w / 2, r.y + r.h * 0.5, 1 + f.tier, {
            colors: DOT_COLORS[f.tier]!,
            spread: TAU,
            speed: [10, 60],
            life: [0.4, 0.9],
            size: [1, 2.4 + f.tier * 0.4],
            gravity: -20,
            drag: 2,
            jitter: r.w * 0.3,
          }),
        );
      }
    }
    if (L) {
      if (chestFx.flights.length) L.canvas.hidden = false;
      else chestHideLayer();
    }
    if (chestFx.flights.length) chestFx.raf = requestAnimationFrame(chestLoop);
    else chestIdle();
  }

  function chestLand(key: string, to: ChestTargetInfo, tier: number): void {
    chestIncoming[key] = Math.max(0, (chestIncoming[key] ?? 0) - 1);
    if (to.slot) {
      const c = to.slot.querySelector('.tray-count')!;
      c.textContent = packCountLabel(key);
      to.slot.style.visibility = '';
      to.slot.classList.remove('landed');
      void to.slot.offsetWidth;
      to.slot.classList.add('landed');
    } else {
      if (pack3d.packKey !== save.currentPack) syncCurrentPack();
      else renderPile();
    }
    chestBurst(to.rect.x + to.rect.w / 2, to.rect.y + to.rect.h / 2, tier, !!to.big);
    sfx('flip');
  }

  function setChestLock(on: boolean): void {
    chestBusy = on;
    document.body.classList.toggle('chest-collecting', on);
    if (on) levelChest.setAttribute('aria-busy', 'true');
    else levelChest.removeAttribute('aria-busy');
  }

  function chestIdle(): void {
    if (chestFx.flights.length || chestFx.queue.length || chestFx.timer) return;
    chestFx.nextAt = 0;
    chestUnlaunched = 0;
    if (chestBusy) {
      setChestLock(false);
      renderChest();
    }
  }

  function chestSchedule(): void {
    if (chestFx.timer || !chestFx.queue.length) return;
    const next = chestFx.queue[0]!;
    const at = Math.max(next.earliest, chestFx.nextAt);
    const wait = at - performance.now();
    if (wait > 0) {
      chestFx.timer = setTimeout(() => {
        chestFx.timer = 0;
        chestSchedule();
      }, Math.ceil(wait));
      return;
    }
    chestFx.queue.shift();
    chestUnlaunched = Math.max(0, chestUnlaunched - 1);
    try {
      renderChest();
      chestLaunch(next.key);
    } catch (e) {
      console.warn('Chest launch interrupted', e);
      cancelChestFlights();
      return;
    }
    chestFx.nextAt = performance.now() + CHEST_GAP;
    chestSchedule();
    chestIdle();
  }

  let chestLidTimer: ReturnType<typeof setTimeout> | 0 = 0;
  function cancelChestFlights(): void {
    if (!chestBusy && !chestFx.flights.length && !chestFx.queue.length) return;
    if (chestFx.raf) cancelAnimationFrame(chestFx.raf);
    chestFx.raf = 0;
    if (chestFx.timer) clearTimeout(chestFx.timer);
    chestFx.timer = 0;
    chestFx.nextAt = 0;
    for (const f of chestFx.flights) chestReleaseFlight(f);
    chestFx.flights.length = 0;
    chestFx.queue.length = 0;
    chestHideLayer();
    if (chestLidTimer) clearTimeout(chestLidTimer);
    levelChest.classList.remove('pop');
    chestIncoming = {};
    chestUnlaunched = 0;
    setChestLock(false);
    renderTray();
    renderPile();
    renderChest();
  }

  function chestLaunch(key: string): void {
    if (screen !== 'home') {
      chestIncoming[key] = Math.max(0, (chestIncoming[key] ?? 0) - 1);
      renderTray();
      renderPile();
      chestIdle();
      return;
    }
    const tier = chestTier(key);
    const cr = levelChest.getBoundingClientRect();
    const cx = cr.x + cr.width / 2;
    const from: SwapBox = { x: cx - 11, y: cr.y + 2, w: 22, h: 29 };
    levelChest.classList.remove('pop');
    void levelChest.offsetWidth;
    levelChest.classList.add('pop');
    if (chestLidTimer) clearTimeout(chestLidTimer);
    chestLidTimer = setTimeout(() => levelChest.classList.remove('pop'), 500);
    sfx('claim');

    const n = chestFx.flights.length;
    const stageRect = stage.getBoundingClientRect();
    const stageCenterX = stageRect.width > 0 ? stageRect.left + stageRect.width / 2 : innerWidth / 2;
    const mw = Math.min(170, innerWidth * 0.44);
    const off = ((n % 3) - 1) * mw * 0.35;
    const flight: ChestFlight = {
      key,
      tier,
      halo: null,
      img: null,
      tex: null,
      start: performance.now(),
      from,
      mid: { x: stageCenterX - mw / 2 + off, y: from.y + from.h + 18 + (n % 2) * 12, w: mw, h: mw / 0.75 },
      side: n % 2 ? -1 : 1,
    };

    withChestEffectOwner(flight, () => {
      emit(cx, cr.y + cr.height * 0.4, 20 + tier * 14, {
        colors: DOT_COLORS[tier]!,
        angle: -Math.PI / 2,
        spread: 1.6,
        speed: [60, 240 + tier * 60],
        life: [0.5, 1.1],
        size: [1.2, 3.2],
        gravity: 260,
        drag: 1.8,
      });
      if (tier) ripples(cx, cr.y + cr.height / 2, TIER_COLORS[tier]!, tier, 30 + tier * 12, 0.6, 0.1);
    });
    if (key !== save.currentPack) {
      if (!tray.querySelector(`[data-pack="${CSS.escape(key)}"]`)) renderTray();
      const slot = tray.querySelector<HTMLElement>(`[data-pack="${CSS.escape(key)}"]`);
      if (slot && tray.scrollWidth > tray.clientWidth) {
        const sr = slot.getBoundingClientRect();
        const tr = tray.getBoundingClientRect();
        if (sr.left < tr.left || sr.right > tr.right) {
          const targetLeft =
            slot.offsetLeft - Math.max(0, (tray.clientWidth - slot.offsetWidth) / 2);
          tray.scrollTo({ left: Math.max(0, targetLeft), behavior: motion.matches ? 'auto' : 'smooth' });
        }
      }
    }
    const L = motion.matches ? null : chestLayer();
    if (motion.matches) {
      chestReleaseFlight(flight);
      chestLand(key, chestTarget(key), tier);
      chestIdle();
      return;
    }
    if (L) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = L.canvas.clientWidth || document.documentElement.clientWidth || innerWidth;
      const cssH = L.canvas.clientHeight || document.documentElement.clientHeight || innerHeight;
      const w = Math.max(1, Math.round(cssW * dpr));
      const h = Math.max(1, Math.round(cssH * dpr));
      if (L.canvas.width !== w || L.canvas.height !== h) {
        L.canvas.width = w;
        L.canvas.height = h;
      }
      L.canvas.style.filter = swapShadow(1);
      L.canvas.hidden = false;
    }
    if (!L) {
      const img = document.createElement('img');
      img.className = 'chest-flight';
      img.alt = '';
      img.src = packThumb(key);
      document.body.appendChild(img);
      flight.img = img;
    }
    if (tier) {
      const halo = document.createElement('i');
      halo.className = 'chest-halo t' + tier;
      document.body.appendChild(halo);
      flight.halo = halo;
    }
    chestFx.flights.push(flight);
    if (!chestFx.raf) chestFx.raf = requestAnimationFrame(chestLoop);
  }

  async function openChest(): Promise<void> {
    if (
      chestBusy ||
      chestShown() < 1 ||
      screen !== 'home' ||
      opening ||
      grip ||
      swapping ||
      dialog.open ||
      !levelDialog.hidden
    ) {
      return;
    }
    const count = chestShown();
    setChestLock(true);
    if (isAuthorityOnline()) {
      levelChest.classList.add('is-loading');
      try {
        const res = await authorityTransport!.openChests(count);
        levelChest.classList.remove('is-loading');
        const requestedAt = performance.now();
        chestUnlaunched = res.openedPacks.length;
        save.chests = res.chests;
        save.packs = { ...res.packs };
        save.currentPack = res.currentPack;
        for (const key of res.openedPacks) {
          chestIncoming[key] = (chestIncoming[key] ?? 0) + 1;
          chestFx.queue.push({ key, earliest: requestedAt });
        }
        renderChest();
        if (pack3d.packKey !== save.currentPack || !save.packs[save.currentPack]) syncCurrentPack();
        else renderPile();
        chestSchedule();
      } catch (err) {
        levelChest.classList.remove('is-loading');
        setChestLock(false);
        renderChest();
        showRpcNotice(err instanceof GameClientError ? err.message : '开启宝箱失败，请重试');
      }
      return;
    }
    const requestedAt = performance.now();
    chestUnlaunched = count;
    for (let i = 0; i < count; i++) {
      const key = chestPack();
      save.chests--;
      save.packs[key] = (save.packs[key] ?? 0) + 1;
      chestIncoming[key] = (chestIncoming[key] ?? 0) + 1;
      chestFx.queue.push({ key, earliest: requestedAt });
    }
    try {
      renderChest();
      if (pack3d.packKey !== save.currentPack || !save.packs[save.currentPack]) syncCurrentPack();
      else renderPile();
      chestSchedule();
    } catch (e) {
      console.warn('Chest batch interrupted', e);
      cancelChestFlights();
    }
  }
  levelChest.addEventListener('click', () => {
    void openChest();
  });

  /* ---------- trophies ---------- */
  let trophyReady = false;
  const trophyBanner = byId('trophyBanner');
  let bannerQueue: { track: TrophyTrack; level: number }[] = [];
  let bannerBusy = false;

  function dockToQueue(): void {
    flushTrophyExp();
  }

  function nextBanner(): void {
    if (bannerBusy || !bannerQueue.length) return;
    const { track, level } = bannerQueue.shift()!;
    bannerBusy = true;
    trophyBanner.innerHTML = `${cupIcon(stepGrade(track, level))}<span class="tb-text"><b>${track.name}</b><i>${track.goal(stepGoal(track, level))}</i></span>`;
    trophyBanner.hidden = false;
    void trophyBanner.offsetWidth;
    trophyBanner.classList.add('in');
    sfx('fav');
    setTimeout(() => {
      trophyBanner.classList.remove('in');
      setTimeout(() => {
        trophyBanner.hidden = true;
        bannerBusy = false;
        nextBanner();
      }, 420);
    }, 2600);
  }

  trophyBanner.addEventListener('click', () => {
    const batchActive = Boolean(batchState && batchState.phase !== 'done');
    if (!opening && (screen !== 'result' || (!revealQueue.length && !batchActive))) showTrophies();
  });

  function checkTrophies(quiet = false): TrophyState[] | null {
    if (!trophyReady) return null;
    const states = trophyStates();
    if (isAuthorityOnline()) {
      if (screen === 'trophy') renderTrophies(states);
      return states;
    }
    let changed = false;
    for (const s of states) {
      const seen = save.trophy!.seen[s.track.id] ?? 0;
      if (s.reached > seen) {
        save.trophy!.seen[s.track.id] = s.reached;
        changed = true;
        if (!quiet) {
          for (let step = seen; step < s.reached; step++) {
            const tier = stepGrade(s.track, step);
            const before = save.level.lv;
            gainExp(tier);
            if (save.level.lv > before) trophyUpgradePending = true;
            dockCharges.push(chargeItem(tier, 'dock', '奖杯'));
          }
          bannerQueue.push({ track: s.track, level: s.reached - 1 });
        }
      }
    }
    if (changed) {
      nextBanner();
      flushTrophyExp();
    }
    if (screen === 'trophy') renderTrophies(states);
    return states;
  }

  function trophyBump(field: string): void {
    if (!trophyReady) return;
    if (isAuthorityOnline()) {
      if (field !== 'shares') return;
      void authorityTransport!
        .bumpTrophy('shares')
        .then((res) => {
          applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
          counters();
          if (screen === 'trophy') renderTrophies();
        })
        .catch(() => undefined);
      return;
    }
    const value = tn(field) + 1;
    save.trophy!.n[field] = value;
    checkTrophies();
  }

  function renderTrophies(states: TrophyState[] = trophyStates()): void {
    const rows = states
      .slice()
      .sort((a, b) => Number(a.done) - Number(b.done) || b.ratio - a.ratio || b.reached - a.reached);
    const got = states.reduce((n, s) => n + s.reached, 0);
    const all = states.reduce((n, s) => n + s.track.steps.length, 0);
    byId('trophyCount').innerHTML = `<b>${got}</b> / ${all}`;
    byId('trophyList').innerHTML = rows
      .map((s, i) => {
        const { track } = s;
        const pips = track.steps
          .map((_, k) => `<i class="${k < s.reached ? 'on' : ''}"></i>`)
          .join('');
        return `<div class="trophy-row${s.done ? ' done' : ''}${s.reached ? '' : ' none'}" style="--i:${Math.min(i, 14)}">${cupIcon(stepGrade(track, s.reached - 1))}<div class="t-main"><div class="t-head"><b>${track.name}</b><span class="t-pips">${pips}</span></div><div class="t-goal">${track.goal(s.target)}</div>${s.done ? '' : `<div class="t-bar"><i style="width:${Math.round(s.ratio * 100)}%"></i></div>`}</div>${s.done ? '' : `<span class="t-num">${number(Math.min(s.value, s.target))}/${number(s.target)}</span>`}</div>`;
      })
      .join('');
  }

  function showTrophies(): void {
    setDockOpen(false);
    if (opening || chestBusy || screen === 'trophy') return;
    sfx('nav');
    show('trophy');
    renderTrophies(checkTrophies() ?? trophyStates());
    if (isAuthorityOnline()) {
      void authorityTransport!
        .unlockTrophies()
        .then((res) => {
          applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
          counters();
          if (screen === 'trophy') renderTrophies();
        })
        .catch(() => undefined);
    }
  }
  byId('trophyButton').addEventListener('click', showTrophies);

  /* ---------- wire runtime hooks ---------- */
  packRuntime.getScreen = () => screen;
  packRuntime.isOpening = () => opening;
  packRuntime.isGripped = () => !!grip;
  packRuntime.isSwapping = () => swapping;
  packRuntime.isChestBusy = () => chestBusy;
  packRuntime.isDialogOpen = () => dialog.open;
  packRuntime.getProgress = () => progress;
  packRuntime.getGlowTier = glowTier;
  packRuntime.getStage = () => stage;
  packRuntime.getPouch = () => pouch;
  packRuntime.onChestContextLost = (canvas) => {
    cancelChestFlights();
    canvas.remove();
    chestFx.layer = null;
  };

  fxRuntime.getScreen = () => screen;
  fxRuntime.hasRevealQueue = () =>
    revealQueue.length > 0 || Boolean(batchState && batchState.phase !== 'done');
  fxRuntime.onCheckTrophies = () => {
    checkTrophies();
  };
  fxRuntime.onRecoverChargeFx = recoverChargeFx;

  /* ---------- boot renderers & state ---------- */
  report(78, 'render');
  await nextFrame();
  if (!initPack3d()) showPackFallback();
  document.fonts
    ?.load('750 16px Archive', '1000亿分之一')
    .then(() => {
      paintPackTextures();
      wakePack();
    })
    .catch(() => {});

  sizeFx();
  byId('fx').hidden = true;
  window.addEventListener('resize', () => {
    sizeFx();
    wakePack();
  });
  stage.addEventListener('pointerdown', wakePack, { capture: true });
  stage.addEventListener('pointerenter', wakePack);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wakePack();
  });
  packWrap.classList.toggle('has-interacted', save.guideSeen);
  setTear(progress);
  updateSound();
  counters();

  syncCurrentPack();
  updateMarketDot();
  renderLevel();
  renderChest();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTrophyText();
      swap3d.finish?.();
      if (grip) {
        try {
          clearGrip();
          cancelTearFrame();
          clickBlocked = false;
          setTear(0);
        } catch {
          recoverPackInput();
        }
      }
      cancelChestFlights();
      clearTransientFx();
      clearMouthFx();
      clearWarmPackLabels();
    } else {
      sizeFx();
      if (fxState.running && !fxState.raf) {
        fxState.running = false;
        startFx();
      }
      if (screen === 'home') wakePack();
      kickMini();
    }
  });

  document.body.dataset.screen ??= screen;
  trophyReady = true;
  checkTrophies(trophyFirstRun);
  if (
    !save.draws &&
    !save.keys.length &&
    pending &&
    pending.tier > 0 &&
    !packKind(save.currentPack).famous
  ) {
    pending = null;
    save.pending = null;
    createPending();
  }
  if (!save.sound) {
    save.sound = true;
    commitSave({ type: 'settings.sound', payload: { sound: true } });
    updateSound();
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') document.body.classList.add('kbd');
  });
  document.addEventListener('pointerdown', () => document.body.classList.remove('kbd'));

  /* Batch lock during chest collection */
  {
    const stop = (e: Event) => {
      if (chestBusy && e.isTrusted) {
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    for (const type of [
      'pointerdown',
      'pointerup',
      'pointermove',
      'touchstart',
      'touchmove',
      'touchend',
      'click',
      'dblclick',
      'contextmenu',
      'wheel',
      'keydown',
      'keyup',
    ] as const) {
      document.addEventListener(type, stop, { capture: true, passive: false });
    }
  }

  /* Mobile home buttons fast tap */
  {
    const selector = '#homeView button:not(#pouch),#soundButton,#sharedDock button';
    let tap: { b: HTMLButtonElement; id: number; x: number; y: number } | null = null;
    let lastTap: { b: HTMLButtonElement; at: number } | null = null;
    const eligible = (b: Element | null | undefined): b is HTMLButtonElement =>
      b instanceof HTMLButtonElement &&
      !b.disabled &&
      !b.closest('[hidden]') &&
      getComputedStyle(b).visibility === 'visible';

    document.addEventListener(
      'touchstart',
      (e) => {
        tap = null;
        if (
          chestBusy ||
          !Object.prototype.hasOwnProperty.call(tabIds, screen) ||
          dialog.open ||
          !levelDialog.hidden ||
          e.touches.length !== 1
        ) {
          return;
        }
        const b = (e.target as Element | null)?.closest?.(selector);
        if (!eligible(b)) return;
        const t = e.changedTouches[0];
        if (t) tap = { b, id: t.identifier, x: t.clientX, y: t.clientY };
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        if (!tap) return;
        const t = Array.from(e.touches).find((touch) => touch.identifier === tap!.id);
        if (e.touches.length !== 1 || !t || Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 14) {
          tap = null;
        }
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchcancel',
      () => {
        tap = null;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchend',
      (e) => {
        const a = tap;
        tap = null;
        if (
          !a ||
          chestBusy ||
          !Object.prototype.hasOwnProperty.call(tabIds, screen) ||
          dialog.open ||
          !levelDialog.hidden ||
          e.touches.length ||
          !eligible(a.b)
        ) {
          return;
        }
        const t = Array.from(e.changedTouches).find((touch) => touch.identifier === a.id);
        if (!t || Math.hypot(t.clientX - a.x, t.clientY - a.y) > 14) return;
        const r = a.b.getBoundingClientRect();
        if (
          t.clientX < r.left - 8 ||
          t.clientX > r.right + 8 ||
          t.clientY < r.top - 8 ||
          t.clientY > r.bottom + 8
        ) {
          return;
        }
        if (e.cancelable) e.preventDefault();
        lastTap = { b: a.b, at: performance.now() };
        a.b.click();
      },
      { capture: true, passive: false },
    );
    document.addEventListener(
      'click',
      (e) => {
        if (
          e.isTrusted &&
          lastTap &&
          performance.now() - lastTap.at < 750 &&
          (e.target as Element | null)?.closest?.(selector) === lastTap.b
        ) {
          lastTap = null;
          if (e.cancelable) e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
  }

  /* Gesture guard */
  {
    const stopDefault = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    for (const event of ['gesturestart', 'gesturechange', 'gestureend']) {
      document.addEventListener(event, stopDefault, { capture: true, passive: false });
    }
    for (const event of ['touchstart', 'touchmove'] as const) {
      document.addEventListener(
        event,
        (e) => {
          if (e.touches.length > 1) stopDefault(e);
        },
        { capture: true, passive: false },
      );
    }
  }

  /* ---------- language & about ---------- */
  const paintLangButton = () => {
    byId('langButton').innerHTML =
      LANG_ICON + `<span>${LANGS.find(([c]) => c === LANG)?.[1] ?? ''}</span>`;
  };

  const paintAboutButton = () => {
    const button = byId('aboutButton');
    button.innerHTML = icon('info');
    button.setAttribute('aria-label', tr('关于'));
  };

  document.addEventListener('langchange', paintLangButton);
  document.addEventListener('langchange', paintAboutButton);

  function showAbout(): void {
    openDialog(
      '关于',
      `<nav class="about-links">
    <a class="about-nav" href="/privacy" target="_blank" rel="noopener"><span class="about-nav-icon">${icon('shield')}</span><span>隐私政策</span><span class="about-chevron" aria-hidden="true">›</span></a>
    <a class="about-nav" href="/contact" target="_blank" rel="noopener"><span class="about-nav-icon">${icon('mail')}</span><span>联系</span><span class="about-chevron" aria-hidden="true">›</span></a>
  </nav>`,
    );
  }

  byId('aboutButton').addEventListener('click', () => {
    sfx('nav');
    showAbout();
  });

  function openLanguageDialog(): void {
    openDialog(
      '语言',
      `<div class="lang-list">${LANGS.map(([code, name]) => `<button type="button" class="lang-item${code === LANG ? ' on' : ''}" data-lang="${code}" lang="${code}">${name}</button>`).join('')}</div>`,
    );
  }

  byId('langButton').addEventListener('click', () => {
    sfx('nav');
    openLanguageDialog();
  });

  function reloadFromSave(): void {
    cancelChestFlights();
    clearTrophyText();
    clearTransientFx();
    clearMouthFx();
    endCeremony();
    if (dialog.open) dialog.close();
    levelDialogFrom = levelDialogTo = levelFrom = null;
    levelDialog.classList.remove('in');
    levelDialog.hidden = true;
    blockForLevel(false);

    bannerQueue = [];
    bannerBusy = false;
    trophyBanner.classList.remove('in');
    trophyBanner.hidden = true;

    chargeQueue = [];
    activeChargeItems = [];
    dockCharges = [];
    fastTrophyItems = [];
    fastTrophyRunning = false;
    chargeBusy = false;
    if (levelSoon) {
      clearTimeout(levelSoon);
      levelSoon = null;
    }

    statsOfKey.clear();
    collectionMode = 'bag';
    collectionStates.bag = freshCollectionFilter();
    collectionStates.binder = freshCollectionFilter();
    talentSearchInput.value = '';
    closeTalentSuggest();
    viewed = null;
    clearBatchReveal();
    openedBatch = [];
    revealQueue = [];
    openAllPending = false;
    opening = false;
    progress = 0;
    setTear(0);
    chestSeen = null;
    chestUnlaunched = 0;
    chestIncoming = {};
    lastRenderedLv = -1;
    dockReady = false;

    syncTrophyFromSave();
    applyLevel();
    pending = savedPending();
    pastName = save.pending?.name ?? '';

    if (freshTimer) {
      clearTimeout(freshTimer);
      freshTimer = 0;
    }
    const isFresh = !save.draws && !save.keys.length;
    document.body.classList.toggle('fresh', isFresh);

    if (screen !== 'home') show('home');
    packWrap.classList.toggle('has-interacted', save.guideSeen);
    updateSound();
    counters();
    syncCurrentPack();
    updateMarketDot();
    renderLevel();
    renderChest();
    checkTrophies(trophyFirstRun);

    if (
      !save.draws &&
      !save.keys.length &&
      pending &&
      pending.tier > 0 &&
      !packKind(save.currentPack).famous
    ) {
      pending = null;
      save.pending = null;
      createPending();
    }
    requestAnimationFrame(fitDock);
  }

  byId('dialogBody').addEventListener('click', (event) => {
    const b = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-lang]');
    if (!b || !b.dataset.lang) return;
    sfx('tick');
    dialog.close();
    setLang(b.dataset.lang as LangCode);
  });

  document.addEventListener('langchange', () => {
    packThumbs.clear();
    miniCache.clear();
    packLabels.clear();
    if (miniPack.gl) {
      for (const pair of miniPack.tex.values()) {
        for (const t of pair) miniPack.gl.deleteTexture(t);
      }
    }
    miniPack.tex.clear();
    chestResetTex();
    if (swap3d.layers) {
      for (const layer of swap3d.layers) layer.key = null;
    }
    try {
      paintPackTextures();
      wakePack();
    } catch {}
    for (const item of miniPack.items) item.drawnAt = 0;
    kickMini();
    renderTray();
    renderLevel();
    if (screen === 'market') renderMarket();
    if (screen === 'trophy') renderTrophies();
    if (screen === 'binder') renderBinder();
    if (screen === 'social') social.renderIfVisible();
    if (screen === 'arena') pvp.renderIfVisible();
    if (screen === 'tower') tower.renderIfVisible();
    if (screen === 'result' && viewed) {
      renderPerson(viewed, resultSource, false, lastPastOwnerOverride);
    }
  });

  paintAboutButton();

  function fitTitle(): void {
    const h = byId('gameTitle');
    h.style.fontSize = '';
    const room = document.documentElement.clientWidth - 32;
    const r = document.createRange();
    r.selectNodeContents(h);
    let size = parseFloat(getComputedStyle(h).fontSize);
    for (let n = 0; n < 30 && r.getBoundingClientRect().width > room && size > 18; n++) {
      size -= 1;
      h.style.fontSize = size + 'px';
    }
  }
  document.addEventListener('langchange', () => requestAnimationFrame(fitTitle));
  window.addEventListener('resize', fitTitle);

  function fitDock(): void {
    const entries = Array.from(
      document.querySelectorAll<HTMLElement>('.home-entries .entry:not([hidden])'),
    );
    entries.forEach((e) => {
      e.style.fontSize = '';
    });
    if (!entries.length) return;
    let size = parseFloat(getComputedStyle(entries[0]!).fontSize);
    const over = () => entries.some((e) => e.scrollWidth > e.clientWidth + 1);
    for (let n = 0; n < 14 && over() && size > 9; n++) {
      size -= 0.5;
      entries.forEach((e) => {
        e.style.fontSize = size + 'px';
      });
    }
  }
  document.addEventListener('langchange', () => requestAnimationFrame(fitDock));
  window.addEventListener('resize', fitDock);

  updateSharedDock(screen);
  const latestLang = detectLang();
  if (latestLang !== LANG) {
    await setLangAsync(latestLang, false);
  } else if (LANG !== 'zh') {
    trNode(document.body);
  }
  paintLangButton();
  paintAboutButton();
  fitTitle();
  fitDock();

  document.body.classList.remove('auth-booting');
  report(100, 'ready');

  const scheduleIdle = (fn: () => void, fallbackMs: number) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(fn);
    } else {
      setTimeout(fn, fallbackMs);
    }
  };
  scheduleIdle(() => {
    document.documentElement.style.setProperty('--paper-tex', `url(${paperTexture(1)})`);
    document.documentElement.style.setProperty('--desk-tex', `url(${paperTexture(0.55)})`);
  }, 150);
  scheduleIdle(prepareCardBackArt, 400);
  scheduleIdle(warmHistoricalTiers, 650);

  return {
    getPlayMode: () => playMode,
    serializeSave,
    setOnlineSyncHandler,
    setOnlineMutationHandler,
    attachAuthorityTransport: (t) => {
      authorityTransport = t;
    },
    attachSocialTransport: (t) => social.attachTransport(t),
    attachPvpTransport: (t) => {
      pvp.attachTransport(t);
      tower.attachTransport(t);
    },
    attachGiftTransport,
    onAuthStateChanged: () => {
      social.onAuthStateChanged();
      pvp.onAuthStateChanged();
    },
    showAnnouncement: (ann: AnnouncementDTO) => {
      const title = ann.title?.trim() || '系统公告';
      const bodyHtml = safe(ann.content || '').replace(/\r?\n/g, '<br>');
      openDialog(
        title,
        `<div class="gm-ann-body">${bodyHtml}</div><div class="share-actions" style="margin-top:16px"><button type="button" class="claim" id="gmAnnConfirm">我知道了</button></div>`,
      );
      byId('gmAnnConfirm').addEventListener('click', () => dialog.close());
    },
    switchToOfflineSave,
    switchToOnlineSave,
    onSaveReloaded: () => {
      reloadFromSave();
      pvp.onSaveReloaded();
    },
    openLanguageDialog,
    setLang: (code: LangCode) => setLangAsync(code, true),
    playSfx: (name) => sfx(name),
  };
}
