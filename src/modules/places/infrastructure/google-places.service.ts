import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import { Errors } from '../../../shared/domain/errors';
import { PlaceAddress, PlacesService, PlaceSuggestion } from '../application/places.port';

interface AddressComponent {
  longText: string;
  shortText: string;
  types: string[];
}

/** Google Places API (New). The API key never leaves the server. */
@Injectable()
export class GooglePlacesService extends PlacesService {
  private readonly logger = new Logger(GooglePlacesService.name);
  private readonly key: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super();
    this.key = config.GOOGLE_MAPS_API_KEY ?? '';
  }

  async autocomplete(input: string, sessionToken: string): Promise<PlaceSuggestion[]> {
    const body = await this.call('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input, sessionToken, languageCode: 'en' }),
    });
    const suggestions = (body.suggestions ?? []) as Array<{
      placePrediction?: { placeId: string; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } }; text?: { text: string } };
    }>;
    return suggestions
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p) => ({
        placeId: p.placeId,
        mainText: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
        secondaryText: p.structuredFormat?.secondaryText?.text ?? '',
      }));
  }

  async details(placeId: string, sessionToken: string): Promise<PlaceAddress | null> {
    const url = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`);
    url.searchParams.set('sessionToken', sessionToken);
    url.searchParams.set('languageCode', 'en');
    const body = await this.call(url.toString(), {
      headers: { 'X-Goog-FieldMask': 'id,formattedAddress,addressComponents,location' },
    });
    const parts = (body.addressComponents ?? []) as AddressComponent[];
    const get = (type: string, short = false) => {
      const c = parts.find((p) => p.types.includes(type));
      return c ? (short ? c.shortText : c.longText) : undefined;
    };
    // Any country. Only coordinates are required; the rest falls back to what Google has.
    const location = body.location as { latitude: number; longitude: number } | undefined;
    if (!location) return null;
    const route = get('route');
    const suburb =
      get('locality') ?? get('sublocality') ?? get('sublocality_level_1') ?? get('postal_town') ?? get('administrative_area_level_2') ?? '';
    const state = get('administrative_area_level_1', true) ?? get('country') ?? '';
    const postcode = get('postal_code') ?? '';
    const number = get('street_number');
    const unit = get('subpremise');
    return {
      placeId: (body.id as string) ?? placeId,
      formattedAddress: (body.formattedAddress as string) ?? '',
      streetLine1: [unit ? `${unit}/` : '', number ? `${number} ` : '', route ?? ''].join('').trim() || ((body.formattedAddress as string) ?? '').split(',')[0],
      streetLine2: null,
      suburb,
      state,
      postcode,
      lat: location.latitude,
      lng: location.longitude,
    };
  }

  private async call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), 'X-Goog-Api-Key': this.key },
        signal: AbortSignal.timeout(6000),
      });
    } catch (err) {
      this.logger.warn(`Places request failed: ${(err as Error).message}`);
      throw Errors.upstream('PLACES_UNAVAILABLE', 'Address search is unavailable right now');
    }
    if (!res.ok) {
      this.logger.warn(`Places HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      throw Errors.upstream('PLACES_UNAVAILABLE', 'Address search is unavailable right now');
    }
    return (await res.json()) as Record<string, unknown>;
  }
}
