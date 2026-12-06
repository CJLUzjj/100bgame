import { loadPerson, personKey, RARITIES } from '../../../shared/gen/generator.js';
import { giftSeal } from '../../../shared/gen/giftSeal.js';
import { applyWish } from '../../../shared/gen/wishes.js';
import type {
  GiftEventPayload,
  GiftTransferDTO,
  LevelDTO,
  TrophySnapshotDTO,
  TrophyUnlockItemDTO,
} from '../../../shared/protocol/index.js';
import { tr } from '../../core/i18n';
import { applyLevel, isNamesakeCard, loadCollectedPerson, save } from '../../core/save';
import { syncTrophyFromSave } from '../../core/trophies';
import { GameClientError } from '../../net/gameClient';
import { byId } from '../../render/art';
import { giftPicture, readGiftPicture } from '../../render/giftPicture';
import type { PersonSnapshot, ScreenName } from '../../types';
import { copyText, escHtml, savePicture } from '../../ui-kit/dom';
import type { GiftTransport } from '../../ui/gameBridge';

export interface GiftControllerDeps {
  dialog: HTMLDialogElement;
  openDialog: (title: string, body: string, back?: (() => void) | null) => void;
  sfx: (name: 'nav' | 'flip') => void;
  getScreen: () => ScreenName;
  getViewed: () => PersonSnapshot | null;
  setViewed: (p: PersonSnapshot | null) => void;
  clearRevealQueue: () => void;
  nameOf: (p: PersonSnapshot) => string;
  counters: () => void;
  showBag: () => void;
  renderBinder: () => void;
  renderPerson: (person: PersonSnapshot, source: 'gift', reset?: boolean) => void;
  showArena: () => void;
  onSaveMutated: () => void;
  getLevelShownLv: () => number;
  onLevelUpBefore: (prevLv: number) => void;
  enqueueChargeVisual: (tiers: number[]) => void;
  applyServerTrophyUnlocks: (
    unlocked: TrophyUnlockItemDTO[],
    serverLevel: LevelDTO,
    serverChests: number,
    serverTrophy: TrophySnapshotDTO,
    flushNow?: boolean,
  ) => void;
}

export interface GiftController {
  attachTransport: (transport: GiftTransport) => void;
  openGift: (tab?: 'claim' | 'sent') => void;
  isCardInArenaLineup: (key: string) => boolean;
}

export function createGiftController(deps: GiftControllerDeps): GiftController {
  const { dialog, openDialog, sfx, nameOf, counters } = deps;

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
      `<p class="share-sub">将图片或赠送码发给好友，对方领取后将获得这张卡</p><img class="share-picture" alt="" src="${sharePicture.toDataURL('image/png')}"><p class="share-code">${escHtml(transfer.code)}</p><p class="gift-meta" data-gift-exp="${transfer.expiresAt}" data-gift-prefix="剩余有效时间：">剩余有效时间：${formatGiftRemain(transfer.expiresAt)}</p><div class="share-actions"><button type="button" class="claim" data-share="save">保存图片</button><button type="button" class="claim" data-share="copy" data-code="${escHtml(transfer.code)}">复制赠送码</button></div><p class="share-note">卡片已暂存，期间不可撤回；超过 1 小时无人领取将自动退回你的背包，可随时在首页「礼物 → 我送出的」查看</p>`,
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
      const viewed = deps.getViewed();
      const scr = deps.getScreen();
      if (scr === 'result' && viewed && personKey(viewed) === target.key) {
        deps.setViewed(null);
        deps.showBag();
      } else if (scr === 'bag' || scr === 'binder') {
        deps.renderBinder();
      }
      deps.onSaveMutated();
      sfx('flip');
      openSentGiftPoster(res.transfer);
    } catch (err) {
      button.disabled = false;
      if (msgEl) msgEl.textContent = giftErrorText(err);
    }
  }

  shareButton.addEventListener('click', () => {
    const viewed = deps.getViewed();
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
      const beforeLv = deps.getLevelShownLv();
      save.level = { lv: res.level.lv, charge: res.level.charge, tints: res.level.tints.slice() };
      save.chests = res.chests;
      applyLevel();
      if (save.level.lv > beforeLv) deps.onLevelUpBefore(beforeLv);
      deps.enqueueChargeVisual([person.tier]);
      deps.applyServerTrophyUnlocks(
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
      const scr = deps.getScreen();
      if (scr === 'bag' || scr === 'binder') deps.renderBinder();
      deps.onSaveMutated();
      dialog.close();
      deps.clearRevealQueue();
      deps.renderPerson(loadCollectedPerson(key), 'gift', true);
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
      const scr = deps.getScreen();
      if (scr === 'bag' || scr === 'binder') deps.renderBinder();
      deps.onSaveMutated();
      showGiftToast(`赠送超时未领，「${cname}」已退回你的背包`);
    } else if (ev.kind === 'claimed') {
      showGiftToast(`你赠送的「${cname}」已被 ${ev.transfer.claimedByName || '他人'} 领取`);
    }
    if (dialog.open && giftDialogMode === 'sent') {
      void loadSentGiftsPanel();
    }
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
    if (share?.dataset.share === 'save' && sharePicture) {
      void savePicture(sharePicture, 'card.png').catch(() => {
        share.textContent = '长按图片保存';
      });
    }
    if (gift?.dataset.gift === 'login') {
      dialog.close();
      giftTransport?.openLoginGate();
      return;
    }
    if (gift?.dataset.gift === 'go-arena') {
      dialog.close();
      deps.showArena();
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

  return {
    attachTransport: (transport) => {
      unsubGiftEvent?.();
      giftTransport = transport;
      unsubGiftEvent = transport.onGiftEvent(handleGiftEvent);
    },
    openGift,
    isCardInArenaLineup,
  };
}
