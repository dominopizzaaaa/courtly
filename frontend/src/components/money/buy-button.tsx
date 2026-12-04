'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { signInHref } from '@/lib/account-security';
import { apiPost, errorMessage } from '@/lib/api';
import type { OrderDetail, OrderItem } from '@/lib/contract';
import { useSession } from '@/lib/session';

/** Start buying a package or membership. Someone signed out signs in first, comes
 * back here and goes straight on: `?buy=` in the address remembers what. `next`
 * is where the paid page offers to continue. */
export function BuyButton({ slug, item, next, children = 'Buy', ...props }: Omit<ButtonProps, 'onClick' | 'busy' | 'asChild'> & { slug: string; item: OrderItem; next?: string }) {
  const { me } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { kind } = item;
  const wanted = item.kind === 'PACKAGE' ? item.packageId : item.passPlanId;
  const buy = useCallback(async () => {
    if (me === null) { router.push(signInHref(`${window.location.pathname}?${new URLSearchParams({ buy: wanted })}`)); return; }
    setBusy(true); setError(null);
    try {
      const order = await apiPost<OrderDetail>(`/clubs/${slug}/orders`, { item: kind === 'PACKAGE' ? { kind, packageId: wanted } : { kind, passPlanId: wanted } });
      router.push(`/orders/${order.id}${next ? `?${new URLSearchParams({ next })}` : ''}`);
    } catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  }, [me, router, slug, kind, wanted, next]);
  const resumed = useRef(false);
  useEffect(() => {
    if (!me || resumed.current || new URLSearchParams(window.location.search).get('buy') !== wanted) return;
    resumed.current = true;
    // Once only: going back from the payment page must not buy again.
    const address = new URL(window.location.href);
    address.searchParams.delete('buy');
    window.history.replaceState(null, '', address);
    void buy();
  }, [me, wanted, buy]);
  return <div>
    <Button {...props} busy={busy} disabled={props.disabled || me === undefined} onClick={() => void buy()}>{children}</Button>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </div>;
}
