import { randomUUID } from 'node:crypto';

/** All object keys are built here so the public/private split stays in one place. */
export const StorageKeys = {
  avatar: (userId: string) => `public/avatars/${userId}/${randomUUID()}.webp`,
  jobImage: (jobId: string) => `public/jobs/${jobId}/${randomUUID()}.webp`,
  chatImage: (roomId: string) => `private/chat/${roomId}/${randomUUID()}.webp`,
  applicationDocument: (applicationId: string, ext: string) =>
    `private/applications/${applicationId}/${randomUUID()}.${ext}`,
};
