import '../styles/game.css';
import type {
  LangCode,
  PersonSnapshot,
  PlacementStats,
  ScreenName,
  TalentTag,
} from '../types';
import {
  ABILITIES,
  historicalById,
  identityOf,
  lifespanPlacement,
  lifespanTier,
  loadPerson,
  personKey,
  RARITIES,
  scorePlacement,
  warmHistoricalTiers,
} from '../../shared/gen/generator.js';
import { createBinderController } from '../features/binder/binderController';
import { getForgeLevel } from '../core/forge';
import { createChestController } from '../features/chest/chestController';
import { createGiftController } from '../features/gift/giftController';
import { createMailController } from '../features/mail/mailController';
import { createMarketController } from '../features/market/marketController';
import { createTrophyController } from '../features/trophy/trophyController';
import { detectLang, LANG, LANG_ICON, LANGS, setLang, setLangAsync, tr, trNode } from '../core/i18n';
import { toHant } from '../../shared/gen/names.js';
import {
  LEVEL_CELLS,
  LEVEL_CHARGE,
  levelWeights,
  packCards,
  packKind,
} from '../../shared/gen/packs.js';
import { calendar, clamp, number, randomFor, TOTAL } from '../../shared/gen/rng.js';
import { MAX_PACK_OPEN_COUNT } from '../../shared/rules/constants.js';
import {
  applyLevel,
  commitSave,
  isNamesakeCard,
  isPastPack,
  loadCollectedPerson,
  NAME_PACKS,
  namePackKind,
  save,
  serializeSave,
  setOnlineMutationHandler,
  setOnlineSyncHandler,
  SHELF_TIER,
  shelfOf,
  switchToOnlineSave,
} from '../core/save';
import {
  levelShown,
  stepGrade,
  syncTrophyFromSave,
  TROPHY_TRACKS,
  trophyStates,
} from '../core/trophies';
import { applyWish, availableWish, RECENT_WISH_LIMIT } from '../../shared/gen/wishes.js';
import { byId, mixHex, mobileRender, motion, paperTexture, TAU } from '../render/art';
import {
  audio,
  bindAudioGlobalEvents,
  setSoundEnabled,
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
  ring,
  ripples,
  setupTwinkles,
  sizeFx,
  startFx,
  TIER_COLORS,
} from '../render/fx';
import {
  bindMiniPackGlobalEvents,
  clearMouthFx,
  clearWarmPackLabels,
  initPack3d,
  kickMini,
  miniCache,
  miniPack,
  mountMiniPack,
  pack3d,
  packRuntime,
  paintPackTextures,
  runPackSwap,
  showPackFallback,
  swap3d,
  unmountMiniPack,
  wakePack,
  warmPackLabels,
  type PackPose,
} from '../render/pack3d';
import {
  drawCardBack,
  packLabels,
  packThumbs,
} from '../render/packArt';
import type {
  AnnouncementDTO,
  LevelDTO,
  ServerPayloadMap,
  TrophySnapshotDTO,
  TrophyUnlockItemDTO,
} from '../../shared/protocol/index.js';
import { GameClientError } from '../net/gameClient';
import { portrait, releasePortrait } from '../render/portrait';
import type {
  AuthorityTransport,
  BootProgressEvent,
  GameRuntimeBridge,
} from './gameBridge';
import { icon, mountStaticIcons } from './icons';
import { createPvpController } from './pvp';
import { createForgeController } from './forge';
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
    forge: byId('forgeView'),
  };
  const stage = byId('stage');
  const pouch = byId<HTMLButtonElement>('pouch');
  const card = byId('personCard');
  const cardStage = byId('cardStage');
  const dialog = byId<HTMLDialogElement>('dialog');
  const packWrap = byId('packWrap');
  const ctaRow = document.querySelector<HTMLElement>('.cta-row')!;

  let authorityTransport: AuthorityTransport | null = null;
  const isAuthorityOnline = (): boolean => Boolean(authorityTransport?.isOnline());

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
  let returnFocus: Element | null = null;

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
  const tabIds: Record<'home' | 'bag' | 'binder' | 'trophy' | 'market' | 'social' | 'arena' | 'tower' | 'forge', string> = {
    home: 'homeButton',
    bag: 'bagButton',
    binder: 'binderButton',
    trophy: 'trophyButton',
    market: 'marketButton',
    social: 'socialButton',
    arena: 'arenaButton',
    tower: 'towerButton',
    forge: 'forgeButton',
  };
  const drawerTabs = new Set<ScreenName>(['binder', 'trophy', 'social', 'arena', 'tower', 'forge']);
  const tabScroll: Record<string, number> = {
    home: 0,
    bag: 0,
    binder: 0,
    trophy: 0,
    market: 0,
    social: 0,
    arena: 0,
    tower: 0,
    forge: 0,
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
        chest.cancelChestFlights();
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
    setSoundEnabled(save.sound);
    const button = byId('soundButton');
    const label = save.sound ? '关闭音效' : '开启音效';
    button.innerHTML = icon(save.sound ? 'sound' : 'mute');
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  let freshTimer: ReturnType<typeof setTimeout> | 0 = 0;
  function counters(): void {
    const count = `已开启 <strong>${number(save.draws)}</strong> 包`;
    byId('homeCount').innerHTML = count;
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

  function renderCardInto(targetEl: HTMLElement, p: PersonSnapshot): void {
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
    const forgeLv = getForgeLevel(save, personKey(p));
    const forgeTag = forgeLv > 0 ? `<span class="forge-card-lv" title="六维属性 +${forgeLv * 2}%">+${forgeLv}</span>` : '';
    targetEl.className = `card rarity-frame ${grade}`;
    targetEl.innerHTML = `<div class="card-body">${[1, 2, 3].map((z) => `<i class="edge" style="--z:-${z}px"></i>`).join('')}<div class="card-inner"><div class="foil-skin" aria-hidden="true"><i></i></div>${p.tier === 3 ? `<div class="twinkles" aria-hidden="true">${'<i></i>'.repeat(11)}</div>` : ''}${p.tier === 4 ? `<div class="ur-motes" aria-hidden="true">${UR_MOTES}</div>` : ''}<div class="portrait"><canvas width="672" height="352" aria-hidden="true"></canvas><div class="portrait-meta">${serial(p)}</div></div>
    <div class="record"><div class="record-content"><div class="name-row"><span class="rarity name-grade ${grade}">${grade}</span><h2>${safe(nameOf(p))}${forgeTag}</h2><span class="card-score" aria-label="${p.score} 分">${p.score}</span></div><p class="origin">${birthLabel(p)}出生 · ${origin}<br>${calendar(p.year)} · ${p.female ? '女' : '男'}${role}</p>
    <dl class="life"><div><dt>抽到时</dt><dd>${formatAge(p.age)}</dd></div><div><dt>还能活</dt><dd>${lifeKnown ? formatRemaining(p.remaining!) : '—'}</dd></div><div class="life-span ${lifeTier ? 'rare-life ' + lifeRarity : ''}"><dt><button type="button" class="life-rank-trigger" data-life-rank aria-label="一生寿命，查看寿命排名">一生寿命${badge(lifeTier)}</button></dt><dd>${lifeKnown ? formatAge(p.life!) : '未详'}</dd></div></dl>
    ${lifeKnown ? `<div class="life-line ${lifeTier ? lifeRarity : ''}" role="progressbar" aria-label="已度过的寿命" aria-valuenow="${Math.round((100 * p.age) / p.life!)}"><i style="width:${((100 * p.age) / p.life!).toFixed(2)}%"></i></div>` : ''}
    ${p.wish ? `<p class="wish"><b>此时的愿望</b>「${safe(p.wish)}」</p>` : ''}
    ${radarMarkup(p.attributes)}
    <div class="tags-heading"><strong>天赋</strong></div>${tags ? `<div class="tag-row${shown === 2 ? ' two' : ''}">${tags}</div>` : `<p class="no-rare">无</p>`}</div></div></div></div>`;
    if (LANG !== 'zh') trNode(targetEl);
    const baseCanvas = targetEl.querySelector<HTMLCanvasElement>('.portrait canvas');
    if (baseCanvas) portrait(baseCanvas, p);
  }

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
    const forgeLv = source === 'bag' ? getForgeLevel(save, personKey(p)) : 0;
    const forgeTag = forgeLv > 0 ? `<span class="forge-card-lv" title="六维属性 +${forgeLv * 2}%">+${forgeLv}</span>` : '';
    cardStage.className = 'card-stage ' + grade + (reveal ? '' : ' lit');
    card.className = `card rarity-frame ${grade}${reveal ? ' hold' : ''}`;
    renderCardStack(source === 'home' && revealTotal > 1 ? revealTotal : 0, reveal);
    card.innerHTML = `<div class="card-body">${[1, 2, 3].map((z) => `<i class="edge" style="--z:-${z}px"></i>`).join('')}${reveal && p.tier ? '<div class="card-back" aria-hidden="true"></div>' : ''}<div class="card-inner">${reveal && p.tier === 4 ? '<div class="foil-skin" aria-hidden="true"><i></i></div>' : ''}${p.tier === 3 ? `<div class="twinkles" aria-hidden="true">${'<i></i>'.repeat(11)}</div>` : ''}${p.tier === 4 ? `<div class="ur-motes" aria-hidden="true">${UR_MOTES}</div>` : ''}<div class="portrait"><canvas width="672" height="352" aria-hidden="true"></canvas><div class="portrait-meta">${serial(p)}</div></div>
    <div class="record"><div class="record-content"><div class="name-row"><span class="rarity name-grade ${grade}">${grade}</span><h2 id="personName" tabindex="-1">${safe(nameOf(p))}${forgeTag}</h2><span class="card-score" aria-label="${p.score} 分">${p.score}</span></div><p class="origin">${birthLabel(p)}出生 · ${origin}<br>${calendar(p.year)} · ${p.female ? '女' : '男'}${role}</p>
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
    else if (source === 'home' && !revealQueue.length) trophy.checkTrophies();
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
    if (!isAuthorityOnline()) return;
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
    if (chestBusy && shownCount(save.currentPack) < 1) chest.cancelChestFlights();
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
        ? Math.min(ownedCount, Math.max(1, shownCount(packKey)), MAX_PACK_OPEN_COUNT)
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
    trophy.checkTrophies();
    if (trophyReady) {
      dockToQueue();
      market.updateMarketDot();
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
    if (opening || progress < 1 || !isAuthorityOnline() || !hasPack()) return;
    opening = true;
    pouch.setAttribute('aria-busy', 'true');
    const packKey = save.pending?.pack ?? save.currentPack;
    const ownedCount = save.packs[packKey] ?? 0;
    const packsToOpen =
      openAll && isBasePack(packKey) && ownedCount > 1
        ? Math.min(ownedCount, Math.max(1, shownCount(packKey)), MAX_PACK_OPEN_COUNT)
        : 1;

    let person: PersonSnapshot;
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

  const binder = createBinderController({
    binderView: views.binder,
    mainViewport,
    tabScroll,
    sfx: (name) => sfx(name),
    showScreen: (next) => show(next),
    nameOf,
    toggleFavorite,
    updateFavoriteButton,
    cardScoreDetails,
    renderPerson: (p, source) => renderPerson(p, source),
  });
  const renderBinder = () => binder.renderBinder();
  const showBag = () => binder.showBag();
  const showBinder = () => binder.showBinder();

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
    trophy.checkTrophies();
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

  const forge = createForgeController({
    container: byId('forgeView'),
    sfx,
    nameOf,
    renderCard: renderCardInto,
    onSaveChanged: () => {
      counters();
      if (screen === 'bag' || screen === 'binder') renderBinder();
    },
  });

  function showForge(): void {
    if (opening || chestBusy) return;
    if (screen === 'forge') {
      setDockOpen(false);
      return;
    }
    sfx('nav');
    show('forge');
    forge.open();
  }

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

  let socialUnreadCount = 0;
  let mailUnreadCount = 0;
  function syncDockMoreDot(): void {
    dockMoreDot.hidden = socialUnreadCount + mailUnreadCount <= 0;
  }

  const social = createSocialController({
    container: byId('socialView'),
    banner: byId<HTMLButtonElement>('broadcastBanner'),
    onBadgeChange(count) {
      socialBadge.hidden = count <= 0;
      socialBadge.textContent = count > 99 ? '99+' : String(count);
      socialUnreadCount = count;
      socialBadge.hidden = count <= 0;
      socialBadge.textContent = count > 99 ? '99+' : String(count);
      syncDockMoreDot();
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
  byId('forgeButton').addEventListener('click', showForge);
  byId('socialButton').addEventListener('click', showSocial);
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
  const market = createMarketController({
    getScreen: () => screen,
    isBusy: () => opening || chestBusy,
    getAuthorityTransport: () => authorityTransport,
    setDockOpen,
    showScreen: show,
    sfx: (name) => sfx(name),
    counters,
    showRpcNotice,
    applyServerTrophyUnlocks,
  });

  /* ---------- pack tray ---------- */
  const shownCount = (key: string): number =>
    Math.max(0, (save.packs[key] ?? 0) - chest.getIncoming(key));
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
      const batch = Math.min(total, MAX_PACK_OPEN_COUNT);
      const text = total > MAX_PACK_OPEN_COUNT ? `批量开启 ×${batch}` : `全部开启 ×${total}`;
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
      if (pending) parkPending();
      if (isAuthorityOnline()) {
        void authorityTransport!
          .selectPack(key)
          .then((res) => {
            save.currentPack = res.currentPack;
            save.pending = res.pending;
            save.parked = res.parked;
            pending = savedPending();
          })
          .catch(() => undefined);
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

  /* ---------- gift transfer ---------- */
  const gift = createGiftController({
    dialog,
    openDialog,
    sfx: (name) => sfx(name),
    getScreen: () => screen,
    getViewed: () => viewed,
    setViewed: (p) => {
      viewed = p;
    },
    clearRevealQueue: () => {
      revealQueue = [];
    },
    nameOf,
    counters,
    showBag,
    renderBinder,
    renderPerson,
    showArena,
    onSaveMutated: () => pvp.onSaveReloaded(),
    getLevelShownLv: () => levelShown.lv,
    onLevelUpBefore: (prevLv) => {
      levelFrom ??= prevLv;
    },
    enqueueChargeVisual,
    applyServerTrophyUnlocks,
  });

  const mail = createMailController({
    dialog,
    openDialog,
    sfx: (name) => sfx(name),
    showNotice: showRpcNotice,
    onRewardsGranted: () => {
      renderTray();
      syncCurrentPack();
      renderPile();
      chest.renderChest();
      counters();
      forge.renderIfVisible();
    },
    onBadgeChange: (count) => {
      mailUnreadCount = count;
      syncDockMoreDot();
    },
    onOpen: () => setDockOpen(false),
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
    chest.renderChest();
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
        trophy.enqueueBanner(track, u.reached - 1);
      }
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
      trophy.checkTrophies();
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
      trophy.checkTrophies();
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
  const chest = createChestController({
    stage,
    tray,
    dialog,
    levelDialog,
    getScreen: () => screen,
    getLevelShownLv: () => levelShown.lv,
    isOpening: () => opening,
    isGripped: () => !!grip,
    isSwapping: () => swapping,
    isBusy: () => chestBusy,
    setBusy: (b) => {
      chestBusy = b;
    },
    getAuthorityTransport: () => authorityTransport,
    sfx: (name, tier) => sfx(name, tier),
    packCountLabel,
    renderTray,
    renderPile,
    syncCurrentPack,
    showRpcNotice,
  });

  /* ---------- trophies ---------- */
  const trophy = createTrophyController({
    getScreen: () => screen,
    isBusy: () => opening || chestBusy,
    canOpenFromBanner: () => {
      const batchActive = Boolean(batchState && batchState.phase !== 'done');
      return !opening && (screen !== 'result' || (!revealQueue.length && !batchActive));
    },
    getAuthorityTransport: () => authorityTransport,
    setDockOpen,
    showScreen: show,
    sfx: (name) => sfx(name),
    counters,
    applyServerTrophyUnlocks,
  });
  let trophyReady = false;
  function dockToQueue(): void {
    flushTrophyExp();
  }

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
  packRuntime.onChestContextLost = (canvas) => chest.onContextLost(canvas);

  fxRuntime.getScreen = () => screen;
  fxRuntime.hasRevealQueue = () =>
    revealQueue.length > 0 || Boolean(batchState && batchState.phase !== 'done');
  fxRuntime.onCheckTrophies = () => {
    trophy.checkTrophies();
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
  market.updateMarketDot();
  renderLevel();
  chest.renderChest();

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
      chest.cancelChestFlights();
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
  trophy.setReady(true);
  trophy.checkTrophies();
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
    chest.cancelChestFlights();
    clearTrophyText();
    clearTransientFx();
    clearMouthFx();
    endCeremony();
    if (dialog.open) dialog.close();
    levelDialogFrom = levelDialogTo = levelFrom = null;
    levelDialog.classList.remove('in');
    levelDialog.hidden = true;
    blockForLevel(false);

    trophy.clearBanners();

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

    binder.resetOnSaveReload();
    viewed = null;
    clearBatchReveal();
    openedBatch = [];
    revealQueue = [];
    openAllPending = false;
    opening = false;
    progress = 0;
    setTear(0);
    chest.resetOnSaveReload();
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
    market.updateMarketDot();
    renderLevel();
    chest.renderChest();
    trophy.checkTrophies();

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
    chest.resetTex();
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
    if (screen === 'market') market.renderMarket();
    if (screen === 'trophy') trophy.renderTrophies();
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
    serializeSave,
    setOnlineSyncHandler,
    setOnlineMutationHandler,
    attachAuthorityTransport: (t) => {
      authorityTransport = t;
      forge.attachTransport(t);
    },
    attachSocialTransport: (t) => social.attachTransport(t),
    attachPvpTransport: (t) => {
      pvp.attachTransport(t);
      tower.attachTransport(t);
    },
    attachGiftTransport: (t) => gift.attachTransport(t),
    attachMailTransport: (t) => mail.attachTransport(t),
    onAuthStateChanged: () => {
      social.onAuthStateChanged();
      pvp.onAuthStateChanged();
      mail.onAuthStateChanged();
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
