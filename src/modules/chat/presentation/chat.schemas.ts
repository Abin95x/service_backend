import { z } from 'zod';
import type { SendInput } from '../application/chat.use-cases';

/** Flat shape (works with createZodDto and Swagger); converted to SendInput after validation. */
export const sendMessageSchema = z
  .object({
    type: z.enum(['TEXT', 'LOCATION']),
    body: z.string().trim().max(4000).nullish(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .superRefine((m, ctx) => {
    if (m.type === 'TEXT' && !m.body) ctx.addIssue({ code: 'custom', path: ['body'], message: 'Message cannot be empty' });
    if (m.type === 'LOCATION' && (m.lat === undefined || m.lng === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['lat'], message: 'lat and lng are required for a location' });
    }
  });

export type SendMessageBody = z.infer<typeof sendMessageSchema>;

export const toSendInput = (m: SendMessageBody): SendInput =>
  m.type === 'TEXT' ? { type: 'TEXT', body: m.body! } : { type: 'LOCATION', lat: m.lat!, lng: m.lng!, body: m.body ?? null };

export const wsSendSchema = z.object({
  roomId: z.uuid(),
  /** Client-generated id echoed back so the app can match its optimistic message. */
  clientId: z.string().max(64).optional(),
  message: sendMessageSchema,
});

export const wsRoomSchema = z.object({ roomId: z.uuid() });
