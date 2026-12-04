import { z } from 'zod';
import { HttpError } from '../http.js';

/** What the form held when it was opened. Only ever compared with what is
 * stored, so old values a rule no longer allows do not stop an edit. */
export const wasInput = z.record(z.string(), z.unknown()).optional();

/** The same words for the same thing. The order of hours, days or tables says
 * nothing, and PostgreSQL gives the fields of stored JSON back in its own order. */
const written = (value: unknown): string => Array.isArray(value) ? `[${value.map(written).sort().join()}]`
  : value !== null && typeof value === 'object' ? `{${Object.entries(value).map(([key, inner]) => `${JSON.stringify(key)}:${written(inner)}`).sort().join()}}`
    : JSON.stringify(value) ?? 'null';
export const same = (one: unknown, other: unknown) => written(one) === written(other);

/**
 * The part of an edit that really changes something. Call it under the lock, with
 * `stored` read after it. Several people of one club set it up together, so an
 * edit is refused when what it replaces is no longer what its sender was looking
 * at. Fields in one `together` list only make sense as a set: a price somebody
 * chose for 12 credits is not their price for 20.
 * A page from before `was` existed sends none, and is stored as it always was.
 */
export function changesTo<Stored extends object, Input extends object>(
  what: string, stored: Stored, input: Input, was: Record<string, unknown> | undefined, together: ReadonlyArray<ReadonlyArray<string>> = [],
): Partial<Input> {
  const now = stored as Record<string, unknown>;
  const changed = Object.entries(input).filter(([key, value]) => !same(value, now[key]));
  const replaces = new Set(changed.flatMap(([key]) => [key, ...(together.find(group => group.includes(key)) ?? [])]));
  if (was && [...replaces].some(key => Object.hasOwn(was, key) && !same(was[key], now[key]))) {
    throw new HttpError(409, `${what} changed while you had this open, so your change was not saved. What you typed is still here. Save again to use it, or cancel to keep what is saved now.`, { code: 'CHANGED_SINCE', latest: stored });
  }
  return Object.fromEntries(changed) as Partial<Input>;
}
