import { createHash } from 'node:crypto';

/** All cache keys in one place, so writers and invalidators agree. */
export const CacheKeys = {
  /** Account status used by the auth guard on every request. */
  userAccess: (userId: string) => `auth:user:${userId}`,
  adminAccess: (adminId: string) => `auth:admin:${adminId}`,
  categories: 'categories:all',
  currentLegalDocuments: 'legal:current',
  unreadNotifications: (userId: string) => `notifications:unread:${userId}`,
  placeAutocomplete: (input: string) => `places:autocomplete:${hash(input.trim().toLowerCase().replace(/\s+/g, ' '))}`,
  placeDetails: (placeId: string) => `places:details:${hash(placeId)}`,
  abn: (abn: string) => `abn:${abn}`,
};

/** How long each kind of entry lives, in seconds. Writes also clear entries, so these are upper bounds. */
export const CacheTtl = {
  access: 60,
  categories: 600,
  legal: 600,
  unreadNotifications: 300,
  // Google's terms limit how long Places results may be stored; keep this short.
  places: 3_600,
  abnFound: 12 * 3_600,
  abnNotFound: 3_600,
};

const hash = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 32);
