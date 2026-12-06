import { handleLogin, handleLogout, handleRegister, handleResume } from './handlers/auth.js';
import {
  handleForgeConvert,
  handleForgeCraft,
  handleForgeInherit,
  handleForgeSpark,
  handleForgeStrike,
} from './handlers/forge.js';
import { handleGiftClaim, handleGiftList, handleGiftLookup, handleGiftSend } from './handlers/gift.js';
import {
  handleMailClaim,
  handleMailClaimAll,
  handleMailDelete,
  handleMailList,
  handleMailRead,
} from './handlers/mail.js';
import { handleMarketClaim, handleMarketRestock } from './handlers/market.js';
import { handleChestOpen, handlePackOpen, handlePackPrepare, handlePackSelect } from './handlers/pack.js';
import {
  handleCardFavorite,
  handlePlayerSync,
  handlePvpSave,
  handleSettingsGuide,
  handleSettingsSound,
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
} from './handlers/social.js';
import { handleTrophyBump, handleTrophyUnlock } from './handlers/trophy.js';
import type { RouteTable } from './router.js';

export function createRoutes(): RouteTable {
  return {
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
    'mail.list': { requireAuth: true, handler: handleMailList },
    'mail.read': { requireAuth: true, handler: handleMailRead },
    'mail.claim': { requireAuth: true, handler: handleMailClaim },
    'mail.claimAll': { requireAuth: true, handler: handleMailClaimAll },
    'mail.delete': { requireAuth: true, handler: handleMailDelete },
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
    'forge.convert': { requireAuth: true, checkRev: true, handler: handleForgeConvert },
    'forge.craft': { requireAuth: true, checkRev: true, handler: handleForgeCraft },
    'forge.strike': { requireAuth: true, checkRev: true, handler: handleForgeStrike },
    'forge.spark': { requireAuth: true, checkRev: true, handler: handleForgeSpark },
    'forge.inherit': { requireAuth: true, checkRev: true, handler: handleForgeInherit },
  };
}
