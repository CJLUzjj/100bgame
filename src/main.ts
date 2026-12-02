import './styles/fonts.css';
import './styles/auth.css';
import { bootAuth } from './ui/auth';
import type {
  BootProgressEvent,
  GameLoaderController,
  GameRuntimeBridge,
} from './ui/gameBridge';

document.body.classList.add('auth-booting');

function createGameLoader(): GameLoaderController {
  let progress: BootProgressEvent = { percent: 4, stage: 'bundle' };
  let readyBridge: GameRuntimeBridge | null = null;
  let inFlight: Promise<GameRuntimeBridge> | null = null;
  const listeners = new Set<(ev: BootProgressEvent) => void>();

  const emit = (next: BootProgressEvent): void => {
    // 保证进度单调递增，避免视觉回退
    const percent = Math.max(progress.percent, Math.min(100, next.percent));
    progress = { percent, stage: next.stage };
    for (const fn of listeners) fn(progress);
  };

  const ensureReady = (): Promise<GameRuntimeBridge> => {
    if (readyBridge) return Promise.resolve(readyBridge);
    if (inFlight) return inFlight;

    progress = { percent: 6, stage: 'bundle' };
    emit(progress);

    // 模块网络下载阶段平滑推进进度（上限 44%，下载完成后立即进入下一里程碑）
    let creepTimer: ReturnType<typeof setInterval> | null = setInterval(() => {
      if (progress.stage !== 'bundle' || progress.percent >= 44) return;
      const step = Math.max(1, (44 - progress.percent) * 0.18);
      emit({ percent: Math.min(44, progress.percent + step), stage: 'bundle' });
    }, 180);

    const stopCreep = (): void => {
      if (creepTimer !== null) {
        clearInterval(creepTimer);
        creepTimer = null;
      }
    };

    inFlight = import('./ui/app')
      .then(async ({ bootApp }) => {
        stopCreep();
        emit({ percent: 46, stage: 'lang' });
        const bridge = await bootApp((ev) => emit(ev));
        readyBridge = bridge;
        emit({ percent: 100, stage: 'ready' });
        return bridge;
      })
      .catch((err) => {
        stopCreep();
        inFlight = null;
        throw err;
      });

    return inFlight;
  };

  return {
    getProgress: () => progress,
    onProgress: (listener) => {
      listeners.add(listener);
      listener(progress);
      return () => listeners.delete(listener);
    },
    getBridge: () => readyBridge,
    ensureReady,
  };
}

const gameLoader = createGameLoader();

// 1. 首帧立即挂载登录/注册/单机入口界面
bootAuth(gameLoader);

// 2. 等待登录界面完成首帧绘制后，后台静默预加载游戏主包与按需语言包
requestAnimationFrame(() => {
  void gameLoader.ensureReady().catch(() => {
    /* 预加载失败时不打扰登录输入；用户点登录/单机时会显示进度条与重试按钮 */
  });
});
