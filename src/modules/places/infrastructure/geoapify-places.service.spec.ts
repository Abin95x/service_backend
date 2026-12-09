import { AppConfig } from '../../../shared/config/app-config';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { GeoapifyPlacesService, toAddress } from './geoapify-places.service';

describe('toAddress (Geoapify)', () => {
  it('maps an Australian street address', () => {
    const a = toAddress(
      {
        place_id: 'abc123',
        formatted: '12 Crown Street, Surry Hills NSW 2010, Australia',
        address_line1: '12 Crown Street',
        housenumber: '12',
        street: 'Crown Street',
        suburb: 'Surry Hills',
        city: 'Sydney',
        state: 'New South Wales',
        state_code: 'NSW',
        postcode: '2010',
        lat: -33.88,
        lon: 151.21,
      },
      'fallback-id',
    );
    expect(a).toEqual({
      placeId: 'abc123',
      formattedAddress: '12 Crown Street, Surry Hills NSW 2010, Australia',
      streetLine1: '12 Crown Street',
      streetLine2: null,
      suburb: 'Surry Hills',
      state: 'NSW',
      postcode: '2010',
      lat: -33.88,
      lng: 151.21,
    });
  });

  it('falls back to city, full state name and the first formatted part', () => {
    const a = toAddress({ formatted: 'Somewhere Road, Townsville QLD', city: 'Townsville', state: 'Queensland', lat: 1, lon: 2 }, 'id-1');
    expect(a).toMatchObject({ placeId: 'id-1', streetLine1: 'Somewhere Road', suburb: 'Townsville', state: 'Queensland', postcode: '' });
  });

  it('returns null without coordinates', () => {
    expect(toAddress({ formatted: 'Nowhere' }, 'id-2')).toBeNull();
  });
});

describe('GeoapifyPlacesService', () => {
  // Shape of a real autocomplete result for a house-number address (an OpenAddresses point).
  const houseResult = {
    place_id: '51d4f9a69fe6e66240594a22a06758f040c0c00203',
    formatted: '12 Crown Street, Darlinghurst NSW 2010, Australia',
    address_line1: '12 Crown Street',
    address_line2: 'Darlinghurst NSW 2010, Australia',
    housenumber: '12',
    street: 'Crown Street',
    suburb: 'Darlinghurst',
    city: 'Sydney',
    state_code: 'NSW',
    postcode: '2010',
    lat: -33.8777,
    lon: 151.2157,
  };
  const cache = { set: jest.fn() } as unknown as CacheService; // no Redis
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('details() reuses the autocomplete result, since place-details is empty for house numbers', async () => {
    const svc = new GeoapifyPlacesService({ GEOAPIFY_API_KEY: 'k' } as AppConfig, cache);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ results: [houseResult] })));

    const suggestions = await svc.autocomplete('12 crown st');
    expect(suggestions).toEqual([{ placeId: houseResult.place_id, mainText: '12 Crown Street', secondaryText: 'Darlinghurst NSW 2010, Australia' }]);

    const address = await svc.details(houseResult.place_id);
    expect(address).toMatchObject({ streetLine1: '12 Crown Street', suburb: 'Darlinghurst', state: 'NSW', postcode: '2010' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('details() falls back to place-details for an unknown id', async () => {
    const svc = new GeoapifyPlacesService({ GEOAPIFY_API_KEY: 'k' } as AppConfig, cache);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ type: 'FeatureCollection', features: [] })));
    expect(await svc.details('unknown-place-id')).toBeNull();
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v2/place-details?id=unknown-place-id');
  });
});
