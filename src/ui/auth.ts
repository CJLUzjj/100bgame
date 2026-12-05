/**
 * 登录 / 注册 / 单机模式入口界面（首屏独立轻壳）：
 * - 零依赖游戏主逻辑与大数据包，打开网页瞬间即可弹出；
 * - 后台静默预加载游戏主模块与按需语言包；
 * - 若用户完成登录 / 注册 / 免密恢复或点击单机模式时游戏主包仍在加载，平滑展示带实时阶段与百分比的进度条，加载完成后无缝入场；
 * - 视觉贴合游戏「纸质人生档案 · 烫金编号 · 稀有度卡框 · 深紫漆器按钮」风格。
 */
import type { LangCode } from '../types';
import {
  detectInitialLang,
  isSupportedLang,
  LANG_ICON,
  LANG_KEY,
  LANGS,
  SHELL_I18N,
} from '../core/langMeta';
import { GameClient, GameClientError, type AuthSuccessPayload } from '../net/gameClient';
import type {
  BootProgressEvent,
  BootStageKey,
  GameLoaderController,
  GameRuntimeBridge,
} from './gameBridge';

const TOKEN_KEY = 'archive-auth-token';
const USER_KEY = 'archive-auth-user';
const LAST_MODE_KEY = 'archive-auth-mode';
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

type GateView = 'restoring' | 'loading' | 'login' | 'register' | 'account';
type PendingEntry =
  | { mode: 'offline' }
  | { mode: 'online'; res: AuthSuccessPayload; isReconnect: boolean };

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
  '当前服务器在线人数已满，请稍后再试或先体验单机模式':
    'Server is currently full. Please try again later or play Single-Player Mode.',
  '登录已过期，请重新登录': 'Session expired, please sign in again',
  '无法连接到服务器，请确认服务端与 MongoDB 已启动，或选择单机模式':
    'Cannot reach server. Ensure server & MongoDB are running, or choose Single-Player Mode.',
  '服务器开小差了，请稍后再试': 'Server error, please try again later',
  你的账号已在其他地方登录: 'Your account signed in from another device',
  输入有误: 'Invalid input',
  '登录成功，正在进入档案馆': 'Signed in · Opening Archive',
  正在进入单机档案馆: 'Opening Single-Player Archive',
  '正在加载游戏核心资源…': 'Loading game core resources…',
  '正在载入语言包…': 'Loading language pack…',
  '正在初始化历史档案库…': 'Initializing archive engine…',
  '正在准备 3D 卡包与画布…': 'Preparing 3D pack & canvas…',
  '正在同步玩家存档…': 'Syncing player archive…',
  '准备就绪，即将进入…': 'Ready · Entering Archive…',
  '游戏资源加载失败，请检查网络后重试': 'Failed to load game resources. Check your network and retry.',
  重新加载: 'Retry',
  语言: 'Language',
};

const ZH_HANT: Record<string, string> = {
  正在恢复云端档案: '正在恢復雲端檔案',
  登录: '登入',
  注册: '註冊',
  账号: '帳號',
  密码: '密碼',
  确认密码: '確認密碼',
  玩家昵称: '玩家暱稱',
  '3-20 位字母、数字或下划线': '3-20 位字母、數字或底線',
  '至少 6 位字符': '至少 6 位字元',
  再次输入密码: '再次輸入密碼',
  '选填，默认与账号相同': '選填，預設與帳號相同',
  进入档案馆: '進入檔案館',
  创建档案: '建立檔案',
  单机模式: '單機模式',
  '无需联网 · 使用本地浏览器存档': '無需聯網 · 使用本地瀏覽器存檔',
  或: '或',
  在线档案: '線上檔案',
  当前模式: '目前模式',
  本地单机存档: '本地單機存檔',
  云端自动存档: '雲端自動存檔',
  欢迎回来: '歡迎回來',
  返回游戏: '返回遊戲',
  退出登录并保存: '登出並儲存',
  切换在线账号: '切換線上帳號',
  继续单机游玩: '繼續單機遊玩',
  点击登录在线账号: '點擊登入線上帳號',
  已连接: '已連線',
  重连中: '重連中',
  单机: '單機',
  '账号需为 3-20 位字母、数字或下划线': '帳號需為 3-20 位字母、數字或底線',
  '密码长度需为 6-64 位': '密碼長度需為 6-64 位',
  两次输入的密码不一致: '兩次輸入的密碼不一致',
  '玩家昵称最多 16 个字': '玩家暱稱最多 16 個字',
  这个账号已被注册: '這個帳號已被註冊',
  账号或密码错误: '帳號或密碼錯誤',
  '尝试次数过多，请稍后再试': '嘗試次數過多，請稍後再試',
  '当前服务器在线人数已满，请稍后再试或先体验单机模式':
    '目前伺服器線上人數已滿，請稍後再試或先體驗單機模式',
  '登录已过期，请重新登录': '登入已過期，請重新登入',
  '无法连接到服务器，请确认服务端与 MongoDB 已启动，或选择单机模式':
    '無法連線到伺服器，請確認服務端與 MongoDB 已啟動，或選擇單機模式',
  '服务器开小差了，请稍后再试': '伺服器開小差了，請稍後再試',
  你的账号已在其他地方登录: '你的帳號已在其他地方登入',
  输入有误: '輸入有誤',
  '登录成功，正在进入档案馆': '登入成功，正在進入檔案館',
  正在进入单机档案馆: '正在進入單機檔案館',
  '正在加载游戏核心资源…': '正在載入遊戲核心資源…',
  '正在载入语言包…': '正在載入語言包…',
  '正在初始化历史档案库…': '正在初始化歷史檔案庫…',
  '正在准备 3D 卡包与画布…': '正在準備 3D 卡包與畫布…',
  '正在同步玩家存档…': '正在同步玩家存檔…',
  '准备就绪，即将进入…': '準備就緒，即將進入…',
  '游戏资源加载失败，请检查网络后重试': '遊戲資源載入失敗，請檢查網路後重試',
  重新加载: '重新載入',
  语言: '語言',
};

const STAGE_LABEL_ZH: Record<BootStageKey, string> = {
  bundle: '正在加载游戏核心资源…',
  lang: '正在载入语言包…',
  world: '正在初始化历史档案库…',
  render: '正在准备 3D 卡包与画布…',
  sync: '正在同步玩家存档…',
  ready: '准备就绪，即将进入…',
};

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

export function bootAuth(loader: GameLoaderController): void {
  const client = new GameClient();
  let currentLang: LangCode = detectInitialLang();
  document.documentElement.lang = currentLang;

  let bridge: GameRuntimeBridge | null = loader.getBridge();
  let syncHandlerBound = false;
  let view: GateView = 'login';
  let notice = '';
  let busy = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelay = 1200;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  let hasUnsyncedChanges = false;
  let inFlightMutations = 0;
  let expectedRev = 0;
  let resyncInFlight = false;
  let resyncQueued = false;
  let revQueue: Promise<unknown> = Promise.resolve();
  let authAttemptSeq = 0;

  function enqueueRevOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = revQueue.then(fn, fn);
    revQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  let pendingEntry: PendingEntry | null = null;
  let loadError = '';
  let latestProgress: BootProgressEvent = loader.getProgress();

  function t(zh: string): string {
    if (currentLang === 'zh') return zh;
    if (currentLang === 'zh-Hant') return ZH_HANT[zh] ?? zh;
    return EN[zh] ?? zh;
  }

  function playSfx(name: 'nav' | 'tick'): void {
    bridge?.playSfx(name);
  }

  function messageFor(err: unknown): string {
    if (err instanceof GameClientError) {
      switch (err.code) {
        case 'USERNAME_TAKEN':
          return t('这个账号已被注册');
        case 'INVALID_CREDENTIALS':
          return t('账号或密码错误');
        case 'RATE_LIMITED':
          return t('尝试次数过多，请稍后再试');
        case 'SERVER_FULL':
          return t('当前服务器在线人数已满，请稍后再试或先体验单机模式');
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

  /* ---------------- 在线存档增量 RPC（带版本号校验）与自动全量对齐 ---------------- */
  function clearSyncTimer(): void {
    if (syncTimer !== null) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  /** 版本冲突 / 断线重连 / 新账号初始化时向服务端拉取最新权威存档，对齐双端状态与 rev */
  function triggerFullResync(): void {
    if (!bridge || bridge.getPlayMode() !== 'online') return;
    if (client.state !== 'open' || !client.player) {
      hasUnsyncedChanges = true;
      return;
    }
    if (resyncInFlight) {
      resyncQueued = true;
      return;
    }
    resyncInFlight = true;
    resyncQueued = false;
    clearSyncTimer();
    const currentSnapshot = bridge.serializeSave();
    const initSettings =
      client.player.saveData === null
        ? {
            guideSeen: Boolean(currentSnapshot.guideSeen),
            sound: currentSnapshot.sound !== false,
          }
        : undefined;
    void client
      .pullAuthoritySave(initSettings)
      .then((serverPlayer) => {
        resyncInFlight = false;
        expectedRev = serverPlayer.rev;
        if (bridge && bridge.getPlayMode() === 'online') {
          bridge.switchToOnlineSave(serverPlayer.saveData);
          bridge.onSaveReloaded();
        }
        if (resyncQueued) {
          resyncQueued = false;
          triggerFullResync();
          return;
        }
        hasUnsyncedChanges = false;
      })
      .catch(() => {
        resyncInFlight = false;
        hasUnsyncedChanges = true;
      });
  }

  function dispatchOnlineMutation(mutation: Parameters<GameClient['sendMutation']>[0]): void {
    if (!bridge || bridge.getPlayMode() !== 'online') return;
    if (client.state !== 'open' || !client.player) {
      hasUnsyncedChanges = true;
      return;
    }
    inFlightMutations++;
    void enqueueRevOp(async () => {
      try {
        const resRev = await client.sendMutation(mutation, expectedRev);
        expectedRev = Math.max(expectedRev, resRev);
      } catch (err) {
        if (err instanceof GameClientError && err.code === 'VERSION_CONFLICT') {
          try {
            const p = await client.pullAuthoritySave();
            expectedRev = p.rev;
            const retryRev = await client.sendMutation(mutation, expectedRev);
            expectedRev = Math.max(expectedRev, retryRev);
            return;
          } catch {
            /* ignore */
          }
        }
        hasUnsyncedChanges = true;
        if (client.state === 'open' && client.player) {
          triggerFullResync();
        }
      } finally {
        inFlightMutations = Math.max(0, inFlightMutations - 1);
      }
    });
  }

  function scheduleOnlineSync(snapshot: Record<string, unknown>): void {
    hasUnsyncedChanges = true;
    clearSyncTimer();
    syncTimer = setTimeout(() => {
      syncTimer = null;
      triggerFullResync();
    }, 150);
    void snapshot;
  }

  function bindBridge(readyBridge: GameRuntimeBridge): GameRuntimeBridge {
    bridge = readyBridge;
    if (!syncHandlerBound) {
      syncHandlerBound = true;
      readyBridge.setOnlineSyncHandler(scheduleOnlineSync);
      readyBridge.setOnlineMutationHandler(dispatchOnlineMutation);
      const runAuthorityCall = <T extends { rev: number }>(
        fn: (baseRev: number) => Promise<T>,
      ): Promise<T> =>
        enqueueRevOp(async () => {
          try {
            const res = await fn(expectedRev);
            expectedRev = Math.max(expectedRev, res.rev);
            return res;
          } catch (err) {
            if (err instanceof GameClientError && err.code === 'VERSION_CONFLICT') {
              // 自动拉取服务端最新版本号并重试一次，消除异步事件或并发导致的版本错位
              const serverPlayer = await client.pullAuthoritySave();
              expectedRev = serverPlayer.rev;
              const retried = await fn(expectedRev);
              expectedRev = Math.max(expectedRev, retried.rev);
              return retried;
            }
            throw err;
          }
        });
      readyBridge.attachAuthorityTransport({
        isOnline: () => readyBridge.getPlayMode() === 'online' && client.state === 'open' && !!client.player,
        pullSave: async (initSettings) => {
          const p = await client.pullAuthoritySave(initSettings);
          expectedRev = p.rev;
          return p;
        },
        preparePack: (packKey, name) => runAuthorityCall((baseRev) => client.preparePack(packKey, name, baseRev)),
        openPack: (packKey, count, name) => runAuthorityCall((baseRev) => client.openPack(packKey, count, name, baseRev)),
        selectPack: (currentPack) => runAuthorityCall((baseRev) => client.selectPack(currentPack, baseRev)),
        openChests: (count) => runAuthorityCall((baseRev) => client.openChests(count, baseRev)),
        restockMarket: () => runAuthorityCall((baseRev) => client.restockMarket(baseRev)),
        claimMarket: (kind, offerIndex) => runAuthorityCall((baseRev) => client.claimMarket(kind, offerIndex, baseRev)),
        unlockTrophies: () => runAuthorityCall((baseRev) => client.unlockTrophies(baseRev)),
        bumpTrophy: (field) => runAuthorityCall((baseRev) => client.bumpTrophy(field, baseRev)),
      });
      readyBridge.attachSocialTransport({
        isOnline: () => readyBridge.getPlayMode() === 'online' && client.state === 'open' && !!client.player,
        getMe: () =>
          client.player
            ? { uid: client.player.uid, name: client.player.name, username: client.username }
            : null,
        openLoginGate: () => showGate('login'),
        getSocialList: () => client.getSocialList(),
        getRecommendedFriends: () => client.getRecommendedFriends(),
        searchPlayer: (uid) => client.searchPlayer(uid),
        sendFriendRequest: (toUid) => client.sendFriendRequest(toUid),
        respondFriendRequest: (fromUid, accept) => client.respondFriendRequest(fromUid, accept),
        removeFriend: (friendUid) => client.removeFriend(friendUid),
        getPlayerShowcase: (uid) => client.getPlayerShowcase(uid),
        onWorldBroadcast: (fn) => client.on('world.broadcast', fn),
        onSocialEvent: (fn) => client.on('social.event', fn),
      });
      readyBridge.attachPvpTransport({
        isOnline: () => readyBridge.getPlayMode() === 'online' && client.state === 'open' && !!client.player,
        getMe: () =>
          client.player
            ? { uid: client.player.uid, name: client.player.name, username: client.username }
            : null,
        openLoginGate: () => showGate('login'),
        getPvpState: () => client.getPvpState(),
        savePvpDefense: (lineup, totalCost) => client.savePvpDefense(lineup, totalCost),
        matchPvpOpponents: (excludeUids) => client.matchPvpOpponents(excludeUids),
        getPvpOpponent: (uid) => client.getPvpOpponent(uid),
        reportPvpBattle: (payload) => client.reportPvpBattle(payload),
        getTowerLeaderboard: () => client.getTowerLeaderboard(),
      });
      readyBridge.attachGiftTransport({
        isOnline: () => readyBridge.getPlayMode() === 'online' && client.state === 'open' && !!client.player,
        openLoginGate: () => showGate('login'),
        sendGift: (key) =>
          enqueueRevOp(async () => {
            const res = await client.sendGift(key);
            expectedRev = Math.max(expectedRev, res.rev);
            return res;
          }),
        lookupGift: (code) => client.lookupGift(code),
        claimGift: (code) =>
          enqueueRevOp(async () => {
            const res = await client.claimGift(code);
            expectedRev = Math.max(expectedRev, res.rev);
            return res;
          }),
        listGifts: () => client.listGifts(),
        onGiftEvent: (fn) =>
          client.on('gift.event', (ev) => {
            fn(ev);
            if (ev.kind === 'returned') {
              if (typeof ev.rev === 'number' && ev.rev > expectedRev) {
                expectedRev = ev.rev;
              }
              if (resyncInFlight) {
                resyncQueued = true;
              }
            }
          }),
      });
    }
    return readyBridge;
  }

  if (bridge) bindBridge(bridge);

  // 页面卸载/关闭/切后台时清理待发定时器（权威操作已即时上行服务端，不再上传全量覆盖）
  const flushBeforeOffline = (): void => {
    clearSyncTimer();
  };
  window.addEventListener('pagehide', flushBeforeOffline);
  window.addEventListener('beforeunload', flushBeforeOffline);
  document.addEventListener('visibilitychange', () => {
    if (
      document.hidden &&
      bridge &&
      bridge.getPlayMode() === 'online' &&
      (hasUnsyncedChanges || inFlightMutations > 0 || resyncInFlight)
    ) {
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

  /* ---------------- 轻量语言弹窗（主游戏未加载完时兜底使用） ---------------- */
  const shellDialog = document.getElementById('dialog') as HTMLDialogElement | null;
  const shellDialogTitle = document.getElementById('dialogTitle');
  const shellDialogBody = document.getElementById('dialogBody');

  function openShellLanguageDialog(): void {
    if (bridge) {
      bridge.openLanguageDialog();
      return;
    }
    if (!shellDialog || !shellDialogTitle || !shellDialogBody) return;
    const meta = SHELL_I18N[currentLang] ?? SHELL_I18N.en;
    shellDialogTitle.textContent = meta.langLabel;
    shellDialogBody.innerHTML = `<div class="lang-list">${LANGS.map(
      ([code, name]) =>
        `<button type="button" class="lang-item${code === currentLang ? ' on' : ''}" data-lang="${code}" lang="${code}">${name}</button>`,
    ).join('')}</div>`;
    if (!shellDialog.open) shellDialog.showModal();
  }

  shellDialog?.addEventListener('click', (event) => {
    if (bridge) return;
    if (event.target === shellDialog) {
      shellDialog.close();
      return;
    }
    const b = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-lang]');
    if (!b || !b.dataset.lang) return;
    const nextLang = b.dataset.lang as LangCode;
    currentLang = nextLang;
    document.documentElement.lang = nextLang;
    local.set(LANG_KEY, nextLang);
    shellDialog.close();
    paintHeaderAndLang();
    render();
  });

  /* ---------------- 渲染 ---------------- */
  function paintHeaderAndLang(): void {
    const numEl = gate.querySelector<HTMLElement>('.number')!;
    const restEl = gate.querySelector<HTMLElement>('.rest')!;
    const tagEl = gate.querySelector<HTMLElement>('#authTagline')!;
    const meta = SHELL_I18N[currentLang] ?? SHELL_I18N.en;
    numEl.textContent = meta.num;
    restEl.textContent = meta.rest;
    tagEl.textContent = meta.tagline;
    authLangBtn.innerHTML =
      LANG_ICON + `<span>${esc(LANGS.find(([c]) => c === currentLang)?.[1] ?? '')}</span>`;
    authLangBtn.setAttribute('aria-label', meta.langLabel);
  }

  function paintChip(): void {
    const isOnline = bridge?.getPlayMode() === 'online' && !!client.player;
    const reconnecting =
      bridge?.getPlayMode() === 'online' && (!!reconnectTimer || client.state !== 'open');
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

  function updateProgressDom(ev: BootProgressEvent): void {
    const pct = Math.max(0, Math.min(100, Math.round(ev.percent)));
    const fill = card.querySelector<HTMLElement>('.auth-progress-fill');
    const pctEl = card.querySelector<HTMLElement>('.auth-loading-pct');
    const subEl = card.querySelector<HTMLElement>('.auth-loading-sub');
    const track = card.querySelector<HTMLElement>('.auth-progress-track');
    if (fill) fill.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (subEl) subEl.textContent = t(STAGE_LABEL_ZH[ev.stage]);
    if (track) track.setAttribute('aria-valuenow', String(pct));
  }

  function render(): void {
    card.dataset.mode = view;
    if (view === 'restoring') {
      card.innerHTML = `<div class="auth-status">
  <i class="auth-spinner" aria-hidden="true"></i>
  <p class="auth-status-title">${esc(t('正在恢复云端档案'))}<span class="auth-dots" aria-hidden="true"><i></i><i></i><i></i></span></p>
</div>`;
    } else if (view === 'loading') {
      const pct = Math.max(0, Math.min(100, Math.round(latestProgress.percent)));
      const titleText =
        pendingEntry?.mode === 'online'
          ? t('登录成功，正在进入档案馆')
          : t('正在进入单机档案馆');
      const stageText = t(STAGE_LABEL_ZH[latestProgress.stage]);
      card.innerHTML = `<div class="auth-loading">
  <div class="auth-loading-head">
    <p class="auth-loading-title">${esc(titleText)}</p>
    <span class="auth-loading-pct">${pct}%</span>
  </div>
  <div class="auth-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
    <div class="auth-progress-fill" style="width:${pct}%"></div>
  </div>
  <p class="auth-loading-sub">${esc(stageText)}</p>
  ${
    loadError
      ? `<p class="auth-loading-error" role="alert">${esc(loadError)}</p>
<button type="button" class="primary auth-loading-retry" data-act="retry-load">
  <span class="lead" aria-hidden="true">✦</span>
  <span>${esc(t('重新加载'))}</span>
  <span class="arrow" aria-hidden="true">${ARROW_ICON}</span>
</button>`
      : ''
  }
</div>`;
    } else if (view === 'account') {
      const isOnline = bridge?.getPlayMode() === 'online' && !!client.player;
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

  /* ---------------- 订阅后台加载进度 ---------------- */
  loader.onProgress((ev) => {
    latestProgress = ev;
    if (view === 'loading' && !loadError) {
      updateProgressDom(ev);
    }
  });

  /* ---------------- 应用入场模式（若游戏未加载完则展示进度条等待） ---------------- */
  function commitEntry(readyBridge: GameRuntimeBridge, entry: PendingEntry): void {
    bindBridge(readyBridge);
    if (entry.mode === 'offline') {
      expectedRev = 0;
      resyncInFlight = false;
      resyncQueued = false;
      readyBridge.switchToOfflineSave();
      readyBridge.onSaveReloaded();
      readyBridge.onAuthStateChanged();
      hideGate();
      return;
    }

    const { res, isReconnect } = entry;
    resyncInFlight = false;
    resyncQueued = false;
    if (isReconnect && readyBridge.getPlayMode() === 'online' && hasUnsyncedChanges) {
      // 断线短暂重连期间若玩家本地产生了新进度，立即通过全量同步重新对齐状态与 rev
      expectedRev = res.player.rev ?? 0;
      triggerFullResync();
    } else {
      // 登录时读档：用服务端从 MongoDB 读取的存档与版本号刷新本地运行时
      expectedRev = res.player.rev ?? 0;
      const isNewAccount = readyBridge.switchToOnlineSave(res.player.saveData);
      hasUnsyncedChanges = isNewAccount;
      readyBridge.onSaveReloaded();
      if (isNewAccount) {
        // 新注册账号将初始化后的初始存档同步到服务端会话内存，对齐基线 rev
        triggerFullResync();
      }
    }
    readyBridge.onAuthStateChanged();
    hideGate();
    if (!isReconnect && res.announcement) {
      readyBridge.showAnnouncement?.(res.announcement);
    }
  }

  async function finalizeEntry(entry: PendingEntry): Promise<void> {
    pendingEntry = entry;
    loadError = '';

    const readyNow = loader.getBridge();
    if (readyNow) {
      commitEntry(readyNow, entry);
      return;
    }

    // 登录/单机选择完成但主包尚未加载完：切换到进度条视图平滑等待
    latestProgress = loader.getProgress();
    showGate('loading');
    try {
      const readyBridge = await loader.ensureReady();
      // 若等待期间用户未切走，则完成同步并进入游戏
      if (pendingEntry !== entry) return;
      latestProgress = { percent: 98, stage: 'sync' };
      updateProgressDom(latestProgress);
      commitEntry(readyBridge, entry);
    } catch {
      if (pendingEntry !== entry) return;
      loadError = t('游戏资源加载失败，请检查网络后重试');
      render();
    }
  }

  /* ---------------- 模式切换与网络流程 ---------------- */

  /** 进入单机模式：完全沿用本地 localStorage 存档逻辑 */
  function enterSinglePlayerMode(): void {
    authAttemptSeq++;
    playSfx('nav');
    stopReconnect();
    clearSyncTimer();
    hasUnsyncedChanges = false;
    resyncInFlight = false;
    resyncQueued = false;
    expectedRev = 0;
    local.set(LAST_MODE_KEY, 'offline');
    if (client.state === 'open' && !client.player) {
      client.close();
    }
    void finalizeEntry({ mode: 'offline' });
  }

  /** 登录/注册/恢复凭证成功：载入云端存档并进入在线模式 */
  function applyOnlineAuth(res: AuthSuccessPayload, isReconnect = false): void {
    local.set(TOKEN_KEY, res.resumeToken);
    local.set(USER_KEY, res.username);
    local.set(LAST_MODE_KEY, 'online');
    reconnectDelay = 1200;
    stopReconnect();
    void finalizeEntry({ mode: 'online', res, isReconnect });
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

    const seq = ++authAttemptSeq;
    setBusy(true);
    try {
      await ensureConnected();
      const res = reg
        ? await client.register(username, password, playerName)
        : await client.login(username, password);
      if (seq !== authAttemptSeq) return;
      playSfx('nav');
      setBusy(false);
      applyOnlineAuth(res, false);
    } catch (err) {
      if (seq !== authAttemptSeq) return;
      setBusy(false);
      flashError(messageFor(err));
    }
  }

  /** 主动退出登录：通知服务端持久化存档并退出，然后返回登录界面 */
  async function logoutOnline(): Promise<void> {
    if (busy) return;
    setBusy(true);
    stopReconnect();
    clearSyncTimer();
    try {
      if (client.state === 'open' && client.player) {
        await client.logout();
      }
    } catch {
      /* 若网络已断开，服务端也已在断线回调中保存最近一次同步的存档 */
    }
    hasUnsyncedChanges = false;
    local.set(TOKEN_KEY, null);
    local.set(LAST_MODE_KEY, null);
    if (bridge) {
      bridge.switchToOfflineSave();
      bridge.onSaveReloaded();
      bridge.onAuthStateChanged();
    }
    setBusy(false);
    showGate('login');
  }

  function scheduleReconnect(): void {
    if (reconnectTimer !== null || bridge?.getPlayMode() !== 'online') return;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (bridge?.getPlayMode() !== 'online') return;
      const token = local.get(TOKEN_KEY);
      if (!token) {
        bridge.switchToOfflineSave();
        bridge.onSaveReloaded();
        bridge.onAuthStateChanged();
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
          bridge?.switchToOfflineSave();
          bridge?.onSaveReloaded();
          bridge?.onAuthStateChanged();
          showGate('login', t('登录已过期，请重新登录'));
          return;
        }
        if (err instanceof GameClientError && err.code === 'SERVER_FULL') {
          bridge?.switchToOfflineSave();
          bridge?.onSaveReloaded();
          bridge?.onAuthStateChanged();
          showGate('login', messageFor(err));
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
    if (bridge) {
      bridge.switchToOfflineSave();
      bridge.onSaveReloaded();
      bridge.onAuthStateChanged();
    }
    showGate('login', t('你的账号已在其他地方登录'));
  });

  client.onClose((code) => {
    paintChip();
    if (code === 4001) return; // 已被顶下线
    if (bridge?.getPlayMode() === 'online' && local.get(TOKEN_KEY)) {
      scheduleReconnect();
    }
  });

  async function bootInitial(): Promise<void> {
    paintHeaderAndLang();
    const savedToken = local.get(TOKEN_KEY);
    const lastMode = local.get(LAST_MODE_KEY);
    // 若上次处于在线登录态且存有免密凭证（如在线游玩时刷新页面），自动恢复登录并与后台预加载并行执行
    if (savedToken && lastMode === 'online') {
      const seq = ++authAttemptSeq;
      showGate('restoring');
      try {
        await ensureConnected();
        const res = await client.resume(savedToken);
        if (seq !== authAttemptSeq) return;
        applyOnlineAuth(res, false);
        return;
      } catch (err) {
        if (seq !== authAttemptSeq) return;
        if (err instanceof GameClientError && err.code === 'INVALID_CREDENTIALS') {
          local.set(TOKEN_KEY, null);
          setView('login', t('登录已过期，请重新登录'));
          return;
        }
        if (err instanceof GameClientError && err.code === 'SERVER_FULL') {
          setView('login', messageFor(err));
          return;
        }
        setView('login');
        return;
      }
    }
    // 默认立即展示登录/注册界面 + 下方单机模式按钮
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
    if (target.dataset.act === 'retry-load') {
      if (pendingEntry) void finalizeEntry(pendingEntry);
      return;
    }
    if (busy) return;
    const tab = target.dataset.tab as 'login' | 'register' | undefined;
    if (tab && tab !== view) {
      playSfx('tick');
      setView(tab);
      const first = card.querySelector<HTMLInputElement>('#authUser');
      requestAnimationFrame(() => first?.focus({ preventScroll: true }));
      return;
    }
    switch (target.dataset.act) {
      case 'close':
        playSfx('nav');
        hideGate();
        break;
      case 'goto-login':
        playSfx('nav');
        setView('login');
        break;
      case 'logout':
        playSfx('nav');
        void logoutOnline();
        break;
    }
  });

  authLangBtn.addEventListener('click', () => {
    playSfx('nav');
    openShellLanguageDialog();
  });

  gate.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && view === 'account') {
      hideGate();
    }
  });

  chip.addEventListener('click', () => {
    playSfx('nav');
    showGate('account');
  });

  document.addEventListener('langchange', () => {
    const docLang = document.documentElement.lang;
    const nextLang = isSupportedLang(docLang) ? docLang : detectInitialLang();
    if (nextLang === currentLang) return;
    currentLang = nextLang;
    paintHeaderAndLang();
    if (!gate.hidden) render();
    else paintChip();
  });

  void bootInitial();
}
