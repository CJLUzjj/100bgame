import { AccountService } from './account/accountService.js';
import { AccountStore } from './account/accountStore.js';
import type { ServerConfig } from './config.js';
import type { MongoDatabase } from './db/mongo.js';
import { GiftStore } from './gift/giftStore.js';
import { ensureGmHttpServer } from './gm/gmServer.js';
import { GmStore } from './gm/gmStore.js';
import { handleLogin, handleLogout, handleRegister, handleResume } from './handlers/auth.js';
import {
  handleGiftClaim,
  handleGiftList,
  handleGiftLookup,
  handleGiftSend,
} from './handlers/gift.js';
import {
  handleCardFavorite,
  handleChestOpen,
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
  handleTowerLeaderboard,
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
import type { PlayerStore } from './player/playerStore.js';
import { parseClientEnvelope, type ClientEnvelope, type WorldBroadcastPayload } from './protocol.js';
import { PvpStore } from './pvp/pvpStore.js';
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
  const gifts = new GiftStore(deps.mongo, deps.players, deps.sessions, deps.config.giftExpireMs);
  const gm = new GmStore(deps.mongo, deps.players);
  ensureGmHttpServer(gm);

  const routes: RouteTable = {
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
    'market.restock': { requireAuth: true, checkRev: true, handler: handleMarketRestock },
    'market.claim': { requireAuth: true, checkRev: true, handler: handleMarketClaim },
    'trophy.unlock': { requireAuth: true, checkRev: true, handler: handleTrophyUnlock },
    'trophy.bump': { requireAuth: true, checkRev: true, handler: handleTrophyBump },
    'settings.guide': { requireAuth: true, checkRev: true, handler: handleSettingsGuide },
    'settings.sound': { requireAuth: true, checkRev: true, handler: handleSettingsSound },
    'pvp.save': { requireAuth: true, checkRev: true, handler: handlePvpSave },
    'gift.send': { requireAuth: true, handler: handleGiftSend },
    'gift.lookup': { requireAuth: true, handler: handleGiftLookup },
    'gift.claim': { requireAuth: true, handler: handleGiftClaim },
    'gift.list': { requireAuth: true, handler: handleGiftList },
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
    'tower.leaderboard': { requireAuth: true, handler: handleTowerLeaderboard },
  };

  return {
    accountStore,
    accounts,
    social,
    pvp,
    gifts,
    gm,
    routes,
    parseClientEnvelope,
    notifyFriendsPresence,
  };
}
