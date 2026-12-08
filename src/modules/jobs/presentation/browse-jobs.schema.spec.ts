import { browseJobsSchema } from './browse-jobs.schema';

const ok = (q: Record<string, string>) => browseJobsSchema.safeParse(q).success;

describe('browseJobsSchema (radius search)', () => {
  it('accepts no location at all', () => {
    expect(browseJobsSchema.parse({}).near).toBeUndefined();
  });

  it('accepts lat, lng and radiusKm together', () => {
    expect(ok({ lat: '-33.8', lng: '151.2', radiusKm: '10' })).toBe(true);
  });

  it('defaults the radius to 25 km when only lat and lng are sent', () => {
    expect(browseJobsSchema.parse({ lat: '-33.8', lng: '151.2' }).near).toEqual({ lat: -33.8, lng: 151.2, radiusKm: 25 });
  });

  it('rejects lat without lng', () => {
    expect(ok({ lat: '-33.8' })).toBe(false);
  });

  it('rejects radiusKm without a point', () => {
    expect(ok({ radiusKm: '5' })).toBe(false);
  });

  it('rejects a radius outside 1–100 km', () => {
    expect(ok({ lat: '-33.8', lng: '151.2', radiusKm: '0.5' })).toBe(false);
    expect(ok({ lat: '-33.8', lng: '151.2', radiusKm: '101' })).toBe(false);
  });
});
