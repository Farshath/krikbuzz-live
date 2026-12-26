import { z } from 'zod';
import { env } from '../config/env';

export function createChatMessageSchema(maxLength: number = env.chatMaxLength) {
  return z
    .object({
      text: z
        .string({ required_error: 'text is required' })
        .transform((val) => val.trim())
        .refine((val) => val.length > 0, { message: 'Message cannot be empty' })
        .refine((val) => val.length <= maxLength, {
          message: `Message must not exceed ${maxLength} characters`,
        }),
    })
    .strict();
}

export const chatHistoryQuerySchema = z.object({
  before: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>;
