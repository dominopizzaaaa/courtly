import { z } from 'zod';

const quoted = (values: readonly unknown[], between = ' | ') => values.map(value => typeof value === 'string' ? `'${value}'` : String(value)).join(between);
const kindOf = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isNaN(value) ? 'nan' : typeof value;
const wrongKind = (expected: string, input: unknown) => input === undefined ? 'Required' : `Expected ${expected}, received ${kindOf(input)}`;

/** What people read when a rule has no sentence of its own. The error handler
 * shows the first one as it is, and these are shorter than Zod 4's: "Invalid
 * email", not "Invalid email address"; "Required", not "expected string,
 * received undefined". A rule's own sentence always comes first. */
const words: z.core.$ZodErrorMap = issue => {
  switch (issue.code) {
    case 'invalid_type':
      if (['int', 'number'].includes(issue.expected) && typeof issue.input === 'number' && !Number.isNaN(issue.input)) return 'Expected integer, received float';
      return wrongKind(issue.expected === 'record' ? 'object' : issue.expected, issue.input);
    case 'invalid_value':
      if (issue.inst instanceof z.ZodLiteral) return `Invalid literal value, expected ${JSON.stringify(issue.values[0])}`;
      if (typeof issue.input !== 'string') return wrongKind(quoted(issue.values), issue.input);
      return `Invalid enum value. Expected ${quoted(issue.values)}, received '${issue.input}'`;
    case 'invalid_format':
      return issue.format === 'regex' ? 'Invalid' : `Invalid ${issue.format === 'guid' ? 'uuid' : issue.format}`;
    case 'too_small':
      if (issue.origin === 'number') return `Number must be greater than or equal to ${issue.minimum}`;
      return issue.origin === 'array' ? `Array must contain at least ${issue.minimum} element(s)` : `String must contain at least ${issue.minimum} character(s)`;
    case 'too_big':
      // More digits than a number can hold exactly: reported before the rule's own limit.
      if (issue.maximum === Number.MAX_SAFE_INTEGER) return 'That number is too large';
      if (issue.origin === 'number') return `Number must be less than or equal to ${issue.maximum}`;
      return issue.origin === 'array' ? `Array must contain at most ${issue.maximum} element(s)` : `String must contain at most ${issue.maximum} character(s)`;
    case 'not_multiple_of': return `Number must be a multiple of ${issue.divisor}`;
    case 'unrecognized_keys': return `Unrecognized key(s) in object: ${quoted(issue.keys, ', ')}`;
    case 'invalid_key': return issue.issues[0]?.message;
    case 'invalid_union': return issue.options ? `Invalid discriminator value. Expected ${quoted(issue.options as unknown[])}` : 'Invalid input';
    default: return undefined;
  }
};
z.config({ customError: words });
