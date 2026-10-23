import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { Errors } from '../../../shared/domain/errors';
import { LegalService } from '../../legal/application/legal.use-cases';
import { User, UserRepository } from '../../users/domain/user';
import { GoogleIdTokenVerifier } from './auth.ports';
import { ClientMeta, SessionTokens, TokenPair } from './session-tokens.service';

export interface GoogleSignInInput {
  idToken: string;
  /** Required for new accounts: ids of the current Terms and Privacy Policy. */
  acceptedLegalDocumentIds?: string[];
}

export interface SignInResult {
  user: User;
  tokens: TokenPair;
  isNewUser: boolean;
  /** Newer legal versions the user still needs to accept. */
  pendingLegalDocuments: Awaited<ReturnType<LegalService['pendingFor']>>;
}

@Injectable()
export class UserAuthUseCases {
  constructor(
    private readonly google: GoogleIdTokenVerifier,
    private readonly users: UserRepository,
    private readonly legal: LegalService,
    private readonly tokens: SessionTokens,
    private readonly uow: UnitOfWork,
  ) {}

  async signInWithGoogle(input: GoogleSignInInput, meta: ClientMeta): Promise<SignInResult> {
    const identity = await this.google.verify(input.idToken);
    if (!identity.emailVerified) throw Errors.unauthenticated('EMAIL_NOT_VERIFIED', 'Your Google email is not verified');
    const acceptance = { ipAddress: meta.ip, userAgent: meta.userAgent };

    const existing = await this.users.findByGoogleSub(identity.sub);
    if (existing) {
      if (existing.status === 'SUSPENDED') throw Errors.forbidden('ACCOUNT_SUSPENDED', 'This account has been suspended');
      if (input.acceptedLegalDocumentIds?.length) {
        await this.legal.accept(existing.id, input.acceptedLegalDocumentIds, acceptance);
      }
      const tokens = await this.tokens.issue('user', existing.id, meta);
      return { user: existing, tokens, isNewUser: false, pendingLegalDocuments: await this.legal.pendingFor(existing.id) };
    }

    // New account: Terms and Privacy Policy must be accepted at signup.
    if (!input.acceptedLegalDocumentIds?.length) {
      throw Errors.unprocessable('LEGAL_ACCEPTANCE_REQUIRED', 'You must accept the Terms of Service and Privacy Policy', {
        documents: await this.legal.current(),
      });
    }
    const user = await this.uow.run(async () => {
      const created = await this.users.create({ googleSub: identity.sub, email: identity.email, name: identity.name });
      await this.legal.accept(created.id, input.acceptedLegalDocumentIds!, acceptance, true);
      return created;
    });
    const tokens = await this.tokens.issue('user', user.id, meta);
    return { user, tokens, isNewUser: true, pendingLegalDocuments: [] };
  }

  async refresh(refreshToken: string, meta: ClientMeta) {
    const { tokens } = await this.tokens.rotate('user', refreshToken, meta, async (userId) => {
      const user = await this.users.findById(userId);
      if (!user || user.status !== 'ACTIVE') throw Errors.unauthenticated('ACCOUNT_UNAVAILABLE', 'Account is not available');
      return {};
    });
    return tokens;
  }

  logout(refreshToken: string) {
    return this.tokens.revoke('user', refreshToken);
  }
}
