import { describe, expect, it } from 'vitest';
import { phoneNumber } from '../src/person-input.js';

describe('phone numbers', () => {
  it.each(['++++++', '() - ()', '12345', '1234567890123456', '+65 ext 81234567'])('rejects %j', value => {
    expect(phoneNumber.safeParse(value).success).toBe(false);
  });
  it.each(['123456', '+65 (8123) 4567', '+1-234-567-89012345'])('keeps familiar formatting in %j', value => {
    expect(phoneNumber.parse(` ${value} `)).toBe(value);
  });
});
