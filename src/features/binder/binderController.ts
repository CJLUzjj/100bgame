import { ABILITIES, ATTRIBUTES, personKey, RARITIES } from '../../../shared/gen/generator.js';
import { number } from '../../../shared/gen/rng.js';
import { tr } from '../../core/i18n';
import { getForgeLevel } from '../../core/forge';
import { loadCollectedPerson, save } from '../../core/save';
import { byId } from '../../render/art';
import { portrait } from '../../render/portrait';
import type { PersonSnapshot, ScreenName } from '../../types';
import { cardGrade, escHtml, serial } from '../../ui-kit/dom';
import { icon } from '../../ui/icons';

type BinderSortKey = 'score' | 'life' | `attr:${number}`;
export type CollectionMode = 'bag' | 'binder';

interface BinderCardStats {
  tier: number;
  score: number;
  x: number;
  life: number;
  attrScores: number[];
  attrRanks: number[];
  tagRanks: Map<number, { rank: number; tier: number }>;
}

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

export interface BinderControllerDeps {
  binderView: HTMLElement;
  mainViewport: HTMLElement;
  tabScroll: Record<ScreenName, number>;
  sfx: (name: 'tick' | 'flip') => void;
  showScreen: (screen: ScreenName) => void;
  nameOf: (p: PersonSnapshot) => string;
  toggleFavorite: (key: string, button: HTMLElement) => boolean;
  updateFavoriteButton: (button: HTMLElement, active: boolean) => void;
  cardScoreDetails: (p: PersonSnapshot) => void;
  renderPerson: (p: PersonSnapshot, source: CollectionMode) => void;
}

export interface BinderController {
  getMode: () => CollectionMode;
  updateBinderCount: () => void;
  renderBinder: () => void;
  showBag: () => void;
  showBinder: () => void;
  resetOnSaveReload: () => void;
  invalidateStatsCache: (key: string) => void;
}

const BINDER_PAGE = 20;

export function createBinderController(deps: BinderControllerDeps): BinderController {
  let collectionMode: CollectionMode = 'bag';
  const collectionStates: Record<CollectionMode, CollectionFilterState> = {
    bag: freshCollectionFilter(),
    binder: freshCollectionFilter(),
  };
  const colState = (): CollectionFilterState => collectionStates[collectionMode];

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
            `<button type="button" class="talent-suggest-item${i === 0 ? ' active' : ''}" role="option" data-talent-pick="${m.idx}"><span>${escHtml(ABILITIES[m.idx]!.name)}</span><span class="talent-suggest-count">${m.count}</span></button>`,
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
    deps.sfx('tick');
    renderBinder();
  }

  function removeBinderTalent(idx: number): void {
    const st = colState();
    st.talents = st.talents.filter((t) => t !== idx);
    if (st.talentSort === idx) {
      st.talentSort = st.talents.length ? st.talents[st.talents.length - 1]! : null;
    }
    st.page = 0;
    deps.sfx('tick');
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
        const name = escHtml(ABILITIES[idx]!.name);
        const sorting = st.talentSort === idx && st.sort === null;
        return `<span class="talent-chip${sorting ? ' sorting' : ''}"><button type="button" class="talent-chip-label" data-talent-sort="${idx}" aria-pressed="${sorting}">${name}</button><button type="button" class="talent-chip-remove" data-talent-remove="${idx}" aria-label="移除天赋 ${name}">×</button></span>`;
      })
      .join('');
  }

  function compareBinderKeys(a: string, b: string, sort: BinderSortKey): number {
    const sa = keyStats(a);
    const sb = keyStats(b);
    if (sort === 'score') return sb.score - sa.score || sb.x - sa.x;
    if (sort === 'life') return sb.life - sa.life;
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
    deps.binderView.classList.toggle('is-codex', isCodex);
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
        const sortTag = sortText ? `<b class="binder-stat-val">${escHtml(sortText)}</b> · ` : '';
        const favBtn = favored
          ? (() => {
              const active = favored.has(key);
              const label = active ? '取消收藏' : '收藏档案';
              return `<button type="button" class="binder-favorite favorite" data-favorite="${key}" aria-pressed="${active}" aria-label="${label}" title="${label}">${icon('heart')}</button>`;
            })()
          : '';
        const forgeLv = isCodex ? 0 : getForgeLevel(save, key);
        const forgeBadge = forgeLv > 0 ? `<span class="forge-lv-badge">+${forgeLv}</span>` : '';
        return `<article class="binder-card${isCodex ? ' is-codex' : ''} rarity-frame ${RARITIES[p.tier]!.key}" style="--i:${Math.min(i, 12)}">
      <button type="button" class="binder-open" data-person="${key}">
        <span class="thumb"><canvas width="336" height="176" aria-hidden="true"></canvas></span>
        <span class="binder-meta"><strong>${escHtml(deps.nameOf(p))}${forgeBadge}</strong><small>${sortTag}${escHtml(p.place)} · ${Math.floor(p.age / 12) || p.age}${p.age >= 12 ? '岁' : '个月'}</small></span>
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
    deps.showScreen('bag');
  }

  function showBinder(): void {
    collectionMode = 'binder';
    talentSearchInput.value = colState().query;
    closeTalentSuggest();
    renderBinder();
    deps.showScreen('binder');
  }

  byId('allTab').addEventListener('click', () => {
    if (collectionMode === 'binder') return;
    deps.sfx('tick');
    const st = colState();
    st.filter = false;
    st.page = 0;
    renderBinder();
  });
  byId('favoritesTab').addEventListener('click', () => {
    if (collectionMode === 'binder') return;
    deps.sfx('tick');
    const st = colState();
    st.filter = true;
    st.page = 0;
    renderBinder();
  });
  tierFilter.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-tier]');
    if (!button) return;
    const tier = Number(button.dataset.tier);
    deps.sfx('tick');
    const st = colState();
    st.tier = st.tier === tier ? null : tier;
    st.page = 0;
    renderBinder();
  });
  statFilter.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-sort]');
    if (!button) return;
    const sort = button.dataset.sort as BinderSortKey;
    deps.sfx('tick');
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
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-talent-pick]');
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
      deps.sfx('tick');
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
    deps.sfx('tick');
    colState().page += Number(b.dataset.page);
    renderBinder();
    deps.mainViewport.scrollTop = 0;
    deps.tabScroll[collectionMode] = 0;
  });
  byId('binderList').addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const favorite = target?.closest<HTMLButtonElement>('[data-favorite]');
    if (favorite && favorite.dataset.favorite) {
      if (collectionMode === 'binder') return;
      const active = deps.toggleFavorite(favorite.dataset.favorite, favorite);
      if (colState().filter && !active) {
        renderBinder();
        byId('favoritesTab').focus({ preventScroll: true });
      } else {
        deps.updateFavoriteButton(favorite, active);
        updateBinderCount();
      }
      return;
    }
    const scoreRank = target?.closest<HTMLButtonElement>('[data-score-rank]');
    if (scoreRank && scoreRank.dataset.scoreRank) {
      deps.cardScoreDetails(loadCollectedPerson(scoreRank.dataset.scoreRank));
      return;
    }
    const entry = target?.closest<HTMLButtonElement>('[data-person]');
    if (entry && entry.dataset.person) {
      deps.sfx('flip');
      deps.renderPerson(loadCollectedPerson(entry.dataset.person), collectionMode);
    }
  });

  return {
    getMode: () => collectionMode,
    updateBinderCount,
    renderBinder,
    showBag,
    showBinder,
    resetOnSaveReload: () => {
      statsOfKey.clear();
      collectionMode = 'bag';
      collectionStates.bag = freshCollectionFilter();
      collectionStates.binder = freshCollectionFilter();
      talentSearchInput.value = '';
      closeTalentSuggest();
    },
    invalidateStatsCache: (key) => statsOfKey.delete(key),
  };
}
