import { z } from 'zod';

export const EXTRA_TYPES = ['NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'] as const;
export type ExtraTypeValue = (typeof EXTRA_TYPES)[number];

export const WICKET_TYPES = [
  'BOWLED',
  'CAUGHT',
  'LBW',
  'RUN_OUT',
  'STUMPED',
  'HIT_WICKET',
  'RETIRED_OUT',
  'OBSTRUCTING_FIELD',
  'TIMED_OUT',
  'HANDLED_BALL',
] as const;
export type WicketTypeValue = (typeof WICKET_TYPES)[number];

/**
 * Formats an integer count of legal deliveries into standard cricket overs notation.
 * Example: 0 -> "0.0", 5 -> "0.5", 6 -> "1.0", 14 -> "2.2", 120 -> "20.0".
 * Overs are never stored as floating-point decimals in the database.
 */
export function formatOversFromLegalBalls(legalBalls: number): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new Error('legalBalls must be a non-negative integer');
  }
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Returns true if the delivery counts toward the legal ball count of an over.
 * Wides and no-balls do not increment legal balls.
 */
export function isLegalDelivery(extraType: ExtraTypeValue): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL';
}

/**
 * Computes the next legal ball count after a delivery.
 */
export function nextLegalBallCount(currentLegalBalls: number, extraType: ExtraTypeValue): number {
  if (!Number.isInteger(currentLegalBalls) || currentLegalBalls < 0) {
    throw new Error('currentLegalBalls must be a non-negative integer');
  }
  return isLegalDelivery(extraType) ? currentLegalBalls + 1 : currentLegalBalls;
}

/**
 * Normalizes an email address for consistent uniqueness checks.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Zod schema validating delivery run totals, extras, legality, and wicket consistency.
 */
export const ballInputSchema = z
  .object({
    matchId: z.string().trim().min(1),
    inningsId: z.string().trim().min(1),
    seq: z.number().int().positive(),
    overNumber: z.number().int().min(0),
    ballNumber: z.number().int().min(0),
    strikerId: z.string().trim().min(1),
    nonStrikerId: z.string().trim().min(1),
    bowlerId: z.string().trim().min(1),
    batterRuns: z.number().int().min(0),
    extraRuns: z.number().int().min(0),
    extraType: z.enum(EXTRA_TYPES).default('NONE'),
    totalRuns: z.number().int().min(0),
    isLegal: z.boolean(),
    isWicket: z.boolean().default(false),
    wicketType: z.enum(WICKET_TYPES).nullable().optional(),
    dismissedPlayerId: z.string().trim().min(1).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.strikerId === data.nonStrikerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nonStrikerId'],
        message: 'Striker and non-striker must be different players',
      });
    }

    if (data.totalRuns !== data.batterRuns + data.extraRuns) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalRuns'],
        message: 'totalRuns must equal batterRuns + extraRuns',
      });
    }

    const expectedLegal = isLegalDelivery(data.extraType);
    if (data.isLegal !== expectedLegal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['isLegal'],
        message: `isLegal must be ${expectedLegal} when extraType is ${data.extraType}`,
      });
    }

    if (data.extraType === 'NONE' && data.extraRuns !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['extraRuns'],
        message: 'extraRuns must be 0 when extraType is NONE',
      });
    }

    if (data.extraType !== 'NONE' && data.extraRuns < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['extraRuns'],
        message: `extraRuns must be at least 1 when extraType is ${data.extraType}`,
      });
    }

    if (data.isWicket) {
      if (!data.wicketType) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['wicketType'],
          message: 'wicketType is required when isWicket is true',
        });
      }
      if (!data.dismissedPlayerId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['dismissedPlayerId'],
          message: 'dismissedPlayerId is required when isWicket is true',
        });
      }
    } else if (data.wicketType || data.dismissedPlayerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['isWicket'],
        message: 'wicketType and dismissedPlayerId must be null when isWicket is false',
      });
    }
  });

/**
 * Zod schema preventing empty or whitespace-only chat messages.
 */
export const chatMessageTextSchema = z
  .string()
  .trim()
  .min(1, 'Chat message cannot be empty')
  .max(500, 'Chat message cannot exceed 500 characters');

/**
 * Zod schema for structured AI innings highlights (exactly 3 highlights).
 */
export const inningsHighlightsSchema = z.array(z.string().trim().min(1)).length(3);

/**
 * Zod schema ensuring two teams in a match or innings are distinct.
 */
export function areTeamsDistinct(teamAId: string, teamBId: string): boolean {
  return teamAId.trim().length > 0 && teamBId.trim().length > 0 && teamAId !== teamBId;
}
