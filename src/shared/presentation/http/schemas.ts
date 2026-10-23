import { z } from 'zod';
import { AU_STATES } from '../../domain/enums';
import { isValidAbn, normaliseAbn, POSTCODE_REGEX, toAustralianE164 } from '../../domain/value-objects';

/** Shared Zod building blocks for request DTOs (Australian formats). */

export const auState = z.enum(AU_STATES);
export const postcode = z.string().trim().regex(POSTCODE_REGEX, 'Postcode must be 4 digits');
export const suburb = z.string().trim().min(2).max(80);

export const auPhone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const e164 = toAustralianE164(v);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid Australian phone number, e.g. 0412 345 678' });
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

export const latitude = z.number().min(-44.5).max(-9); // mainland AU + Tasmania
export const longitude = z.number().min(112).max(154.5);

export const ianaAuTimezone = z
  .string()
  .regex(/^Australia\/[A-Za-z_]+$/, 'Must be an Australian timezone, e.g. Australia/Sydney');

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
