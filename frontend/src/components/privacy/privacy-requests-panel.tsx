'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { CheckRow, Field } from '@/components/ui/form';
import { Badge, Card, Loading, Notice } from '@/components/ui/surface';
import { cancelPrivacyRequest, createPrivacyRequest, loadPrivacyRequests } from '@/lib/account-api';
import type { PrivacyRequest, PrivacyRequestType } from '@/lib/account-types';
import { errorCode, errorMessage } from '@/lib/api';
import { COURTLY_CONTACT_EMAIL, POLICY_PATHS } from '@/lib/policies';

const active = new Set<PrivacyRequest['status']>(['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_REVIEW', 'WAITING_FOR_SUBJECT']);
const types: Record<PrivacyRequestType, string> = {
  ACCESS: 'Send me my data', CORRECTION: 'Correct my data', DELETION: 'Delete my data', CONSENT_WITHDRAWAL: 'Withdraw my consent', RESTRICTION: 'Limit how my data is used', OBJECTION: 'Object to how my data is used',
};
const statuses: Record<PrivacyRequest['status'], string> = {
  RECEIVED: 'Received', IDENTITY_VERIFICATION: 'Checking it’s you', IN_REVIEW: 'In review', WAITING_FOR_SUBJECT: 'Waiting for you', COMPLETED: 'Done', PARTIALLY_COMPLETED: 'Partly done', REFUSED: 'Not done', CANCELLED: 'Cancelled',
};
const day = (value: string) => new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium' }).format(new Date(value));

export function PrivacyRequestsPanel({ emailVerified }: { emailVerified: boolean }) {
  const [requests, setRequests] = useState<PrivacyRequest[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [type, setType] = useState<PrivacyRequestType>('ACCESS');
  const [details, setDetails] = useState('');
  const [correction, setCorrection] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(async (cursor?: string) => {
    try { const page = await loadPrivacyRequests({ cursor }); setRequests(current => cursor ? [...(current ?? []), ...page.requests] : page.requests); setNextCursor(page.nextCursor); }
    catch (cause) { setRequests(current => current ?? []); setMessage({ tone: 'danger', text: errorMessage(cause) }); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function run(key: string, action: () => Promise<string>) {
    setBusy(key); setMessage(null);
    try { setMessage({ tone: 'success', text: await action() }); }
    catch (cause) { if (errorCode(cause) !== 'RECENT_AUTH_CANCELLED') setMessage({ tone: 'danger', text: errorMessage(cause) }); }
    finally { setBusy(null); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void run('new', async () => {
      const { request } = await createPrivacyRequest({
        type, details: details.trim(), ...(type === 'CORRECTION' && { correctionFields: { requestedCorrection: correction.trim() } }), ...(type === 'CONSENT_WITHDRAWAL' && { acknowledgeConsequences: true as const }),
      });
      setRequests(current => [request, ...(current ?? [])]); setDetails(''); setCorrection(''); setUnderstood(false);
      return `We have your request. Expect an answer by ${day(request.responseDueAt)}.`;
    });
  }
  const incomplete = (type === 'CORRECTION' && !correction.trim()) || (type === 'CONSENT_WITHDRAWAL' && !understood);
  return <Card className="sm:p-6"><h2 className="text-lg font-semibold tracking-tight">Your data</h2>
    <p className="mt-1 text-muted">Ask to see, correct or delete what Courtly holds about you. <Link href={POLICY_PATHS.privacy} className="underline underline-offset-4">How we use your data</Link></p>
    {emailVerified ? <details className="mt-4 rounded-xl border border-line"><summary className="min-h-12 px-4 py-3 font-semibold">Make a request</summary><form className="space-y-4 border-t border-line p-4" onSubmit={submit}>
      <Field label="What would you like"><select value={type} onChange={event => setType(event.target.value as PrivacyRequestType)}>{Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      {type === 'CORRECTION' && <Field label="What should it say"><textarea rows={2} maxLength={2000} required value={correction} onChange={event => setCorrection(event.target.value)} /></Field>}
      <Field label="Anything that helps us find it" hint="No passwords, card details or identity documents" optional><textarea rows={3} maxLength={4000} value={details} onChange={event => setDetails(event.target.value)} /></Field>
      {type === 'CONSENT_WITHDRAWAL' && <CheckRow label="I understand that some or all of Courtly may stop working for me" hint="Records the law says must be kept may stay." checked={understood} onChange={event => setUnderstood(event.target.checked)} />}
      <Button type="submit" busy={busy === 'new'} disabled={incomplete}>Send request</Button></form></details>
      : <p className="mt-4 text-sm text-muted">Confirm your email to make a request here, or write to <a className="underline underline-offset-4" href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a>.</p>}
    <div aria-live="polite">{message && <Notice tone={message.tone} className="mt-4">{message.text}</Notice>}</div>
    {requests === null ? <Loading /> : requests.length > 0 && <ul className="mt-5 divide-y divide-line border-t border-line">{requests.map(item => <li key={item.id} className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{types[item.type]}</p><Badge tone={active.has(item.status) ? 'warning' : 'neutral'}>{statuses[item.status]}</Badge></div>
      <p className="mt-0.5 text-sm text-muted">Sent {day(item.submittedAt)}{active.has(item.status) && `, answer expected by ${day(item.estimatedResponseAt ?? item.responseDueAt)}`}</p>
      {item.delayReason && <p className="mt-2 text-sm">Taking longer: {item.delayReason}</p>}{item.decisionReason && <p className="mt-2 text-sm">{item.decisionReason}</p>}
      {active.has(item.status) && <Button variant="outline" size="sm" className="mt-3 min-h-11" busy={busy === item.id} onClick={() => void run(item.id, async () => { const { request } = await cancelPrivacyRequest(item.id); setRequests(current => (current ?? []).map(row => row.id === item.id ? request : row)); return 'Your request is cancelled. You can make a new one any time.'; })}>Cancel request</Button>}
    </li>)}</ul>}
    {nextCursor && <Button variant="outline" onClick={() => void load(nextCursor)}>Show more</Button>}
  </Card>;
}
