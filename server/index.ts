import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { AccountService } from './account/accountService.js';
import { AccountStore } from './account/accountStore.js';
import { config, redactMongoUri } from './config.js';
import { MongoDatabase } from './db/mongo.js';
import { handleLogin, handleLogout, handleRegister, handleResume } from './handlers/auth.js';
import {
  handleCardFavorite,
  handleChestOpen,
  handleGiftClaim,
  handleMarketClaim,
  handleMarketRestock,
  handlePackOpen,
  handlePackPrepare,
  handlePackSelect,
  handlePlayerSync,
  handlePvpSave,
  handleSettingsGuide,
  handleSettingsSound,
  handleTrophyBump,
  handleTrophyUnlock,
} from './handlers/player.js';
import {
  handlePvpDefenseSave,
  handlePvpMatch,
  handlePvpOpponent,
  handlePvpReport,
  handlePvpState,
} from './handlers/pvp.js';
import { handlePing } from './handlers/session.js';
import {
  handleSocialFriendRemove,
  handleSocialList,
  handleSocialRecommend,
  handleSocialRequestRespond,
  handleSocialRequestSend,
  handleSocialSearch,
  handleSocialShowcase,
  notifyFriendsPresence,
} from './handlers/social.js';
import { createLogger } from './logger.js';
import { PlayerStore } from './player/playerStore.js';
import { parseClientEnvelope } from './protocol.js';
import { PvpStore } from './pvp/pvpStore.js';
import { Router, type ServerContext } from './router.js';
import { CloseCode, SessionManager } from './session.js';
import { SocialStore } from './social/socialStore.js';

const log = createLogger('server');

async function main(): Promise<void> {
  if (config.configPath) {
    log.info(`loaded config from ${config.configPath}`);
  }
  const mongo = new MongoDatabase(config.mongoUri, config.mongoDbName, config.uidStart);
  await mongo.connect();

  const accountStore = new AccountStore(mongo);
  const playerStore = new PlayerStore(mongo);
  const socialStore = new SocialStore(mongo, playerStore);
  const pvpStore = new PvpStore(mongo, playerStore);

  const ctx: ServerContext = {
    config,
    sessions: new SessionManager(),
    accounts: new AccountService(accountStore),
    players: playerStore,
    social: socialStore,
    pvp: pvpStore,
  };

  const router = new Router(ctx, {
    'session.ping': { requireAuth: false, handler: handlePing },
    'auth.register': { requireAuth: false, handler: handleRegister },
    'auth.login': { requireAuth: false, handler: handleLogin },
    'auth.resume': { requireAuth: false, handler: handleResume },
    'auth.logout': { requireAuth: true, handler: handleLogout },
    'player.sync': { requireAuth: true, handler: handlePlayerSync },
    'pack.prepare': { requireAuth: true, checkRev: true, handler: handlePackPrepare },
    'pack.open': { requireAuth: true, checkRev: true, handler: handlePackOpen },
    'pack.select': { requireAuth: true, checkRev: true, handler: handlePackSelect },
    'chest.open': { requireAuth: true, checkRev: true, handler: handleChestOpen },
    'card.favorite': { requireAuth: true, checkRev: true, handler: handleCardFavorite },
    'gift.claim': { requireAuth: true, checkRev: true, handler: handleGiftClaim },
    'market.restock': { requireAuth: true, checkRev: true, handler: handleMarketRestock },
    'market.claim': { requireAuth: true, checkRev: true, handler: handleMarketClaim },
    'trophy.unlock': { requireAuth: true, checkRev: true, handler: handleTrophyUnlock },
    'trophy.bump': { requireAuth: true, checkRev: true, handler: handleTrophyBump },
    'settings.guide': { requireAuth: true, checkRev: true, handler: handleSettingsGuide },
    'settings.sound': { requireAuth: true, checkRev: true, handler: handleSettingsSound },
    'pvp.save': { requireAuth: true, checkRev: true, handler: handlePvpSave },
    'social.list': { requireAuth: true, handler: handleSocialList },
    'social.recommend': { requireAuth: true, handler: handleSocialRecommend },
    'social.search': { requireAuth: true, handler: handleSocialSearch },
    'social.request.send': { requireAuth: true, handler: handleSocialRequestSend },
    'social.request.respond': { requireAuth: true, handler: handleSocialRequestRespond },
    'social.friend.remove': { requireAuth: true, handler: handleSocialFriendRemove },
    'social.showcase': { requireAuth: true, handler: handleSocialShowcase },
    'pvp.state': { requireAuth: true, handler: handlePvpState },
    'pvp.defense.save': { requireAuth: true, handler: handlePvpDefenseSave },
    'pvp.match': { requireAuth: true, handler: handlePvpMatch },
    'pvp.opponent': { requireAuth: true, handler: handlePvpOpponent },
    'pvp.report': { requireAuth: true, handler: handlePvpReport },
  });

  // HTTP 服务：提供健康检查，并承载 WebSocket 升级
  const http = createServer((req, res) => {
    if (req.url === '/health') {
      void accountStore
        .count()
        .then((accounts) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              sessions: ctx.sessions.size,
              players: ctx.players.onlineCount,
              maxOnlinePlayers: config.maxOnlinePlayers,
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
    res.writeHead(404).end();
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
    }, config.unauthenticatedTimeoutMs);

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
      const msg = parseClientEnvelope(data.toString());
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
          void notifyFriendsPresence(ctx, detached.uid, false);
        }
      });
    });

    socket.on('error', (err) => {
      log.warn(`socket error on session ${session.id}: ${err.message}`);
    });

    session.send('session.welcome', { sessionId: session.id, serverTime: Date.now() });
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
