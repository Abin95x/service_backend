import type { AdminRole } from '../../../shared/domain/enums';

export interface Admin {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  failedLoginCount: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export type AdminWithHash = Admin & { passwordHash: string };

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

export abstract class AdminRepository {
  abstract findById(id: string): Promise<Admin | null>;
  abstract findByEmailWithHash(email: string): Promise<AdminWithHash | null>;
  abstract list(): Promise<Admin[]>;
  abstract create(input: { email: string; name: string; role: AdminRole; passwordHash: string }): Promise<Admin>;
  abstract update(id: string, data: Partial<Pick<Admin, 'name' | 'role' | 'isActive'>> & { passwordHash?: string }): Promise<Admin>;
  abstract recordFailedLogin(id: string, lockUntil: Date | null): Promise<number>;
  abstract recordSuccessfulLogin(id: string, newHash?: string): Promise<void>;
}
