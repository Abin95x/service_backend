import { Logger } from '@nestjs/common';
import { App, cert, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { PushMessage, PushSender } from '../application/push-sender.port';

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

export class FcmPushSender extends PushSender {
  private readonly app: App;

  constructor(serviceAccountJsonBase64: string) {
    super();
    const json = JSON.parse(Buffer.from(serviceAccountJsonBase64, 'base64').toString('utf8'));
    this.app = initializeApp({ credential: cert(json) }, 'push');
  }

  async send(tokens: string[], message: PushMessage) {
    const res = await getMessaging(this.app).sendEachForMulticast({
      tokens,
      notification: { title: message.title, body: message.body },
      data: message.data,
      apns: { payload: { aps: { sound: 'default' } } },
      android: { priority: 'high' },
    });
    const invalidTokens = res.responses
      .map((r, i) => (!r.success && r.error && INVALID_TOKEN_CODES.has(r.error.code) ? tokens[i] : null))
      .filter((t): t is string => t !== null);
    return { invalidTokens };
  }
}

/** Used when FIREBASE_SERVICE_ACCOUNT_JSON_BASE64 is not set. */
export class LoggingPushSender extends PushSender {
  private readonly logger = new Logger('PushSender');

  async send(tokens: string[], message: PushMessage) {
    this.logger.debug(`[push disabled] ${tokens.length} device(s): ${message.title}`);
    return { invalidTokens: [] };
  }
}
