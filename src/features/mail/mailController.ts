import { packCards, packKind } from '../../../shared/gen/packs.js';
import type { MailAttachmentDTO, MailItemDTO } from '../../../shared/protocol/index.js';
import { ensureForgeState } from '../../core/forge';
import { save } from '../../core/save';
import { byId } from '../../render/art';
import { escHtml } from '../../ui-kit/dom';
import type { MailTransport } from '../../ui/gameBridge';

export interface MailControllerDeps {
  dialog: HTMLDialogElement;
  openDialog: (title: string, body: string, back?: (() => void) | null) => void;
  sfx: (name: 'nav' | 'tick') => void;
  showNotice: (msg: string) => void;
  onRewardsGranted: () => void;
  onBadgeChange?: (count: number) => void;
  onOpen?: () => void;
}

export interface MailController {
  attachTransport: (transport: MailTransport) => void;
  onAuthStateChanged: () => void;
  openMail: () => void;
}

function formatAttachmentLabel(att: MailAttachmentDTO): string {
  if (att.kind === 'pack') {
    const def = packKind(att.packKey);
    const cards = packCards(att.packKey);
    return `${att.label || def.name}（${cards}张）×${att.count}`;
  }
  if (att.kind === 'forge_materials') {
    return `淬火石 ×${att.count}`;
  }
  return `等级宝箱 ×${att.count}`;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '';
  }
}

export function createMailController(deps: MailControllerDeps): MailController {
  const { dialog, openDialog, sfx, showNotice, onRewardsGranted } = deps;
  const mailButton = byId<HTMLButtonElement>('mailButton');
  const mailBadge = byId<HTMLElement>('mailBadge');

  let transport: MailTransport | null = null;
  let unsubNew: (() => void) | null = null;
  let mails: MailItemDTO[] = [];
  let unreadCount = 0;
  let dialogActive = false;

  function renderBadge(): void {
    if (unreadCount > 0) {
      mailBadge.hidden = false;
      mailBadge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    } else {
      mailBadge.hidden = true;
      mailBadge.textContent = '';
    }
    deps.onBadgeChange?.(unreadCount);
  }

  function recomputeUnread(): void {
    unreadCount = mails.filter(
      (m) => m.readAt === null || (m.attachments.length > 0 && m.claimedAt === null),
    ).length;
    renderBadge();
  }

  function renderDialog(): void {
    const claimableCount = mails.filter(
      (m) => m.attachments.length > 0 && m.claimedAt === null,
    ).length;
    const listHtml = !mails.length
      ? '<div class="mail-empty">暂无系统邮件</div>'
      : mails
          .map((m) => {
            const hasAtt = m.attachments.length > 0;
            const isClaimed = m.claimedAt !== null;
            const isRead = m.readAt !== null;
            const isUnclaimed = hasAtt && !isClaimed;
            const isUnread = !isRead || isUnclaimed;
            const scopeTag =
              m.scope === 'global'
                ? '<span class="mail-tag mail-tag-global">全服</span>'
                : '<span class="mail-tag">个人</span>';
            const attsHtml = hasAtt
              ? `<div class="mail-atts">${m.attachments
                  .map(
                    (a) =>
                      `<span class="mail-att${isClaimed ? ' claimed' : ''}">${escHtml(formatAttachmentLabel(a))}</span>`,
                  )
                  .join('')}</div>`
              : '';
            const contentHtml = m.content
              ? `<div class="mail-body">${escHtml(m.content).replace(/\r?\n/g, '<br>')}</div>`
              : '';
            const actionBtn = isUnclaimed
              ? `<button type="button" class="claim mail-btn" data-mail-claim="${escHtml(m.mailId)}">领取附件</button>`
              : !isRead
                ? `<button type="button" class="secondary mail-btn" data-mail-read="${escHtml(m.mailId)}">标记已读</button>`
                : '';
            const delBtn =
              !hasAtt || isClaimed
                ? `<button type="button" class="secondary mail-btn mail-del" data-mail-delete="${escHtml(m.mailId)}">删除</button>`
                : '';
            const expireText = m.expiresAt ? ` · 有效期至 ${formatTime(m.expiresAt)}` : '';

            return `<div class="mail-item${isUnread ? ' unread' : ''}">
              <div class="mail-head">
                <div class="mail-title-row">${scopeTag}<strong>${escHtml(m.title)}</strong>${isUnread ? '<i class="mail-dot" aria-label="未读"></i>' : ''}</div>
                <div class="mail-meta">${escHtml(m.senderName)} · ${escHtml(formatTime(m.createdAt))}${escHtml(expireText)}</div>
              </div>
              ${contentHtml}
              ${attsHtml}
              <div class="mail-actions">
                ${hasAtt && isClaimed ? '<span class="mail-claimed-tag">已领取</span>' : ''}
                ${actionBtn}
                ${delBtn}
              </div>
            </div>`;
          })
          .join('');

    const html = `<div class="mail-toolbar">
      <button type="button" class="claim" id="mailClaimAllBtn"${claimableCount === 0 ? ' disabled' : ''}>一键领取${claimableCount > 0 ? ` (${claimableCount})` : ''}</button>
      <button type="button" class="secondary" id="mailRefreshBtn">刷新</button>
    </div>
    <div class="mail-list" id="mailListBody">${listHtml}</div>`;

    dialogActive = true;
    openDialog('系统邮件', html);

    const claimAllBtn = byId<HTMLButtonElement>('mailClaimAllBtn');
    const refreshBtn = byId<HTMLButtonElement>('mailRefreshBtn');
    const listBody = byId<HTMLElement>('mailListBody');

    claimAllBtn.addEventListener('click', () => {
      void handleClaimAll();
    });
    refreshBtn.addEventListener('click', () => {
      void fetchAndRender();
    });
    listBody.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const claimBtn = target.closest<HTMLElement>('[data-mail-claim]');
      if (claimBtn?.dataset.mailClaim) {
        void handleClaimOne(claimBtn.dataset.mailClaim);
        return;
      }
      const readBtn = target.closest<HTMLElement>('[data-mail-read]');
      if (readBtn?.dataset.mailRead) {
        void handleMarkRead(readBtn.dataset.mailRead);
        return;
      }
      const delBtn = target.closest<HTMLElement>('[data-mail-delete]');
      if (delBtn?.dataset.mailDelete) {
        void handleDeleteOne(delBtn.dataset.mailDelete);
      }
    });
  }

  function applyClaimResult(
    packs: Record<string, number>,
    chests: number,
    currentPack?: string,
    forgeMaterials?: number,
  ): void {
    save.packs = { ...packs };
    save.chests = chests;
    if (forgeMaterials !== undefined) {
      ensureForgeState(save).materials = forgeMaterials;
    }
    if (currentPack) save.currentPack = currentPack;
    onRewardsGranted();
  }

  async function fetchAndRender(): Promise<void> {
    if (!transport?.isOnline()) return;
    try {
      const res = await transport.listMails();
      mails = res.mails;
      unreadCount = res.unreadCount;
      renderBadge();
      if (dialogActive && dialog.open) {
        renderDialog();
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '加载邮件失败');
    }
  }

  async function handleMarkRead(mailId: string): Promise<void> {
    if (!transport?.isOnline()) return;
    try {
      const res = await transport.readMail(mailId);
      const item = mails.find((m) => m.mailId === mailId);
      if (item) item.readAt = res.readAt;
      unreadCount = res.unreadCount;
      renderBadge();
      if (dialog.open) renderDialog();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '操作失败');
    }
  }

  async function handleClaimOne(mailId: string): Promise<void> {
    if (!transport?.isOnline()) return;
    try {
      const res = await transport.claimMail(mailId);
      const item = mails.find((m) => m.mailId === mailId);
      if (item) {
        item.readAt = item.readAt ?? res.claimedAt;
        item.claimedAt = res.claimedAt;
      }
      applyClaimResult(res.packs, res.chests, res.currentPack, res.forgeMaterials);
      unreadCount = res.unreadCount;
      renderBadge();
      sfx('tick');
      showNotice('附件已领取并放入背包');
      if (dialog.open) renderDialog();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '领取失败');
      void fetchAndRender();
    }
  }

  async function handleClaimAll(): Promise<void> {
    if (!transport?.isOnline()) return;
    try {
      const res = await transport.claimAllMails();
      const claimedSet = new Set(res.claimedIds);
      const now = Date.now();
      for (const m of mails) {
        if (claimedSet.has(m.mailId)) {
          m.claimedAt = now;
          m.readAt = m.readAt ?? now;
        }
      }
      applyClaimResult(res.packs, res.chests, res.currentPack, res.forgeMaterials);
      unreadCount = res.unreadCount;
      renderBadge();
      if (res.claimedIds.length > 0) {
        sfx('tick');
        showNotice(`已一键领取 ${res.claimedIds.length} 封邮件附件`);
      } else {
        showNotice('没有可领取的附件');
      }
      if (dialog.open) renderDialog();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '一键领取失败');
      void fetchAndRender();
    }
  }

  async function handleDeleteOne(mailId: string): Promise<void> {
    if (!transport?.isOnline()) return;
    try {
      const res = await transport.deleteMail(mailId);
      mails = mails.filter((m) => m.mailId !== mailId);
      unreadCount = res.unreadCount;
      renderBadge();
      if (dialog.open) renderDialog();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '删除失败');
    }
  }

  async function openMail(): Promise<void> {
    if (!transport?.isOnline()) {
      transport?.openLoginGate();
      return;
    }
    dialogActive = true;
    openDialog('系统邮件', '<div class="mail-empty">加载中…</div>');
    await fetchAndRender();
  }

  dialog.addEventListener('close', () => {
    dialogActive = false;
  });

  mailButton.addEventListener('click', () => {
    deps.onOpen?.();
    sfx('nav');
    void openMail();
  });

  return {
    attachTransport(next) {
      if (unsubNew) {
        unsubNew();
        unsubNew = null;
      }
      transport = next;
      unsubNew = next.onMailNew((ev) => {
        mails = [ev.mail, ...mails.filter((m) => m.mailId !== ev.mail.mailId)];
        recomputeUnread();
        showNotice(`收到新邮件：${ev.mail.title}`);
        if (dialogActive && dialog.open) {
          renderDialog();
        }
      });
    },
    onAuthStateChanged() {
      if (!transport?.isOnline()) {
        mails = [];
        unreadCount = 0;
        renderBadge();
        return;
      }
      void transport
        .listMails()
        .then((res) => {
          mails = res.mails;
          unreadCount = res.unreadCount;
          renderBadge();
        })
        .catch(() => {});
    },
    openMail: () => {
      void openMail();
    },
  };
}
