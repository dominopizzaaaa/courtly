import { z } from 'zod';

/** Keep familiar phone formatting, but count digits rather than punctuation. */
export const phoneNumber = z.string().trim().max(40)
  .regex(/^[+()\d\s-]+$/, 'Enter a phone number using digits')
  .refine(value => {
    const digits = value.replace(/\D/g, '').length;
    return digits >= 6 && digits <= 15;
  }, 'Enter a phone number with 6 to 15 digits');
