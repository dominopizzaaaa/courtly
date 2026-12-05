'use client';

import { useEffect, useState } from 'react';
import { FormDialog } from '@/components/setup/form-dialog';
import { useSave } from '@/components/setup/use-save';
import { Button } from '@/components/ui/button';
import { Field, Segmented } from '@/components/ui/form';
import { Badge, Card, EmptyState, LoadError, Loading, type Tone } from '@/components/ui/surface';
import { apiPost, query } from '@/lib/api';
import type { AdminClub, ClubStatus } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { shortDate } from '@/lib/utils';

const statuses: Record<ClubStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Waiting for approval', tone: 'warning' }, LIVE: { label: 'Live', tone: 'success' }, DRAFT: { label: 'Being set up', tone: 'neutral' }, SUSPENDED: { label: 'Hidden', tone: 'danger' },
};
type Action = 'approve' | 'send-back' | 'suspend';
const actions: Record<Action, { label: string; title: (name: string) => string; about: string; done: string; note: string; needed: boolean; on: ClubStatus[] }> = {
  approve: { label: 'Approve', title: name => `Approve ${name}?`, about: 'Players can find and book it at once. We tell the owner.', done: 'is live', note: 'Note to the owner', needed: false, on: ['PENDING', 'SUSPENDED'] },
  'send-back': { label: 'Send back', title: name => `Send ${name} back?`, about: 'The owner sees your note, changes the club and submits it again.', done: 'was sent back', note: 'What should they change?', needed: true, on: ['PENDING'] },
  suspend: { label: 'Hide from players', title: name => `Hide ${name}?`, about: 'Players can no longer see or book it. The team keeps its tools, and bookings already made stay.', done: 'is hidden', note: 'Why? The owner reads this', needed: true, on: ['LIVE'] },
};

export function ClubReview({ mayDecide, onChanged, onSignedOut }: { mayDecide: boolean; onChanged: () => void; onSignedOut: () => void }) {
  const [status, setStatus] = useState<ClubStatus>('PENDING');
  const clubs = useApi<AdminClub[]>(`/admin/clubs${query({ status })}`);
  const [deciding, setDeciding] = useState<{ club: AdminClub; action: Action } | null>(null);
  // The API says this when an operator's session ends.
  const ended = clubs.error?.startsWith('Please sign in') ?? false;
  useEffect(() => { if (ended) onSignedOut(); }, [ended, onSignedOut]);
  return <section aria-label="Clubs" className="space-y-4"><Segmented label="Show clubs that are" value={status} onChange={setStatus} options={(Object.keys(statuses) as ClubStatus[]).map(value => ({ value, label: statuses[value].label }))} />
    {clubs.error && !clubs.data ? <LoadError message={clubs.error} retry={clubs.reload} /> : !clubs.data ? <Loading />
      : !clubs.data.length ? <EmptyState title={status === 'PENDING' ? 'No clubs are waiting' : 'No clubs here'}>{status === 'PENDING' ? 'A club appears here when its owner submits it.' : undefined}</EmptyState>
        : <ul className="space-y-4">{clubs.data.map(club => <li key={club.slug}><Card><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="wrap-anywhere text-lg font-semibold">{club.name}</h2><p className="break-all text-sm text-muted">/c/{club.slug}</p></div><Badge tone={statuses[club.status].tone}>{statuses[club.status].label}</Badge></div>
          <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">{[
            ['Owner', `${club.ownerName}, ${club.ownerEmail}`], ['Legal name', club.legalName || 'Not given'], ['Registration number', club.registrationNumber ?? 'Not given'],
            ['Set up', `${club.counts.outlets} ${club.counts.outlets === 1 ? 'outlet' : 'outlets'}, ${club.counts.tables} ${club.counts.tables === 1 ? 'table' : 'tables'}`], ['Use', `${club.counts.players} players, ${club.counts.bookings} bookings`],
            [club.submittedAt ? 'Submitted' : 'Created', shortDate(club.submittedAt ?? club.createdAt)],
          ].map(([label, text]) => <div key={label} className="min-w-0"><dt className="text-muted">{label}</dt><dd className="wrap-anywhere font-medium">{text}</dd></div>)}</dl>
          <details className="mt-4 text-sm" open={club.status === 'PENDING'}><summary className="font-semibold">What its page says</summary><div className="mt-2 space-y-2 wrap-anywhere">
            {club.page.tagline && <p className="font-medium">{club.page.tagline}</p>}<p className="whitespace-pre-line">{club.page.description || 'No description'}</p>
            <ul>{[...club.page.addresses, ...club.page.contact].map(line => <li key={line}>{line}</li>)}</ul>
            {club.page.pictures.length > 0 && <ul className="flex flex-wrap gap-2">{club.page.pictures.map(picture => <li key={picture.url}><a href={picture.url} target="_blank" rel="noreferrer"><img src={picture.url} alt={picture.alt || 'Picture from the club'} loading="lazy" className="h-24 rounded-xl border border-line" /></a></li>)}</ul>}
          </div></details>
          {club.statusNote && <p className="mt-4 rounded-xl bg-sunken p-3 text-sm"><span className="font-semibold">Last note: </span>{club.statusNote}</p>}
          <div className="mt-5 flex flex-wrap gap-2">{(Object.keys(actions) as Action[]).filter(action => actions[action].on.includes(club.status)).map(action => <Button key={action} size="sm" variant={action === 'approve' ? 'default' : action === 'suspend' ? 'destructive' : 'outline'} disabled={!mayDecide} onClick={() => setDeciding({ club, action })}>{actions[action].label}<span className="sr-only"> {club.name}</span></Button>)}
            {club.status === 'LIVE' && <Button asChild size="sm" variant="ghost"><a href={`/c/${club.slug}`} target="_blank" rel="noreferrer">Open its page</a></Button>}</div></Card></li>)}</ul>}
    {deciding && <Decision {...deciding} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); void clubs.reload(); onChanged(); }} />}
  </section>;
}

function Decision({ club, action, onClose, onDone }: { club: AdminClub; action: Action; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const save = useSave(); const copy = actions[action];
  return <FormDialog open onClose={onClose} title={copy.title(club.name)} description={copy.about} saveLabel={copy.label} save={save}
    onSave={() => void save.run(() => apiPost(`/admin/clubs/${club.slug}/${action}`, { note }), `${club.name} ${copy.done}`).then(done => { if (done) onDone(); })}>
    <Field label={copy.note} optional={!copy.needed}><textarea rows={4} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} required={copy.needed} /></Field>
  </FormDialog>;
}
