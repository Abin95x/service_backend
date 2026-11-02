import { Injectable } from '@nestjs/common';
import { Errors } from '../../../shared/domain/errors';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import type { Principal } from '../../../shared/presentation/http/auth.decorators';
import { Admin, AdminRepository } from '../../admins/domain/admin';
import { isActiveProvider, User, UserRepository } from '../../users/domain/user';
import { AccessTokenService, Realm } from './auth.ports';

type AdminAccess = { isActive: boolean; role: Admin['role'] } | null;
type UserAccess = { status: User['status']; isProvider: boolean } | null;

/**
 * Turns an access token into a live principal. Shared by the HTTP guard and the WebSocket gateway.
 * Account status is cached briefly; repositories clear it as soon as a status change commits.
 */
@Injectable()
export class PrincipalResolver {
  constructor(
    private readonly access: AccessTokenService,
    private readonly users: UserRepository,
    private readonly admins: AdminRepository,
    private readonly cache: CacheService,
  ) {}

  async resolve(token: string, expectedRealm: Realm): Promise<Principal> {
    const claims = await this.access.verify(token);
    if (!claims) throw Errors.unauthenticated('INVALID_ACCESS_TOKEN', 'Session expired');
    if (claims.realm !== expectedRealm) throw Errors.forbidden();

    if (claims.realm === 'admin') {
      const admin = await this.cache.wrap<AdminAccess>(CacheKeys.adminAccess(claims.sub), CacheTtl.access, async () => {
        const a = await this.admins.findById(claims.sub);
        return a ? { isActive: a.isActive, role: a.role } : null;
      });
      if (!admin || !admin.isActive) throw Errors.unauthenticated('ACCOUNT_UNAVAILABLE', 'Account is not available');
      return { kind: 'admin', adminId: claims.sub, role: admin.role };
    }

    const user = await this.cache.wrap<UserAccess>(CacheKeys.userAccess(claims.sub), CacheTtl.access, async () => {
      const u = await this.users.findById(claims.sub);
      return u ? { status: u.status, isProvider: isActiveProvider(u) } : null;
    });
    if (!user || user.status === 'DELETED') throw Errors.unauthenticated('ACCOUNT_UNAVAILABLE', 'Account is not available');
    if (user.status === 'SUSPENDED') throw Errors.forbidden('ACCOUNT_SUSPENDED', 'This account has been suspended');
    return { kind: 'user', userId: claims.sub, isProvider: user.isProvider };
  }
}
