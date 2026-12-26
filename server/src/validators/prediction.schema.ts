import { z } from 'zod';

export const predictionBucketSchema = z.enum(['0-5', '6-10', '11+']);

export const createPredictionSchema = z
  .object({
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(1).max(50),
    bucket: predictionBucketSchema,
  })
  .strict();

export type PredictionBucketLabel = z.infer<typeof predictionBucketSchema>;
export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
