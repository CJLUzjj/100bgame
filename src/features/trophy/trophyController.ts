import { number } from '../../../shared/gen/rng.js';
import type { LevelDTO, TrophySnapshotDTO, TrophyUnlockItemDTO } from '../../../shared/protocol/index.js';
import { cupIcon, stepGoal, stepGrade, trophyStates } from '../../core/trophies';
import { byId } from '../../render/art';
import type { ScreenName, TrophyState, TrophyTrack } from '../../types';
import type { AuthorityTransport } from '../../ui/gameBridge';

export interface TrophyControllerDeps {
  getScreen: () => ScreenName;
  isBusy: () => boolean;
  canOpenFromBanner: () => boolean;
  getAuthorityTransport: () => AuthorityTransport | null;
  setDockOpen: (open: boolean) => void;
  showScreen: (screen: ScreenName) => void;
  sfx: (name: 'nav' | 'fav') => void;
  counters: () => void;
  applyServerTrophyUnlocks: (
    unlocked: TrophyUnlockItemDTO[],
    serverLevel: LevelDTO,
    serverChests: number,
    serverTrophy: TrophySnapshotDTO,
    flushNow?: boolean,
  ) => void;
}

export interface TrophyController {
  setReady: (ready: boolean) => void;
  enqueueBanner: (track: TrophyTrack, level: number) => void;
  clearBanners: () => void;
  checkTrophies: () => TrophyState[] | null;
  trophyBump: (field: string) => void;
  renderTrophies: (states?: TrophyState[]) => void;
  showTrophies: () => void;
}

export function createTrophyController(deps: TrophyControllerDeps): TrophyController {
  let trophyReady = false;
  const trophyBanner = byId('trophyBanner');
  let bannerQueue: { track: TrophyTrack; level: number }[] = [];
  let bannerBusy = false;

  function nextBanner(): void {
    if (bannerBusy || !bannerQueue.length) return;
    const { track, level } = bannerQueue.shift()!;
    bannerBusy = true;
    trophyBanner.innerHTML = `${cupIcon(stepGrade(track, level))}<span class="tb-text"><b>${track.name}</b><i>${track.goal(stepGoal(track, level))}</i></span>`;
    trophyBanner.hidden = false;
    void trophyBanner.offsetWidth;
    trophyBanner.classList.add('in');
    deps.sfx('fav');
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
    if (deps.canOpenFromBanner()) showTrophies();
  });

  function checkTrophies(): TrophyState[] | null {
    if (!trophyReady) return null;
    const states = trophyStates();
    if (deps.getScreen() === 'trophy') renderTrophies(states);
    return states;
  }

  function trophyBump(field: string): void {
    const transport = deps.getAuthorityTransport();
    if (!trophyReady || !transport?.isOnline()) return;
    if (field !== 'shares') return;
    void transport
      .bumpTrophy('shares')
      .then((res) => {
        deps.applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
        deps.counters();
        if (deps.getScreen() === 'trophy') renderTrophies();
      })
      .catch(() => undefined);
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
    deps.setDockOpen(false);
    if (deps.isBusy() || deps.getScreen() === 'trophy') return;
    deps.sfx('nav');
    deps.showScreen('trophy');
    renderTrophies(checkTrophies() ?? trophyStates());
    const transport = deps.getAuthorityTransport();
    if (transport?.isOnline()) {
      void transport
        .unlockTrophies()
        .then((res) => {
          deps.applyServerTrophyUnlocks(res.unlockedTrophies, res.level, res.chests, res.trophy, true);
          deps.counters();
          if (deps.getScreen() === 'trophy') renderTrophies();
        })
        .catch(() => undefined);
    }
  }

  byId('trophyButton').addEventListener('click', showTrophies);

  return {
    setReady: (ready) => {
      trophyReady = ready;
    },
    enqueueBanner: (track, level) => {
      bannerQueue.push({ track, level });
      nextBanner();
    },
    clearBanners: () => {
      bannerQueue = [];
      bannerBusy = false;
      trophyBanner.classList.remove('in');
      trophyBanner.hidden = true;
    },
    checkTrophies,
    trophyBump,
    renderTrophies,
    showTrophies,
  };
}
