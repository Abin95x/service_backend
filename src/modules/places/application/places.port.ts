import type { AustralianState } from '../../../shared/domain/enums';

export interface PlaceSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
}

export interface PlaceAddress {
  placeId: string;
  formattedAddress: string;
  streetLine1: string;
  streetLine2: string | null;
  suburb: string;
  state: string;
  postcode: string;
  lat: number;
  lng: number;
}

/** Port: address search (any country). */
export abstract class PlacesService {
  abstract autocomplete(input: string, sessionToken: string): Promise<PlaceSuggestion[]>;
  /** Returns null when the place is not a usable street address. */
  abstract details(placeId: string, sessionToken: string): Promise<PlaceAddress | null>;
}
