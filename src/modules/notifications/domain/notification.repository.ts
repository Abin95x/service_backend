import type { DevicePlatform, NotificationType } from '../../../shared/domain/enums';

export interface NotificationRecord {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, string> | null;
  readAt: Date | null;
  createdAt: Date;
}

export abstract class NotificationRepository {
  abstract create(input: Omit<NotificationRecord, 'id' | 'readAt' | 'createdAt'>): Promise<NotificationRecord>;
  abstract markPushed(id: string): Promise<void>;
  abstract listForUser(userId: string, cursor: string | undefined, limit: number): Promise<NotificationRecord[]>;
  abstract unreadCount(userId: string): Promise<number>;
  abstract markRead(userId: string, id: string): Promise<boolean>;
  abstract markAllRead(userId: string): Promise<void>;
}

export abstract class DeviceTokenRepository {
  abstract upsert(userId: string, token: string, platform: DevicePlatform): Promise<void>;
  abstract remove(userId: string, token: string): Promise<void>;
  abstract removeTokens(tokens: string[]): Promise<void>;
  abstract tokensForUser(userId: string): Promise<string[]>;
}
