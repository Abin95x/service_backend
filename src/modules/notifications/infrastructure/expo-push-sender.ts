import { Logger } from '@nestjs/common';
import { PushMessage, PushSender } from '../application/push-sender.port';

export const isExpoToken = (t: string) => /^Expo(nent)?PushToken\[.+\]$/.test(t);

interface Ticket {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

/** Expo push service (handles APNs and FCM for Expo apps). */
export class ExpoPushSender extends PushSender {
  private readonly logger = new Logger(ExpoPushSender.name);

  constructor(private readonly accessToken?: string) {
    super();
  }

  async send(tokens: string[], message: PushMessage) {
    const invalidTokens: string[] = [];
    for (let i = 0; i < tokens.length; i += 100) {
      const batch = tokens.slice(i, i + 100);
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: JSON.stringify(
          batch.map((to) => ({ to, title: message.title, body: message.body, data: message.data, sound: 'default', channelId: 'default' })),
        ),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        this.logger.warn(`Expo push HTTP ${res.status}`);
        continue;
      }
      const { data } = (await res.json()) as { data: Ticket[] };
      data.forEach((t, idx) => {
        if (t.status === 'error' && t.details?.error === 'DeviceNotRegistered') invalidTokens.push(batch[idx]);
      });
    }
    return { invalidTokens };
  }
}

/** Sends Expo tokens through Expo, everything else through the fallback (FCM or logging). */
export class RoutingPushSender extends PushSender {
  constructor(
    private readonly expo: PushSender,
    private readonly other: PushSender,
  ) {
    super();
  }

  async send(tokens: string[], message: PushMessage) {
    const expoTokens = tokens.filter(isExpoToken);
    const otherTokens = tokens.filter((t) => !isExpoToken(t));
    const results = await Promise.all([
      expoTokens.length ? this.expo.send(expoTokens, message) : { invalidTokens: [] },
      otherTokens.length ? this.other.send(otherTokens, message) : { invalidTokens: [] },
    ]);
    return { invalidTokens: results.flatMap((r) => r.invalidTokens) };
  }
}
