import { Injectable } from '@nestjs/common';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PlaceAddress, PlacesService, PlaceSuggestion } from '../application/places.port';
import { GooglePlacesService } from './google-places.service';

/** Serves repeated address searches from the cache, so they don't call (and bill) Google again. */
@Injectable()
export class CachedPlacesService extends PlacesService {
  constructor(
    private readonly google: GooglePlacesService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  autocomplete(input: string, sessionToken: string): Promise<PlaceSuggestion[]> {
    return this.cache.wrap(CacheKeys.placeAutocomplete(input), CacheTtl.places, () => this.google.autocomplete(input, sessionToken));
  }

  details(placeId: string, sessionToken: string): Promise<PlaceAddress | null> {
    return this.cache.wrap(CacheKeys.placeDetails(placeId), CacheTtl.places, () => this.google.details(placeId, sessionToken));
  }
}
