import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface MongoConfigFile {
  /** 可选完整连接串；若设置非空字符串，则优先于 host/port 拼接 */
  uri?: string;
  host?: string;
  port?: number;
  dbName?: string;
  username?: string;
  password?: string;
  authSource?: string;
}

interface ServerConfigFile {
  host?: string;
  port?: number;
  wsPath?: string;
  mongo?: MongoConfigFile;
  uidStart?: number;
  maxOnlinePlayers?: number;
  dataDir?: string;
  maxPayloadBytes?: number;
  heartbeatIntervalMs?: number;
  autoSaveIntervalMs?: number;
  shutdownTimeoutMs?: number;
  unauthenticatedTimeoutMs?: number;
  authMaxFailures?: number;
  authFailureWindowMs?: number;
  giftExpireMs?: number;
  giftSweepIntervalMs?: number;
  logLevel?: LogLevel;
}

function resolveConfigPath(): string | null {
  if (process.env.SERVER_CONFIG) {
    return resolve(process.env.SERVER_CONFIG);
  }
  const candidates = [
    resolve(import.meta.dirname, 'config.json'),
    resolve(import.meta.dirname, '../server/config.json'),
    resolve(process.cwd(), 'server/config.json'),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

function loadConfigFile(): { path: string | null; data: ServerConfigFile } {
  const path = resolveConfigPath();
  if (!path) return { path: null, data: {} };
  const raw = readFileSync(path, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`invalid server config JSON: ${path}`);
  }
  return { path, data: parsed as ServerConfigFile };
}

function positiveInt(envName: string, fileValue: unknown, fallback: number): number {
  const raw = process.env[envName];
  if (raw) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (typeof fileValue === 'number' && Number.isInteger(fileValue) && fileValue > 0) {
    return fileValue;
  }
  return fallback;
}

function nonEmptyString(envName: string, fileValue: unknown, fallback: string): string {
  const envVal = process.env[envName]?.trim();
  if (envVal) return envVal;
  if (typeof fileValue === 'string' && fileValue.trim()) return fileValue.trim();
  return fallback;
}

function buildMongoUri(mongoFile: MongoConfigFile | undefined): {
  host: string;
  port: number;
  uri: string;
} {
  const host = nonEmptyString('MONGO_HOST', mongoFile?.host, '127.0.0.1');
  const port = positiveInt('MONGO_PORT', mongoFile?.port, 27017);

  const envUri = process.env.MONGO_URI?.trim();
  if (envUri) return { host, port, uri: envUri };

  const fileUri = typeof mongoFile?.uri === 'string' ? mongoFile.uri.trim() : '';
  if (fileUri) return { host, port, uri: fileUri };

  const username = typeof mongoFile?.username === 'string' ? mongoFile.username.trim() : '';
  const password = typeof mongoFile?.password === 'string' ? mongoFile.password : '';
  const authSource = typeof mongoFile?.authSource === 'string' ? mongoFile.authSource.trim() : '';

  if (username) {
    const creds = `${encodeURIComponent(username)}:${encodeURIComponent(password)}`;
    const query = authSource ? `/?authSource=${encodeURIComponent(authSource)}` : '';
    return { host, port, uri: `mongodb://${creds}@${host}:${port}${query}` };
  }
  return { host, port, uri: `mongodb://${host}:${port}` };
}

/** 对日志中的 MongoDB URI 脱敏，避免打印明文密码 */
export function redactMongoUri(uri: string): string {
  return uri.replace(/(mongodb(?:\+srv)?:\/\/[^:/?#]+):([^@/?#]+)@/, '$1:***@');
}

const VALID_LOG_LEVELS = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);
function readLogLevel(fileValue: unknown): LogLevel {
  const envLevel = process.env.LOG_LEVEL?.trim() as LogLevel | undefined;
  if (envLevel && VALID_LOG_LEVELS.has(envLevel)) return envLevel;
  if (typeof fileValue === 'string' && VALID_LOG_LEVELS.has(fileValue as LogLevel)) {
    return fileValue as LogLevel;
  }
  return 'info';
}

/**
 * 读取并构建服务器运行配置
 * 优先级：环境变量 > 配置文件（默认 server/config.json，可通过 SERVER_CONFIG 指定路径）> 内置默认值
 */
export function reloadServerConfig() {
  const { path: configPath, data: file } = loadConfigFile();
  const mongo = buildMongoUri(file.mongo);

  return {
    /** 实际加载的配置文件路径（未找到时为 null） */
    configPath,
    /** HTTP / WebSocket 监听地址 */
    host: nonEmptyString('HOST', file.host, '0.0.0.0'),
    /** 监听端口 */
    port: positiveInt('PORT', file.port, 8787),
    /** WebSocket 升级路径 */
    wsPath: nonEmptyString('WS_PATH', file.wsPath, '/ws'),
    /** MongoDB 主机 IP / 域名 */
    mongoHost: mongo.host,
    /** MongoDB 端口 */
    mongoPort: mongo.port,
    /** MongoDB 连接字符串（由 mongo.host/port 等拼接，或直接取 MONGO_URI / mongo.uri） */
    mongoUri: mongo.uri,
    /** MongoDB 数据库名称 */
    mongoDbName: nonEmptyString('MONGO_DB_NAME', file.mongo?.dbName, 'card_game'),
    /** 玩家自增 UID 起始值（首次初始化计数器时生效） */
    uidStart: positiveInt('UID_START', file.uidStart, 10001),
    /** 服务器允许同时在线的最大登录玩家数（超过后拒绝新登录/注册） */
    maxOnlinePlayers: positiveInt('MAX_ONLINE_PLAYERS', file.maxOnlinePlayers, 500),
    /** 数据持久化目录（保留用于兼容本地数据目录配置） */
    dataDir: resolve(nonEmptyString('DATA_DIR', file.dataDir, resolve(import.meta.dirname, 'data'))),
    /** 单条消息最大字节数（默认 2MB，支持携带完整卡牌存档同步） */
    maxPayloadBytes: positiveInt('WS_MAX_PAYLOAD', file.maxPayloadBytes, 2 * 1024 * 1024),
    /** 协议层心跳间隔（毫秒），超过一个周期无 pong 即断开 */
    heartbeatIntervalMs: positiveInt('WS_HEARTBEAT_MS', file.heartbeatIntervalMs, 30_000),
    /** 在线玩家定时脏数据落盘间隔（毫秒），用于抵御 SIGKILL / 进程崩溃导致的进度丢失 */
    autoSaveIntervalMs: positiveInt('AUTO_SAVE_INTERVAL_MS', file.autoSaveIntervalMs, 15_000),
    /** 关服/信号退出时等待全部存档落盘的最长超时时间（毫秒） */
    shutdownTimeoutMs: positiveInt('SHUTDOWN_TIMEOUT_MS', file.shutdownTimeoutMs, 10_000),
    /** 未登录会话最长存活时间（毫秒），超时自动断开 */
    unauthenticatedTimeoutMs: positiveInt('AUTH_TIMEOUT_MS', file.unauthenticatedTimeoutMs, 5 * 60_000),
    /** 单个会话在窗口期内允许的最大登录/注册失败次数 */
    authMaxFailures: positiveInt('AUTH_MAX_FAILURES', file.authMaxFailures, 5),
    /** 登录失败计数窗口（毫秒） */
    authFailureWindowMs: positiveInt('AUTH_FAILURE_WINDOW_MS', file.authFailureWindowMs, 60_000),
    /** 礼物赠送暂存有效期（毫秒，默认 1 小时，超时自动退回原持有者） */
    giftExpireMs: positiveInt('GIFT_EXPIRE_MS', file.giftExpireMs, 60 * 60_000),
    /** 过期未领礼物自动退回扫描间隔（毫秒） */
    giftSweepIntervalMs: positiveInt('GIFT_SWEEP_INTERVAL_MS', file.giftSweepIntervalMs, 30_000),
    /** 日志输出级别 */
    logLevel: readLogLevel(file.logLevel),
  } as const;
}

export const config = reloadServerConfig();

export type ServerConfig = ReturnType<typeof reloadServerConfig>;
