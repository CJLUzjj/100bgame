import { resolve } from 'node:path';

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** 服务器运行配置（均可通过环境变量覆盖） */
export const config = {
  /** HTTP / WebSocket 监听地址 */
  host: process.env.HOST ?? '0.0.0.0',
  /** 监听端口 */
  port: intFromEnv('PORT', 8787),
  /** WebSocket 升级路径 */
  wsPath: process.env.WS_PATH ?? '/ws',
  /** MongoDB 连接字符串 */
  mongoUri: process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017',
  /** MongoDB 数据库名称 */
  mongoDbName: process.env.MONGO_DB_NAME ?? 'card_game',
  /** 玩家自增 UID 起始值（首次初始化计数器时生效） */
  uidStart: intFromEnv('UID_START', 10001),
  /** 数据持久化目录（保留用于兼容本地数据目录配置） */
  dataDir: resolve(process.env.DATA_DIR ?? resolve(import.meta.dirname, 'data')),
  /** 单条消息最大字节数（默认 2MB，支持携带完整卡牌存档同步） */
  maxPayloadBytes: intFromEnv('WS_MAX_PAYLOAD', 2 * 1024 * 1024),
  /** 协议层心跳间隔（毫秒），超过一个周期无 pong 即断开 */
  heartbeatIntervalMs: intFromEnv('WS_HEARTBEAT_MS', 30_000),
  /** 未登录会话最长存活时间（毫秒），超时自动断开 */
  unauthenticatedTimeoutMs: intFromEnv('AUTH_TIMEOUT_MS', 5 * 60_000),
  /** 单个会话在窗口期内允许的最大登录/注册失败次数 */
  authMaxFailures: intFromEnv('AUTH_MAX_FAILURES', 5),
  /** 登录失败计数窗口（毫秒） */
  authFailureWindowMs: intFromEnv('AUTH_FAILURE_WINDOW_MS', 60_000),
} as const;

export type ServerConfig = typeof config;
