import { z } from 'zod';
import { AU_STATES } from '../../domain/enums';
import { isValidAbn, normaliseAbn, POSTCODE_REGEX, normalisePhone } from '../../domain/value-objects';

/** Shared Zod building blocks for request DTOs. */

export const auState = z.enum(AU_STATES);
/** State, province or region (any country). */
export const region = z.string().trim().min(1).max(80);
export const postcode = z.string().trim().regex(POSTCODE_REGEX, 'Enter a valid postcode');
export const suburb = z.string().trim().min(2).max(80);

export const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const e164 = normalisePhone(v);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number' });
      return z.NEVER;
    }
    return e164;
  });

export const abn = z
  .string()
  .transform(normaliseAbn)
  .refine(isValidAbn, 'Enter a valid 11-digit ABN');

/** Dollars from the client become integer cents. */
export const audCents = z.number().int().min(0).max(100_000_000);

export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);

export const ianaTimezone = z
  .string()
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Must be an IANA timezone, e.g. Asia/Kolkata');

/** Multipart forms send JSON as a string field. */
export const jsonString = <T extends z.ZodType>(schema: T) =>
  z.string().transform((v, ctx) => {
    try {
      return JSON.parse(v);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Must be valid JSON' });
      return z.NEVER;
    }
  }).pipe(schema);
