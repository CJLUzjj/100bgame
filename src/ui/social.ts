import type {
  PlayerShowcaseDTO,
  PlayerSummaryDTO,
  ShowcaseCardDTO,
  SocialEventPayload,
  SocialListPayload,
  SocialSearchPayload,
  WorldBroadcastPayload,
} from '../../server/protocol.ts';
import type { PersonSnapshot } from '../types';
import { loadPerson, RARITIES } from '../core/generator';
import { LANG } from '../core/i18n';
import { number } from '../core/rng';
import { applyWish } from '../core/wishes';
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
  按UID搜索玩家: 'Search player by UID',
  输入玩家UID: 'Enter player UID',
  搜索: 'Search',
  搜索中: 'Searching...',
  '请输入有效的数字 UID': 'Please enter a valid numeric UID',
  未找到该玩家: 'Player not found',
  这是你自己: 'This is you',
  已是好友: 'Friends',
  已发送申请: 'Request Sent',
  同意申请: 'Accept Request',
  发送好友申请: 'Send Request',
  好友申请: 'Friend Requests',
  同意: 'Accept',
  拒绝: 'Decline',
  已发出申请: 'Sent Requests',
  等待对方确认: 'Pending',
  我的好友: 'Friends',
  '还没有好友，试试通过 UID 添加吧': 'No friends yet — try adding one by UID.',
  参观展柜: 'Showcase',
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
  const { container, banner, onBadgeChange, onPreviewCard, sfx, nameOf } = deps;

  let transport: SocialTransport | null = null;
  let unsubs: Array<() => void> = [];

  // Main social state
  let data: SocialListPayload | null = null;
  let loading = false;
  let errorMsg = '';
  let noticeMsg = '';
  let noticeTimer: ReturnType<typeof setTimeout> | 0 = 0;

  // Search state
  let searchQuery = '';
  let searchBusy = false;
  let searchResult: SocialSearchPayload | null = null;
  let searchError = '';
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
    const count = transport?.isOnline() ? (data?.incoming.length ?? 0) : 0;
    onBadgeChange(count);
  }

  function showNotice(msg: string): void {
    noticeMsg = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeMsg = '';
      if (isVisible()) render();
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
      if (isVisible() && showcaseUid === null) render();
    }
  }

  /* ---------- Real-time Social Events ---------- */
  function handleSocialEvent(ev: SocialEventPayload): void {
    if (!data) {
      void refreshList(true);
      return;
    }
    if (ev.kind === 'request_received') {
      const req = ev.request;
      const exists = data.incoming.some((r) => r.fromUid === req.fromUid);
      if (!exists) {
        data = {
          ...data,
          incoming: [req, ...data.incoming],
        };
      }
      if (searchResult?.player?.uid === req.fromUid) {
        searchResult = { player: req.player, relation: 'incoming' };
      }
      emitBadge();
    } else if (ev.kind === 'friend_added') {
      const friend = ev.friend;
      const uid = friend.uid;
      const friends = sortFriends([friend, ...data.friends.filter((f) => f.uid !== uid)]);
      data = {
        ...data,
        friends,
        incoming: data.incoming.filter((r) => r.player.uid !== uid),
        outgoing: data.outgoing.filter((r) => r.player.uid !== uid),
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

  async function doSendRequest(toUid: number): Promise<void> {
    if (!transport || !transport.isOnline()) return;
    try {
      const res = await transport.sendFriendRequest(toUid);
      if (res.action === 'friend_added' && res.player) {
        showNotice(`${res.player.name} ${t('已是好友')}`);
        handleSocialEvent({ kind: 'friend_added', friend: res.player });
      } else {
        showNotice(t('已发送申请'));
        if (searchResult?.player?.uid === toUid) {
          searchResult = { player: searchResult.player, relation: 'outgoing' };
        }
        await refreshList(true);
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
      render();
    }
  }

  async function doRespondRequest(fromUid: number, accept: boolean): Promise<void> {
    if (!transport || !transport.isOnline()) return;
    try {
      const res = await transport.respondFriendRequest(fromUid, accept);
      if (accept && res.player) {
        handleSocialEvent({
          kind: 'friend_added',
          friend: res.player,
        });
      } else if (data) {
        data = {
          ...data,
          incoming: data.incoming.filter((r) => r.player.uid !== fromUid),
        };
        if (searchResult?.player?.uid === fromUid) {
          searchResult = { player: searchResult.player, relation: 'none' };
        }
        emitBadge();
      }
      render();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err));
      render();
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
        if (isVisible()) render();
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
    const incoming = data?.incoming ?? [];
    const outgoing = data?.outgoing ?? [];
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
        actionHtml = `<button type="button" class="social-mini-btn primary" data-social-action="showcase" data-uid="${p.uid}">${esc(t('参观展柜'))}</button>`;
      } else if (rel === 'outgoing') {
        actionHtml = `<span class="social-pill">${esc(t('已发送申请'))}</span>`;
      } else if (rel === 'incoming') {
        actionHtml = `<button type="button" class="social-mini-btn primary" data-social-action="accept" data-uid="${p.uid}">${esc(t('同意申请'))}</button>`;
      } else {
        actionHtml = `<button type="button" class="social-mini-btn primary" data-social-action="send-req" data-uid="${p.uid}">${esc(t('发送好友申请'))}</button>`;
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

    const incomingHtml = incoming.length
      ? `<div class="social-card">` +
        `<div class="social-sec-head"><h3>${esc(t('好友申请'))}</h3><span class="social-count-pill">${incoming.length}</span></div>` +
        `<div class="social-list">` +
        incoming
          .map(
            (r) =>
              `<div class="social-item">` +
              `<div class="social-avatar sm">${esc(avatarInitial(r.player.name))}</div>` +
              `<div class="social-item-info">` +
              `<div class="social-item-name"><b>${esc(r.player.name)}</b><span class="social-uid-mini">UID ${r.player.uid}</span></div>` +
              `<div class="social-item-sub">Lv.${r.player.lv} · ${number(r.player.totalCards)} ${esc(t('图鉴'))}</div>` +
              `</div>` +
              `<div class="social-item-actions">` +
              `<button type="button" class="social-mini-btn primary" data-social-action="accept" data-uid="${r.player.uid}">${esc(t('同意'))}</button>` +
              `<button type="button" class="social-mini-btn ghost" data-social-action="decline" data-uid="${r.player.uid}">${esc(t('拒绝'))}</button>` +
              `</div>` +
              `</div>`,
          )
          .join('') +
        `</div></div>`
      : '';

    const outgoingHtml = outgoing.length
      ? `<div class="social-outgoing">` +
        `<span class="social-sub-label">${esc(t('已发出申请'))} (${outgoing.length})</span>` +
        outgoing
          .map(
            (r) =>
              `<div class="social-outgoing-row"><span>${esc(r.player.name)} <small>UID ${r.player.uid}</small></span><em>${esc(t('等待对方确认'))}</em></div>`,
          )
          .join('') +
        `</div>`
      : '';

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
              `<button type="button" class="social-mini-btn primary" data-social-action="showcase" data-uid="${f.uid}">${esc(t('参观展柜'))}</button>` +
              `<button type="button" class="social-mini-btn ${confirming ? 'danger' : 'ghost'}" data-social-action="remove" data-uid="${f.uid}">${esc(t(confirming ? '确认删除' : '删除'))}</button>` +
              `</div>` +
              `</div>`
            );
          })
          .join('') +
        `</div>`
      : `<p class="social-empty-inline">${esc(t('还没有好友，试试通过 UID 添加吧'))}</p>`;

    const broadcastsHtml = broadcasts.length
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
      `<button type="submit" class="social-mini-btn primary"${searchBusy ? ' disabled' : ''}>${esc(t(searchBusy ? '搜索中' : '搜索'))}</button>` +
      `</form>` +
      searchHtml +
      outgoingHtml +
      `</div>` +
      incomingHtml +
      `<div class="social-card">` +
      `<div class="social-sec-head"><h3>${esc(t('我的好友'))}</h3><span class="social-count-pill">${friends.length}</span></div>` +
      friendsHtml +
      `</div>` +
      `<div class="social-card">` +
      `<div class="social-sec-head"><h3>${esc(t('全服欧皇播报'))}</h3></div>` +
      broadcastsHtml +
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
    } else if (action === 'copy-uid' && uid > 0) {
      sfx('tick');
      void copyUid(uid);
    } else if (action === 'showcase' && uid > 0) {
      sfx('nav');
      confirmRemoveUid = null;
      void openShowcase(uid);
    } else if (action === 'close-showcase') {
      sfx('nav');
      showcaseUid = null;
      showcaseData = null;
      render();
    } else if (action === 'send-req' && uid > 0) {
      sfx('tick');
      void doSendRequest(uid);
    } else if (action === 'accept' && uid > 0) {
      sfx('tick');
      void doRespondRequest(uid, true);
    } else if (action === 'decline' && uid > 0) {
      sfx('tick');
      void doRespondRequest(uid, false);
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
