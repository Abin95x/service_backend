import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AdminRole } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import {
  IS_PUBLIC,
  Principal,
  REQUIRED_ADMIN_ROLES,
  REQUIRED_USER_ROLE,
} from '../../../shared/presentation/http/auth.decorators';
import { PrincipalResolver } from '../application/principal-resolver';

/**
 * Global guard, applied to every HTTP route (server-side role guard).
 * - @Public(): no token needed.
 * - @AdminOnly(...roles): admin realm, optionally restricted to roles.
 * - default: user realm (mobile app). @ProviderOnly() additionally requires an active provider.
 * The principal is re-read from the database on each request, so suspensions apply immediately.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: PrincipalResolver,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { principal?: Principal }>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw Errors.unauthenticated();

    const adminRoles = this.reflector.getAllAndOverride<AdminRole[] | undefined>(REQUIRED_ADMIN_ROLES, targets);
    const expectedRealm = adminRoles ? 'admin' : 'user';
    const principal = await this.resolver.resolve(token, expectedRealm);

    if (principal.kind === 'admin') {
      if (adminRoles && adminRoles.length > 0 && !adminRoles.includes(principal.role)) throw Errors.forbidden();
    } else {
      const needsProvider = this.reflector.getAllAndOverride<string>(REQUIRED_USER_ROLE, targets) === 'provider';
      if (needsProvider && !principal.isProvider) {
        throw Errors.forbidden('PROVIDER_REQUIRED', 'Only approved service providers can do this');
      }
    }
    req.principal = principal;
    return true;
  }
}
