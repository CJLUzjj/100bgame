/**
 * 登录 / 注册 / 单机模式入口界面：
 * - 视觉贴合游戏「纸质人生档案 · 烫金编号 · 稀有度卡框 · 深紫漆器按钮」风格；
 * - 登录/注册卡片下方常驻「单机模式」入口，选择单机模式时与原有 localStorage 逻辑完全一致；
 * - 选择在线模式登录/注册后，自动从服务器 MongoDB 读取玩家存档（登录读档），并在游戏过程中同步状态、在登出/关闭页面/断线时由服务器持久化存档（下线存档）；
 * - 展示服务器分配的持久化自增玩家 UID。
 */
import { LANG, LANG_ICON, LANGS, tr } from '../core/i18n';
import { toHant } from '../core/names';
import {
  playMode,
  serializeSave,
  setOnlineSyncHandler,
  switchToOfflineSave,
  switchToOnlineSave,
} from '../core/save';
import { GameClient, GameClientError, type AuthSuccessPayload } from '../net/gameClient';
import { sfx } from '../render/audio';

const TOKEN_KEY = 'archive-auth-token';
const USER_KEY = 'archive-auth-user';
const LAST_MODE_KEY = 'archive-auth-mode';
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

type GateView = 'restoring' | 'login' | 'register' | 'account';

export interface AuthBootHooks {
  /** 当切换存档（在线读档 / 切回单机本地档）后刷新主界面所有视图 */
  onSaveReloaded: () => void;
  /** 打开语言选择弹窗 */
  onOpenLanguageDialog: () => void;
}

const EN: Record<string, string> = {
  正在恢复云端档案: 'Restoring your cloud archive',
  登录: 'Sign in',
  注册: 'Sign up',
  账号: 'Username',
  密码: 'Password',
  确认密码: 'Confirm password',
  玩家昵称: 'Player name',
  '3-20 位字母、数字或下划线': '3-20 letters, digits or _',
  '至少 6 位字符': 'At least 6 characters',
  再次输入密码: 'Re-enter password',
  '选填，默认与账号相同': 'Optional, defaults to username',
  进入档案馆: 'Enter Archive',
  创建档案: 'Create Archive',
  单机模式: 'Single-Player Mode',
  '无需联网 · 使用本地浏览器存档': 'Play offline · Uses local browser save',
  或: 'OR',
  在线档案: 'Online Archive',
  当前模式: 'Mode',
  本地单机存档: 'Local Offline Save',
  云端自动存档: 'Cloud Auto-Save',
  欢迎回来: 'Welcome back',
  返回游戏: 'Back to Game',
  退出登录并保存: 'Save & Sign Out',
  切换在线账号: 'Sign in Online',
  继续单机游玩: 'Continue Single-Player',
  点击登录在线账号: 'Click to sign in online',
  已连接: 'Online',
  重连中: 'Reconnecting',
  单机: 'Offline',
  '账号需为 3-20 位字母、数字或下划线': 'Username must be 3-20 letters, digits or _',
  '密码长度需为 6-64 位': 'Password must be 6-64 characters',
  两次输入的密码不一致: 'Passwords do not match',
  '玩家昵称最多 16 个字': 'Player name can be at most 16 characters',
  这个账号已被注册: 'This username is already taken',
  账号或密码错误: 'Invalid username or password',
  '尝试次数过多，请稍后再试': 'Too many attempts, please try again later',
  '登录已过期，请重新登录': 'Session expired, please sign in again',
  '无法连接到服务器，请确认服务端与 MongoDB 已启动，或选择单机模式':
    'Cannot reach server. Ensure server & MongoDB are running, or choose Single-Player Mode.',
  '服务器开小差了，请稍后再试': 'Server error, please try again later',
  你的账号已在其他地方登录: 'Your account signed in from another device',
  输入有误: 'Invalid input',
};

function t(zh: string): string {
  if (LANG === 'zh') return zh;
  if (LANG === 'zh-Hant') return toHant(zh);
  return EN[zh] ?? zh;
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const local = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
};

const USER_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.2" r="3.6"/><path d="M4.8 20c.9-3.9 3.7-6 7.2-6s6.3 2.1 7.2 6"/></svg>';

const OFFLINE_PACK_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2.6"/><path d="M5 7.5h14M9.5 13.5l2.5-2.5 2.5 2.5-2.5 2.5z"/></svg>';

const ARROW_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10h11M11 5.5L15.5 10 11 14.5"/></svg>';

/** 呼应游戏稀有度印刷卡框的三联扇形徽章（R · SSR · UR） */
const EMBLEM = `<div class="auth-emblem" aria-hidden="true">
  <span class="auth-mini-card R"><i><b>R</b></i></span>
  <span class="auth-mini-card SSR"><i><b>SSR</b></i></span>
  <span class="auth-mini-card UR"><i><b>UR</b></i></span>
</div>`;

function messageFor(err: unknown): string {
  if (err instanceof GameClientError) {
    switch (err.code) {
      case 'USERNAME_TAKEN':
        return t('这个账号已被注册');
      case 'INVALID_CREDENTIALS':
        return t('账号或密码错误');
      case 'RATE_LIMITED':
        return t('尝试次数过多，请稍后再试');
      case 'INVALID_INPUT':
        return t('输入有误');
      case 'DISCONNECTED':
      case 'TIMEOUT':
        return t('无法连接到服务器，请确认服务端与 MongoDB 已启动，或选择单机模式');
      default:
        return t('服务器开小差了，请稍后再试');
    }
  }
  return t('无法连接到服务器，请确认服务端与 MongoDB 已启动，或选择单机模式');
}

export function bootAuth(hooks: AuthBootHooks): void {
  const client = new GameClient();
  let view: GateView = 'login';
  let notice = '';
  let busy = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelay = 1200;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  let hasUnsyncedChanges = false;

  /* ---------------- 在线存档同步调度 ---------------- */
  function clearSyncTimer(): void {
    if (syncTimer !== null) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  function scheduleOnlineSync(snapshot: Record<string, unknown>): void {
    hasUnsyncedChanges = true;
    clearSyncTimer();
    syncTimer = setTimeout(() => {
      syncTimer = null;
      if (playMode !== 'online' || client.state !== 'open' || !client.player) return;
      const latest = serializeSave();
      void client
        .syncSave(latest)
        .then(() => {
          hasUnsyncedChanges = false;
        })
        .catch(() => {
          /* 断线重连后会自动补发最新存档 */
        });
    }, 150);
    void snapshot;
  }

  setOnlineSyncHandler(scheduleOnlineSync);

  // 浏览器标签页关闭、刷新或切换后台时立即投递最新存档帧，确保服务端断线时把最新进度写入 MongoDB
  const flushBeforeOffline = (): void => {
    if (playMode !== 'online') return;
    clearSyncTimer();
    if (client.state === 'open' && client.player) {
      client.flushSaveImmediate(serializeSave());
      hasUnsyncedChanges = false;
    }
  };
  window.addEventListener('pagehide', flushBeforeOffline);
  window.addEventListener('beforeunload', flushBeforeOffline);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playMode === 'online' && hasUnsyncedChanges) {
      flushBeforeOffline();
    }
  });

  /* ---------------- DOM 构建 ---------------- */
  const gate = document.createElement('div');
  gate.className = 'auth-gate in';
  gate.id = 'authGate';
  gate.translate = false;
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-modal', 'true');
  gate.setAttribute('aria-labelledby', 'authTitle');
  gate.innerHTML = `<div class="auth-topbar">
  <span class="auth-serial">ARCHIVE · NO. 00000000001</span>
  <button type="button" class="lang-button auth-lang-btn" id="authLangBtn"></button>
</div>
<div class="auth-scroll">
  <div class="auth-wrap">
    <header class="auth-intro">
      <h1 id="authTitle"><span class="number"></span><span class="rest"></span></h1>
      <p class="tagline" id="authTagline"></p>
    </header>
    ${EMBLEM}
    <section class="auth-card" id="authCard" aria-live="polite"></section>
    <div class="auth-offline-zone" id="authOfflineZone"></div>
  </div>
</div>`;
  document.body.classList.add('auth-open');
  document.body.appendChild(gate);

  const card = gate.querySelector<HTMLElement>('#authCard')!;
  const offlineZone = gate.querySelector<HTMLElement>('#authOfflineZone')!;
  const authLangBtn = gate.querySelector<HTMLButtonElement>('#authLangBtn')!;

  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'lang-button player-chip';
  chip.id = 'playerChip';
  chip.translate = false;
  const footLeft = document.querySelector('.foot-left');
  footLeft?.insertBefore(chip, footLeft.firstChild);

  /* ---------------- 渲染 ---------------- */
  function paintHeaderAndLang(): void {
    const numEl = gate.querySelector<HTMLElement>('.number')!;
    const restEl = gate.querySelector<HTMLElement>('.rest')!;
    const tagEl = gate.querySelector<HTMLElement>('#authTagline')!;
    if (LANG === 'zh' || LANG === 'zh-Hant') {
      numEl.textContent = tr('1000亿');
      restEl.textContent = tr('分之一');
    } else {
      numEl.innerHTML = '1 in&nbsp;';
      restEl.textContent = '100 Billion';
    }
    tagEl.textContent = tr('从地球历史上的所有人类中抽一个！');
    authLangBtn.innerHTML =
      LANG_ICON + `<span>${esc(LANGS.find(([c]) => c === LANG)?.[1] ?? '')}</span>`;
    authLangBtn.setAttribute('aria-label', tr('语言'));
  }

  function paintChip(): void {
    const isOnline = playMode === 'online' && !!client.player;
    const reconnecting = playMode === 'online' && (!!reconnectTimer || client.state !== 'open');
    chip.classList.toggle('signed', isOnline);
    chip.classList.toggle('reconnecting', reconnecting);
    if (isOnline && client.player) {
      const name = client.player.name;
      chip.innerHTML = `${USER_ICON}<span>${esc(name)}</span><i class="player-dot" aria-hidden="true"></i>`;
      const label = `${name} (UID: ${client.player.uid}) · ${reconnecting ? t('重连中') : t('已连接')}`;
      chip.setAttribute('aria-label', label);
      chip.title = label;
    } else {
      chip.innerHTML = `${USER_ICON}<span>${esc(t('单机'))}</span><i class="player-dot offline" aria-hidden="true"></i>`;
      const label = `${t('单机模式')} · ${t('点击登录在线账号')}`;
      chip.setAttribute('aria-label', label);
      chip.title = label;
    }
  }

  function field(id: string, label: string, attrs: string): string {
    return `<label class="auth-field" for="${id}"><span class="auth-field-label">${esc(label)}</span><input id="${id}" ${attrs}></label>`;
  }

  function renderOfflineZone(): void {
    const showOfflineBtn = view === 'login' || view === 'register' || view === 'restoring';
    offlineZone.hidden = !showOfflineBtn;
    if (!showOfflineBtn) {
      offlineZone.innerHTML = '';
      return;
    }
    offlineZone.innerHTML = `<div class="auth-divider" aria-hidden="true"><span>${esc(t('或'))}</span></div>
<button type="button" class="auth-single-btn" data-act="single">
  <span class="auth-single-icon">${OFFLINE_PACK_ICON}</span>
  <span class="auth-single-body">
    <b>${esc(t('单机模式'))}</b>
    <small>${esc(t('无需联网 · 使用本地浏览器存档'))}</small>
  </span>
  <span class="auth-single-arrow" aria-hidden="true">${ARROW_ICON}</span>
</button>`;
  }

  function render(): void {
    card.dataset.mode = view;
    if (view === 'restoring') {
      card.innerHTML = `<div class="auth-status">
  <i class="auth-spinner" aria-hidden="true"></i>
  <p class="auth-status-title">${esc(t('正在恢复云端档案'))}<span class="auth-dots" aria-hidden="true"><i></i><i></i><i></i></span></p>
</div>`;
    } else if (view === 'account') {
      const isOnline = playMode === 'online' && !!client.player;
      if (isOnline && client.player) {
        const name = client.player.name;
        const uid = client.player.uid;
        card.innerHTML = `<div class="auth-profile">
  <span class="rarity SSR auth-mode-badge">${esc(t('在线档案'))}</span>
  <div class="auth-avatar" aria-hidden="true">${esc([...name][0] ?? '?')}</div>
  <p class="auth-hello">${esc(t('欢迎回来'))}</p>
  <p class="auth-name">${esc(name)}</p>
  <div class="auth-meta-pills">
    <span class="auth-uid-pill">UID <b>${uid}</b></span>
    <span class="auth-user-pill">@${esc(client.username ?? '')}</span>
  </div>
  <p class="auth-save-hint">${esc(t('云端自动存档'))}</p>
</div>
<button type="button" class="primary auth-submit" data-act="close">
  <span class="lead" aria-hidden="true">✦</span>
  <span>${esc(t('返回游戏'))}</span>
  <span class="arrow" aria-hidden="true">${ARROW_ICON}</span>
</button>
<button type="button" class="auth-link danger" data-act="logout">${esc(t('退出登录并保存'))}</button>`;
      } else {
        card.innerHTML = `<div class="auth-profile">
  <span class="rarity N auth-mode-badge">${esc(t('单机模式'))}</span>
  <div class="auth-avatar offline" aria-hidden="true">${USER_ICON}</div>
  <p class="auth-name">${esc(t('本地单机存档'))}</p>
  <p class="auth-save-hint">${esc(t('无需联网 · 使用本地浏览器存档'))}</p>
</div>
<button type="button" class="primary auth-submit" data-act="goto-login">
  <span class="lead" aria-hidden="true">✦</span>
  <span>${esc(t('切换在线账号'))}</span>
  <span class="arrow" aria-hidden="true">${ARROW_ICON}</span>
</button>
<button type="button" class="auth-link" data-act="close">${esc(t('继续单机游玩'))}</button>`;
      }
    } else {
      const reg = view === 'register';
      const lastUser = esc(local.get(USER_KEY) ?? '');
      card.innerHTML = `<div class="auth-card-head">
  <div class="auth-tabs" role="tablist">
    <button type="button" role="tab" data-tab="login" aria-selected="${!reg}">${esc(t('登录'))}</button>
    <button type="button" role="tab" data-tab="register" aria-selected="${reg}">${esc(t('注册'))}</button>
  </div>
</div>
<form class="auth-form" novalidate>
  ${field(
    'authUser',
    t('账号'),
    `name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="${esc(t('3-20 位字母、数字或下划线'))}" value="${reg ? '' : lastUser}"`,
  )}
  ${field(
    'authPass',
    t('密码'),
    `name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" maxlength="64" placeholder="${esc(t('至少 6 位字符'))}"`,
  )}
  ${
    reg
      ? field(
          'authPass2',
          t('确认密码'),
          `name="password2" type="password" autocomplete="new-password" maxlength="64" placeholder="${esc(t('再次输入密码'))}"`,
        )
      : ''
  }
  ${
    reg
      ? field(
          'authName',
          t('玩家昵称'),
          `name="playerName" autocomplete="nickname" maxlength="16" placeholder="${esc(t('选填，默认与账号相同'))}"`,
        )
      : ''
  }
  <p class="auth-msg" role="alert">${esc(notice)}</p>
  <button type="submit" class="primary auth-submit">
    <span class="lead" aria-hidden="true">✦</span>
    <span>${esc(reg ? t('创建档案') : t('进入档案馆'))}</span>
    <span class="arrow" aria-hidden="true">${ARROW_ICON}</span>
  </button>
</form>`;
    }
    renderOfflineZone();
    paintChip();
  }

  function setView(next: GateView, msg = ''): void {
    view = next;
    notice = msg;
    render();
  }

  function showGate(next: GateView, msg = ''): void {
    setView(next, msg);
    gate.hidden = false;
    document.body.classList.add('auth-open');
    requestAnimationFrame(() => gate.classList.add('in'));
  }

  function hideGate(): void {
    gate.classList.remove('in');
    document.body.classList.remove('auth-open');
    window.setTimeout(() => {
      if (!gate.classList.contains('in')) gate.hidden = true;
    }, 360);
    paintChip();
  }

  function setBusy(on: boolean): void {
    busy = on;
    card.classList.toggle('busy', on);
    gate.querySelectorAll<HTMLButtonElement | HTMLInputElement>('#authCard button, #authCard input').forEach((el) => {
      el.disabled = on;
    });
  }

  function flashError(msg: string): void {
    notice = msg;
    const el = card.querySelector('.auth-msg');
    if (el) el.textContent = msg;
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }

  function stopReconnect(): void {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  /* ---------------- 模式切换与网络流程 ---------------- */

  /** 进入单机模式：完全沿用本地 localStorage 存档逻辑 */
  function enterSinglePlayerMode(): void {
    sfx('nav');
    stopReconnect();
    clearSyncTimer();
    hasUnsyncedChanges = false;
    local.set(LAST_MODE_KEY, 'offline');
    if (client.state === 'open' && !client.player) {
      client.close();
    }
    switchToOfflineSave();
    hooks.onSaveReloaded();
    hideGate();
  }

  /** 登录/注册/恢复凭证成功：载入云端存档并进入在线模式 */
  function applyOnlineAuth(res: AuthSuccessPayload, isReconnect = false): void {
    local.set(TOKEN_KEY, res.resumeToken);
    local.set(USER_KEY, res.username);
    local.set(LAST_MODE_KEY, 'online');
    reconnectDelay = 1200;
    stopReconnect();

    if (isReconnect && playMode === 'online' && hasUnsyncedChanges) {
      // 断线短暂重连期间若玩家本地产生了新进度，立即向服务器补发同步
      void client.syncSave(serializeSave()).then(() => {
        hasUnsyncedChanges = false;
      });
    } else {
      // 登录时读档：用服务端从 MongoDB 读取的存档刷新本地运行时
      const isNewAccount = switchToOnlineSave(res.player.saveData);
      hooks.onSaveReloaded();
      if (isNewAccount) {
        // 新注册账号将初始化后的初始存档同步到服务端会话内存，保证下线即可落盘
        void client.syncSave(serializeSave()).catch(() => undefined);
      }
    }
    hideGate();
  }

  async function ensureConnected(): Promise<void> {
    if (client.state !== 'open') {
      await client.connect();
    }
  }

  async function submitForm(form: HTMLFormElement): Promise<void> {
    if (busy) return;
    const data = new FormData(form);
    const username = String(data.get('username') ?? '').trim();
    const password = String(data.get('password') ?? '');
    const reg = view === 'register';

    if (!USERNAME_RE.test(username)) {
      return flashError(t('账号需为 3-20 位字母、数字或下划线'));
    }
    if (password.length < 6 || password.length > 64) {
      return flashError(t('密码长度需为 6-64 位'));
    }

    let playerName: string | undefined;
    if (reg) {
      if (password !== String(data.get('password2') ?? '')) {
        return flashError(t('两次输入的密码不一致'));
      }
      playerName = String(data.get('playerName') ?? '').trim() || undefined;
      if (playerName && [...playerName].length > 16) {
        return flashError(t('玩家昵称最多 16 个字'));
      }
    }

    setBusy(true);
    try {
      await ensureConnected();
      const res = reg
        ? await client.register(username, password, playerName)
        : await client.login(username, password);
      sfx('nav');
      setBusy(false);
      applyOnlineAuth(res, false);
    } catch (err) {
      setBusy(false);
      flashError(messageFor(err));
    }
  }

  /** 主动退出登录：将当前最新存档提交给服务端持久化到 MongoDB，然后返回登录界面 */
  async function logoutOnline(): Promise<void> {
    if (busy) return;
    setBusy(true);
    stopReconnect();
    clearSyncTimer();
    const finalSnapshot = playMode === 'online' ? serializeSave() : undefined;
    try {
      if (client.state === 'open' && client.player) {
        await client.logout(finalSnapshot);
      }
    } catch {
      /* 若网络已断开，服务端也已在断线回调中保存最近一次同步的存档 */
    }
    hasUnsyncedChanges = false;
    local.set(TOKEN_KEY, null);
    local.set(LAST_MODE_KEY, null);
    switchToOfflineSave();
    hooks.onSaveReloaded();
    setBusy(false);
    showGate('login');
  }

  function scheduleReconnect(): void {
    if (reconnectTimer !== null || playMode !== 'online') return;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (playMode !== 'online') return;
      const token = local.get(TOKEN_KEY);
      if (!token) {
        switchToOfflineSave();
        hooks.onSaveReloaded();
        showGate('login', t('登录已过期，请重新登录'));
        return;
      }
      try {
        await ensureConnected();
        const res = await client.resume(token);
        applyOnlineAuth(res, true);
      } catch (err) {
        if (err instanceof GameClientError && err.code === 'INVALID_CREDENTIALS') {
          local.set(TOKEN_KEY, null);
          switchToOfflineSave();
          hooks.onSaveReloaded();
          showGate('login', t('登录已过期，请重新登录'));
          return;
        }
        reconnectDelay = Math.min(reconnectDelay * 2, 15000);
        scheduleReconnect();
      }
      paintChip();
    }, reconnectDelay);
    paintChip();
  }

  client.on('session.kicked', () => {
    stopReconnect();
    clearSyncTimer();
    hasUnsyncedChanges = false;
    local.set(TOKEN_KEY, null);
    switchToOfflineSave();
    hooks.onSaveReloaded();
    showGate('login', t('你的账号已在其他地方登录'));
  });

  client.onClose((code) => {
    paintChip();
    if (code === 4001) return; // 已被顶下线
    if (playMode === 'online' && local.get(TOKEN_KEY)) {
      scheduleReconnect();
    }
  });

  async function bootInitial(): Promise<void> {
    paintHeaderAndLang();
    const savedToken = local.get(TOKEN_KEY);
    const lastMode = local.get(LAST_MODE_KEY);
    // 若上次处于在线登录态且存有免密凭证（如在线游玩时刷新页面），自动恢复登录并从 MongoDB 读档
    if (savedToken && lastMode === 'online') {
      showGate('restoring');
      try {
        await ensureConnected();
        const res = await client.resume(savedToken);
        applyOnlineAuth(res, false);
        return;
      } catch (err) {
        if (err instanceof GameClientError && err.code === 'INVALID_CREDENTIALS') {
          local.set(TOKEN_KEY, null);
          setView('login', t('登录已过期，请重新登录'));
          return;
        }
        setView('login');
        return;
      }
    }
    // 默认展示登录/注册界面 + 下方单机模式按钮
    showGate('login');
  }

  /* ---------------- 事件绑定 ---------------- */
  card.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void submitForm(ev.target as HTMLFormElement);
  });

  gate.addEventListener('click', (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLElement>('[data-tab],[data-act]');
    if (!target) return;
    if (target.dataset.act === 'single') {
      enterSinglePlayerMode();
      return;
    }
    if (busy) return;
    const tab = target.dataset.tab as 'login' | 'register' | undefined;
    if (tab && tab !== view) {
      sfx('tick');
      setView(tab);
      const first = card.querySelector<HTMLInputElement>('#authUser');
      requestAnimationFrame(() => first?.focus({ preventScroll: true }));
      return;
    }
    switch (target.dataset.act) {
      case 'close':
        sfx('nav');
        hideGate();
        break;
      case 'goto-login':
        sfx('nav');
        setView('login');
        break;
      case 'logout':
        sfx('nav');
        void logoutOnline();
        break;
    }
  });

  authLangBtn.addEventListener('click', () => {
    sfx('nav');
    hooks.onOpenLanguageDialog();
  });

  gate.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && view === 'account') {
      hideGate();
    }
  });

  chip.addEventListener('click', () => {
    sfx('nav');
    showGate('account');
  });

  document.addEventListener('langchange', () => {
    paintHeaderAndLang();
    if (!gate.hidden) render();
    else paintChip();
  });

  void bootInitial();
}
