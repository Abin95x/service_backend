import { Injectable } from '@nestjs/common';
import type { User as UserRow } from '../../../generated/prisma/client';
import type { ProviderStatus } from '../../../shared/domain/enums';
import { CacheKeys } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { NewUser, ProfileUpdate, User, UserRepository } from '../domain/user';

const include = { providerProfile: { select: { status: true, isActive: true } } } as const;

type Row = UserRow & { providerProfile: { status: ProviderStatus; isActive: boolean } | null };

export const toUser = ({ providerProfile, ...u }: Row): User => ({
  id: u.id,
  googleSub: u.googleSub,
  email: u.email,
  name: u.name,
  photoKey: u.photoKey,
  phone: u.phone,
  suburb: u.suburb,
  state: u.state,
  postcode: u.postcode,
  timezone: u.timezone,
  status: u.status,
  createdAt: u.createdAt,
  provider: providerProfile?.isActive ? { status: providerProfile.status } : null,
});

@Injectable()
export class PrismaUserRepository extends UserRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  async findById(id: string) {
    const u = await this.prisma.db.user.findUnique({ where: { id }, include });
    return u ? toUser(u) : null;
  }

  async findByGoogleSub(googleSub: string) {
    const u = await this.prisma.db.user.findUnique({ where: { googleSub }, include });
    return u ? toUser(u) : null;
  }

  async create(input: NewUser) {
    return toUser(await this.prisma.db.user.create({ data: input, include }));
  }

  async update(id: string, data: ProfileUpdate) {
    return toUser(await this.prisma.db.user.update({ where: { id }, data, include }));
  }

  async setStatus(id: string, status: 'ACTIVE' | 'SUSPENDED', reason: string | null) {
    const suspended = status === 'SUSPENDED';
    const user = toUser(
      await this.prisma.db.user.update({
        where: { id },
        data: { status, suspendedAt: suspended ? new Date() : null, suspendedReason: suspended ? reason : null },
        include,
      }),
    );
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.userAccess(id)));
    return user;
  }

  async touchLastSeen(id: string) {
    await this.prisma.db.user.update({ where: { id }, data: { lastSeenAt: new Date() } });
  }
}
