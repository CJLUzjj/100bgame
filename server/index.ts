import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { config, redactMongoUri, reloadServerConfig } from './config.js';
import { MongoDatabase } from './db/mongo.js';
import { createHotModule, type HotModuleDeps, type HotModuleInstance } from './hotEntry.js';
import { createLogger } from './logger.js';
import { PlayerStore } from './player/playerStore.js';
import { Router, type ServerContext } from './router.js';
import { CloseCode, SessionManager } from './session.js';

const log = createLogger('server');
const PROJECT_ROOT = existsSync(resolve(import.meta.dirname, '..', 'package.json'))
  ? resolve(import.meta.dirname, '..')
  : resolve(import.meta.dirname, '..', '..');
const HOT_BUNDLE_DIR = resolve(PROJECT_ROOT, 'dist-server', 'hot');
const DIST_DIR = resolve(PROJECT_ROOT, 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
};

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }

  const rawPathname = (req.url ?? '/').split('?')[0] || '/';
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (decodedPath.includes('\0')) {
    res.writeHead(400).end();
    return;
  }

  const relPath = decodedPath.replace(/^\/+/, '');
  let filePath = resolve(DIST_DIR, relPath || 'index.html');
  if (filePath !== DIST_DIR && !filePath.startsWith(`${DIST_DIR}${sep}`)) {
    res.writeHead(403).end();
    return;
  }

  try {
    let st = await stat(filePath);
    if (st.isDirectory()) {
      filePath = resolve(filePath, 'index.html');
      st = await stat(filePath);
    }
    if (!st.isFile()) {
      res.writeHead(404).end();
      return;
    }

    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const cacheControl = decodedPath.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : ext === '.html'
        ? 'no-cache'
        : 'public, max-age=3600';

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'content-type': contentType,
        'content-length': String(st.size),
        'cache-control': cacheControl,
      });
      res.end();
      return;
    }

    const data = await readFile(filePath);
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': String(data.byteLength),
      'cache-control': cacheControl,
    });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
}

function isLoopbackRequest(req: IncomingMessage): boolean {
  // 拒绝经过反向代理转发的请求，仅允许本机直连
  if (req.headers['x-forwarded-for']) return false;
  const addr = req.socket.remoteAddress ?? '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function readJsonBody(req: IncomingMessage, maxBytes = 16_384): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolveBody({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolveBody(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on('error', rejectBody);
  });
}

async function main(): Promise<void> {
  if (config.configPath) {
    log.info(`loaded config from ${config.configPath}`);
  }
  const mongo = new MongoDatabase(config.mongoUri, config.mongoDbName, config.uidStart);
  await mongo.connect();

  const sessions = new SessionManager();
  const playerStore = new PlayerStore(mongo);

  let hot: HotModuleInstance = createHotModule({
    mongo,
    sessions,
    players: playerStore,
    config,
  });
  let hotVersion = 'boot';
  let hotReloadedAt: number | null = null;
  let hotReloadInFlight = false;

  const ctx: ServerContext = {
    config,
    sessions,
    accounts: hot.accounts,
    players: playerStore,
    social: hot.social,
    pvp: hot.pvp,
    gifts: hot.gifts,
    mails: hot.mails,
  };

  const router = new Router(ctx, hot.routes);

  /**
   * 进程内热更新：
   * 动态加载新构建的单文件业务模块，原子替换路由表、处理器、无状态业务仓库、协议解析与运行期配置；
   * 保持 HTTP / WebSocket 监听、MongoDB 连接池、在线会话与玩家内存存档完全不断开、不丢失。
   */
  const reloadHotModule = async (
    bundlePathInput?: string,
    versionInput?: string,
  ): Promise<{ version: string; reloadedAt: number; maxOnlinePlayers: number; giftExpireMs: number }> => {
    if (hotReloadInFlight) {
      throw new Error('hot reload is already in progress');
    }
    hotReloadInFlight = true;
    try {
      let targetPath = bundlePathInput;
      let targetVersion = versionInput;
      if (!targetPath) {
        const latestFile = resolve(HOT_BUNDLE_DIR, 'latest.json');
        if (!existsSync(latestFile)) {
          throw new Error(`hot bundle metadata not found: ${latestFile}`);
        }
        const meta = JSON.parse(readFileSync(latestFile, 'utf8')) as {
          bundlePath?: string;
          version?: string;
        };
        targetPath = meta.bundlePath;
        targetVersion = targetVersion || meta.version;
      }
      if (!targetPath || typeof targetPath !== 'string') {
        throw new Error('missing hot bundle path');
      }
      const absBundle = resolve(targetPath);
      if (!absBundle.startsWith(`${HOT_BUNDLE_DIR}${sep}`) || !absBundle.endsWith('.mjs')) {
        throw new Error(`refusing to load hot bundle outside ${HOT_BUNDLE_DIR}: ${absBundle}`);
      }
      if (!existsSync(absBundle)) {
        throw new Error(`hot bundle file does not exist: ${absBundle}`);
      }

      const freshConfig = reloadServerConfig();
      const modUrl = `${pathToFileURL(absBundle).href}?t=${Date.now()}`;
      const imported = (await import(modUrl)) as {
        createHotModule?: (deps: HotModuleDeps) => HotModuleInstance;
      };
      if (typeof imported.createHotModule !== 'function') {
        throw new Error('hot bundle does not export createHotModule()');
      }

      const nextHot = imported.createHotModule({
        mongo,
        sessions,
        players: playerStore,
        config: freshConfig,
        recentBroadcasts: ctx.social.getRecentBroadcasts(),
      });

      // 全部构建无异常后，同步原子切换引用
      hot = nextHot;
      ctx.config = freshConfig;
      ctx.accounts = nextHot.accounts;
      ctx.social = nextHot.social;
      ctx.pvp = nextHot.pvp;
      ctx.gifts = nextHot.gifts;
      ctx.mails = nextHot.mails;
      router.replaceRoutes(nextHot.routes);

      hotVersion = targetVersion || `hot-${Date.now()}`;
      hotReloadedAt = Date.now();
      log.info(
        `hot-reload applied: version=${hotVersion}, bundle=${absBundle}, online=${ctx.sessions.authenticatedCount}/${ctx.config.maxOnlinePlayers}, giftExpireMs=${ctx.config.giftExpireMs}`,
      );
      return {
        version: hotVersion,
        reloadedAt: hotReloadedAt,
        maxOnlinePlayers: ctx.config.maxOnlinePlayers,
        giftExpireMs: ctx.config.giftExpireMs,
      };
    } finally {
      hotReloadInFlight = false;
    }
  };

  // HTTP 服务：提供健康检查、本机管理热更新端点、dist/ 静态资源托管，并承载 WebSocket 升级
  const http = createServer((req, res) => {
    if (req.url === '/health' && req.method === 'GET') {
      void hot.accountStore
        .count()
        .then((accounts) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              pid: process.pid,
              hotVersion,
              hotReloadedAt,
              sessions: ctx.sessions.size,
              players: ctx.players.onlineCount,
              maxOnlinePlayers: ctx.config.maxOnlinePlayers,
              accounts,
            }),
          );
        })
        .catch(() => {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
        });
      return;
    }

    if (req.url === '/__admin/hot-reload' && req.method === 'POST') {
      if (!isLoopbackRequest(req)) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'forbidden: loopback only' }));
        return;
      }
      const expectedToken = process.env.HOT_RELOAD_TOKEN?.trim();
      if (expectedToken && req.headers['x-hot-reload-token'] !== expectedToken) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'invalid hot-reload token' }));
        return;
      }
      void readJsonBody(req)
        .then(async (body) => {
          const bundlePath = typeof body.bundlePath === 'string' ? body.bundlePath : undefined;
          const version = typeof body.version === 'string' ? body.version : undefined;
          const result = await reloadHotModule(bundlePath, version);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              ...result,
              sessions: ctx.sessions.size,
              players: ctx.players.onlineCount,
            }),
          );
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          log.error(`hot-reload failed: ${message}`);
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: message }));
        });
      return;
    }

    void serveStatic(req, res);
  });

  const wss = new WebSocketServer({ server: http, path: config.wsPath, maxPayload: config.maxPayloadBytes });

  let shuttingDown = false;
  /** 跟踪每个在线会话当前在途的串行消息队列，关服前先等待已接收的同步帧处理完毕再统一落盘 */
  const sessionQueues = new Map<string, Promise<void>>();

  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    if (shuttingDown) {
      socket.close(CloseCode.SHUTDOWN, 'server shutting down');
      return;
    }
    const forwarded = req.headers['x-forwarded-for'];
    const remote = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') || req.socket.remoteAddress || '?';
    const session = ctx.sessions.create(socket, remote);

    // 未登录超时断开
    const authTimer = setTimeout(() => {
      if (!session.player) session.close(CloseCode.AUTH_TIMEOUT, 'auth timeout');
    }, ctx.config.unauthenticatedTimeoutMs);

    // 串行处理同一会话的消息，保证请求与断线存档按到达顺序执行
    let queue: Promise<void> = Promise.resolve();
    const enqueue = (task: () => Promise<void> | void) => {
      queue = queue.catch(() => undefined).then(task);
      sessionQueues.set(session.id, queue);
    };

    socket.on('pong', () => {
      session.alive = true;
    });

    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (shuttingDown) return;
      if (isBinary) {
        session.sendError('BAD_MESSAGE', 'binary frames are not supported');
        return;
      }
      const msg = hot.parseClientEnvelope(data.toString());
      if (!msg) {
        session.sendError('BAD_MESSAGE', 'malformed message');
        return;
      }
      enqueue(() => router.dispatch(session, msg));
    });

    socket.on('close', () => {
      clearTimeout(authTimer);
      enqueue(async () => {
        const detached = ctx.sessions.remove(session);
        sessionQueues.delete(session.id);
        if (detached && !shuttingDown) {
          await ctx.players.saveOnOffline(detached).catch(() => undefined);
          void hot.notifyFriendsPresence(ctx, detached.uid, false);
        }
      });
    });

    socket.on('error', (err) => {
      log.warn(`socket error on session ${session.id}: ${err.message}`);
    });

    session.send('session.welcome', { sessionId: session.id, serverTime: Date.now() });
  });

  // 支持通过 SIGUSR1 触发无重启热更新（读取 dist-server/hot/latest.json）
  process.on('SIGUSR1', () => {
    if (shuttingDown) return;
    log.info('SIGUSR1 received, triggering in-process hot-reload...');
    void reloadHotModule().catch((err: unknown) => {
      log.error('SIGUSR1 hot-reload failed', err);
    });
  });

  // 协议层心跳：清理半开连接
  const heartbeat = setInterval(() => {
    for (const session of ctx.sessions.all()) {
      if (!session.alive) {
        log.info(`session ${session.id} heartbeat timeout`);
        session.socket.terminate();
        continue;
      }
      session.alive = false;
      session.socket.ping();
    }
  }, config.heartbeatIntervalMs);

  // 定时脏数据落盘：定期将有改动的在线玩家存档写入 MongoDB，降低 kill -9 / OOM / 意外断电丢档风险
  let autoSaveRunning = false;
  const autoSaveTimer = setInterval(() => {
    if (shuttingDown || autoSaveRunning) return;
    autoSaveRunning = true;
    void ctx.players
      .flushDirty()
      .catch((err: unknown) => {
        log.warn(`periodic autosave failed: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        autoSaveRunning = false;
      });
  }, config.autoSaveIntervalMs);

  // 定时扫描超时未领的暂存礼物并自动退回原持有者（启动后立即补偿扫描一次）
  void ctx.gifts.sweepExpiredTransfers().catch((err: unknown) => {
    log.warn(`initial gift expiry sweep failed: ${err instanceof Error ? err.message : String(err)}`);
  });
  const giftSweepTimer = setInterval(() => {
    if (shuttingDown) return;
    void ctx.gifts.sweepExpiredTransfers().catch((err: unknown) => {
      log.warn(`gift expiry sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, config.giftSweepIntervalMs);

  http.listen(config.port, config.host, () => {
    log.info(
      `listening on ws://${config.host}:${config.port}${config.wsPath} (mongo: ${redactMongoUri(config.mongoUri)}/${config.mongoDbName}, maxOnline: ${config.maxOnlinePlayers}, autosave: ${config.autoSaveIntervalMs}ms)`,
    );
  });

  const shutdown = async (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, flushing all player saves before exit...`);
    clearInterval(heartbeat);
    clearInterval(autoSaveTimer);
    clearInterval(giftSweepTimer);

    // 兜底硬超时，避免 MongoDB 异常阻塞导致进程无法退出
    const forceExitTimer = setTimeout(() => {
      log.error(`shutdown timed out after ${config.shutdownTimeoutMs}ms, forcing exit`);
      process.exit(exitCode || 1);
    }, config.shutdownTimeoutMs);
    forceExitTimer.unref();

    try {
      // 1. 停止接收新连接
      wss.close();
      http.close();

      // 2. 等待所有会话已入队的最后一条消息处理完成（最多 1.5s），避免最后一次抽卡/同步尚未写入内存
      const inflight = Array.from(sessionQueues.values());
      if (inflight.length > 0) {
        await Promise.race([
          Promise.allSettled(inflight),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      }

      // 3. 将全部在线玩家存档与未完成写盘链刷入 MongoDB
      const { saved, failed } = await ctx.players.flushAll(signal);
      log.info(`shutdown save finished: saved=${saved}, failed=${failed}`);

      // 4. 通知在线客户端关服断开，并关闭数据库连接
      for (const session of ctx.sessions.all()) {
        session.close(CloseCode.SHUTDOWN, 'server shutdown');
      }
      await mongo.close().catch(() => undefined);
    } catch (err) {
      log.error(`error during shutdown (${signal})`, err);
    } finally {
      clearTimeout(forceExitTimer);
      process.exit(exitCode);
    }
  };

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT', 'SIGUSR2'] as const) {
    process.on(sig, () => {
      void shutdown(sig, 0);
    });
  }
  // 兼容 PM2 等进程管理器的优雅退出消息
  process.on('message', (msg) => {
    if (msg === 'shutdown') {
      void shutdown('PM2_SHUTDOWN', 0);
    }
  });
  // 未捕获异常/未处理 Promise 拒绝时先紧急存档再退出
  process.on('uncaughtException', (err) => {
    log.error('uncaughtException, triggering emergency save', err);
    void shutdown('uncaughtException', 1);
  });
  process.on('unhandledRejection', (reason) => {
    log.error('unhandledRejection, triggering emergency save', reason);
    void shutdown('unhandledRejection', 1);
  });
}

main().catch((err: unknown) => {
  log.error('fatal startup error', err);
  process.exit(1);
});
