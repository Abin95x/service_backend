import type { AustralianState, ProviderStatus, UserStatus } from '../../../shared/domain/enums';

export interface User {
  id: string;
  googleSub: string | null;
  email: string | null;
  name: string;
  photoKey: string | null;
  phone: string | null;
  suburb: string | null;
  state: AustralianState | null;
  postcode: string | null;
  timezone: string;
  status: UserStatus;
  createdAt: Date;
  /** Present once a provider application has been approved. */
  provider: { status: ProviderStatus } | null;
}

export interface NewUser {
  googleSub: string;
  email: string;
  name: string;
}

export interface ProfileUpdate {
  name?: string;
  phone?: string | null;
  suburb?: string | null;
  state?: AustralianState | null;
  postcode?: string | null;
  timezone?: string;
  photoKey?: string | null;
}

export const isActiveProvider = (u: Pick<User, 'status' | 'provider'>) =>
  u.status === 'ACTIVE' && u.provider?.status === 'ACTIVE';

export abstract class UserRepository {
  abstract findById(id: string): Promise<User | null>;
  abstract findByGoogleSub(sub: string): Promise<User | null>;
  abstract create(input: NewUser): Promise<User>;
  abstract update(id: string, data: ProfileUpdate): Promise<User>;
  abstract setStatus(id: string, status: 'ACTIVE' | 'SUSPENDED', reason: string | null): Promise<User>;
  abstract touchLastSeen(id: string): Promise<void>;
}
