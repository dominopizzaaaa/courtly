import { z } from 'zod';
import { SLOT_MINUTES } from '../pricing.js';
import { DAY, LONGEST_BOOKING, MINUTE } from './availability.js';

/** The pieces request bodies of this slice are built from. */
export const id = z.string().min(1).max(64);
/** Within the years a `date` may name. Further out, a start plus a length passes
 * the last year PostgreSQL and the browser agree on, which is an error, not an answer. */
export const instant = z.string().datetime({ offset: true, message: 'Please choose a valid time.' })
  .refine(value => { const at = Date.parse(value); return at >= Date.parse('2000-01-01T00:00:00Z') && at < Date.parse('2200-01-01T00:00:00Z'); }, 'Please choose a valid time.')
  .transform(value => new Date(value).toISOString());
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Please choose a valid date.').refine(value => {
  const at = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value) && value >= '2000-01-01' && value < '2200-01-01';
}, 'Please choose a valid date.');
export const minutes = z.coerce.number().int().min(SLOT_MINUTES).max(DAY / MINUTE).multipleOf(SLOT_MINUTES, 'Lengths go in half hours.');
export const coachingLength = { coachingTypeId: id.optional(), minutes: minutes.optional() };
export const oneCoachingLength = (choice: { coachingTypeId?: string; minutes?: number }) =>
  (choice.coachingTypeId === undefined) !== (choice.minutes === undefined);
export const longMinutes = z.number().int().min(SLOT_MINUTES).max(LONGEST_BOOKING / MINUTE).multipleOf(SLOT_MINUTES, 'Lengths go in half hours.');
export const cents = z.number().int().min(0).max(10_000_000);
/** A booking can use a whole day at the highest hourly rate. */
export const bookingCents = z.number().int().min(0).max(240_000_000);
export const reason = z.string().trim().max(500).default('');
export const days = z.coerce.number().int().min(1).max(42).default(14);
export const guest = z.object({ name: z.string().trim().min(1, 'Enter the player’s name.').max(120), age: z.number().int().min(1).max(120).nullable() }).strict();
/** What `?tierId=` sends when nothing is chosen. */
export const optionalId = id.optional().transform(value => value ?? null);
export const nothing = z.object({}).strict();
