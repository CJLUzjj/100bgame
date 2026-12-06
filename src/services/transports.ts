import type { GameClient } from '../net/gameClient';
import type {
  AuthorityTransport,
  GiftTransport,
  MailTransport,
  PvpTransport,
  SocialTransport,
} from '../ui/gameBridge';
import type { RevSyncQueue } from './syncQueue';

export interface BridgeTransportDeps {
  client: GameClient;
  revQueue: RevSyncQueue;
  openLoginGate: () => void;
  onGiftReturned: (rev?: number) => void;
}

export function createBridgeTransports(deps: BridgeTransportDeps): {
  authority: AuthorityTransport;
  social: SocialTransport;
  pvp: PvpTransport;
  gift: GiftTransport;
  mail: MailTransport;
} {
  const { client, revQueue, openLoginGate, onGiftReturned } = deps;
  const isOnline = () => client.state === 'open' && !!client.player;
  const getMe = () =>
    client.player
      ? { uid: client.player.uid, name: client.player.name, username: client.username }
      : null;

  return {
    authority: {
      isOnline,
      pullSave: async (initSettings) => {
        const p = await client.pullAuthoritySave(initSettings);
        revQueue.setExpectedRev(p.rev);
        return p;
      },
      preparePack: (packKey, name) =>
        revQueue.runAuthorityCall((baseRev) => client.preparePack(packKey, name, baseRev)),
      openPack: (packKey, count, name) =>
        revQueue.runAuthorityCall((baseRev) => client.openPack(packKey, count, name, baseRev)),
      selectPack: (currentPack) =>
        revQueue.runAuthorityCall((baseRev) => client.selectPack(currentPack, baseRev)),
      openChests: (count) =>
        revQueue.runAuthorityCall((baseRev) => client.openChests(count, baseRev)),
      restockMarket: () => revQueue.runAuthorityCall((baseRev) => client.restockMarket(baseRev)),
      claimMarket: (kind, offerIndex) =>
        revQueue.runAuthorityCall((baseRev) => client.claimMarket(kind, offerIndex, baseRev)),
      unlockTrophies: () => revQueue.runAuthorityCall((baseRev) => client.unlockTrophies(baseRev)),
      bumpTrophy: (field) => revQueue.runAuthorityCall((baseRev) => client.bumpTrophy(field, baseRev)),
      forgeConvert: (keys, allowForged) =>
        revQueue.runAuthorityCall((baseRev) => client.forgeConvert(keys, allowForged, baseRev)),
      forgeCraft: (itemId, count) =>
        revQueue.runAuthorityCall((baseRev) => client.forgeCraft(itemId, count, baseRev)),
      forgeStrike: (cardKey, opts) =>
        revQueue.runAuthorityCall((baseRev) => client.forgeStrike(cardKey, opts, baseRev)),
      forgeSpark: (cardKey) =>
        revQueue.runAuthorityCall((baseRev) => client.forgeSpark(cardKey, baseRev)),
      forgeInherit: (sourceKey, targetKey) =>
        revQueue.runAuthorityCall((baseRev) => client.forgeInherit(sourceKey, targetKey, baseRev)),
    },
    social: {
      isOnline,
      getMe,
      openLoginGate,
      getSocialList: () => client.getSocialList(),
      getRecommendedFriends: () => client.getRecommendedFriends(),
      searchPlayer: (uid) => client.searchPlayer(uid),
      sendFriendRequest: (toUid) => client.sendFriendRequest(toUid),
      respondFriendRequest: (fromUid, accept) => client.respondFriendRequest(fromUid, accept),
      removeFriend: (friendUid) => client.removeFriend(friendUid),
      getPlayerShowcase: (uid) => client.getPlayerShowcase(uid),
      onWorldBroadcast: (fn) => client.on('world.broadcast', fn),
      onSocialEvent: (fn) => client.on('social.event', fn),
    },
    pvp: {
      isOnline,
      getMe,
      openLoginGate,
      getPvpState: () => client.getPvpState(),
      savePvpDefense: (lineup, totalCost) => client.savePvpDefense(lineup, totalCost),
      matchPvpOpponents: (excludeUids) => client.matchPvpOpponents(excludeUids),
      getPvpOpponent: (uid) => client.getPvpOpponent(uid),
      reportPvpBattle: (payload) => client.reportPvpBattle(payload),
      getTowerLeaderboard: () => client.getTowerLeaderboard(),
    },
    gift: {
      isOnline,
      openLoginGate,
      sendGift: (key) =>
        revQueue.enqueue(async () => {
          const res = await client.sendGift(key);
          revQueue.bumpExpectedRev(res.rev);
          return res;
        }),
      lookupGift: (code) => client.lookupGift(code),
      claimGift: (code) =>
        revQueue.enqueue(async () => {
          const res = await client.claimGift(code);
          revQueue.bumpExpectedRev(res.rev);
          return res;
        }),
      listGifts: () => client.listGifts(),
      onGiftEvent: (fn) =>
        client.on('gift.event', (ev) => {
          fn(ev);
          if (ev.kind === 'returned') {
            onGiftReturned(ev.rev);
          }
        }),
    },
    mail: {
      isOnline,
      openLoginGate,
      listMails: () => client.listMails(),
      readMail: (mailId) => client.readMail(mailId),
      claimMail: (mailId) =>
        revQueue.enqueue(async () => {
          const res = await client.claimMail(mailId);
          revQueue.bumpExpectedRev(res.rev);
          return res;
        }),
      claimAllMails: () =>
        revQueue.enqueue(async () => {
          const res = await client.claimAllMails();
          revQueue.bumpExpectedRev(res.rev);
          return res;
        }),
      deleteMail: (mailId) => client.deleteMail(mailId),
      onMailNew: (fn) => client.on('mail.new', fn),
    },
  };
}
