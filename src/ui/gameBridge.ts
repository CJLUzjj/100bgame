import type { IncrementalMutation } from '../../server/protocol.ts';
import type { LangCode } from '../types';

export type BootStageKey = 'bundle' | 'lang' | 'world' | 'render' | 'sync' | 'ready';

export interface BootProgressEvent {
  /** 0 - 100 */
  percent: number;
  stage: BootStageKey;
}

export interface GameRuntimeBridge {
  getPlayMode: () => 'offline' | 'online';
  serializeSave: () => Record<string, unknown>;
  setOnlineSyncHandler: (handler: ((snapshot: Record<string, unknown>) => void) | null) => void;
  setOnlineMutationHandler: (handler: ((mutation: IncrementalMutation) => void) | null) => void;
  switchToOfflineSave: () => void;
  switchToOnlineSave: (remoteSave: Record<string, unknown> | null | undefined) => boolean;
  onSaveReloaded: () => void;
  openLanguageDialog: () => void;
  setLang: (code: LangCode) => Promise<void>;
  playSfx: (name: 'nav' | 'tick') => void;
}

export interface GameLoaderController {
  /** 获取当前进度快照 */
  getProgress: () => BootProgressEvent;
  /** 订阅加载进度变更，返回取消订阅函数 */
  onProgress: (listener: (ev: BootProgressEvent) => void) => () => void;
  /** 同步获取已就绪的 bridge（尚未加载完则返回 null） */
  getBridge: () => GameRuntimeBridge | null;
  /** 确保游戏主模块已下载并完成初始化（支持失败后重试） */
  ensureReady: () => Promise<GameRuntimeBridge>;
}
