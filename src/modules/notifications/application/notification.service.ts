import { Injectable, Logger } from '@nestjs/common';
import { RealtimePublisher } from '../../../shared/application/realtime.port';
import type { NotificationType } from '../../../shared/domain/enums';
import { DeviceTokenRepository, NotificationRepository } from '../domain/notification.repository';
import { PushSender } from './push-sender.port';

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
  /** Chat messages are pushed but not stored as in-app notifications. */
  persist?: boolean;
}

/**
 * Stores an in-app notification, emits it over the socket and sends a push.
 * Call after the business transaction has committed. Never throws: a failed
 * push must not fail the user's action.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly notifications: NotificationRepository,
    private readonly devices: DeviceTokenRepository,
    private readonly push: PushSender,
    private readonly realtime: RealtimePublisher,
  ) {}

  async notify(input: NotifyInput): Promise<void> {
    try {
      const persist = input.persist ?? true;
      let notificationId: string | undefined;
      if (persist) {
        const n = await this.notifications.create({
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          data: input.data ?? null,
        });
        notificationId = n.id;
        this.realtime.toUser(input.userId, 'notification:new', n);
      }
      const tokens = await this.devices.tokensForUser(input.userId);
      if (tokens.length === 0) return;
      const { invalidTokens } = await this.push.send(tokens, {
        title: input.title,
        body: input.body,
        data: { type: input.type, ...(input.data ?? {}) },
      });
      if (invalidTokens.length) await this.devices.removeTokens(invalidTokens);
      if (notificationId) await this.notifications.markPushed(notificationId);
    } catch (err) {
      this.logger.error(`Failed to notify user ${input.userId} (${input.type})`, (err as Error).stack);
    }
  }

  async notifyMany(inputs: NotifyInput[]) {
    await Promise.all(inputs.map((i) => this.notify(i)));
  }
}
