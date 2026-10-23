import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import { isPrivateKey, ObjectStorage } from '../application/object-storage.port';

@Injectable()
export class S3ObjectStorage extends ObjectStorage {
  private readonly s3: S3Client;
  private readonly publicBucket: string;
  private readonly privateBucket: string;
  private readonly publicBaseUrl: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super();
    this.s3 = new S3Client({
      region: config.STORAGE_REGION,
      endpoint: config.STORAGE_ENDPOINT,
      forcePathStyle: config.STORAGE_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: config.STORAGE_ACCESS_KEY_ID,
        secretAccessKey: config.STORAGE_SECRET_ACCESS_KEY,
      },
    });
    this.publicBucket = config.STORAGE_BUCKET_NAME;
    // With one bucket, private objects live under the `private/` prefix,
    // which must have no public-read policy.
    this.privateBucket = config.STORAGE_PRIVATE_BUCKET_NAME ?? config.STORAGE_BUCKET_NAME;
    this.publicBaseUrl = config.STORAGE_PUBLIC_BASE_URL.replace(/\/+$/, '');
  }

  private bucketFor(key: string) {
    return isPrivateKey(key) ? this.privateBucket : this.publicBucket;
  }

  async put({ key, body, contentType }: { key: string; body: Buffer; contentType: string }) {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucketFor(key),
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: isPrivateKey(key) ? 'private, no-store' : 'public, max-age=31536000, immutable',
      }),
    );
  }

  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucketFor(key), Key: key }));
  }

  signedReadUrl(key: string, expiresInSeconds = 300) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucketFor(key), Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  publicUrl(key: string) {
    if (isPrivateKey(key)) throw new Error('Private objects have no public URL');
    return `${this.publicBaseUrl}/${key}`;
  }
}
