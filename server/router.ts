import type { AccountService } from './account/accountService.js';
import type { ServerConfig } from './config.js';
import { createLogger } from './logger.js';
import type { PlayerStore } from './player/playerStore.js';
import type { ClientEnvelope, ClientMessageType, ClientPayloadMap } from './protocol.js';
import type { Session, SessionManager } from './session.js';

const log = createLogger('router');

/** 处理器共享的服务上下文 */
export interface ServerContext {
  config: ServerConfig;
  sessions: SessionManager;
  accounts: AccountService;
  players: PlayerStore;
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
  handler: Handler<K>;
}

export type RouteTable = { [K in ClientMessageType]: Route<K> };

/**
 * 消息路由：按 `type` 分发到处理器，统一处理鉴权与异常。
 */
export class Router {
  constructor(
    private readonly ctx: ServerContext,
    private readonly routes: RouteTable,
  ) {}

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
    try {
      await route.handler(this.ctx, session, msg.payload as never, msg.reqId);
    } catch (err) {
      log.error(`handler ${msg.type} failed for session ${session.id}`, err);
      session.sendError('INTERNAL_ERROR', 'internal server error', msg.reqId);
    }
  }
}
