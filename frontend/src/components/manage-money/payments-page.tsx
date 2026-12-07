'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/money/form-dialog';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Badge, Card, LoadError, Loading, Notice, PageHeader } from '@/components/ui/surface';
import { api, apiPost, errorMessage } from '@/lib/api';
import type { StripeStatus } from '@/lib/contract';
import { may, useSession } from '@/lib/session';
import { stripeView } from '@/lib/stripe-view';
import { useApi } from '@/lib/use-api';

export function PaymentsPage() {
  const role = useClubRole();
  const { me } = useSession();
  const base = `/clubs/${role.slug}/manage/stripe`;
  const stripe = useApi<StripeStatus>(base);
  const { setData } = stripe;
  const [busy, setBusy] = useState<'CONNECT' | 'CHECK' | 'ON' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'OFF' | 'EMAIL' | null>(null);
  const [email, setEmail] = useState('');
  const returned = useRef(false);

  const check = useCallback(async () => {
    setBusy('CHECK'); setError(null);
    try { setData(await api<StripeStatus>(`${base}?refresh=true`)); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(null); }
  }, [base, setData]);
  // Back from Stripe's page: ask how it went once, and clean the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('stripe');
    if (!outcome || returned.current) return;
    returned.current = true;
    url.searchParams.delete('stripe');
    window.history.replaceState(window.history.state, '', url);
    if (outcome === 'refresh') setNotice('That Stripe page had expired. Continue on Stripe to get a new one.');
    void check();
  }, [check]);
  // Pressing Back on Stripe's page can show this one again as it was left.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) setBusy(null); };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  async function connect(body: { startOver?: boolean; email?: string }) {
    const { url } = await apiPost<{ url: string }>(`${base}/connect`, body);
    window.location.assign(url);
  }
  async function carryOn() {
    setBusy('CONNECT'); setError(null);
    try { await connect({}); } catch (cause) { setError(errorMessage(cause)); setBusy(null); }
  }
  async function turn(on: boolean) { setData(await apiPost<StripeStatus>(`${base}/switch`, { on })); toast.success(on ? 'Online payment is on' : 'Online payment is off'); }

  const header = <PageHeader title="Online payment" description="Take card and PayNow payments through your club’s own Stripe account." />;
  if (stripe.error && !stripe.data) return <>{header}<LoadError message={stripe.error} retry={stripe.reload} /></>;
  if (!stripe.data) return <>{header}<Loading /></>;
  const status = stripe.data;
  if (!status.platformReady && status.state === 'NOT_CONNECTED') return <>{header}<Notice title="Not available yet">Courtly hasn’t switched on online payment, so there is nothing to connect. You can record counter sales on each player’s page.</Notice></>;
  const view = stripeView(status);
  const fresh = status.state === 'NOT_CONNECTED' || status.state === 'DEAUTHORIZED';
  const unfinished = status.state === 'PENDING' || (status.state === 'ACTIVE' && status.requirementsDue.length > 0);
  const askEmail = () => { setEmail(me?.user.email ?? ''); setDialog('EMAIL'); };
  // The account is where the club's money goes, so only its owner connects it.
  const connects = role.isOwner;
  const toConnect = fresh || unfinished || status.canStartOver;
  return <>{header}
    {status.testMode && <Notice tone="warning" className="mb-5">Practice mode. Payments here use pretend cards and no real money moves.</Notice>}
    {notice && <p role="status" className="mb-5 text-sm">{notice}</p>}
    {error && <Notice tone="danger" className="mb-5">{error}</Notice>}
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{view.heading}</h2><Badge tone={view.tone}>{view.badge}</Badge></div>
      <p className="mt-2 max-w-2xl">{view.detail}</p>
      {!fresh && <Missing title="Stripe still needs" items={status.requirementsDue} />}
      <Missing title="Your club details still need" items={status.missingBusinessDetails} />
      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {connects && fresh && <Button onClick={askEmail}>Connect with Stripe</Button>}
        {connects && unfinished && <Button busy={busy === 'CONNECT'} disabled={busy !== null} onClick={() => void carryOn()}>Continue on Stripe</Button>}
        {!connects && toConnect && <p className="self-center text-sm text-muted">Only the club’s owner can connect Stripe.</p>}
        {status.missingBusinessDetails.length > 0 && (may(role, 'SETTINGS') ? <Button asChild variant={connects && (fresh || unfinished) ? 'outline' : 'default'}><Link href={`/manage/${role.slug}/settings`}>Add business details</Link></Button>
          : <p className="self-center text-sm text-muted">Ask the owner to add these under Club page and rules.</p>)}
        {status.switchedOff && <Button busy={busy === 'ON'} disabled={busy !== null} onClick={async () => { setBusy('ON'); setError(null); try { await turn(true); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(null); } }}>Turn on</Button>}
        {!fresh && !status.acceptingPayments && <Button variant="outline" busy={busy === 'CHECK'} disabled={busy !== null} onClick={() => void check()}>Check again</Button>}
        {connects && status.canStartOver && <Button variant="outline" disabled={busy !== null} onClick={askEmail}>Start over with another email</Button>}
        {status.state !== 'NOT_CONNECTED' && !status.canStartOver && <Button asChild variant="outline"><a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer">Open Stripe Dashboard<ExternalLink size={16} aria-hidden /><span className="sr-only"> (opens in a new tab)</span></a></Button>}
        {!fresh && !status.switchedOff && status.state === 'ACTIVE' && <Button variant="ghost" onClick={() => setDialog('OFF')}>Turn off</Button>}
      </div>
    </Card>
    <dl className="mt-6 grid gap-5 text-sm sm:grid-cols-3">
      <div><dt className="font-semibold">Who gets the money</dt><dd className="mt-1 text-muted">Your club. Players pay your Stripe account, and Stripe pays your bank. Courtly never holds it.</dd></div>
      <div><dt className="font-semibold">Fees</dt><dd className="mt-1 text-muted">Stripe takes its fee from each payment. Courtly takes nothing.</dd></div>
      <div><dt className="font-semibold">Refunds and disputes</dt><dd className="mt-1 text-muted">Your club is the seller, so refunds, card disputes and taxes are yours. Refund from Sales.</dd></div>
    </dl>
    <FormDialog open={dialog === 'OFF'} onClose={() => setDialog(null)} danger title="Turn off online payment?" submitLabel="Turn off" description="Players can no longer pay online, and payments they haven’t finished are closed. Past payments, refunds and your Stripe account stay as they are." onSubmit={() => turn(false)} />
    <FormDialog open={dialog === 'EMAIL'} onClose={() => setDialog(null)} title={status.canStartOver ? 'Start over with another email' : 'Connect with Stripe'} submitLabel="Go to Stripe"
      description={status.canStartOver ? 'For when the email was wrong or you can’t sign in to it. What you entered on the old Stripe page is left behind.' : 'Use an email you will keep. Stripe ties your club’s account to it.'} onSubmit={() => connect({ email: email.trim(), ...(status.canStartOver ? { startOver: true } : {}) })}>
      <Field label="Email for your Stripe account"><input type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} /></Field>
    </FormDialog>
  </>;
}

const Missing = ({ title, items }: { title: string; items: string[] }) => items.length ? <div className="mt-4 text-sm"><p className="font-semibold">{title}</p><ul className="mt-1 list-disc pl-5">{items.map(item => <li key={item}>{item[0]!.toUpperCase() + item.slice(1)}</li>)}</ul></div> : null;
