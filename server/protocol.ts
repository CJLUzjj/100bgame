/**
 * WebSocket Client <-> Server 通信协议定义（阶段一：连接会话与基础账号登录框架）
 *
 * 所有消息均采用统一的 JSON 信封格式：
 * - 客户端请求可携带可选 `reqId`，服务端响应会原样回传 `reqId` 以便请求-响应配对；
 * - 服务端主动推送事件（如 `session.welcome`、`session.kicked`）不含 `reqId`。
 */

export interface PlayerDTO {
  /** 玩家显示名称（当前迁移阶段一仅包含玩家名字，后续阶段在此扩展存档摘要） */
  name: string;
}

/* ===================== Client -> Server 请求负载 ===================== */

export interface ClientPayloadMap {
  /** 心跳保活 */
  'session.ping': {
    clientTime: number;
  };
  /** 注册新账号并创建 Player 对象 */
  'auth.register': {
    username: string;
    password: string;
    playerName?: string;
  };
  /** 登录已有账号并加载 Player 对象 */
  'auth.login': {
    username: string;
    password: string;
  };
  /** 使用登录凭证（resumeToken）免密恢复登录，凭证使用后会轮换 */
  'auth.resume': {
    token: string;
  };
  /** 退出当前会话登录态（保留 WebSocket 连接与 Session，解绑 Player，并吊销本会话凭证） */
  'auth.logout': Record<string, never>;
}

export type ClientMessageType = keyof ClientPayloadMap;

export type ClientEnvelope<T extends ClientMessageType = ClientMessageType> = {
  [K in ClientMessageType]: {
    type: K;
    reqId?: string;
    payload: ClientPayloadMap[K];
  };
}[T];

/* ===================== Server -> Client 消息负载 ===================== */

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'UNKNOWN_TYPE'
  | 'INVALID_INPUT'
  | 'USERNAME_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface AuthSuccessPayload {
  sessionId: string;
  username: string;
  player: PlayerDTO;
  /** 免密登录凭证（客户端本地保存，下次通过 auth.resume 使用；每次登录/恢复都会签发新凭证） */
  resumeToken: string;
}

export interface ServerPayloadMap {
  /** WebSocket 握手成功后立即下发，通知客户端 Session 已创建 */
  'session.welcome': {
    sessionId: string;
    serverTime: number;
  };
  /** 心跳响应 */
  'session.pong': {
    clientTime: number;
    serverTime: number;
  };
  /** 同账号在其他连接登录时，旧连接收到被顶下线通知 */
  'session.kicked': {
    reason: string;
  };
  /** 登录或注册成功，已完成 Player 创建/加载并与当前 Session 绑定 */
  'auth.ok': AuthSuccessPayload;
  /** 登出成功 */
  'auth.loggedOut': {
    sessionId: string;
  };
  /** 统一错误响应 */
  error: {
    code: ErrorCode;
    message: string;
  };
}

export type ServerMessageType = keyof ServerPayloadMap;

export type ServerEnvelope<T extends ServerMessageType = ServerMessageType> = {
  [K in ServerMessageType]: {
    type: K;
    reqId?: string;
    payload: ServerPayloadMap[K];
  };
}[T];

/**
 * 校验并解析客户端发来的原始 JSON 文本
 */
export function parseClientEnvelope(raw: string): ClientEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.type !== 'string') return null;
    if (obj.reqId !== undefined && typeof obj.reqId !== 'string') return null;
    const payload =
      obj.payload && typeof obj.payload === 'object' && !Array.isArray(obj.payload)
        ? (obj.payload as Record<string, unknown>)
        : {};
    return {
      type: obj.type as ClientMessageType,
      ...(obj.reqId !== undefined ? { reqId: obj.reqId } : {}),
      payload: payload as never,
    };
  } catch {
    return null;
  }
}
