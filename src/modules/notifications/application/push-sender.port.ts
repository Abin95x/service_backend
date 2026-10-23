export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

/** Port for mobile push (FCM covers both iOS and Android). */
export abstract class PushSender {
  /** Returns tokens the provider reported as invalid, so they can be removed. */
  abstract send(tokens: string[], message: PushMessage): Promise<{ invalidTokens: string[] }>;
}
