import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AccountRecord, ResumeTokenRecord } from './accountStore.js';
import { AccountStore } from './accountStore.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';

export const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 64;
export const PLAYER_NAME_MAX = 16;
/** 免密登录凭证有效期 */
export const RESUME_TOKEN_TTL_MS = 30 * 24 * 3600_000;
/** 每个账号最多保留的凭证数量（多设备） */
export const RESUME_TOKEN_MAX = 5;

export type AuthResult =
  | { ok: true; account: AccountRecord }
  | { ok: false; code: 'INVALID_INPUT' | 'USERNAME_TAKEN' | 'INVALID_CREDENTIALS'; message: string };

function invalid(message: string): AuthResult {
  return { ok: false, code: 'INVALID_INPUT', message };
}

function validateCredentials(username: unknown, password: unknown): string | null {
  if (typeof username !== 'string' || !USERNAME_RE.test(username.trim())) {
    return 'username must be 3-20 characters of letters, digits or underscore';
  }
  if (typeof password !== 'string' || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return `password length must be ${PASSWORD_MIN}-${PASSWORD_MAX}`;
  }
  return null;
}

/** 规范化玩家名字：去除首尾空白与控制字符，限制长度；为空则返回 null */
export function normalizePlayerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return null;
  return [...cleaned].slice(0, PLAYER_NAME_MAX).join('');
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** 凭证格式：`<uid>.<base64url 随机串>`，服务端通过 uid 定位账号并只保存随机串哈希 */
function splitToken(token: unknown): { uid: number; hash: string } | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  const uid = Number.parseInt(token.slice(0, dot), 10);
  if (!Number.isSafeInteger(uid) || uid <= 0 || String(uid) !== token.slice(0, dot)) return null;
  return { uid, hash: sha256(token.slice(dot + 1)) };
}

function liveTokens(account: AccountRecord, now = Date.now()): ResumeTokenRecord[] {
  return (account.resumeTokens ?? []).filter((t) => t.expiresAt > now);
}

function hashEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** 账号业务服务：注册、登录校验、免密凭证签发/恢复/吊销 */
export class AccountService {
  constructor(private readonly store: AccountStore) {}

  async register(username: unknown, password: unknown, playerName: unknown): Promise<AuthResult> {
    const err = validateCredentials(username, password);
    if (err) return invalid(err);
    const user = (username as string).trim();
    if (playerName !== undefined && playerName !== null && playerName !== '' && normalizePlayerName(playerName) === null) {
      return invalid('invalid player name');
    }
    const name = normalizePlayerName(playerName) ?? user;

    if (await this.store.findByUsername(user)) {
      return { ok: false, code: 'USERNAME_TAKEN', message: 'username already exists' };
    }
    const passwordHash = await hashPassword(password as string);
    // 哈希期间可能有并发注册同名账号，create 内部通过唯一索引再次保证原子性
    const account = await this.store.create({ username: user, passwordHash, playerName: name });
    if (!account) return { ok: false, code: 'USERNAME_TAKEN', message: 'username already exists' };
    return { ok: true, account };
  }

  async login(username: unknown, password: unknown): Promise<AuthResult> {
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > PASSWORD_MAX) {
      return invalid('username and password are required');
    }
    const account = await this.store.findByUsername(username);
    if (!account) {
      await burnPasswordCheck(password);
      return { ok: false, code: 'INVALID_CREDENTIALS', message: 'invalid username or password' };
    }
    if (!(await verifyPassword(password, account.passwordHash))) {
      return { ok: false, code: 'INVALID_CREDENTIALS', message: 'invalid username or password' };
    }
    const updated = await this.store.update(account.uid, { lastLoginAt: Date.now() });
    return { ok: true, account: updated ?? account };
  }

  /** 校验免密凭证；成功时吊销该凭证（调用方随后签发新凭证完成轮换） */
  async resume(token: unknown): Promise<AuthResult> {
    const parts = splitToken(token);
    const account = parts ? await this.store.findByUid(parts.uid) : null;
    const fail: AuthResult = { ok: false, code: 'INVALID_CREDENTIALS', message: 'login expired, please sign in again' };
    if (!parts || !account) return fail;
    const tokens = liveTokens(account);
    if (!tokens.some((t) => hashEquals(t.hash, parts.hash))) return fail;
    const updated = await this.store.update(account.uid, {
      lastLoginAt: Date.now(),
      resumeTokens: tokens.filter((t) => t.hash !== parts.hash),
    });
    return { ok: true, account: updated ?? account };
  }

  /** 为指定 uid 签发新的免密凭证，返回明文凭证（仅此一次） */
  async issueToken(uid: number): Promise<string> {
    const account = await this.store.findByUid(uid);
    if (!account) throw new Error(`account not found for uid: ${uid}`);
    const secret = randomBytes(32).toString('base64url');
    const tokens = liveTokens(account);
    tokens.push({ hash: sha256(secret), expiresAt: Date.now() + RESUME_TOKEN_TTL_MS });
    await this.store.update(uid, { resumeTokens: tokens.slice(-RESUME_TOKEN_MAX) });
    return `${uid}.${secret}`;
  }

  /** 吊销指定凭证（登出时调用） */
  async revokeToken(token: string): Promise<void> {
    const parts = splitToken(token);
    const account = parts ? await this.store.findByUid(parts.uid) : null;
    if (!parts || !account) return;
    await this.store.update(account.uid, {
      resumeTokens: liveTokens(account).filter((t) => t.hash !== parts.hash),
    });
  }
}
