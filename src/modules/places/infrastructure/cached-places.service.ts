import { Inject, Injectable } from '@nestjs/common';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PlaceAddress, PlacesService, PlaceSuggestion } from '../application/places.port';

/** The provider that actually answers (Geoapify or Google), chosen by PLACES_PROVIDER. */
export const UPSTREAM_PLACES = Symbol('UPSTREAM_PLACES');

/** Serves repeated address searches from the cache, so they don't call (and bill) the provider again. */
@Injectable()
export class CachedPlacesService extends PlacesService {
  constructor(
    @Inject(UPSTREAM_PLACES) private readonly upstream: PlacesService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  autocomplete(input: string, sessionToken: string): Promise<PlaceSuggestion[]> {
    return this.cache.wrap(CacheKeys.placeAutocomplete(input), CacheTtl.places, () => this.upstream.autocomplete(input, sessionToken));
  }

  details(placeId: string, sessionToken: string): Promise<PlaceAddress | null> {
    return this.cache.wrap(CacheKeys.placeDetails(placeId), CacheTtl.places, () => this.upstream.details(placeId, sessionToken));
  }
}
