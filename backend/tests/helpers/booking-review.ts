import type { CancelBookingInput, MyBooking } from '../../src/contract.js';
import type { signIn } from './session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

/** Ordinary journey tests review the latest server state; concurrency tests
 * deliberately retain an earlier body instead of calling this helper. */
export async function reviewedCancellation(agent: Agent, placeId: string): Promise<CancelBookingInput> {
  const { body } = await agent.get(`/api/me/bookings/${placeId}`);
  const booking = body as Partial<MyBooking>;
  return { revision: booking.revision ?? 'unseen', expectedCreditsBack: booking.creditsBackNow ?? 0,
    expectedLateCancel: booking.status === 'CONFIRMED' && Date.parse(booking.freeCancelUntil!) < Date.now() };
}

export async function reviewedMove(agent: Agent, placeId: string, input: object) {
  const { body } = await agent.get(`/api/me/bookings/${placeId}`);
  return { revision: body.revision ?? 'unseen', ...input };
}
