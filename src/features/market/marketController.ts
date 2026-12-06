import { packKind } from '../../../shared/gen/packs.js';
import type { LevelDTO, TrophySnapshotDTO, TrophyUnlockItemDTO } from '../../../shared/protocol/index.js';
import {
  BASE_GIFT,
  BASE_GIFT_N,
  baseLeft,
  goldNeed,
  goldTaken,
  MARKET_FREE,
  marketState,
  save,
  SHELF_INTERVAL,
  SHELF_TIER,
  shelfOf,
  shelfSlot,
} from '../../core/save';
import { GameClientError } from '../../net/gameClient';
import { byId } from '../../render/art';
import { floatDots } from '../../render/fx';
import { mountMiniPack, unmountMiniPack } from '../../render/pack3d';
import type { MarketState, ScreenName } from '../../types';
import type { AuthorityTransport } from '../../ui/gameBridge';

export interface MarketControllerDeps {
  getScreen: () => ScreenName;
  isBusy: () => boolean;
  getAuthorityTransport: () => AuthorityTransport | null;
  setDockOpen: (open: boolean) => void;
  showScreen: (screen: ScreenName) => void;
  sfx: (name: 'nav' | 'claim') => void;
  counters: () => void;
  showRpcNotice: (msg: string) => void;
  applyServerTrophyUnlocks: (
    unlocked: TrophyUnlockItemDTO[],
    serverLevel: LevelDTO,
    serverChests: number,
    serverTrophy: TrophySnapshotDTO,
    flushNow?: boolean,
  ) => void;
}

export interface MarketController {
  updateMarketDot: () => void;
  syncMarketFromServer: () => void;
  renderMarket: (state?: MarketState) => void;
  showMarket: () => void;
}

const FREE_CLAIM_LABEL = '免费领取<i class="entry-badge" aria-hidden="true">1</i>';

export function createMarketController(deps: MarketControllerDeps): MarketController {
  let marketTimer: ReturnType<typeof setInterval> | 0 = 0;
  let marketRestockInFlight = false;
  let marketClaimInFlight = false;

  const isOnline = () => Boolean(deps.getAuthorityTransport()?.isOnline());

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
    if (deps.getScreen() === 'home') updateMarketDot();
  }, 60000);

  function syncMarketFromServer(): void {
    const transport = deps.getAuthorityTransport();
    if (!transport?.isOnline() || marketRestockInFlight) return;
    marketRestockInFlight = true;
    void transport
      .restockMarket()
      .then((res) => {
        marketRestockInFlight = false;
        save.market = res.market;
        if (deps.getScreen() === 'market') renderMarket(res.market);
        updateMarketDot();
      })
      .catch(() => {
        marketRestockInFlight = false;
      });
  }

  function tickMarket(): void {
    const now = Date.now();
    const m = marketState();
    if (isOnline() && (m.slot !== '15m#' + shelfSlot(now) || m.offers.length !== 6)) {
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
    const transport = deps.getAuthorityTransport();
    if (goldTaken(state) || marketClaimInFlight || !transport?.isOnline()) return;
    marketClaimInFlight = true;
    const origHtml = button.innerHTML;
    button.disabled = true;
    button.classList.add('is-loading');
    button.textContent = '领取中…';
    try {
      const res = await transport.claimMarket('gold');
      save.packs[res.packKey] = res.packCount;
      save.market = res.market;
      save.freeUsed = res.freeUsed;
      deps.applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
      deps.sfx('claim');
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
      deps.counters();
    } catch (err) {
      button.classList.remove('is-loading');
      button.innerHTML = origHtml;
      button.disabled = goldTaken(marketState());
      deps.showRpcNotice(err instanceof GameClientError ? err.message : '领取失败，请重试');
    } finally {
      marketClaimInFlight = false;
    }
  }

  function showMarket(): void {
    deps.setDockOpen(false);
    if (deps.isBusy() || deps.getScreen() === 'market') return;
    deps.sfx('nav');
    renderMarket();
    deps.showScreen('market');
    if (isOnline()) syncMarketFromServer();
    if (marketTimer) clearInterval(marketTimer);
    marketTimer = setInterval(() => {
      if (deps.getScreen() === 'market') tickMarket();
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
    const transport = deps.getAuthorityTransport();
    if ('free' in button.dataset) {
      void claimGoldPack(button, state);
      return;
    }
    if ('base' in button.dataset) {
      if (baseLeft(state) || !transport?.isOnline()) return;
      marketClaimInFlight = true;
      const origHtml = button.innerHTML;
      button.disabled = true;
      button.classList.add('is-loading');
      button.textContent = '领取中…';
      try {
        const res = await transport.claimMarket('base');
        save.packs[res.packKey] = res.packCount;
        save.market = res.market;
        deps.applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
        deps.sfx('claim');
        const offer = animateMarketClaim(button, 0);
        button.classList.remove('is-loading');
        button.textContent = '已领取';
        setTimeout(() => {
          offer.classList.add('taken');
          tickMarket();
        }, 520);
        updateMarketDot();
        deps.counters();
      } catch (err) {
        button.classList.remove('is-loading');
        button.innerHTML = origHtml;
        button.disabled = false;
        deps.showRpcNotice(err instanceof GameClientError ? err.message : '领取失败，请重试');
      } finally {
        marketClaimInFlight = false;
      }
      return;
    }
    if (button.closest<HTMLElement>('#marketGrid')?.dataset.slot !== state.slot) {
      syncMarketFromServer();
      return;
    }
    const i = Number(button.dataset.claim);
    const key = state.offers[i];
    if (!key || state.claimed.includes(i) || !transport?.isOnline()) return;
    marketClaimInFlight = true;
    const origText = button.textContent ?? '领取';
    button.disabled = true;
    button.classList.add('is-loading');
    button.textContent = '领取中…';
    try {
      const res = await transport.claimMarket('offer', i);
      save.packs[res.packKey] = res.packCount;
      save.market = res.market;
      save.freeUsed = res.freeUsed;
      deps.applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
      deps.sfx('claim');
      const offer = animateMarketClaim(button, SHELF_TIER[shelfOf(res.packKey)] ?? 0);
      button.classList.remove('is-loading');
      button.textContent = '已领取';
      setTimeout(() => offer.classList.add('taken'), 520);
      updateMarketDot();
      deps.counters();
    } catch (err) {
      button.classList.remove('is-loading');
      button.textContent = origText;
      button.disabled = false;
      deps.showRpcNotice(err instanceof GameClientError ? err.message : '领取失败，请重试');
    } finally {
      marketClaimInFlight = false;
    }
  });

  return {
    updateMarketDot,
    syncMarketFromServer,
    renderMarket,
    showMarket,
  };
}
