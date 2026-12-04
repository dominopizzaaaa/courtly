'use client';

// Importing Stripe adds its script to the page, so the order page loads this
// file only when someone has accepted the review and is about to pay.
import { useEffect, useState, type FormEvent } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/surface';
import type { CheckoutSession } from '@/lib/contract';
import { money } from '@/lib/utils';

const loaded = new Map<string, ReturnType<typeof loadStripe>>();
/** The payment belongs to the club's own Stripe account, which is named here.
 * Null when Stripe's script can't be reached, for example behind a blocker. */
function stripeFor(session: CheckoutSession) {
  const key = `${session.publishableKey}:${session.stripeAccountId}`;
  if (!loaded.has(key)) loaded.set(key, loadStripe(session.publishableKey, { stripeAccount: session.stripeAccountId }).catch(() => null));
  return loaded.get(key)!;
}
type Props = { session: CheckoutSession; amount: number; currency: string; onPaid: () => void; /** Answers true when the order turned out to be settled already, for example in another tab. */ onFailed: () => Promise<boolean> };

export default function PaymentForm(props: Props) {
  const { session } = props;
  return <div>
    {session.publishableKey.startsWith('pk_test_') && <Notice tone="warning" className="mb-4">Practice mode. No real money moves.</Notice>}
    <Elements stripe={stripeFor(session)} options={{
      clientSecret: session.clientSecret!, locale: 'en', appearance: { theme: 'stripe', variables: { colorPrimary: '#1f5c46', colorText: '#1c3029', colorDanger: '#a8321f', borderRadius: '10px', fontSizeBase: '16px' } },
    }}><Form {...props} /></Elements>
  </div>;
}

const notLoaded = 'The payment form could not load, so you haven’t been charged. Check your connection or ad blocker, then reload this page.';

function Form({ session, amount, currency, onPaid, onFailed }: Props) {
  const stripe = useStripe();
  const elements = useElements();
  const [state, setState] = useState<'LOADING' | 'READY' | 'SENDING' | 'BROKEN'>('LOADING');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let shown = true;
    void stripeFor(session).then(value => { if (shown && !value) { setState('BROKEN'); setError(notLoaded); } });
    return () => { shown = false; };
  }, [session]);
  async function pay(event: FormEvent) {
    event.preventDefault();
    if (!stripe || !elements || state !== 'READY') return;
    setState('SENDING'); setError(null);
    const checked = await elements.submit();
    if (checked.error) { setError(checked.error.message ?? 'Check your payment details.'); setState('READY'); return; }
    // Some banks confirm on their own page and come back to this address.
    const { error: failed, paymentIntent } = await stripe.confirmPayment({ elements, confirmParams: { return_url: window.location.href }, redirect: 'if_required' });
    if (paymentIntent && ['succeeded', 'processing'].includes(paymentIntent.status)) { onPaid(); return; }
    if (await onFailed()) return;
    setError(failed?.message ?? 'The payment wasn’t finished, so you haven’t been charged. You can try again.');
    setState('READY');
  }
  return <form onSubmit={event => void pay(event)}>
    <PaymentElement options={{ layout: 'tabs' }} onReady={() => setState('READY')}
      onLoadError={() => { setState('BROKEN'); setError(notLoaded); }} />
    {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    <Button type="submit" size="lg" className="mt-5 w-full" busy={state === 'SENDING'} disabled={state !== 'READY'}>{state === 'SENDING' ? 'Paying…' : `Pay ${money(amount, currency)}`}</Button>
    <p className="mt-3 text-center text-sm text-muted">Stripe handles the payment. Courtly never sees your card.</p>
  </form>;
}
