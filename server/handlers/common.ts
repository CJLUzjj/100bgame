import type { IncrementalRpcType } from '../protocol.js';
import type { Session } from '../session.js';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isSafeKey(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= 64 &&
    !key.startsWith('$') &&
    !key.includes('.') &&
    key !== '__proto__' &&
    key !== 'constructor' &&
    key !== 'prototype'
  );
}

export function isString(v: unknown, maxLen = 64): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

export function ensureArray<T>(save: Record<string, unknown>, field: string): T[] {
  const cur = save[field];
  if (Array.isArray(cur)) return cur as T[];
  const arr: T[] = [];
  save[field] = arr;
  return arr;
}

export function requirePlayer(session: Session, reqId: string | undefined) {
  const player = session.player;
  if (!player) {
    session.sendError('UNAUTHORIZED', 'login required', reqId);
    return null;
  }
  return player;
}

export function ackPref(
  session: Session,
  player: { updatedAt: number; rev: number },
  action: IncrementalRpcType,
  reqId: string | undefined,
): void {
  session.send('player.synced', { updatedAt: player.updatedAt, rev: player.rev, action }, reqId);
}
