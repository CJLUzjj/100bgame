/**
 * 卡片赠送暂存与凭证码领取协议数据结构
 */

export type GiftTransferStatus = 'pending' | 'claimed' | 'returned';

export interface GiftTransferDTO {
  code: string;
  senderUid: number;
  senderName: string;
  cardKey: string;
  wishId?: number;
  pastLife?: string;
  wasFavorite?: boolean;
  wasGifted?: boolean;
  status: GiftTransferStatus;
  createdAt: number;
  expiresAt: number;
  claimedByUid?: number;
  claimedByName?: string;
  claimedAt?: number;
  returnedAt?: number;
}

export interface GiftEventPayload {
  kind: 'claimed' | 'returned';
  transfer: GiftTransferDTO;
  /** kind === 'returned' 时携带服务端更新后的存档版本号，用于前端同步对齐 */
  rev?: number;
  updatedAt?: number;
}
