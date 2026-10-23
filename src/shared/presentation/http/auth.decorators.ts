import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AdminRole } from '../../domain/enums';

/** Who is calling. Users and admins are separate realms. */
export type Principal =
  | { kind: 'user'; userId: string; isProvider: boolean }
  | { kind: 'admin'; adminId: string; role: AdminRole };

export type UserPrincipal = Extract<Principal, { kind: 'user' }>;
export type AdminPrincipal = Extract<Principal, { kind: 'admin' }>;

export const IS_PUBLIC = 'auth:isPublic';
export const REQUIRED_REALM = 'auth:realm';
export const REQUIRED_USER_ROLE = 'auth:userRole';
export const REQUIRED_ADMIN_ROLES = 'auth:adminRoles';

/** No token required. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Mobile user endpoints (users and providers). */
export const UserOnly = () => SetMetadata(REQUIRED_REALM, 'user');

/** Only approved, active providers. */
export const ProviderOnly = () => SetMetadata(REQUIRED_USER_ROLE, 'provider');

/** Admin panel endpoints. With no roles given, any admin role is allowed. */
export const AdminOnly = (...roles: AdminRole[]) => SetMetadata(REQUIRED_ADMIN_ROLES, roles);

export const CurrentPrincipal = createParamDecorator((_: unknown, ctx: ExecutionContext): Principal => {
  return ctx.switchToHttp().getRequest().principal;
});

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): UserPrincipal => {
  return ctx.switchToHttp().getRequest().principal;
});

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminPrincipal => {
  return ctx.switchToHttp().getRequest().principal;
});

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export const ReqMeta = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestMeta => {
  const req = ctx.switchToHttp().getRequest();
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
});
