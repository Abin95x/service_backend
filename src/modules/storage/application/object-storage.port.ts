/**
 * Port for an S3-compatible object store. Swap the implementation to change provider.
 *
 * Visibility comes from the key: keys starting with `private/` are private
 * (ID documents, chat images) and are only reachable through short-lived
 * signed URLs. Everything else is served from STORAGE_PUBLIC_BASE_URL.
 */
export abstract class ObjectStorage {
  abstract put(input: { key: string; body: Buffer; contentType: string }): Promise<void>;
  abstract delete(key: string): Promise<void>;
  abstract signedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  abstract publicUrl(key: string): string;
}

export const isPrivateKey = (key: string) => key.startsWith('private/');
