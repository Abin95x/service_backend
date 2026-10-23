import { Injectable } from '@nestjs/common';
import { Errors } from '../../../shared/domain/errors';
import type { Principal } from '../../../shared/presentation/http/auth.decorators';
import { AdminRepository } from '../../admins/domain/admin';
import { isActiveProvider, UserRepository } from '../../users/domain/user';
import { AccessTokenService, Realm } from './auth.ports';

/** Turns an access token into a live principal. Shared by the HTTP guard and the WebSocket gateway. */
@Injectable()
export class PrincipalResolver {
  constructor(
    private readonly access: AccessTokenService,
    private readonly users: UserRepository,
    private readonly admins: AdminRepository,
  ) {}

  async resolve(token: string, expectedRealm: Realm): Promise<Principal> {
    const claims = await this.access.verify(token);
    if (!claims) throw Errors.unauthenticated('INVALID_ACCESS_TOKEN', 'Session expired');
    if (claims.realm !== expectedRealm) throw Errors.forbidden();

    if (claims.realm === 'admin') {
      const admin = await this.admins.findById(claims.sub);
      if (!admin || !admin.isActive) throw Errors.unauthenticated('ACCOUNT_UNAVAILABLE', 'Account is not available');
      return { kind: 'admin', adminId: admin.id, role: admin.role };
    }

    const user = await this.users.findById(claims.sub);
    if (!user || user.status === 'DELETED') throw Errors.unauthenticated('ACCOUNT_UNAVAILABLE', 'Account is not available');
    if (user.status === 'SUSPENDED') throw Errors.forbidden('ACCOUNT_SUSPENDED', 'This account has been suspended');
    return { kind: 'user', userId: user.id, isProvider: isActiveProvider(user) };
  }
}
