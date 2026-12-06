import type { AccountService } from './account/accountService.js';
import type { ServerConfig } from './config.js';
import type { GiftStore } from './gift/giftStore.js';
import type { GmStore } from './gm/gmStore.js';
import { createLogger } from './logger.js';
import type { MailStore } from './mail/mailStore.js';
import type { PlayerStore } from './player/playerStore.js';
import type { ClientEnvelope, ClientMessageType, ClientPayloadMap } from './protocol.js';
import type { PvpStore } from './pvp/pvpStore.js';
import type { Session, SessionManager } from './session.js';
import type { SocialStore } from './social/socialStore.js';

const log = createLogger('router');

/** 处理器共享的服务上下文 */
export interface ServerContext {
  config: ServerConfig;
  sessions: SessionManager;
  accounts: AccountService;
  players: PlayerStore;
  social: SocialStore;
  pvp: PvpStore;
  gifts: GiftStore;
  mails: MailStore;
  gm?: GmStore;
}

export type Handler<K extends ClientMessageType> = (
  ctx: ServerContext,
  session: Session,
  payload: ClientPayloadMap[K],
  reqId: string | undefined,
) => void | Promise<void>;

interface Route<K extends ClientMessageType> {
  /** 是否要求会话已登录（已绑定 Player） */
  requireAuth: boolean;
  /** 是否在执行前校验客户端传入的 baseRev 是否与服务端 player.rev 一致 */
  checkRev?: boolean;
  handler: Handler<K>;
}

export type RouteTable = { [K in ClientMessageType]: Route<K> };

/**
 * 消息路由：按 `type` 分发到处理器，统一处理鉴权、增量版本号校验与异常。
 */
export class Router {
  constructor(
    private readonly ctx: ServerContext,
    private routes: RouteTable,
  ) {}

  /** 进程内热更新：原子替换全部消息路由表，不影响已建立的 WebSocket 会话 */
  replaceRoutes(nextRoutes: RouteTable): void {
    this.routes = nextRoutes;
  }

  async dispatch(session: Session, msg: ClientEnvelope): Promise<void> {
    const route = (this.routes as Partial<Record<string, Route<ClientMessageType>>>)[msg.type];
    if (!route) {
      session.sendError('UNKNOWN_TYPE', `unknown message type: ${String(msg.type)}`, msg.reqId);
      return;
    }
    if (route.requireAuth && !session.player) {
      session.sendError('UNAUTHORIZED', 'login required', msg.reqId);
      return;
    }
    if (route.checkRev && session.player && msg.baseRev !== undefined) {
      if (msg.baseRev !== session.player.rev) {
        session.send(
          'error',
          {
            code: 'VERSION_CONFLICT',
            message: `version conflict: expected baseRev=${session.player.rev}, got ${msg.baseRev}`,
            serverRev: session.player.rev,
          },
          msg.reqId,
        );
        return;
      }
    }
    try {
      await route.handler(this.ctx, session, msg.payload as never, msg.reqId);
    } catch (err) {
      log.error(`handler ${msg.type} failed for session ${session.id}`, err);
      session.sendError('INTERNAL_ERROR', 'internal server error', msg.reqId);
    }
  }
}
