import type { AdminRole } from '../../../shared/domain/enums';

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

/** Port: verifies a Google ID token from the mobile app. */
export abstract class GoogleIdTokenVerifier {
  /** Throws AppError UNAUTHENTICATED if the token is invalid. */
  abstract verify(idToken: string): Promise<GoogleIdentity>;
}

export type Realm = 'user' | 'admin';

export interface AccessClaims {
  sub: string;
  realm: Realm;
  /** Session family id; lets us revoke all tokens from one sign-in. */
  sid: string;
  role?: AdminRole;
}

/** Port: signs and verifies short-lived access tokens. */
export abstract class AccessTokenService {
  abstract sign(claims: AccessClaims): Promise<string>;
  /** Returns null when the token is invalid or expired. */
  abstract verify(token: string): Promise<AccessClaims | null>;
  abstract readonly ttlSeconds: number;
}

export interface StoredSession {
  id: string;
  subjectId: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Port: refresh-token sessions for one realm. Only token hashes are stored. */
export abstract class SessionStore {
  abstract create(
    realm: Realm,
    input: { subjectId: string; tokenHash: string; familyId: string; expiresAt: Date; userAgent?: string; ipAddress?: string },
  ): Promise<void>;
  abstract findByHash(realm: Realm, tokenHash: string): Promise<StoredSession | null>;
  /** Atomically revokes the session if still active. Returns false if it was already revoked (reuse). */
  abstract revokeIfActive(realm: Realm, sessionId: string): Promise<boolean>;
  abstract revokeFamily(realm: Realm, familyId: string): Promise<void>;
  abstract revokeAllForSubject(realm: Realm, subjectId: string): Promise<void>;
  abstract deleteExpired(before: Date): Promise<number>;
}

export abstract class PasswordHasher {
  abstract hash(plain: string): Promise<string>;
  abstract verify(hash: string, plain: string): Promise<boolean>;
  abstract needsRehash(hash: string): boolean;
}
