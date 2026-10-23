import { Global, Logger, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../shared/config/app-config';
import { NotificationService } from './application/notification.service';
import { PushSender } from './application/push-sender.port';
import { DeviceTokenRepository, NotificationRepository } from './domain/notification.repository';
import { ExpoPushSender, RoutingPushSender } from './infrastructure/expo-push-sender';
import { FcmPushSender, LoggingPushSender } from './infrastructure/fcm-push-sender';
import { PrismaDeviceTokenRepository, PrismaNotificationRepository } from './infrastructure/prisma-notification.repository';
import { NotificationsController } from './presentation/notifications.controller';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationService,
    { provide: NotificationRepository, useClass: PrismaNotificationRepository },
    { provide: DeviceTokenRepository, useClass: PrismaDeviceTokenRepository },
    {
      provide: PushSender,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        // The mobile app registers Expo push tokens. Raw FCM tokens are supported if Firebase is configured.
        const fallback = config.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64
          ? new FcmPushSender(config.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64)
          : new LoggingPushSender();
        if (!config.EXPO_ACCESS_TOKEN) {
          new Logger('Notifications').warn('EXPO_ACCESS_TOKEN not set: Expo push works, but enable "enhanced push security" for production.');
        }
        return new RoutingPushSender(new ExpoPushSender(config.EXPO_ACCESS_TOKEN), fallback);
      },
    },
  ],
  exports: [NotificationService, DeviceTokenRepository],
})
export class NotificationsModule {}
