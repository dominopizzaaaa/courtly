'use client';

// Importing Stripe adds its script to the page, so the student app loads this
// module only once someone starts a live checkout.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { LoaderCircle, ShieldCheck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { primaryButton, secondaryButton } from '@/components/student/styles';
import { PAYMENT_REFUNDED_MESSAGE } from '@/lib/online-payments';
import type { CheckoutReview, PaymentIntent } from '@/lib/types';
import { cn, money } from '@/lib/utils';

export type LiveCheckoutSession = {
  localIntentId: string; clientSecret: string; connectedAccountId: string; amount: number; currency: string;
  kind: 'PACKAGE' | 'BOOKING'; targetId: string; label: string; clubName: string; retrySignature: string;
  review: CheckoutReview;
};

const stripeAccounts = new Map<string, ReturnType<typeof loadStripe>>();

function connectedStripe(publishableKey: string, connectedAccountId: string) {
  const key = `${publishableKey}:${connectedAccountId}`;
  const existing = stripeAccounts.get(key);
  if (existing) return existing;
  const stripe = loadStripe(publishableKey, { stripeAccount: connectedAccountId });
  stripeAccounts.set(key, stripe);
  return stripe;
}

function LivePaymentForm({ checkout, onBusyChange, onSettled, onDefinitiveFailure }: {
  checkout: LiveCheckoutSession; onBusyChange: (busy: boolean) => void;
  onSettled: () => Promise<PaymentIntent | null>; onDefinitiveFailure: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [finished, setFinished] = useState(false);
  const [ready, setReady] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || submitting || finished) return;
    setSubmitting(true);
    onBusyChange(true);
    setMessage('');
    try {
      const submitted = await elements.submit();
      if (submitted.error) {
        setMessage(submitted.error.message || 'Check your payment details and try again.');
        return;
      }
      const returnUrl = new URL('/manage', window.location.origin);
      returnUrl.searchParams.set('tab', 'home');
      returnUrl.searchParams.set('checkout_intent', checkout.localIntentId);
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl.toString() },
        redirect: 'if_required',
      });
      if (result.error) {
        if (result.error.type === 'card_error') {
          setFinished(true);
          onDefinitiveFailure();
          setMessage(result.error.message || 'The card was declined. Close this window and try again.');
        } else {
          setMessage(result.error.message || 'Check your payment details and try again.');
        }
        return;
      }
      if (result.paymentIntent?.status === 'requires_payment_method') {
        setFinished(true);
        onDefinitiveFailure();
        setMessage('The payment was not completed. Close this window and try again.');
        return;
      }
      if (result.paymentIntent?.status === 'canceled') {
        setFinished(true);
        onDefinitiveFailure();
        setMessage('The payment was not completed. Close this window and try again.');
        return;
      }
      setMessage('Stripe accepted the payment. Waiting for Courtly to confirm it…');
      const settled = await onSettled();
      if (settled?.status === 'REFUNDED') {
        setFinished(true);
        onDefinitiveFailure();
        setMessage(PAYMENT_REFUNDED_MESSAGE);
      } else if (settled?.status === 'FAILED' || settled?.status === 'CANCELLED') {
        setFinished(true);
        onDefinitiveFailure();
        setMessage('The payment was not completed. Close this window and try again.');
      } else if (settled?.status !== 'SUCCEEDED') {
        setFinished(true);
        setMessage('Your payment is still processing. You can close this window; Courtly will show it once confirmed.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
      onBusyChange(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <PaymentElement
        options={{ layout: 'tabs' }}
        onReady={() => setReady(true)}
        onLoadError={() => {
          setFinished(true);
          setMessage('The secure payment form could not load. Please close this window and try again.');
        }}
      />
      {message && <p role={finished ? 'alert' : 'status'} className={cn('mt-4 text-xs leading-relaxed', finished ? 'text-[#8b4d3c]' : 'text-[#59675c]')}>{message}</p>}
      <button type="submit" className={cn(primaryButton, 'mt-5 w-full')} disabled={!stripe || !elements || !ready || submitting || finished}>
        {submitting ? <LoaderCircle size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
        {submitting ? 'Confirming payment…' : `Pay ${money(checkout.amount, checkout.currency)}`}
      </button>
      <p className="mt-3 text-center text-[10px] leading-relaxed text-[#667568]">
        Secure payment by Stripe. Courtly sends the total and currency; your payment details go directly to Stripe. Stripe may request additional authentication.
      </p>
    </form>
  );
}

export function LiveCheckoutDialog({ children, checkout, publishableKey, testMode, busy, onBusyChange, onClose, onChange, onSettled, onDefinitiveFailure }: {
  /** The reviewed purchase terms, shown above the payment form. */
  children: ReactNode;
  checkout: LiveCheckoutSession; publishableKey: string; testMode: boolean; busy: boolean;
  onBusyChange: (busy: boolean) => void; onClose: () => void; onChange: () => void;
  onSettled: () => Promise<PaymentIntent | null>; onDefinitiveFailure: () => void;
}) {
  const stripe = useMemo(
    () => connectedStripe(publishableKey, checkout.connectedAccountId),
    [checkout.connectedAccountId, publishableKey],
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent
        className="max-w-lg"
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={(event) => { if (busy) event.preventDefault(); }}
      >
        <DialogTitle className="text-xl font-semibold tracking-tight text-[#20382d]">Pay {checkout.clubName}</DialogTitle>
        <DialogDescription className="mt-2 text-xs leading-relaxed text-[#59675c]">
          {checkout.label} · {money(checkout.amount, checkout.currency)}
        </DialogDescription>
        {testMode && (
          <p className="mt-4 rounded-xl border border-[#eee5ce] bg-[#fcf8ec] p-3 text-xs leading-relaxed text-[#70582e]">
            Stripe test mode — use test payment details. No real card will be charged.
          </p>
        )}
        <div className="mt-5">
          {children}
          <button type="button" className={cn(secondaryButton, 'mt-4')} disabled={busy} onClick={onChange}>
            Change purchase
          </button>
        </div>
        <div className="mt-6">
          <Elements
            stripe={stripe}
            options={{
              clientSecret: checkout.clientSecret,
              appearance: {
                theme: 'stripe',
                variables: { colorPrimary: '#174c3c', colorText: '#20382d', borderRadius: '12px' },
              },
            }}
          >
            <LivePaymentForm
              checkout={checkout}
              onBusyChange={onBusyChange}
              onSettled={onSettled}
              onDefinitiveFailure={onDefinitiveFailure}
            />
          </Elements>
        </div>
      </DialogContent>
    </Dialog>
  );
}
