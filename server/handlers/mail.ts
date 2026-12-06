import type { Handler } from '../router.js';
import { isString, requirePlayer } from './common.js';

export const handleMailList: Handler<'mail.list'> = async (ctx, session, _payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  const res = await ctx.mails.listMails(player.uid);
  session.send('mail.list.ok', res, reqId);
};

export const handleMailRead: Handler<'mail.read'> = async (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.mailId, 64)) {
    session.sendError('INVALID_INPUT', 'invalid mailId', reqId);
    return;
  }
  const res = await ctx.mails.markRead(player.uid, payload.mailId);
  if (!res.ok) {
    session.sendError('NOT_FOUND', res.message, reqId);
    return;
  }
  session.send(
    'mail.read.ok',
    { mailId: payload.mailId, readAt: res.readAt, unreadCount: res.unreadCount },
    reqId,
  );
};

export const handleMailClaim: Handler<'mail.claim'> = async (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.mailId, 64)) {
    session.sendError('INVALID_INPUT', 'invalid mailId', reqId);
    return;
  }
  const res = await ctx.mails.claimMail(player, payload.mailId);
  if (!res.ok) {
    session.sendError(res.code, res.message, reqId);
    return;
  }
  session.send(
    'mail.claim.ok',
    {
      mailId: res.mailId,
      claimedAt: res.claimedAt,
      packs: res.packs,
      chests: res.chests,
      forgeMaterials: res.forgeMaterials,
      currentPack: res.currentPack,
      unreadCount: res.unreadCount,
      rev: res.rev,
      updatedAt: res.updatedAt,
    },
    reqId,
  );
};

export const handleMailClaimAll: Handler<'mail.claimAll'> = async (ctx, session, _payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  const res = await ctx.mails.claimAllMails(player);
  session.send('mail.claimAll.ok', res, reqId);
};

export const handleMailDelete: Handler<'mail.delete'> = async (ctx, session, payload, reqId) => {
  const player = requirePlayer(session, reqId);
  if (!player) return;
  if (!isString(payload.mailId, 64)) {
    session.sendError('INVALID_INPUT', 'invalid mailId', reqId);
    return;
  }
  const res = await ctx.mails.deleteMail(player.uid, payload.mailId);
  if (!res.ok) {
    session.sendError('INVALID_INPUT', res.message, reqId);
    return;
  }
  session.send('mail.delete.ok', { mailId: payload.mailId, unreadCount: res.unreadCount }, reqId);
};
