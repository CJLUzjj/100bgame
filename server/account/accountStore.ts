import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '../logger.js';

const log = createLogger('accounts');

/** 持久化的账号记录（阶段一：仅账号信息 + 玩家名字） */
export interface AccountRecord {
  /** 账号唯一 ID（UUID），后续作为 Player 存档的主键 */
  id: string;
  /** 登录用户名（保留原始大小写用于展示） */
  username: string;
  /** 密码哈希（scrypt，详见 password.ts） */
  passwordHash: string;
  /** 玩家显示名字 */
  playerName: string;
  createdAt: number;
  lastLoginAt: number;
  /** 免密登录凭证（仅存 SHA-256 哈希），最多保留若干条，过期自动清理 */
  resumeTokens?: ResumeTokenRecord[];
}

export interface ResumeTokenRecord {
  hash: string;
  expiresAt: number;
}

interface AccountFile {
  version: 1;
  accounts: AccountRecord[];
}

/**
 * 基于 JSON 文件的账号仓库。
 * - 启动时整体加载到内存，按小写用户名建立索引；
 * - 写入串行化，采用「写临时文件 → rename」保证原子性，避免进程崩溃导致文件损坏。
 * 后续可替换为数据库实现，只需保持同样的方法签名。
 */
export class AccountStore {
  private readonly file: string;
  private readonly tmpFile: string;
  private readonly byId = new Map<string, AccountRecord>();
  private readonly byUsername = new Map<string, AccountRecord>();
  private writeChain: Promise<void> = Promise.resolve();
  private dirty = false;

  constructor(private readonly dataDir: string) {
    this.file = join(dataDir, 'accounts.json');
    this.tmpFile = join(dataDir, 'accounts.json.tmp');
  }

  static usernameKey(username: string): string {
    return username.trim().toLowerCase();
  }

  async load(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        log.info(`no account file yet, will create ${this.file}`);
        return;
      }
      throw err;
    }
    const data = JSON.parse(text) as AccountFile;
    if (data.version !== 1 || !Array.isArray(data.accounts)) {
      throw new Error(`unsupported account file format: ${this.file}`);
    }
    for (const acc of data.accounts) this.index(acc);
    log.info(`loaded ${this.byId.size} accounts`);
  }

  get size(): number {
    return this.byId.size;
  }

  findByUsername(username: string): AccountRecord | undefined {
    return this.byUsername.get(AccountStore.usernameKey(username));
  }

  findById(id: string): AccountRecord | undefined {
    return this.byId.get(id);
  }

  /** 创建账号；用户名已存在时返回 null（调用方需保证校验与哈希已完成） */
  async create(input: { username: string; passwordHash: string; playerName: string }): Promise<AccountRecord | null> {
    if (this.findByUsername(input.username)) return null;
    const now = Date.now();
    const record: AccountRecord = {
      id: randomUUID(),
      username: input.username.trim(),
      passwordHash: input.passwordHash,
      playerName: input.playerName,
      createdAt: now,
      lastLoginAt: now,
    };
    this.index(record);
    await this.persist();
    return record;
  }

  async update(id: string, patch: Partial<Omit<AccountRecord, 'id' | 'username'>>): Promise<AccountRecord | undefined> {
    const record = this.byId.get(id);
    if (!record) return undefined;
    Object.assign(record, patch);
    await this.persist();
    return record;
  }

  /** 等待所有挂起写入完成（用于优雅关闭） */
  async flush(): Promise<void> {
    await this.writeChain;
  }

  private index(record: AccountRecord): void {
    this.byId.set(record.id, record);
    this.byUsername.set(AccountStore.usernameKey(record.username), record);
  }

  private persist(): Promise<void> {
    // 合并短时间内的多次写入：若已有排队写入则复用
    if (this.dirty) return this.writeChain;
    this.dirty = true;
    this.writeChain = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        this.dirty = false;
        const data: AccountFile = { version: 1, accounts: [...this.byId.values()] };
        await writeFile(this.tmpFile, JSON.stringify(data, null, 2), 'utf8');
        await rename(this.tmpFile, this.file);
      })
      .catch((err: unknown) => {
        log.error('failed to persist accounts', err);
        throw err;
      });
    return this.writeChain;
  }
}
