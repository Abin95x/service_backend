import { z } from 'zod';
import { JOB_STATUSES } from '../../../shared/domain/enums';
import { cursorQuerySchema } from '../../../shared/presentation/http/pagination';
import { latitude, longitude, postcode, region } from '../../../shared/presentation/http/schemas';

export const DEFAULT_RADIUS_KM = 25;

/**
 * GET /jobs query. Radius search: send `lat` and `lng` (the provider's current position) and optionally
 * `radiusKm` (1–100, default 25). Distance is measured to each job's public approximate point.
 */
export const browseJobsSchema = cursorQuerySchema
  .extend({
    status: z.enum(JOB_STATUSES).default('OPEN'),
    categoryId: z.uuid().optional(),
    state: region.optional(),
    suburb: z.string().trim().max(80).optional(),
    postcode: postcode.optional(),
    q: z.string().trim().min(2).max(100).optional(),
    lat: z.coerce.number().pipe(latitude).optional(),
    lng: z.coerce.number().pipe(longitude).optional(),
    radiusKm: z.coerce.number().min(1).max(100).optional(),
  })
  .superRefine((q, ctx) => {
    if ((q.lat === undefined) !== (q.lng === undefined)) {
      ctx.addIssue({ code: 'custom', path: [q.lat === undefined ? 'lat' : 'lng'], message: 'Send lat and lng together' });
    }
    if (q.radiusKm !== undefined && q.lat === undefined) {
      ctx.addIssue({ code: 'custom', path: ['radiusKm'], message: 'radiusKm needs lat and lng' });
    }
  })
  .transform(({ lat, lng, radiusKm, ...rest }) => ({
    ...rest,
    near: lat !== undefined && lng !== undefined ? { lat, lng, radiusKm: radiusKm ?? DEFAULT_RADIUS_KM } : undefined,
  }));

export type BrowseJobsQuery = z.infer<typeof browseJobsSchema>;
