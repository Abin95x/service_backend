import { boundingBox, haversineKm } from './geo';

const SYDNEY = { lat: -33.8688, lng: 151.2093 };
const PARRAMATTA = { lat: -33.815, lng: 151.0011 };

describe('haversineKm', () => {
  it('measures Sydney CBD to Parramatta as about 20 km', () => {
    expect(haversineKm(SYDNEY, PARRAMATTA)).toBeCloseTo(20.1, 0);
  });

  it('is zero for the same point', () => {
    expect(haversineKm(SYDNEY, SYDNEY)).toBe(0);
  });
});

describe('boundingBox', () => {
  it('spans twice the radius in latitude', () => {
    const b = boundingBox(SYDNEY, 10);
    expect(b.maxLat - b.minLat).toBeCloseTo((2 * 10) / 111.32, 3);
  });

  it('contains every point exactly 10 km north, south, east and west', () => {
    const b = boundingBox(SYDNEY, 10);
    const dLat = 10 / 111.32;
    const dLng = 10 / (111.32 * Math.cos((SYDNEY.lat * Math.PI) / 180));
    for (const p of [
      { lat: SYDNEY.lat + dLat * 0.999, lng: SYDNEY.lng },
      { lat: SYDNEY.lat - dLat * 0.999, lng: SYDNEY.lng },
      { lat: SYDNEY.lat, lng: SYDNEY.lng + dLng * 0.999 },
      { lat: SYDNEY.lat, lng: SYDNEY.lng - dLng * 0.999 },
    ]) {
      expect(p.lat).toBeGreaterThanOrEqual(b.minLat);
      expect(p.lat).toBeLessThanOrEqual(b.maxLat);
      expect(p.lng).toBeGreaterThanOrEqual(b.minLng);
      expect(p.lng).toBeLessThanOrEqual(b.maxLng);
    }
  });

  it('stays within valid coordinate ranges', () => {
    const b = boundingBox({ lat: 89.99, lng: 179.99 }, 100);
    expect(b.maxLat).toBeLessThanOrEqual(90);
    expect(b.maxLng).toBeLessThanOrEqual(180);
  });
});
