import { z } from 'zod';

/** Cursor pagination. `cursor` is the id of the last item from the previous page (UUIDv7, time-ordered). */
export const cursorQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type CursorQuery = z.infer<typeof cursorQuerySchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Fetch limit + 1 rows, then call this to build the page. */
export function toPage<T extends { id: string }>(rows: T[], limit: number): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
}

/** Offset pagination for admin tables. */
export const offsetQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type OffsetQuery = z.infer<typeof offsetQuerySchema>;

export interface OffsetPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
