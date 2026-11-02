import { Injectable } from '@nestjs/common';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { AbnDetails, AbnLookup } from '../application/abn-lookup.port';
import { AbrAbnLookup } from './abr-abn-lookup';

/**
 * Caches ABN Lookup answers. "Not found" is kept for less time, since a new ABN can take a while
 * to appear. Lookup failures are never cached. Admins still review every application.
 */
@Injectable()
export class CachedAbnLookup extends AbnLookup {
  constructor(
    private readonly abr: AbrAbnLookup,
    private readonly cache: CacheService,
  ) {
    super();
  }

  lookup(abn: string): Promise<AbnDetails | null> {
    return this.cache.wrap(CacheKeys.abn(abn), (found) => (found ? CacheTtl.abnFound : CacheTtl.abnNotFound), () => this.abr.lookup(abn));
  }
}
