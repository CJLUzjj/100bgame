import type {
  PlayerShowcaseDTO,
  PlayerSummaryDTO,
  ShowcaseCardDTO,
  SocialEventPayload,
  SocialListPayload,
  SocialSearchPayload,
  WorldBroadcastPayload,
} from '../../shared/protocol/index.js';
import type { PersonSnapshot } from '../types';
import { loadPerson, RARITIES } from '../../shared/gen/generator.js';
import { LANG } from '../core/i18n';
import { number } from '../../shared/gen/rng.js';
import { applyWish } from '../../shared/gen/wishes.js';
import { portrait } from '../render/portrait';
import type { SocialTransport } from './gameBridge';

const MAX_RECENT_BROADCASTS = 15;

export interface SocialControllerDeps {
  container: HTMLElement;
  banner: HTMLButtonElement;
  onBadgeChange: (count: number) => void;
  onPreviewCard: (
    person: PersonSnapshot,
    source: 'social' | 'broadcast',
    pastOwner?: string,
  ) => void;
  onChallengeFriend?: (uid: number, name: string) => void;
  sfx: (name: 'nav' | 'tick' | 'flip') => void;
  nameOf: (p: PersonSnapshot) => string;
}

export interface SocialController {
  attachTransport: (transport: SocialTransport) => void;
  onAuthStateChanged: () => void;
  open: () => void;
  reopen: () => void;
  isActive: () => boolean;
  renderIfVisible: () => void;
}

const esc = (s: string): string =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const EN_MAP: Record<string, string> = {
  社交: 'Social',
  刷新: 'Refresh',
  在线: 'Online',
  离线: 'Offline',
  复制UID: 'Copy UID',
  已复制: 'Copied',
  等级: 'Level',
  图鉴: 'Cards',
  收藏: 'Saved',
  奖杯: 'Trophies',
  预览我的展柜: 'Preview My Showcase',
  添加好友: 'Add Friend',
  加好友: 'Add',
  推荐好友: 'Recommended',
  换一批: 'Shuffle',
  '暂无可推荐的新玩家': 'No more players to recommend right now.',
  已添加为好友: 'Added as friend',
  按UID搜索玩家: 'Search player by UID',
  输入玩家UID: 'Enter player UID',
  搜索: 'Search',
  搜索中: 'Searching...',
  '请输入有效的数字 UID': 'Please enter a valid numeric UID',
  未找到该玩家: 'Player not found',
  这是你自己: 'This is you',
  已是好友: 'Friends',
  我的好友: 'Friends',
  '还没有好友，试试通过 UID 或下方推荐添加吧': 'No friends yet — add one by UID or from recommendations.',
  参观展柜: 'Showcase',
  切磋: 'Duel',
  删除: 'Remove',
  确认删除: 'Confirm?',
  全服欧皇播报: 'World UR Broadcasts',
  '暂无全服 UR 播报，等你来打破沉寂': 'No UR draws broadcast yet.',
  查看: 'View',
  全服欧皇: 'WORLD UR',
  抽中了: 'drew',
  分: 'pts',
  返回社交: 'Back',
  收藏展柜: 'Favorites',
  最近收录: 'Recent',
  只读参观模式: 'Read-only view',
  'TA 还没有公开收藏的档案': 'No favorite cards in this showcase yet.',
  'TA 还没有收录档案': 'No collected cards yet.',
  加载中: 'Loading...',
  加载展柜失败: 'Failed to load showcase',
  在线社交功能: 'Online Social Hub',
  '登录后即可查看个人 UID 名片、接收全服 UR 欧皇播报、按 UID 添加好友并参观好友展柜。':
    'Sign in to get your UID profile card, live World UR broadcasts, add friends by UID, and browse friend showcases.',
  登录在线账号: 'Sign In Online',
  刚刚: 'just now',
  分钟前: 'm ago',
  小时前: 'h ago',
  天前: 'd ago',
};

function t(zh: string): string {
  if (LANG === 'zh' || LANG === 'zh-Hant') return zh;
  return EN_MAP[zh] ?? zh;
}

function formatAgo(ts: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return t('刚刚');
  if (diff < 3600) return `${Math.floor(diff / 60)}${t('分钟前')}`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}${t('小时前')}`;
  return `${Math.floor(diff / 86400)}${t('天前')}`;
}

function avatarInitial(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  return Array.from(clean)[0]!.toUpperCase();
}

function buildPersonFromCard(card: ShowcaseCardDTO): PersonSnapshot | null {
  try {
    const base = loadPerson(card.key);
    const withWish = card.wishId !== undefined ? applyWish(base, card.wishId) : base;
    if (card.nameOverride && !withWish.historical) {
      return { ...withWish, name: card.nameOverride };
    }
    return withWish;
  } catch {
    return null;
  }
}

function buildPersonFromBroadcast(item: WorldBroadcastPayload): PersonSnapshot | null {
  try {
    const base = loadPerson(item.key);
    const withWish = item.wishId !== undefined ? applyWish(base, item.wishId) : base;
    if (item.cardName && !withWish.historical && item.cardName !== withWish.name) {
      return { ...withWish, name: item.cardName };
    }
    return withWish;
  } catch {
    return null;
  }
}

function sortFriends(list: PlayerSummaryDTO[]): PlayerSummaryDTO[] {
  return list.slice().sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return b.lv - a.lv || b.totalCards - a.totalCards || a.uid - b.uid;
  });
}

export function createSocialController(deps: SocialControllerDeps): SocialController {
  const { container, banner, onBadgeChange, onPreviewCard, onChallengeFriend, sfx, nameOf } = deps;

  let transport: SocialTransport | null = null;
  let unsubs: Array<() => void> = [];

  // Main social state
  let data: SocialListPayload | null = null;
  let loading = false;
  let errorMsg = '';
  let noticeMsg = '';
  let noticeTimer: ReturnType<typeof setTimeout> | 0 = 0;

  // Search & recommendation state
  let searchQuery = '';
  let searchBusy = false;
  let searchResult: SocialSearchPayload | null = null;
  let searchError = '';
  let recBusy = false;
  let addingUid: number | null = null;
  let copiedUid = false;
  let copyTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let confirmRemoveUid: number | null = null;

  // Read-only Showcase sub-view state
  let showcaseUid: number | null = null;
  let showcaseData: PlayerShowcaseDTO | null = null;
  let showcaseLoading = false;
  let showcaseError = '';
  let showcaseTab: 'favorites' | 'recent' = 'favorites';

  // Live world broadcast toast queue
  const broadcastQueue: WorldBroadcastPayload[] = [];
  let activeBroadcast: WorldBroadcastPayload | null = null;
  let broadcastTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let broadcastHideTimer: ReturnType<typeof setTimeout> | 0 = 0;

  const isVisible = (): boolean => !container.hidden;

  function emitBadge(): void {
    onBadgeChange(0);
  }

  function showNotice(msg: string): void {
    noticeMsg = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeMsg = '';
      noticeTimer = 0;
      if (isVisible()) container.querySelector('.social-notice:not(.error)')?.remove();
    }, 2800);
  }

  /* ---------- Live World Broadcast Banner ---------- */
  function pumpBroadcast(): void {
    if (activeBroadcast || !broadcastQueue.length) return;
    const item = broadcastQueue.shift()!;
    activeBroadcast = item;
    if (broadcastTimer) clearTimeout(broadcastTimer);
    if (broadcastHideTimer) clearTimeout(broadcastHideTimer);

    const cardLabel = item.cardName || 'UR';
    banner.innerHTML =
      `<span class="bb-badge">UR</span>` +
      `<span class="bb-text">` +
      `<b>${esc(t('全服欧皇'))} · ${esc(item.playerName)} <small>UID ${item.uid}</small></b>` +
      `<i>${esc(t('抽中了'))} <strong>${esc(cardLabel)}</strong> · ${item.score}${esc(t('分'))}</i>` +
      `</span>` +
      `<span class="bb-action">${esc(t('查看'))}</span>`;
    banner.hidden = false;
    void banner.offsetWidth;
    banner.classList.add('in');

    broadcastTimer = setTimeout(() => {
      dismissBroadcast();
    }, 4800);
  }

  function dismissBroadcast(): void {
    if (broadcastTimer) {
      clearTimeout(broadcastTimer);
      broadcastTimer = 0;
    }
    banner.classList.remove('in');
    if (broadcastHideTimer) clearTimeout(broadcastHideTimer);
    broadcastHideTimer = setTimeout(() => {
      banner.hidden = true;
      activeBroadcast = null;
      pumpBroadcast();
    }, 340);
  }

  banner.addEventListener('click', () => {
    const item = activeBroadcast;
    if (!item) return;
    dismissBroadcast();
    const person = buildPersonFromBroadcast(item);
    if (person) {
      sfx('flip');
      onPreviewCard(person, 'broadcast');
    }
  });

  function pushBroadcast(item: WorldBroadcastPayload): void {
    broadcastQueue.push(item);
    if (broadcastQueue.length > 6) broadcastQueue.shift();
    pumpBroadcast();

    if (data) {
      const next = [item, ...data.recentBroadcasts.filter((b) => b.id !== item.id)].slice(
        0,
        MAX_RECENT_BROADCASTS,
      );
      data = { ...data, recentBroadcasts: next };
      if (isVisible() && showcaseUid === null) {
        const broadcastBody = container.querySelector<HTMLElement>('#socialBroadcastBody');
        if (broadcastBody) {
          broadcastBody.innerHTML = renderBroadcastsHtml(next);
        } else {
          render();
        }
      }
    }
  }

  /* ---------- Real-time Social Events ---------- */
  function handleSocialEvent(ev: SocialEventPayload): void {
    if (!data) {
      void refreshList(true);
      return;
    }
    if (ev.kind === 'friend_added') {
      const friend = ev.friend;
      const uid = friend.uid;
      const friends = sortFriends([friend, ...data.friends.filter((f) => f.uid !== uid)]);
      data = {
        ...data,
        friends,
        incoming: data.incoming.filter((r) => r.player.uid !== uid),
        outgoing: data.outgoing.filter((r) => r.player.uid !== uid),
        recommendations: (data.recommendations ?? []).filter((r) => r.uid !== uid),
      };
      if (searchResult?.player?.uid === uid) {
        searchResult = { player: friend, relation: 'friend' };
      }
      emitBadge();
    } else if (ev.kind === 'friend_removed') {
      const uid = ev.friendUid;
      data = {
        ...data,
        friends: data.friends.filter((f) => f.uid !== uid),
      };
      if (searchResult?.player?.uid === uid) {
        searchResult = { player: searchResult.player, relation: 'none' };
      }
    } else if (ev.kind === 'presence') {
      const uid = ev.uid;
      const online = !!ev.online;
      data = {
        ...data,
        friends: sortFriends(
          data.friends.map((f) => (f.uid === uid ? { ...f, online } : f)),
        ),
        recommendations: (data.recommendations ?? []).map((r) =>
          r.uid === uid ? { ...r, online } : r,
        ),
      };
      if (showcaseData && showcaseData.profile.uid === uid) {
        showcaseData = {
          ...showcaseData,
          profile: { ...showcaseData.profile, online },
        };
      }
      if (searchResult?.player?.uid === uid) {
        searchResult = {
          ...searchResult,
          player: { ...searchResult.player, online },
        };
      }
    }
    if (isVisible()) render();
  }

  /* ---------- Data Fetching ---------- */
  async function refreshList(silent = false): Promise<void> {
    if (!transport || !transport.isOnline()) {
      data = null;
      emitBadge();
      if (isVisible()) render();
      return;
    }
    if (!silent) {
      loading = true;
      errorMsg = '';
      if (isVisible()) render();
    }
    try {
      const res = await transport.getSocialList();
      data = {
        ...res,
        friends: sortFriends(res.friends),
        recommendations: res.recommendations ?? [],
      };
      errorMsg = '';
      emitBadge();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
      if (isVisible()) render();
    }
  }

  async function refreshRecommendations(): Promise<void> {
    if (!transport || !transport.isOnline() || recBusy) return;
    recBusy = true;
    render();
    try {
      const recs = await transport.getRecommendedFriends();
      if (data) {
        data = { ...data, recommendations: recs };
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    } finally {
      recBusy = false;
      if (isVisible()) render();
    }
  }

  async function openShowcase(uid: number): Promise<void> {
    if (!transport || !transport.isOnline()) return;
    showcaseUid = uid;
    showcaseData = null;
    showcaseLoading = true;
    showcaseError = '';
    showcaseTab = 'favorites';
    render();
    try {
      const res = await transport.getPlayerShowcase(uid);
      if (showcaseUid !== uid) return;
      showcaseData = res;
      if (!res.favorites.length && res.recent.length) {
        showcaseTab = 'recent';
      }
    } catch (err) {
      if (showcaseUid !== uid) return;
      showcaseError = err instanceof Error ? err.message : t('加载展柜失败');
    } finally {
      if (showcaseUid === uid) {
        showcaseLoading = false;
        render();
      }
    }
  }

  async function runSearch(raw: string): Promise<void> {
    searchQuery = raw.trim();
    searchError = '';
    searchResult = null;
    const uid = Number(searchQuery);
    if (!searchQuery || !Number.isInteger(uid) || uid <= 0) {
      searchError = t('请输入有效的数字 UID');
      render();
      return;
    }
    if (!transport || !transport.isOnline()) return;
    searchBusy = true;
    render();
    try {
      searchResult = await transport.searchPlayer(uid);
      if (!searchResult.player) {
        searchError = t('未找到该玩家');
      }
    } catch (err) {
      searchError = err instanceof Error ? err.message : String(err);
    } finally {
      searchBusy = false;
      render();
    }
  }

  async function doAddFriend(toUid: number): Promise<void> {
    if (!transport || !transport.isOnline() || addingUid === toUid) return;
    addingUid = toUid;
    render();
    try {
      const res = await transport.sendFriendRequest(toUid);
      if (res.player) {
        showNotice(`${res.player.name} · ${t('已添加为好友')}`);
        handleSocialEvent({ kind: 'friend_added', friend: res.player });
      } else {
        await refreshList(true);
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (addingUid === toUid) addingUid = null;
      if (isVisible()) render();
    }
  }

  async function doRemoveFriend(friendUid: number): Promise<void> {
    if (!transport || !transport.isOnline()) return;
    try {
      await transport.removeFriend(friendUid);
      confirmRemoveUid = null;
      handleSocialEvent({ kind: 'friend_removed', friendUid });
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
      render();
    }
  }

  async function copyUid(uid: number): Promise<void> {
    const text = String(uid);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement('input');
        input.value = text;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
      }
      copiedUid = true;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copiedUid = false;
        copyTimer = 0;
        if (isVisible()) {
          const copyBtn = container.querySelector<HTMLButtonElement>('[data-social-action="copy-uid"]');
          if (copyBtn) {
            copyBtn.textContent = t('复制UID');
          } else {
            const searchInput = container.querySelector<HTMLInputElement>('.social-search-input');
            if (!searchInput || document.activeElement !== searchInput) render();
          }
        }
      }, 1800);
      render();
    } catch {
      showNotice(`UID: ${text}`);
      render();
    }
  }

  /* ---------- Rendering ---------- */
  function renderProfileStats(p: PlayerSummaryDTO): string {
    return (
      `<div class="social-stats">` +
      `<div><b>Lv.${p.lv}</b><span>${esc(t('等级'))}</span></div>` +
      `<div><b>${number(p.totalCards)}</b><span>${esc(t('图鉴'))}</span></div>` +
      `<div><b>${number(p.favoriteCount)}</b><span>${esc(t('收藏'))}</span></div>` +
      `<div><b>${number(p.trophyCount)}</b><span>${esc(t('奖杯'))}</span></div>` +
      `</div>`
    );
  }

  function renderShowcaseView(): void {
    const profile = showcaseData?.profile;
    const cards =
      showcaseData ? (showcaseTab === 'favorites' ? showcaseData.favorites : showcaseData.recent) : [];
    const favCount = showcaseData?.favorites.length ?? 0;
    const recCount = showcaseData?.recent.length ?? 0;

    container.innerHTML =
      `<div class="social-head showcase-head">` +
      `<button type="button" class="social-back-btn" data-social-action="close-showcase">← ${esc(t('返回社交'))}</button>` +
      `<span class="showcase-ro-pill">${esc(t('只读参观模式'))}</span>` +
      `</div>` +
      (showcaseLoading
        ? `<div class="social-card social-empty">${esc(t('加载中'))}</div>`
        : showcaseError
          ? `<div class="social-card social-empty social-error">${esc(showcaseError)}</div>`
          : profile
            ? `<div class="social-card social-profile">` +
              `<div class="social-profile-top">` +
              `<div class="social-avatar">${esc(avatarInitial(profile.name))}</div>` +
              `<div class="social-identity">` +
              `<div class="social-name-row"><h3>${esc(profile.name)}</h3><span class="social-status ${profile.online ? 'on' : 'off'}"><i></i>${esc(t(profile.online ? '在线' : '离线'))}</span></div>` +
              `<div class="social-uid-row"><span class="social-uid">UID ${profile.uid}</span></div>` +
              `</div>` +
              `</div>` +
              renderProfileStats(profile) +
              `</div>` +
              `<div class="showcase-tabs">` +
              `<button type="button" class="${showcaseTab === 'favorites' ? 'active' : ''}" data-showcase-tab="favorites">${esc(t('收藏展柜'))} <b>${favCount}</b></button>` +
              `<button type="button" class="${showcaseTab === 'recent' ? 'active' : ''}" data-showcase-tab="recent">${esc(t('最近收录'))} <b>${recCount}</b></button>` +
              `</div>` +
              (cards.length
                ? `<div class="showcase-grid" id="showcaseGrid">` +
                  cards
                    .map((card, idx) => {
                      const person = buildPersonFromCard(card);
                      if (!person) return '';
                      const grade = RARITIES[person.tier]?.key ?? 'N';
                      const sub = [person.nation || person.place, person.era].filter(Boolean).join(' · ');
                      return (
                        `<button type="button" class="showcase-card ${grade}" data-showcase-card="${idx}">` +
                        `<div class="sc-portrait"><canvas width="160" height="84" data-sc-canvas="${idx}" aria-hidden="true"></canvas><span class="rarity sc-grade ${grade}">${grade}</span></div>` +
                        `<div class="sc-meta">` +
                        `<strong class="sc-name">${esc(nameOf(person))}</strong>` +
                        `<span class="sc-sub">${esc(sub)}</span>` +
                        `<span class="sc-score">${person.score}</span>` +
                        `</div>` +
                        `</button>`
                      );
                    })
                    .join('') +
                  `</div>`
                : `<div class="social-card social-empty">${esc(t(showcaseTab === 'favorites' ? 'TA 还没有公开收藏的档案' : 'TA 还没有收录档案'))}</div>`)
            : '');

    if (showcaseData && cards.length) {
      for (let i = 0; i < cards.length; i++) {
        const canvas = container.querySelector<HTMLCanvasElement>(`[data-sc-canvas="${i}"]`);
        if (!canvas) continue;
        const person = buildPersonFromCard(cards[i]!);
        if (person) {
          try {
            portrait(canvas, person);
          } catch {}
        }
      }
    }
  }

  function renderBroadcastsHtml(broadcasts: WorldBroadcastPayload[]): string {
    return broadcasts.length
      ? `<div class="social-broadcast-list">` +
          broadcasts
            .map(
              (b, idx) =>
                `<button type="button" class="social-broadcast-row" data-broadcast-idx="${idx}">` +
                `<span class="rarity UR">UR</span>` +
                `<span class="sbr-main"><b>${esc(b.playerName)}</b> ${esc(t('抽中了'))} <strong>${esc(b.cardName)}</strong></span>` +
                `<span class="sbr-right"><em>${b.score}</em><time>${esc(formatAgo(b.at))}</time></span>` +
                `</button>`,
            )
            .join('') +
          `</div>`
      : `<p class="social-empty-inline">${esc(t('暂无全服 UR 播报，等你来打破沉寂'))}</p>`;
  }

  function renderMainView(): void {
    const online = !!transport?.isOnline();
    if (!online) {
      container.innerHTML =
        `<div class="social-head"><h2 id="socialTitle">${esc(t('社交'))}</h2></div>` +
        `<div class="social-card social-offline">` +
        `<h3>${esc(t('在线社交功能'))}</h3>` +
        `<p>${esc(t('登录后即可查看个人 UID 名片、接收全服 UR 欧皇播报、按 UID 添加好友并参观好友展柜。'))}</p>` +
        `<button type="button" class="social-primary-btn" data-social-action="login">${esc(t('登录在线账号'))}</button>` +
        `</div>`;
      return;
    }

    const me = data?.me;
    const friends = data?.friends ?? [];
    const recommendations = data?.recommendations ?? [];
    const broadcasts = data?.recentBroadcasts ?? [];

    let searchHtml = '';
    if (searchError) {
      searchHtml = `<p class="social-search-msg error">${esc(searchError)}</p>`;
    } else if (searchResult?.player) {
      const p = searchResult.player;
      const rel = searchResult.relation;
      let actionHtml = '';
      if (rel === 'self') {
        actionHtml = `<span class="social-pill">${esc(t('这是你自己'))}</span>`;
      } else if (rel === 'friend') {
        actionHtml = `<button type="button" class="social-mini-btn is-primary" data-social-action="showcase" data-uid="${p.uid}">${esc(t('参观展柜'))}</button>`;
      } else {
        const busy = addingUid === p.uid;
        actionHtml = `<button type="button" class="social-mini-btn is-primary" data-social-action="add-friend" data-uid="${p.uid}"${busy ? ' disabled' : ''}>${esc(t('加好友'))}</button>`;
      }
      searchHtml =
        `<div class="social-item search-hit">` +
        `<div class="social-avatar sm">${esc(avatarInitial(p.name))}</div>` +
        `<div class="social-item-info">` +
        `<div class="social-item-name"><b>${esc(p.name)}</b><span class="social-status ${p.online ? 'on' : 'off'}"><i></i>${esc(t(p.online ? '在线' : '离线'))}</span></div>` +
        `<div class="social-item-sub">UID ${p.uid} · Lv.${p.lv} · ${number(p.totalCards)} ${esc(t('图鉴'))}</div>` +
        `</div>` +
        `<div class="social-item-actions">${actionHtml}</div>` +
        `</div>`;
    }

    const recommendationsHtml = recommendations.length
      ? `<div class="social-list">` +
        recommendations
          .map((r) => {
            const busy = addingUid === r.uid;
            return (
              `<div class="social-item">` +
              `<div class="social-avatar sm">${esc(avatarInitial(r.name))}</div>` +
              `<div class="social-item-info">` +
              `<div class="social-item-name"><b>${esc(r.name)}</b><span class="social-status ${r.online ? 'on' : 'off'}"><i></i>${esc(t(r.online ? '在线' : '离线'))}</span></div>` +
              `<div class="social-item-sub">UID ${r.uid} · Lv.${r.lv} · ${number(r.totalCards)} ${esc(t('图鉴'))}</div>` +
              `</div>` +
              `<div class="social-item-actions">` +
              `<button type="button" class="social-mini-btn is-primary" data-social-action="add-friend" data-uid="${r.uid}"${busy ? ' disabled' : ''}>${esc(t('加好友'))}</button>` +
              `</div>` +
              `</div>`
            );
          })
          .join('') +
        `</div>`
      : `<p class="social-empty-inline">${esc(t('暂无可推荐的新玩家'))}</p>`;

    const friendsHtml = friends.length
      ? `<div class="social-list">` +
        friends
          .map((f) => {
            const confirming = confirmRemoveUid === f.uid;
            return (
              `<div class="social-item">` +
              `<div class="social-avatar sm">${esc(avatarInitial(f.name))}</div>` +
              `<div class="social-item-info">` +
              `<div class="social-item-name"><b>${esc(f.name)}</b><span class="social-status ${f.online ? 'on' : 'off'}"><i></i>${esc(t(f.online ? '在线' : '离线'))}</span></div>` +
              `<div class="social-item-sub">UID ${f.uid} · Lv.${f.lv} · ${number(f.totalCards)} ${esc(t('图鉴'))}</div>` +
              `</div>` +
              `<div class="social-item-actions">` +
              (onChallengeFriend
                ? `<button type="button" class="social-mini-btn is-primary" data-social-action="duel" data-uid="${f.uid}" data-name="${esc(f.name)}">${esc(t('切磋'))}</button>`
                : '') +
              `<button type="button" class="social-mini-btn is-ghost" data-social-action="showcase" data-uid="${f.uid}">${esc(t('参观展柜'))}</button>` +
              `<button type="button" class="social-mini-btn ${confirming ? 'is-danger' : 'is-ghost'}" data-social-action="remove" data-uid="${f.uid}">${esc(t(confirming ? '确认删除' : '删除'))}</button>` +
              `</div>` +
              `</div>`
            );
          })
          .join('') +
        `</div>`
      : `<p class="social-empty-inline">${esc(t('还没有好友，试试通过 UID 或下方推荐添加吧'))}</p>`;

    const broadcastsHtml = renderBroadcastsHtml(broadcasts);

    container.innerHTML =
      `<div class="social-head">` +
      `<h2 id="socialTitle">${esc(t('社交'))}</h2>` +
      `<button type="button" class="social-refresh-btn" data-social-action="refresh"${loading ? ' disabled' : ''}>${esc(t(loading ? '加载中' : '刷新'))}</button>` +
      `</div>` +
      (noticeMsg ? `<div class="social-notice">${esc(noticeMsg)}</div>` : '') +
      (errorMsg ? `<div class="social-notice error">${esc(errorMsg)}</div>` : '') +
      (me
        ? `<div class="social-card social-profile">` +
          `<div class="social-profile-top">` +
          `<div class="social-avatar">${esc(avatarInitial(me.name))}</div>` +
          `<div class="social-identity">` +
          `<div class="social-name-row"><h3>${esc(me.name)}</h3><span class="social-status on"><i></i>${esc(t('在线'))}</span></div>` +
          `<div class="social-uid-row"><span class="social-uid">UID ${me.uid}</span><button type="button" class="social-copy-btn" data-social-action="copy-uid" data-uid="${me.uid}">${esc(t(copiedUid ? '已复制' : '复制UID'))}</button></div>` +
          `</div>` +
          `</div>` +
          renderProfileStats(me) +
          `<button type="button" class="social-outline-btn" data-social-action="showcase" data-uid="${me.uid}">${esc(t('预览我的展柜'))}</button>` +
          `</div>`
        : loading
          ? `<div class="social-card social-empty">${esc(t('加载中'))}</div>`
          : '') +
      `<div class="social-card">` +
      `<div class="social-sec-head"><h3>${esc(t('添加好友'))}</h3><span class="social-hint">${esc(t('按UID搜索玩家'))}</span></div>` +
      `<form class="social-search-form" data-social-search>` +
      `<input type="text" inputmode="numeric" pattern="[0-9]*" class="social-search-input" placeholder="${esc(t('输入玩家UID'))}" value="${esc(searchQuery)}" aria-label="${esc(t('输入玩家UID'))}">` +
      `<button type="submit" class="social-mini-btn is-primary social-search-btn"${searchBusy ? ' disabled' : ''}>${esc(t(searchBusy ? '搜索中' : '搜索'))}</button>` +
      `</form>` +
      searchHtml +
      `</div>` +
      `<div class="social-card">` +
      `<div class="social-sec-head"><h3>${esc(t('我的好友'))}</h3><span class="social-count-pill">${friends.length}</span></div>` +
      friendsHtml +
      `</div>` +
      `<div class="social-card">` +
      `<div class="social-sec-head"><h3>${esc(t('推荐好友'))}</h3><button type="button" class="social-rec-btn" data-social-action="refresh-rec"${recBusy ? ' disabled' : ''}>${esc(t(recBusy ? '加载中' : '换一批'))}</button></div>` +
      recommendationsHtml +
      `</div>` +
      `<div class="social-card">` +
      `<div class="social-sec-head"><h3>${esc(t('全服欧皇播报'))}</h3></div>` +
      `<div id="socialBroadcastBody">${broadcastsHtml}</div>` +
      `</div>`;
  }

  function render(): void {
    if (showcaseUid !== null && transport?.isOnline()) {
      renderShowcaseView();
    } else {
      showcaseUid = null;
      renderMainView();
    }
  }

  /* ---------- DOM Event Delegation ---------- */
  container.addEventListener('input', (event) => {
    const input = (event.target as Element | null)?.closest<HTMLInputElement>(
      '[data-social-search] .social-search-input',
    );
    if (input) {
      searchQuery = input.value;
    }
  });

  container.addEventListener('submit', (event) => {
    const form = (event.target as Element | null)?.closest<HTMLFormElement>('[data-social-search]');
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector<HTMLInputElement>('input');
    sfx('tick');
    void runSearch(input?.value ?? '');
  });

  container.addEventListener('click', (event) => {
    const target = event.target as Element | null;

    const tabBtn = target?.closest<HTMLButtonElement>('[data-showcase-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.showcaseTab as 'favorites' | 'recent';
      if (next !== showcaseTab) {
        sfx('tick');
        showcaseTab = next;
        render();
      }
      return;
    }

    const cardBtn = target?.closest<HTMLButtonElement>('[data-showcase-card]');
    if (cardBtn && showcaseData) {
      const idx = Number(cardBtn.dataset.showcaseCard);
      const list = showcaseTab === 'favorites' ? showcaseData.favorites : showcaseData.recent;
      const card = list[idx];
      if (card) {
        const person = buildPersonFromCard(card);
        if (person) {
          sfx('flip');
          onPreviewCard(person, 'social', card.pastLife);
        }
      }
      return;
    }

    const broadcastBtn = target?.closest<HTMLButtonElement>('[data-broadcast-idx]');
    if (broadcastBtn && data) {
      const idx = Number(broadcastBtn.dataset.broadcastIdx);
      const item = data.recentBroadcasts[idx];
      if (item) {
        const person = buildPersonFromBroadcast(item);
        if (person) {
          sfx('flip');
          onPreviewCard(person, 'broadcast');
        }
      }
      return;
    }

    const actionBtn = target?.closest<HTMLButtonElement>('[data-social-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.socialAction;
    const uid = Number(actionBtn.dataset.uid ?? '0');

    if (action === 'login') {
      sfx('nav');
      transport?.openLoginGate();
    } else if (action === 'refresh') {
      sfx('tick');
      confirmRemoveUid = null;
      void refreshList(false);
    } else if (action === 'refresh-rec') {
      sfx('tick');
      void refreshRecommendations();
    } else if (action === 'copy-uid' && uid > 0) {
      sfx('tick');
      void copyUid(uid);
    } else if (action === 'showcase' && uid > 0) {
      sfx('nav');
      confirmRemoveUid = null;
      void openShowcase(uid);
    } else if (action === 'duel' && uid > 0) {
      sfx('nav');
      confirmRemoveUid = null;
      onChallengeFriend?.(uid, actionBtn.dataset.name ?? `UID ${uid}`);
    } else if (action === 'close-showcase') {
      sfx('nav');
      showcaseUid = null;
      showcaseData = null;
      render();
    } else if (action === 'add-friend' && uid > 0) {
      sfx('tick');
      void doAddFriend(uid);
    } else if (action === 'remove' && uid > 0) {
      sfx('tick');
      if (confirmRemoveUid === uid) {
        void doRemoveFriend(uid);
      } else {
        confirmRemoveUid = uid;
        render();
      }
    }
  });

  function clearSubscriptions(): void {
    for (const off of unsubs) off();
    unsubs = [];
  }

  return {
    attachTransport(next: SocialTransport) {
      clearSubscriptions();
      transport = next;
      unsubs.push(next.onWorldBroadcast((payload) => pushBroadcast(payload)));
      unsubs.push(next.onSocialEvent((payload) => handleSocialEvent(payload)));
      if (next.isOnline()) {
        void refreshList(true);
      } else {
        emitBadge();
      }
    },
    onAuthStateChanged() {
      confirmRemoveUid = null;
      searchResult = null;
      searchError = '';
      if (transport?.isOnline()) {
        void refreshList(true);
      } else {
        data = null;
        showcaseUid = null;
        showcaseData = null;
        emitBadge();
        if (isVisible()) render();
      }
    },
    open() {
      showcaseUid = null;
      confirmRemoveUid = null;
      render();
      if (transport?.isOnline()) {
        void refreshList(!data);
      }
    },
    reopen() {
      render();
    },
    isActive: isVisible,
    renderIfVisible() {
      if (isVisible()) render();
    },
  };
}
