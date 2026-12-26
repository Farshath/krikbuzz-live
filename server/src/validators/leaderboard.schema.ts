import { z } from 'zod';

export const participationSchema = z
  .object({
    type: z.enum(['MATCH_CHECK_IN', 'INNINGS_ENGAGEMENT']),
    inningsNumber: z.union([z.literal(1), z.literal(2)]).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.type === 'INNINGS_ENGAGEMENT' && data.inningsNumber === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['inningsNumber'],
        message: 'inningsNumber (1 or 2) is required for INNINGS_ENGAGEMENT',
      });
    }
    if (data.type === 'MATCH_CHECK_IN' && data.inningsNumber !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['inningsNumber'],
        message: 'inningsNumber is not applicable for MATCH_CHECK_IN',
      });
    }
  });

export const leaderboardQuerySchema = z.object({
  category: z.enum(['predictions', 'achievements']).default('predictions'),
  scope: z.enum(['current', 'all']).default('current'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ParticipationInput = z.infer<typeof participationSchema>;
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;
