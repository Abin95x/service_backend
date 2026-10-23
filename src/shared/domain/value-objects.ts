import { parsePhoneNumberFromString } from 'libphonenumber-js';

// ---------------------------------------------------------------------------
// ABN — 11 digits with the ATO weighted checksum
// https://abr.business.gov.au/Help/AbnFormat
// ---------------------------------------------------------------------------
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

export function normaliseAbn(input: string): string {
  return input.replace(/\s+/g, '');
}

export function isValidAbn(input: string): boolean {
  const abn = normaliseAbn(input);
  if (!/^\d{11}$/.test(abn)) return false;
  const digits = abn.split('').map(Number);
  digits[0] -= 1;
  const sum = digits.reduce((acc, d, i) => acc + d * ABN_WEIGHTS[i], 0);
  return sum % 89 === 0;
}

// ---------------------------------------------------------------------------
// Phone — accept "04xx xxx xxx", "+61 4xx xxx xxx" etc., store as E.164.
// ---------------------------------------------------------------------------
export function toAustralianE164(input: string): string | null {
  const phone = parsePhoneNumberFromString(input, 'AU');
  if (!phone || phone.country !== 'AU' || !phone.isValid()) return null;
  return phone.number; // +61XXXXXXXXX
}

// ---------------------------------------------------------------------------
// Postcode — 4 digits
// ---------------------------------------------------------------------------
export const POSTCODE_REGEX = /^\d{4}$/;

// ---------------------------------------------------------------------------
// Money — integer AUD cents
// ---------------------------------------------------------------------------
export function formatAud(cents: number, includesGst: boolean): string {
  const dollars = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(cents / 100);
  return `${dollars} ${includesGst ? 'incl. GST' : 'excl. GST'}`;
}

// ---------------------------------------------------------------------------
// Approximate location for public job listings.
// Snaps to a ~1.1 km grid and adds a stable per-job offset (up to ~300 m),
// so the public map circle never centres on the actual address.
// ---------------------------------------------------------------------------
export function approximateLocation(lat: number, lng: number, seed: string): { lat: number; lng: number } {
  const grid = 0.01;
  const snap = (v: number) => Math.round(v / grid) * grid;
  const h = hash32(seed);
  const jitterLat = (((h & 0xffff) / 0xffff) * 2 - 1) * 0.003;
  const jitterLng = ((((h >>> 16) & 0xffff) / 0xffff) * 2 - 1) * 0.003;
  const round5 = (v: number) => Math.round(v * 1e5) / 1e5;
  return { lat: round5(snap(lat) + jitterLat), lng: round5(snap(lng) + jitterLng) };
}

function hash32(s: string): number {
  // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
