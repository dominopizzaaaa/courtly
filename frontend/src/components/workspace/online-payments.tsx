'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CreditCard, ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { loadPaymentAccount, setOnlinePayments, startStripeOnboarding, syncPaymentAccount } from '@/lib/api';
import { paymentAccountView, stripeReturn, type PaymentAccountAction } from '@/lib/online-payments';
import type { ClubPaymentAccount } from '@/lib/types';
import { cn } from '@/lib/utils';
import { ConfirmActionDialog, errorMessage } from './management-ui';

const toneClass = {
  ready: 'border-[#c9dbb9] bg-[#edf5e4] text-[#3f5a34]',
  waiting: 'border-[#d5dde6] bg-[#eef3f8] text-[#3a5068]',
  attention: 'border-[#ead9b0] bg-[#fcf6e6] text-[#6b4f16]',
  off: 'border-[#dfe3dc] bg-[#f3f4f1] text-[#4d5a50]',
} as const;

const labels: Record<PaymentAccountAction, string> = {
  CONNECT: 'Connect with Stripe', CONTINUE: 'Continue on Stripe', START_OVER: 'Use a different email', CHECK: 'Check again',
  DASHBOARD: 'Open Stripe Dashboard', TURN_OFF: 'Turn off online payments', TURN_ON: 'Turn on online payments',
  SETTINGS: 'Add business details',
};

/** Connecting the club's own Stripe account, and what is still missing. */
export function OnlinePaymentsCard({ businessId }: { businessId: string }) {
  const [account, setAccount] = useState<ClubPaymentAccount | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<PaymentAccountAction | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [confirmStartOver, setConfirmStartOver] = useState(false);
  const returned = useRef<ReturnType<typeof stripeReturn> | undefined>(undefined);

  const load = useCallback(async () => {
    setError('');
    try {
      // Read once: the address is cleaned so a refresh does not repeat it.
      if (returned.current === undefined) {
        returned.current = stripeReturn(window.location.search);
        if (returned.current) {
          const url = new URL(window.location.href);
          url.searchParams.delete('stripe');
          url.searchParams.delete('club');
          const { __NA, _N, __PRIVATE_NEXTJS_INTERNALS_TREE, ...state } = window.history.state || {};
          window.history.replaceState(state, '', url);
        }
      }
      const back = returned.current;
      const current = await loadPaymentAccount(businessId);
      setAccount(current);
      if (!back) return;
      if (back.businessId !== businessId) {
        setNotice('You came back from setting up Stripe for another club. Switch to that club to see its status.');
        return;
      }
      if (back.outcome === 'refresh') setNotice('That Stripe page had expired. Continue on Stripe to get a new one.');
      if (current.mode === 'stripe' && current.canManage) setAccount(await syncPaymentAccount(businessId));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [businessId]);

  useEffect(() => { void load(); }, [load]);
  // Pressing Back on Stripe's page can restore this one mid-redirect.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) setBusy(null); };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  async function run(action: PaymentAccountAction) {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      if (action === 'CONNECT' || action === 'CONTINUE' || action === 'START_OVER') {
        const { url } = await startStripeOnboarding(businessId, action === 'START_OVER');
        window.location.assign(url);
        return; // Stay busy while the browser leaves.
      }
      if (action === 'CHECK') {
        const next = await syncPaymentAccount(businessId);
        setNotice(next.status === account?.status ? 'Checked with Stripe. Nothing has changed yet.' : 'Updated from Stripe.');
        setAccount(next);
      }
      if (action === 'TURN_ON' || action === 'TURN_OFF') {
        setAccount(await setOnlinePayments(businessId, action === 'TURN_ON'));
        toast.success(action === 'TURN_ON' ? 'Online payments turned on' : 'Online payments turned off');
        setConfirmOff(false);
      }
    } catch (cause) {
      setError(errorMessage(cause));
      setConfirmOff(false);
      setConfirmStartOver(false);
    }
    setBusy(null);
  }

  const view = account ? paymentAccountView(account) : null;
  return <section className="panel mb-5 p-5" aria-labelledby="online-payments-heading" aria-busy={!account && !error}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="online-payments-heading" className="flex items-center gap-2 text-base text-[#294735]"><CreditCard size={17} aria-hidden="true" />Online payments</h2>
      {account?.mode === 'stripe' && view && <span className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold', toneClass[view.tone])}>{view.badge}</span>}
    </div>

    {!account && !error && <p role="status" className="!mt-3 flex items-center gap-2 text-sm text-[#59675c]"><Loader2 size={15} className="animate-spin" aria-hidden="true" />Checking online payments…</p>}
    {account && account.mode !== 'stripe' && <p className="!mt-3 text-sm leading-relaxed text-[#4d5a50]">
      Card payment is not switched on for Courtly yet, so there is nothing to connect. Students pay your club directly, and you can keep recording those payments here.
    </p>}

    {account?.mode === 'stripe' && view && <>
      {account.testMode && <p className="!mt-3 rounded-lg border border-[#ead9b0] bg-[#fcf6e6] px-3 py-2 text-xs text-[#6b4f16]">Stripe test mode. No real money moves.</p>}
      <h3 className="!mt-4 text-sm font-semibold text-[#294735]">{view.heading}</h3>
      <p className="!mt-1 max-w-2xl text-sm leading-relaxed text-[#4d5a50]">{view.detail}</p>
      {account.requirements.length > 0 && account.status !== 'TURNED_OFF' && <MissingList title="Stripe still needs" items={account.requirements} />}
      {account.missingBusinessDetails.length > 0 && account.status !== 'DISCONNECTED' && <MissingList title="Courtly still needs, in Business settings" items={account.missingBusinessDetails} />}

      <dl className="mt-4 grid gap-3 border-t border-[#edf0e8] pt-4 text-sm leading-relaxed text-[#4d5a50] sm:grid-cols-3">
        <div><dt className="font-semibold text-[#294735]">Who gets paid</dt><dd className="mt-1">Your club. Students pay your Stripe account directly, and Stripe pays your bank. Courtly never holds the money.</dd></div>
        <div><dt className="font-semibold text-[#294735]">Fees</dt><dd className="mt-1">Stripe takes its card fee from each payment. Courtly takes nothing.</dd></div>
        <div><dt className="font-semibold text-[#294735]">Refunds and disputes</dt><dd className="mt-1">Your club is the seller, so refunds, card disputes and taxes are yours. Refund here by reversing a payment, or in Stripe.</dd></div>
      </dl>

      {notice && <p role="status" className="!mt-4 text-sm text-[#4d5a50]">{notice}</p>}
      {account.canManage ? <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">{view.actions.map((action, index) => action === 'DASHBOARD'
        ? <Button key={action} variant="outline" className="!text-sm" asChild><a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer">{labels[action]}<ExternalLink size={14} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a></Button>
        : action === 'SETTINGS'
          ? <Button key={action} className="!text-sm" asChild><a href="/?tab=profile&view=settings">{labels[action]}</a></Button>
          : <Button key={action} type="button" className="!text-sm" variant={index === 0 && action !== 'CHECK' && action !== 'TURN_OFF' && action !== 'START_OVER' ? 'default' : 'outline'} disabled={!!busy} onClick={() => action === 'TURN_OFF' ? setConfirmOff(true) : action === 'START_OVER' ? setConfirmStartOver(true) : void run(action)}>
            {busy === action && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{busy === action && (action === 'CONNECT' || action === 'CONTINUE') ? 'Opening Stripe…' : labels[action]}
          </Button>)}</div>
        : <p className="!mt-4 text-sm text-[#4d5a50]">Ask the club account, or staff who can change club settings, to manage this.</p>}
    </>}

    {error && <div className="mt-4 flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-[#8b3d2c]">{error}</p>{!account && <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Try again</Button>}</div>}
    <ConfirmActionDialog open={confirmOff} title="Turn off online payments?" description="Students will no longer be able to pay by card, and payments they have not finished are closed. Past payments, refunds and your Stripe account are not changed." confirmLabel="Turn off" busy={busy === 'TURN_OFF'} onClose={() => setConfirmOff(false)} onConfirm={() => void run('TURN_OFF')} />
    <ConfirmActionDialog open={confirmStartOver} title="Start again with a different email?" description="Use this if you typed the wrong email on Stripe or can’t sign in there. Courtly opens a new Stripe form, and anything you entered on the old one is left behind." confirmLabel="Start again" busy={busy === 'START_OVER'} onClose={() => setConfirmStartOver(false)} onConfirm={() => void run('START_OVER')} />
  </section>;
}

function MissingList({ title, items }: { title: string; items: string[] }) {
  return <div className="mt-3 text-sm text-[#4d5a50]">
    <p className="font-semibold text-[#294735]">{title}</p>
    <ul className="mt-1 list-disc space-y-0.5 pl-5">{items.map(item => <li key={item}>{item.charAt(0).toUpperCase() + item.slice(1)}</li>)}</ul>
  </div>;
}
