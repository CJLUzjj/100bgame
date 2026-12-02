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

  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    const forwarded = req.headers['x-forwarded-for'];
    const remote = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') || req.socket.remoteAddress || '?';
    const session = ctx.sessions.create(socket, remote);

    // 未登录超时断开
    const authTimer = setTimeout(() => {
      if (!session.player) session.close(CloseCode.AUTH_TIMEOUT, 'auth timeout');
    }, config.unauthenticatedTimeoutMs);

    // 串行处理同一会话的消息，保证请求与断线存档按到达顺序执行
    let queue: Promise<void> = Promise.resolve();

    socket.on('pong', () => {
      session.alive = true;
    });

    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        session.sendError('BAD_MESSAGE', 'binary frames are not supported');
        return;
      }
      const msg = parseClientEnvelope(data.toString());
      if (!msg) {
        session.sendError('BAD_MESSAGE', 'malformed message');
        return;
      }
      queue = queue.then(() => router.dispatch(session, msg));
    });

    socket.on('close', () => {
      clearTimeout(authTimer);
      queue = queue
        .catch(() => undefined)
        .then(async () => {
          const detached = ctx.sessions.remove(session);
          if (detached) {
            await ctx.players.saveOnOffline(detached);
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

  http.listen(config.port, config.host, () => {
    log.info(
      `listening on ws://${config.host}:${config.port}${config.wsPath} (mongo: ${redactMongoUri(config.mongoUri)}/${config.mongoDbName})`,
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, shutting down`);
    clearInterval(heartbeat);
    await ctx.players.flushAll();
    for (const session of ctx.sessions.all()) session.close(CloseCode.SHUTDOWN, 'server shutdown');
    wss.close();
    http.close();
    await mongo.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  log.error('fatal startup error', err);
  process.exit(1);
});
