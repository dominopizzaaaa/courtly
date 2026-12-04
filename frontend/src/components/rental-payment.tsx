'use client';

import { useEffect, useState } from 'react';
import { loadPaymentCapabilities } from '@/lib/api';

/** Same wording as the API's refusal, shown before anyone tries to pay. */
export const RENTAL_PAYMENT_UNAVAILABLE = 'Online payment for court rentals isn’t available yet.';

/**
 * Whether a priced court can be reserved by card. Rentals have no live payment
 * provider, so that is only true where checkout is openly simulated. Anything
 * else, including a failed check, keeps the pay button closed; `null` means
 * the answer is still loading.
 */
export function usePaidRentals(active: boolean) {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!active) return;
    let current = true;
    loadPaymentCapabilities()
      .then(value => { if (current) setAvailable(value.simulatedCheckout); })
      .catch(() => { if (current) setAvailable(false); });
    return () => { current = false; };
  }, [active]);
  return available;
}
