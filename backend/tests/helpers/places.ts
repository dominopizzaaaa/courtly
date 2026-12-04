import type { Prisma } from '@prisma/client';
import { vi } from 'vitest';

/** A stand-in for bookings/places.ts, which another slice owns. It imports no
 * application code, because the mock is needed while that is still loading. */
export const fakePlaces = () => ({
  confirmPaidPlace: vi.fn(async (tx: Prisma.TransactionClient, placeId: string) => {
    const changed = await tx.place.updateMany({ where: { id: placeId, status: 'AWAITING_PAYMENT' }, data: { status: 'CONFIRMED', holdExpiresAt: null } });
    return changed.count ? 'CONFIRMED' : 'GONE';
  }),
});
