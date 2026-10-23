import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Errors } from '../../../shared/domain/errors';
import { BreachResponseService } from '../../security/application/breach-response.service';
import { Admin, AdminRepository, LOCKOUT_MINUTES, MAX_FAILED_LOGINS } from '../../admins/domain/admin';
import { PasswordHasher } from './auth.ports';
import { ClientMeta, SessionTokens, TokenPair } from './session-tokens.service';

const invalid = () => Errors.unauthenticated('INVALID_CREDENTIALS', 'Email or password is incorrect');

@Injectable()
export class AdminAuthUseCases {
  // Verified when the email is unknown, so response time doesn't reveal which emails exist.
  private dummyHash?: Promise<string>;

  constructor(
    private readonly admins: AdminRepository,
    private readonly hasher: PasswordHasher,
    private readonly tokens: SessionTokens,
    private readonly breach: BreachResponseService,
  ) {}

  async login(email: string, password: string, meta: ClientMeta): Promise<{ admin: Admin; tokens: TokenPair }> {
    const admin = await this.admins.findByEmailWithHash(email);
    if (!admin) {
      this.dummyHash ??= this.hasher.hash(randomBytes(16).toString('hex'));
      await this.hasher.verify(await this.dummyHash, password);
      throw invalid();
    }
    if (admin.lockedUntil && admin.lockedUntil > new Date()) {
      throw Errors.forbidden('ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
    }
    const ok = await this.hasher.verify(admin.passwordHash, password);
    if (!ok) {
      const lockUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
      const count = await this.admins.recordFailedLogin(admin.id, lockUntil);
      if (count >= MAX_FAILED_LOGINS) {
        await this.breach.report({
          type: 'admin_account_locked',
          severity: 'LOW',
          summary: `Admin ${admin.email} locked after ${MAX_FAILED_LOGINS} failed logins`,
          details: { adminId: admin.id, ip: meta.ip },
        });
      }
      throw invalid();
    }
    if (!admin.isActive) throw invalid();

    const newHash = this.hasher.needsRehash(admin.passwordHash) ? await this.hasher.hash(password) : undefined;
    await this.admins.recordSuccessfulLogin(admin.id, newHash);
    const tokens = await this.tokens.issue('admin', admin.id, meta, admin.role);
    const { passwordHash: _omit, ...safe } = admin;
    return { admin: safe, tokens };
  }

  async refresh(refreshToken: string, meta: ClientMeta) {
    const { tokens } = await this.tokens.rotate('admin', refreshToken, meta, async (adminId) => {
      const admin = await this.admins.findById(adminId);
      if (!admin || !admin.isActive) throw Errors.unauthenticated('ACCOUNT_UNAVAILABLE', 'Account is not available');
      return { role: admin.role };
    });
    return tokens;
  }

  logout(refreshToken: string) {
    return this.tokens.revoke('admin', refreshToken);
  }
}
