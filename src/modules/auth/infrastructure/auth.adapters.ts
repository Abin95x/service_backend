import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import { Errors } from '../../../shared/domain/errors';
import { AccessClaims, AccessTokenService, GoogleIdentity, GoogleIdTokenVerifier, PasswordHasher } from '../application/auth.ports';

@Injectable()
export class GoogleAuthLibraryVerifier extends GoogleIdTokenVerifier {
  private readonly client = new OAuth2Client();
  private readonly audiences: string[];

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super();
    this.audiences = config.GOOGLE_CLIENT_ID;
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.audiences });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email) throw new Error('missing claims');
      return { sub: p.sub, email: p.email.toLowerCase(), emailVerified: p.email_verified === true, name: p.name ?? p.email.split('@')[0] };
    } catch {
      throw Errors.unauthenticated('INVALID_GOOGLE_TOKEN', 'Google sign-in failed. Please try again.');
    }
  }
}

@Injectable()
export class JwtAccessTokenService extends AccessTokenService {
  readonly ttlSeconds: number;

  constructor(
    private readonly jwt: JwtService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super();
    this.ttlSeconds = config.JWT_ACCESS_TTL_SECONDS;
  }

  sign(claims: AccessClaims) {
    return this.jwt.signAsync(claims, {
      secret: this.config.JWT_ACCESS_SECRET,
      expiresIn: this.ttlSeconds,
      algorithm: 'HS256',
      issuer: 'service-marketplace',
      audience: claims.realm,
    });
  }

  async verify(token: string): Promise<AccessClaims | null> {
    try {
      const c = await this.jwt.verifyAsync<AccessClaims>(token, {
        secret: this.config.JWT_ACCESS_SECRET,
        algorithms: ['HS256'],
        issuer: 'service-marketplace',
        audience: ['user', 'admin'],
      });
      return c.realm === 'user' || c.realm === 'admin' ? c : null;
    } catch {
      return null;
    }
  }
}

/** argon2id for new hashes; still verifies legacy bcrypt hashes and flags them for rehash. */
@Injectable()
export class Argon2PasswordHasher extends PasswordHasher {
  hash(plain: string) {
    return argon2.hash(plain, { type: argon2.argon2id });
  }

  async verify(hash: string, plain: string) {
    if (hash.startsWith('$2')) return bcrypt.compare(plain, hash);
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  needsRehash(hash: string) {
    return !hash.startsWith('$argon2id$');
  }
}
