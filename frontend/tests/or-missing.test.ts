import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { orMissing } from '../src/lib/booking/or-missing';

const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({
  ok: status < 400, status, headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) }, json: async () => body,
})));

describe('orMissing', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('gives what was asked for', async () => {
    answer(200, { placeId: 'p1' });
    await expect(orMissing('/me/bookings/p1')).resolves.toEqual({ placeId: 'p1' });
  });
  it('says null when it isn’t there, so the page offers a way on instead of trying again', async () => {
    answer(404, { error: 'We couldn’t find that booking.' });
    await expect(orMissing('/me/bookings/nope')).resolves.toBeNull();
  });
  it('still fails on an outage, which can be tried again', async () => {
    answer(503, { error: 'Courtly is busy.' });
    await expect(orMissing('/me/bookings/p1')).rejects.toBeInstanceOf(ApiError);
  });
});
