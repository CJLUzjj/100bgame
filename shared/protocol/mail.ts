/**
 * 系统邮件与 GM 道具发放协议数据结构
 */

export type MailAttachmentDTO =
  | {
      kind: 'pack';
      packKey: string;
      count: number;
      label?: string;
    }
  | {
      kind: 'chest';
      count: number;
    }
  | {
      kind: 'forge_materials';
      count: number;
    };

export type MailScope = 'user' | 'global';

export interface MailItemDTO {
  mailId: string;
  scope: MailScope;
  targetUid?: number;
  title: string;
  content: string;
  senderName: string;
  attachments: MailAttachmentDTO[];
  createdAt: number;
  expiresAt: number | null;
  readAt: number | null;
  claimedAt: number | null;
}

export interface MailNewPayload {
  mail: MailItemDTO;
  unreadCount: number;
}
