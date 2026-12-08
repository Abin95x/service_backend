// Distance helpers for radius search. Accurate to well under 1% at city scale, which is
// far finer than the ~1 km offset on public job locations.

export interface Point {
  lat: number;
  lng: number;
}

export const EARTH_RADIUS_KM = 6371;
const KM_PER_DEGREE_LAT = 111.32;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export function haversineKm(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Lat/lng box that contains every point within `radiusKm` of `center` (a cheap, indexable prefilter). */
export function boundingBox(center: Point, radiusKm: number) {
  const dLat = radiusKm / KM_PER_DEGREE_LAT;
  const cos = Math.cos(rad(center.lat));
  // Near the poles the box covers every longitude.
  const dLng = cos < 1e-6 ? 180 : radiusKm / (KM_PER_DEGREE_LAT * cos);
  return {
    minLat: Math.max(-90, center.lat - dLat),
    maxLat: Math.min(90, center.lat + dLat),
    minLng: Math.max(-180, center.lng - dLng),
    maxLng: Math.min(180, center.lng + dLng),
  };
}
