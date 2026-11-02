import { approximateLocation, formatAud, isValidAbn, normalisePhone } from './value-objects';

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

describe('normalisePhone', () => {
  it('normalises recognised numbers to E.164', () => {
    expect(normalisePhone('0412 345 678')).toBe('+61412345678');
    expect(normalisePhone('+61 412 345 678')).toBe('+61412345678');
    expect(normalisePhone('+91 98765 43210')).toBe('+919876543210');
  });
  it('keeps other numbers as digits', () => {
    expect(normalisePhone('98765 43210')).toBe('9876543210');
  });
  it('rejects too-short or non-numeric input', () => {
    expect(normalisePhone('12345')).toBeNull();
    expect(normalisePhone('call me')).toBeNull();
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
