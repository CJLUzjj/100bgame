/**
 * 登录 / 注册界面（迁移阶段一）。
 *
 * - 启动时显示全屏「档案馆入口」遮罩：连接服务器 → 有本地凭证则免密恢复，否则显示登录/注册表单；
 * - 登录成功后遮罩淡出，底部栏出现玩家名片按钮（点击查看账号 / 退出登录）；
 * - 服务器不可用时可「离线游玩」，游戏仍使用本地存档；
 * - 意外断线自动重连并用凭证恢复登录；被同账号顶下线时回到登录界面。
 */
import { LANG, tr } from '../core/i18n';
import { GameClient, GameClientError } from '../net/gameClient';

const TOKEN_KEY = 'archive-auth-token';
const USER_KEY = 'archive-auth-user';
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

type Mode = 'connecting' | 'offline' | 'login' | 'register' | 'account';

/* ---------------- 文案：中文为源文本（繁体由全局 i18n 观察器自动转换），其余语言用英文 ---------------- */
const EN: Record<string, string> = {
  正在连接档案馆: 'Connecting to the archive',
  正在恢复登录: 'Restoring your session',
  无法连接到服务器: 'Unable to reach the server',
  请确认服务器已启动后重试: 'Make sure the server is running and try again',
  重新连接: 'Reconnect',
  登录: 'Sign in',
  注册: 'Sign up',
  账号: 'Username',
  密码: 'Password',
  确认密码: 'Confirm password',
  玩家名字: 'Player name',
  '3-20 位字母、数字或下划线': '3-20 letters, digits or _',
  '至少 6 位': 'At least 6 characters',
  '再输入一次密码': 'Enter it again',
  '选填，默认与账号相同': 'Optional, defaults to username',
  进入档案馆: 'Enter',
  创建档案: 'Create account',
  '暂不登录，离线游玩': 'Play offline for now',
  欢迎回来: 'Welcome back',
  返回游戏: 'Back to game',
  退出登录: 'Sign out',
  已连接: 'Online',
  重连中: 'Reconnecting',
  '账号需为 3-20 位字母、数字或下划线': 'Username must be 3-20 letters, digits or _',
  '密码长度需为 6-64 位': 'Password must be 6-64 characters',
  两次输入的密码不一致: 'Passwords do not match',
  '玩家名字最多 16 个字': 'Player name can be at most 16 characters',
  这个账号已被注册: 'This username is already taken',
  账号或密码错误: 'Wrong username or password',
  '尝试次数过多，请稍后再试': 'Too many attempts, please try again later',
  '登录已过期，请重新登录': 'Session expired, please sign in again',
  与服务器的连接中断: 'Lost connection to the server',
  '服务器开小差了，请稍后再试': 'Server error, please try again later',
  你的账号已在其他地方登录: 'Your account signed in somewhere else',
  输入有误: 'Invalid input',
  未登录: 'Sign in',
};
const t = (zh: string): string => (LANG === 'zh' || LANG === 'zh-Hant' ? zh : (EN[zh] ?? zh));

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const store = {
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
    } catch {}
  },
};

const USER_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.2" r="3.7"/><path d="M4.8 20c.9-3.9 3.7-6 7.2-6s6.3 2.1 7.2 6"/></svg>';

/** 卡片扇形装饰（呼应游戏的稀有度卡框） */
const EMBLEM = `<div class="auth-emblem" aria-hidden="true">
  <i class="auth-fan N"></i><i class="auth-fan SR"></i><i class="auth-fan SSR"><b>?</b></i>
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
        return t('与服务器的连接中断');
      default:
        return t('服务器开小差了，请稍后再试');
    }
  }
  return t('服务器开小差了，请稍后再试');
}

export function bootAuth(): void {
  const client = new GameClient();
  let mode: Mode = 'connecting';
  let notice = '';
  let busy = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelay = 1000;
  /** 用户主动选择离线游玩后，不再弹出登录遮罩 */
  let offlineChosen = false;

  /* ---------------- DOM ---------------- */
  const gate = document.createElement('div');
  gate.className = 'auth-gate';
  gate.id = 'authGate';
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-modal', 'true');
  gate.setAttribute('aria-labelledby', 'authTitle');
  gate.innerHTML = `<div class="auth-orbit" aria-hidden="true"><i></i></div><div class="auth-orbit second" aria-hidden="true"><i></i></div>
<div class="auth-wrap">
  <header class="auth-intro">
    <h1 id="authTitle"><span class="number"></span><span class="rest"></span></h1>
    <p class="tagline" id="authTagline"></p>
  </header>
  ${EMBLEM}
  <section class="auth-card" id="authCard" aria-live="polite"></section>
</div>`;
  document.body.appendChild(gate);
  const card = gate.querySelector<HTMLElement>('#authCard')!;

  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'lang-button player-chip';
  chip.id = 'playerChip';
  chip.translate = false;
  const footLeft = document.querySelector('.foot-left');
  footLeft?.insertBefore(chip, footLeft.firstChild);

  /* ---------------- 渲染 ---------------- */
  function paintTitle(): void {
    gate.querySelector('.number')!.textContent = tr('1000亿');
    gate.querySelector('.rest')!.textContent = tr('分之一');
    gate.querySelector('#authTagline')!.textContent = tr('从地球历史上的所有人类中抽一个！');
  }

  function paintChip(): void {
    const name = client.player?.name;
    const reconnecting = !!reconnectTimer || (client.state !== 'open' && !!name);
    chip.classList.toggle('signed', !!name);
    chip.classList.toggle('reconnecting', reconnecting);
    chip.innerHTML = `${USER_ICON}<span>${name ? esc(name) : t('未登录')}</span><i class="player-dot" aria-hidden="true"></i>`;
    const label = name ? `${name} · ${reconnecting ? t('重连中') : t('已连接')}` : t('登录');
    chip.setAttribute('aria-label', label);
    chip.title = label;
  }

  function field(id: string, label: string, attrs: string): string {
    return `<label class="auth-field" for="${id}"><span>${label}</span><input id="${id}" ${attrs}></label>`;
  }

  function render(): void {
    const isForm = mode === 'login' || mode === 'register';
    card.dataset.mode = mode;
    if (mode === 'connecting') {
      card.innerHTML = `<div class="auth-status"><i class="auth-spinner" aria-hidden="true"></i><p>${
        store.get(TOKEN_KEY) ? t('正在恢复登录') : t('正在连接档案馆')
      }<span class="auth-dots" aria-hidden="true"><i></i><i></i><i></i></span></p></div>`;
    } else if (mode === 'offline') {
      card.innerHTML = `<div class="auth-status"><b class="auth-status-icon" aria-hidden="true">!</b><p class="auth-status-title">${t('无法连接到服务器')}</p><p class="auth-status-sub">${t('请确认服务器已启动后重试')}</p></div>
<button type="button" class="primary auth-submit" data-act="retry"><span>${t('重新连接')}</span></button>
<button type="button" class="auth-link" data-act="offline">${t('暂不登录，离线游玩')}</button>`;
    } else if (mode === 'account') {
      const name = client.player?.name ?? '';
      card.innerHTML = `<div class="auth-profile">
  <div class="auth-avatar" aria-hidden="true">${esc([...name][0] ?? '?')}</div>
  <p class="auth-hello">${t('欢迎回来')}</p>
  <p class="auth-name" translate="no">${esc(name)}</p>
  <p class="auth-user" translate="no">@${esc(client.username ?? '')}</p>
</div>
<button type="button" class="primary auth-submit" data-act="close"><span>${t('返回游戏')}</span></button>
<button type="button" class="auth-link danger" data-act="logout">${t('退出登录')}</button>`;
    } else if (isForm) {
      const reg = mode === 'register';
      const lastUser = esc(store.get(USER_KEY) ?? '');
      card.innerHTML = `<div class="auth-tabs" role="tablist">
  <button type="button" role="tab" data-tab="login" aria-selected="${!reg}">${t('登录')}</button>
  <button type="button" role="tab" data-tab="register" aria-selected="${reg}">${t('注册')}</button>
</div>
<form class="auth-form" novalidate>
  ${field('authUser', t('账号'), `name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="${t('3-20 位字母、数字或下划线')}" value="${reg ? '' : lastUser}"`)}
  ${field('authPass', t('密码'), `name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" maxlength="64" placeholder="${t('至少 6 位')}"`)}
  ${reg ? field('authPass2', t('确认密码'), `name="password2" type="password" autocomplete="new-password" maxlength="64" placeholder="${t('再输入一次密码')}"`) : ''}
  ${reg ? field('authName', t('玩家名字'), `name="playerName" autocomplete="nickname" maxlength="16" placeholder="${t('选填，默认与账号相同')}"`) : ''}
  <p class="auth-msg" role="alert">${esc(notice)}</p>
  <button type="submit" class="primary auth-submit"><span class="lead" aria-hidden="true">✦</span><span>${reg ? t('创建档案') : t('进入档案馆')}</span></button>
</form>
<button type="button" class="auth-link" data-act="offline">${t('暂不登录，离线游玩')}</button>`;
      const first = card.querySelector<HTMLInputElement>(reg || !lastUser ? '#authUser' : '#authPass');
      requestAnimationFrame(() => first?.focus({ preventScroll: true }));
    }
    paintChip();
  }

  function setMode(next: Mode, msg = ''): void {
    mode = next;
    notice = msg;
    render();
  }

  function showGate(next: Mode, msg = ''): void {
    setMode(next, msg);
    gate.hidden = false;
    document.body.classList.add('auth-open');
    requestAnimationFrame(() => gate.classList.add('in'));
  }

  function hideGate(): void {
    gate.classList.remove('in');
    document.body.classList.remove('auth-open');
    window.setTimeout(() => {
      if (!gate.classList.contains('in')) gate.hidden = true;
    }, 420);
    paintChip();
  }

  function setBusy(on: boolean): void {
    busy = on;
    card.classList.toggle('busy', on);
    card.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input').forEach((el) => (el.disabled = on));
  }

  function flashError(msg: string): void {
    notice = msg;
    const el = card.querySelector('.auth-msg');
    if (el) el.textContent = msg;
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }

  /* ---------------- 网络流程 ---------------- */
  function onAuthed(token: string, username: string): void {
    store.set(TOKEN_KEY, token);
    store.set(USER_KEY, username);
    reconnectDelay = 1000;
    offlineChosen = false;
    hideGate();
  }

  /** 建立连接；如有凭证则尝试免密恢复。返回是否已登录 */
  async function connectAndResume(): Promise<boolean> {
    await client.connect();
    const token = store.get(TOKEN_KEY);
    if (!token) return false;
    try {
      const res = await client.resume(token);
      onAuthed(res.resumeToken, res.username);
      return true;
    } catch (err) {
      if (err instanceof GameClientError && err.code === 'INVALID_CREDENTIALS') {
        store.set(TOKEN_KEY, null);
        notice = t('登录已过期，请重新登录');
      }
      return false;
    }
  }

  async function start(): Promise<void> {
    showGate('connecting');
    try {
      const authed = await connectAndResume();
      if (!authed) setMode('login', notice);
    } catch {
      setMode('offline');
    }
  }

  function scheduleReconnect(): void {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      try {
        const authed = await connectAndResume();
        paintChip();
        if (!authed && !offlineChosen) showGate('login', notice || t('与服务器的连接中断'));
      } catch {
        reconnectDelay = Math.min(reconnectDelay * 2, 15000);
        scheduleReconnect();
      }
    }, reconnectDelay);
    paintChip();
  }

  client.on('session.kicked', () => {
    showGate('login', t('你的账号已在其他地方登录'));
  });

  client.onClose((code) => {
    paintChip();
    if (code === 4001) return; // 被顶下线：不自动重连，等待玩家手动登录
    if (!gate.hidden && mode !== 'account') {
      // 尚在登录界面时断线：回到离线提示
      setMode('offline');
      return;
    }
    if (offlineChosen && !store.get(TOKEN_KEY)) return;
    scheduleReconnect();
  });

  async function ensureConnected(): Promise<void> {
    if (client.state !== 'open') await client.connect();
  }

  async function submit(form: HTMLFormElement): Promise<void> {
    if (busy) return;
    const data = new FormData(form);
    const username = String(data.get('username') ?? '').trim();
    const password = String(data.get('password') ?? '');
    const reg = mode === 'register';
    if (!USERNAME_RE.test(username)) return flashError(t('账号需为 3-20 位字母、数字或下划线'));
    if (password.length < 6 || password.length > 64) return flashError(t('密码长度需为 6-64 位'));
    let playerName: string | undefined;
    if (reg) {
      if (password !== String(data.get('password2') ?? '')) return flashError(t('两次输入的密码不一致'));
      playerName = String(data.get('playerName') ?? '').trim() || undefined;
      if (playerName && [...playerName].length > 16) return flashError(t('玩家名字最多 16 个字'));
    }
    setBusy(true);
    try {
      await ensureConnected();
      const res = reg ? await client.register(username, password, playerName) : await client.login(username, password);
      onAuthed(res.resumeToken, res.username);
    } catch (err) {
      setBusy(false);
      flashError(messageFor(err));
      return;
    }
    setBusy(false);
  }

  async function logout(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      if (client.state === 'open' && client.player) await client.logout();
    } catch {
      /* 断线时直接清理本地状态 */
    }
    store.set(TOKEN_KEY, null);
    setBusy(false);
    if (client.state === 'open') showGate('login');
    else void start();
  }

  /* ---------------- 事件 ---------------- */
  card.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void submit(ev.target as HTMLFormElement);
  });

  card.addEventListener('click', (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLElement>('[data-tab],[data-act]');
    if (!target || busy) return;
    const tab = target.dataset.tab as Mode | undefined;
    if (tab && tab !== mode) return setMode(tab);
    switch (target.dataset.act) {
      case 'retry':
        void start();
        break;
      case 'offline':
        offlineChosen = true;
        hideGate();
        break;
      case 'close':
        hideGate();
        break;
      case 'logout':
        void logout();
        break;
    }
  });

  gate.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && mode === 'account') hideGate();
  });

  chip.addEventListener('click', () => {
    if (client.player) showGate('account');
    else if (client.state === 'open') showGate('login');
    else void start();
  });

  document.addEventListener('langchange', () => {
    paintTitle();
    if (!gate.hidden) render();
    else paintChip();
  });

  paintTitle();
  void start();
}
