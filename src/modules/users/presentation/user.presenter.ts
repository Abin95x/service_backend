import { Injectable } from '@nestjs/common';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { User } from '../domain/user';

/** Shapes user data for API responses. Other users only ever see the public view. */
@Injectable()
export class UserPresenter {
  constructor(private readonly storage: ObjectStorage) {}

  photoUrl(key: string | null) {
    return key ? this.storage.publicUrl(key) : null;
  }

  me(u: User) {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      photoUrl: this.photoUrl(u.photoKey),
      phone: u.phone,
      suburb: u.suburb,
      state: u.state,
      postcode: u.postcode,
      timezone: u.timezone,
      status: u.status,
      isProvider: u.status === 'ACTIVE' && u.provider?.status === 'ACTIVE',
      providerStatus: u.provider?.status ?? null,
      createdAt: u.createdAt,
    };
  }

  /** What another user can see. No email or phone. */
  public(u: { id: string; name: string; photoKey: string | null; suburb?: string | null; state?: string | null }) {
    return { id: u.id, name: u.name, photoUrl: this.photoUrl(u.photoKey), suburb: u.suburb ?? null, state: u.state ?? null };
  }
}
