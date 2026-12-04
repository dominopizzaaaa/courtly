import { z } from 'zod';

/** The one rule for choosing a password, at sign-up and when resetting it. The
 * upper limit is bcrypt's: it ignores anything past 72 bytes. The browser says
 * "At least 8 characters" too, and counts as `length` does. Zod's own `min` counts
 * an emoji as one, which would turn away a password someone already has. */
export const newPassword = z.string().refine(value => value.length >= 8, 'Use a password with at least 8 characters').max(72, 'That password is too long')
  .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'That password is too long');
