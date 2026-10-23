import { Injectable, Logger } from '@nestjs/common';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { AustralianState } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { toAustralianE164 } from '../../../shared/domain/value-objects';
import { SessionTokens } from '../../auth/application/session-tokens.service';
import { NotificationService } from '../../notifications/application/notification.service';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { StorageKeys } from '../../storage/application/storage-keys';
import { UploadedFile, UploadProcessor } from '../../storage/application/upload-processor';
import { AccountEraser } from '../domain/account-eraser';
import { UserRepository } from '../domain/user';

export interface UpdateProfileInput {
  name?: string;
  phone?: string | null;
  suburb?: string | null;
  state?: AustralianState | null;
  postcode?: string | null;
  timezone?: string;
}

@Injectable()
export class ProfileUseCases {
  private readonly logger = new Logger(ProfileUseCases.name);

  constructor(
    private readonly users: UserRepository,
    private readonly storage: ObjectStorage,
    private readonly uploads: UploadProcessor,
    private readonly eraser: AccountEraser,
    private readonly sessions: SessionTokens,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
  ) {}

  async get(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw Errors.notFound('User');
    return user;
  }

  async update(userId: string, input: UpdateProfileInput) {
    const data = { ...input };
    if (input.phone) {
      const e164 = toAustralianE164(input.phone);
      if (!e164) throw Errors.validation('INVALID_PHONE', 'Enter a valid Australian phone number');
      data.phone = e164;
    }
    return this.users.update(userId, data);
  }

  async setPhoto(userId: string, file: UploadedFile) {
    const user = await this.get(userId);
    const processed = await this.uploads.image(file, 1024);
    const key = StorageKeys.avatar(userId);
    await this.storage.put({ key, body: processed.body, contentType: processed.contentType });
    const updated = await this.users.update(userId, { photoKey: key });
    if (user.photoKey) await this.deleteObjects([user.photoKey]);
    return updated;
  }

  async removePhoto(userId: string) {
    const user = await this.get(userId);
    const updated = await this.users.update(userId, { photoKey: null });
    if (user.photoKey) await this.deleteObjects([user.photoKey]);
    return updated;
  }

  /** In-app account deletion (required by Apple and Google). */
  async deleteAccount(userId: string) {
    const result = await this.uow.run(() => this.eraser.erase(userId));
    await this.sessions.revokeAll('user', userId);
    await this.deleteObjects(result.objectKeys);
    await this.notifications.notifyMany(
      result.affected.map((a) => ({
        userId: a.userId,
        type: 'JOB_CANCELLED' as const,
        title: a.reason === 'JOB_CANCELLED' ? 'Job cancelled' : 'Provider no longer available',
        body:
          a.reason === 'JOB_CANCELLED'
            ? `"${a.jobTitle}" was cancelled because the poster closed their account.`
            : `The provider for "${a.jobTitle}" closed their account. Your job is open for requests again.`,
        data: { jobId: a.jobId },
      })),
    );
  }

  private async deleteObjects(keys: string[]) {
    const results = await Promise.allSettled(keys.map((k) => this.storage.delete(k)));
    results.forEach((r, i) => {
      if (r.status === 'rejected') this.logger.error(`Failed to delete object ${keys[i]}: ${r.reason}`);
    });
  }
}
