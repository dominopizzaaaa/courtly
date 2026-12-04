'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { signInHref } from '@/lib/account-security';
import { apiPost, errorMessage } from '@/lib/api';
import type { OrderDetail, OrderItem } from '@/lib/contract';
import { useSession } from '@/lib/session';

/** Start buying a package or membership. Someone signed out signs in first and
 * comes back here. `next` is where the paid page offers to continue. */
export function BuyButton({ slug, item, next, children = 'Buy', ...props }: Omit<ButtonProps, 'onClick' | 'busy' | 'asChild'> & { slug: string; item: OrderItem; next?: string }) {
  const { me } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function buy() {
    if (me === null) { router.push(signInHref(window.location.pathname + window.location.search)); return; }
    setBusy(true); setError(null);
    try {
      const order = await apiPost<OrderDetail>(`/clubs/${slug}/orders`, { item });
      router.push(`/orders/${order.id}${next ? `?${new URLSearchParams({ next })}` : ''}`);
    } catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  }
  return <div>
    <Button {...props} busy={busy} disabled={props.disabled || me === undefined} onClick={() => void buy()}>{children}</Button>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </div>;
}
