/**
 * 协议错误码、公告与认证成功响应
 */
import type { PlayerDTO } from './common.js';

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'UNKNOWN_TYPE'
  | 'INVALID_INPUT'
  | 'USERNAME_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVER_FULL'
  | 'CARD_IN_LINEUP'
  | 'GIFT_CLAIMED'
  | 'GIFT_EXPIRED'
  | 'GIFT_SELF'
  | 'ALREADY_OWNED'
  | 'MAIL_CLAIMED'
  | 'MAIL_EXPIRED'
  | 'INSUFFICIENT_FUNDS'
  | 'CARD_LOCKED'
  | 'VERSION_CONFLICT'
  | 'INTERNAL_ERROR';

export interface AnnouncementDTO {
  enabled: boolean;
  title: string;
  content: string;
  updatedAt: number;
}

export interface AuthSuccessPayload {
  sessionId: string;
  uid: number;
  username: string;
  player: PlayerDTO;
  /** 免密登录凭证（客户端本地保存，下次通过 auth.resume 使用；每次登录/恢复都会签发新凭证） */
  resumeToken: string;
  /** 当前生效的全服登录公告（未启用或为空时为 null/undefined） */
  announcement?: AnnouncementDTO | null;
}
