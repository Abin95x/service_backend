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
  state: AustralianState;
  postcode: string;
  lat: number;
  lng: number;
}

/** Port: address search restricted to Australia. */
export abstract class PlacesService {
  abstract autocomplete(input: string, sessionToken: string): Promise<PlaceSuggestion[]>;
  /** Returns null when the place is not a complete Australian street address. */
  abstract details(placeId: string, sessionToken: string): Promise<PlaceAddress | null>;
}
