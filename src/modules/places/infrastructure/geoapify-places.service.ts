import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import { Errors } from '../../../shared/domain/errors';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PlaceAddress, PlacesService, PlaceSuggestion } from '../application/places.port';

/** The address fields Geoapify returns on autocomplete results and place-details features. */
interface GeoapifyAddress {
  place_id?: string;
  formatted?: string;
  address_line1?: string;
  address_line2?: string;
  housenumber?: string;
  street?: string;
  suburb?: string;
  district?: string;
  city?: string;
  county?: string;
  state?: string;
  state_code?: string;
  postcode?: string;
  country?: string;
  lat?: number;
  lon?: number;
}

const BASE = 'https://api.geoapify.com';
const RECENT_MAX = 2_000;

/**
 * Geoapify (OpenStreetMap + OpenAddresses data). Free plan: 3,000 requests/day, commercial use
 * allowed with attribution. The API key never leaves the server. Session tokens are ignored:
 * Geoapify bills per request.
 */
@Injectable()
export class GeoapifyPlacesService extends PlacesService {
  private readonly logger = new Logger(GeoapifyPlacesService.name);
  private readonly key: string;
  /**
   * Addresses from recent autocomplete results, by place_id. Geoapify's place-details returns nothing
   * for house-number addresses (OpenAddresses points), so picking one must reuse the search result.
   * Kept in memory as well as Redis, so this works without REDIS_URL (one server instance).
   */
  private readonly recent = new Map<string, { address: PlaceAddress; expires: number }>();

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly cache: CacheService,
  ) {
    super();
    this.key = config.GEOAPIFY_API_KEY ?? '';
  }

  async autocomplete(input: string): Promise<PlaceSuggestion[]> {
    const url = new URL(`${BASE}/v1/geocode/autocomplete`);
    url.searchParams.set('text', input);
    url.searchParams.set('format', 'json');
    url.searchParams.set('lang', 'en');
    url.searchParams.set('limit', '5');
    url.searchParams.set('bias', 'countrycode:au'); // prefer Australian results; other countries still match
    const body = await this.call(url);
    const results = ((body.results ?? []) as GeoapifyAddress[]).filter((r) => r.place_id);

    // Autocomplete results already carry the full address: remember them for details().
    // The Redis entry is the one CachedPlacesService.details reads, so a pick needs no second request.
    await Promise.all(
      results.map((r) => {
        const address = toAddress(r, r.place_id!);
        if (!address) return undefined;
        this.remember(r.place_id!, address);
        return this.cache.set(CacheKeys.placeDetails(r.place_id!), { v: address }, CacheTtl.places);
      }),
    );

    return results.map((r) => ({
      placeId: r.place_id!,
      mainText: r.address_line1 ?? r.formatted ?? '',
      secondaryText: r.address_line2 ?? '',
    }));
  }

  async details(placeId: string): Promise<PlaceAddress | null> {
    const recent = this.recent.get(placeId);
    if (recent && recent.expires > Date.now()) return recent.address;

    const url = new URL(`${BASE}/v2/place-details`);
    url.searchParams.set('id', placeId);
    url.searchParams.set('features', 'details');
    url.searchParams.set('lang', 'en');
    const body = await this.call(url);
    const feature = ((body.features ?? []) as Array<{ properties?: GeoapifyAddress; geometry?: { type: string; coordinates: unknown } }>)[0];
    if (!feature?.properties) return null;
    const props = { ...feature.properties };
    // Fall back to the geometry when the properties lack coordinates.
    if ((props.lat === undefined || props.lon === undefined) && feature.geometry?.type === 'Point') {
      const [lon, lat] = feature.geometry.coordinates as [number, number];
      props.lat ??= lat;
      props.lon ??= lon;
    }
    return toAddress(props, placeId);
  }

  private remember(placeId: string, address: PlaceAddress) {
    this.recent.delete(placeId); // re-insert so the newest entries are last
    this.recent.set(placeId, { address, expires: Date.now() + CacheTtl.places * 1000 });
    while (this.recent.size > RECENT_MAX) this.recent.delete(this.recent.keys().next().value!);
  }

  private async call(url: URL): Promise<Record<string, unknown>> {
    url.searchParams.set('apiKey', this.key);
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    } catch (err) {
      this.logger.warn(`Geoapify request failed: ${(err as Error).message}`);
      throw Errors.upstream('PLACES_UNAVAILABLE', 'Address search is unavailable right now');
    }
    if (!res.ok) {
      this.logger.warn(`Geoapify HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      throw Errors.upstream('PLACES_UNAVAILABLE', 'Address search is unavailable right now');
    }
    return (await res.json()) as Record<string, unknown>;
  }
}

/** Any country. Only coordinates are required; the rest falls back to what Geoapify has. */
export function toAddress(p: GeoapifyAddress, placeId: string): PlaceAddress | null {
  if (typeof p.lat !== 'number' || typeof p.lon !== 'number') return null;
  const formatted = p.formatted ?? '';
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  return {
    placeId: p.place_id ?? placeId,
    formattedAddress: formatted,
    streetLine1: street || p.address_line1 || formatted.split(',')[0],
    streetLine2: null,
    // In Australia Geoapify's `suburb` is the suburb and `city` is often the wider metro area.
    suburb: p.suburb ?? p.city ?? p.district ?? p.county ?? '',
    state: p.state_code ?? p.state ?? p.country ?? '',
    postcode: p.postcode ?? '',
    lat: p.lat,
    lng: p.lon,
  };
}
