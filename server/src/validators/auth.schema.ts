import { z } from 'zod';

/**
 * Public signup schema.
 * - Uses .strict() to reject unexpected privilege-related fields such as role/isAdmin.
 * - Trims and lowercases email.
 * - Trims display name.
 * - Never trims or truncates passwords; supports passwords of 8..128 characters (including 64+ chars).
 */
export const signupSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .min(1, 'Email is required')
      .max(254, 'Email must not exceed 254 characters')
      .email('Please provide a valid email address')
      .transform((value) => value.toLowerCase()),
    password: z
      .string({ required_error: 'Password is required' })
      .min(8, 'Password must be at least 8 characters long')
      .max(128, 'Password must not exceed 128 characters'),
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Name must be at least 2 characters long')
      .max(80, 'Name must not exceed 80 characters'),
  })
  .strict();

/**
 * Login schema.
 * - Uses .strict() to reject unexpected fields.
 * - Normalizes email consistently with signup.
 * - Preserves password verbatim (no trim/truncate).
 */
export const loginSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .min(1, 'Email is required')
      .max(254, 'Email must not exceed 254 characters')
      .email('Please provide a valid email address')
      .transform((value) => value.toLowerCase()),
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required')
      .max(128, 'Password must not exceed 128 characters'),
  })
  .strict();

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
