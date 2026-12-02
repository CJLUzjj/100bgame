import type { Handler } from '../router.js';

export function isValidSaveObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  // 防止顶层注入以 $ 开头的非法操作符键
  for (const key of Object.keys(value)) {
    if (key.startsWith('$')) return false;
  }
  return true;
}

/**
 * 在线期间同步玩家最新存档到服务器会话内存（Player 对象）。
 * 实际数据库写入在玩家下线（断线 / 登出 / 被顶下线 / 关服）时执行。
 */
export const handlePlayerSync: Handler<'player.sync'> = (_ctx, session, payload, reqId) => {
  const player = session.player;
  if (!player) {
    session.sendError('UNAUTHORIZED', 'login required', reqId);
    return;
  }
  if (!isValidSaveObject(payload.saveData)) {
    session.sendError('INVALID_INPUT', 'invalid saveData object', reqId);
    return;
  }
  player.updateSave(payload.saveData);
  session.send('player.synced', { updatedAt: player.updatedAt }, reqId);
};
