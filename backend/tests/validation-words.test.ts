import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { newPassword } from '../src/password.js';
import '../src/validation-words.js';

const first = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error?.issues[0]?.message;

describe('what people read when something they sent is not valid', () => {
  it.each<[z.ZodType, unknown, string]>([
    [z.string(), undefined, 'Required'],
    [z.string(), 5, 'Expected string, received number'],
    [z.string().email(), 'a@b', 'Invalid email'],
    [z.guid(), 'x', 'Invalid uuid'],
    [z.string().regex(/a/), 'b', 'Invalid'],
    [z.string().max(2), 'abc', 'String must contain at most 2 character(s)'],
    [z.array(z.string()).min(1), [], 'Array must contain at least 1 element(s)'],
    [z.number().int(), 1.5, 'Expected integer, received float'],
    [z.number().int().max(5), 1e17, 'That number is too large'],
    [z.coerce.number().min(1), 'abc', 'Expected number, received nan'],
    [z.enum(['A', 'B']), 'C', "Invalid enum value. Expected 'A' | 'B', received 'C'"],
    [z.literal(true), false, 'Invalid literal value, expected true'],
    [z.object({}).strict(), { extra: 1 }, "Unrecognized key(s) in object: 'extra'"],
    [z.discriminatedUnion('kind', [z.object({ kind: z.literal('A') }), z.object({ kind: z.literal('B') })]), {}, "Invalid discriminator value. Expected 'A' | 'B'"],
  ])('%#: says it in short words', (schema, value, words) => expect(first(schema, value)).toBe(words));

  it('keeps the sentence a rule brings itself', () => expect(first(z.string().min(2, 'Enter your name'), '')).toBe('Enter your name'));

  it('counts a password the way the browser does, emoji included', () => {
    expect(first(newPassword, 'sixsix😀')).toBeUndefined();
    expect(first(newPassword, 'sixsix7')).toBe('Use a password with at least 8 characters');
    expect(first(newPassword, '😀'.repeat(19))).toBe('That password is too long');
  });
});
