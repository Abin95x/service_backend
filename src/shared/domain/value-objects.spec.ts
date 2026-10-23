import { approximateLocation, formatAud, isValidAbn, toAustralianE164 } from './value-objects';

describe('ABN', () => {
  it('accepts a valid ABN, with or without spaces', () => {
    expect(isValidAbn('51824753556')).toBe(true);
    expect(isValidAbn('51 824 753 556')).toBe(true);
  });
  it('rejects bad checksum and wrong length', () => {
    expect(isValidAbn('51824753557')).toBe(false);
    expect(isValidAbn('1234')).toBe(false);
    expect(isValidAbn('abcdefghijk')).toBe(false);
  });
});

describe('Australian phone', () => {
  it('normalises mobile input to E.164', () => {
    expect(toAustralianE164('0412 345 678')).toBe('+61412345678');
    expect(toAustralianE164('+61 412 345 678')).toBe('+61412345678');
  });
  it('rejects non-AU and invalid numbers', () => {
    expect(toAustralianE164('+1 415 555 0100')).toBeNull();
    expect(toAustralianE164('12345')).toBeNull();
  });
});

describe('formatAud', () => {
  it('formats cents with GST label', () => {
    expect(formatAud(12345, true)).toBe('$123.45 incl. GST');
    expect(formatAud(5000, false)).toBe('$50.00 excl. GST');
  });
});

describe('approximateLocation', () => {
  it('is stable for the same seed and stays within ~1.5 km', () => {
    const a = approximateLocation(-33.8915, 151.2767, 'job-1');
    const b = approximateLocation(-33.8915, 151.2767, 'job-1');
    expect(a).toEqual(b);
    expect(Math.abs(a.lat - -33.8915)).toBeLessThan(0.0135);
    expect(Math.abs(a.lng - 151.2767)).toBeLessThan(0.0135);
  });
  it('does not return the exact point', () => {
    const a = approximateLocation(-33.8915, 151.2767, 'job-2');
    expect(a.lat === -33.8915 && a.lng === 151.2767).toBe(false);
  });
});
