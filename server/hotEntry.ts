import { AccountService } from './account/accountService.js';
import { AccountStore } from './account/accountStore.js';
import type { ServerConfig } from './config.js';
import type { MongoDatabase } from './db/mongo.js';
import { GiftStore } from './gift/giftStore.js';
import { ensureGmHttpServer } from './gm/gmServer.js';
import { GmStore } from './gm/gmStore.js';
import { notifyFriendsPresence } from './handlers/social.js';
import { createSessionNotifier } from './infra/notifier.js';
import { MailStore } from './mail/mailStore.js';
import type { PlayerStore } from './player/playerStore.js';
import { parseClientEnvelope, type ClientEnvelope, type WorldBroadcastPayload } from './protocol.js';
import { PvpStore } from './pvp/pvpStore.js';
import { createRoutes } from './routes.js';
import type { RouteTable, ServerContext } from './router.js';
import type { SessionManager } from './session.js';
import { SocialStore } from './social/socialStore.js';

export interface HotModuleDeps {
  mongo: MongoDatabase;
  sessions: SessionManager;
  players: PlayerStore;
  config: ServerConfig;
  recentBroadcasts?: WorldBroadcastPayload[];
}

export interface HotModuleInstance {
  accountStore: AccountStore;
  accounts: AccountService;
  social: SocialStore;
  pvp: PvpStore;
  gifts: GiftStore;
  mails: MailStore;
  gm: GmStore;
  routes: RouteTable;
  parseClientEnvelope: (raw: string) => ClientEnvelope | null;
  notifyFriendsPresence: (ctx: ServerContext, uid: number, online: boolean) => Promise<void>;
}

/**
 * 可热更新的业务层入口模块：
 * - 被 esbuild 打包成单文件 `.mjs` 后，服务端进程内可直接动态 import 新版本并原子替换全部处理器、业务仓库与协议解析；
 * - 复用长生命周期内核对象（`mongo` 连接池、`sessions` 在线 WS、`players` 内存存档），在线玩家零断线、零丢档。
 */
export function createHotModule(deps: HotModuleDeps): HotModuleInstance {
  const accountStore = new AccountStore(deps.mongo);
  const accounts = new AccountService(accountStore);
  const social = new SocialStore(deps.mongo, deps.players, deps.recentBroadcasts);
  const pvp = new PvpStore(deps.mongo, deps.players);
  const notifier = createSessionNotifier(deps.sessions);
  const gifts = new GiftStore(deps.mongo, deps.players, notifier, deps.config.giftExpireMs);
  const mails = new MailStore(deps.mongo, deps.players, notifier);
  const gm = new GmStore(deps.mongo, deps.players);
  ensureGmHttpServer(gm, mails);

  const routes: RouteTable = createRoutes();

  return {
    accountStore,
    accounts,
    social,
    pvp,
    gifts,
    mails,
    gm,
    routes,
    parseClientEnvelope,
    notifyFriendsPresence,
  };
}
