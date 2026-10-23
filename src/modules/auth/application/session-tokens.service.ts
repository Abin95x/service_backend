import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import type { AdminRole } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { BreachResponseService } from '../../security/application/breach-response.service';
import { AccessTokenService, Realm, SessionStore } from './auth.ports';

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

/**
 * Issues access + refresh tokens and rotates refresh tokens.
 * Reusing an already-rotated refresh token revokes the whole session family
 * (likely token theft) and records a security incident.
 */
@Injectable()
export class SessionTokens {
  constructor(
    private readonly access: AccessTokenService,
    private readonly sessions: SessionStore,
    private readonly breach: BreachResponseService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async issue(realm: Realm, subjectId: string, meta: ClientMeta, role?: AdminRole, familyId: string = randomUUID()): Promise<TokenPair> {
    const refreshToken = randomBytes(48).toString('base64url');
    const ttlDays = realm === 'admin' ? this.config.ADMIN_REFRESH_TOKEN_TTL_DAYS : this.config.REFRESH_TOKEN_TTL_DAYS;
    const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);
    await this.sessions.create(realm, {
      subjectId,
      tokenHash: this.hash(refreshToken),
      familyId,
      expiresAt,
      userAgent: meta.userAgent?.slice(0, 500),
      ipAddress: meta.ip,
    });
    const accessToken = await this.access.sign({ sub: subjectId, realm, sid: familyId, role });
    return {
      accessToken,
      accessTokenExpiresIn: this.access.ttlSeconds,
      refreshToken,
      refreshTokenExpiresAt: expiresAt.toISOString(),
    };
  }

  /** Returns the subject id and a new token pair. `resolveRole` re-reads the admin role so changes apply on refresh. */
  async rotate(
    realm: Realm,
    refreshToken: string,
    meta: ClientMeta,
    checkSubject: (subjectId: string) => Promise<{ role?: AdminRole }>,
  ): Promise<{ subjectId: string; tokens: TokenPair }> {
    const session = await this.sessions.findByHash(realm, this.hash(refreshToken));
    if (!session) throw Errors.unauthenticated('INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');

    if (session.revokedAt || !(await this.sessions.revokeIfActive(realm, session.id))) {
      await this.sessions.revokeFamily(realm, session.familyId);
      await this.breach.report({
        type: 'refresh_token_reuse',
        severity: 'LOW',
        summary: `A rotated ${realm} refresh token was reused; session family revoked.`,
        details: { realm, subjectId: session.subjectId, familyId: session.familyId, ip: meta.ip },
      });
      throw Errors.unauthenticated('INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');
    }
    if (session.expiresAt < new Date()) {
      throw Errors.unauthenticated('INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');
    }

    const { role } = await checkSubject(session.subjectId);
    const tokens = await this.issue(realm, session.subjectId, meta, role, session.familyId);
    return { subjectId: session.subjectId, tokens };
  }

  async revoke(realm: Realm, refreshToken: string) {
    const session = await this.sessions.findByHash(realm, this.hash(refreshToken));
    if (session) await this.sessions.revokeFamily(realm, session.familyId);
  }

  revokeAll(realm: Realm, subjectId: string) {
    return this.sessions.revokeAllForSubject(realm, subjectId);
  }

  /** Keyed hash so a leaked sessions table can't be used to forge lookups. */
  private hash(token: string) {
    return createHmac('sha256', this.config.JWT_REFRESH_SECRET).update(token).digest('hex');
  }
}
