'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/form';
import { Card, EmptyState, LoadError, Loading } from '@/components/ui/surface';
import { apiDelete, apiPost } from '@/lib/api';
import type { Invite, InviteInput, MyClubRole } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { shortDate } from '@/lib/utils';
import { Section } from '../catalogue-ui';
import { ConfirmDialog, FormDialog } from '../form-dialog';
import { useSave } from '../use-save';
import { RoleFields, roleSummary } from './permissions';

export function Invitations({ role, adding, onAdd, onDone }: { role: MyClubRole; adding: boolean; onAdd: () => void; onDone: () => void }) {
  const base = `/clubs/${role.slug}/manage/invites`;
  const invites = useApi<Invite[]>(base);
  const [created, setCreated] = useState<Invite | null>(null);
  const [cancelling, setCancelling] = useState<Invite | null>(null);
  const cancel = useSave();
  return <Section title="Invitations" description="People who have not joined yet. Each link works once, for 14 days.">
    {invites.error && !invites.data ? <LoadError message={invites.error} retry={invites.reload} /> : !invites.data ? <Loading />
      : !invites.data.length ? <EmptyState title="No invitations waiting" action={<Button variant="outline" onClick={onAdd}>Invite someone</Button>}>Invite a coach or someone from the front desk by email.</EmptyState>
        : <Card className="divide-y divide-line p-0">{invites.data.map(invite => <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="wrap-anywhere font-medium">{invite.email}</p><p className="text-sm text-muted">{roleSummary(invite)} · until {shortDate(invite.expiresAt)}</p></div>
          <Button size="sm" variant="ghost" onClick={() => setCancelling(invite)}>Cancel<span className="sr-only"> the invitation for {invite.email}</span></Button></div>)}</Card>}
    {adding && <InviteDialog role={role} onClose={onDone} onCreated={invite => { onDone(); setCreated(invite); void invites.reload(); }} />}
    {created && <LinkDialog invite={created} onClose={() => setCreated(null)} />}
    <ConfirmDialog open={cancelling !== null} onClose={() => setCancelling(null)} title={`Cancel the invitation for ${cancelling?.email ?? ''}?`} confirmLabel="Cancel invitation" save={cancel}
      onConfirm={() => void cancel.run(() => apiDelete(`${base}/${cancelling!.id}`), 'Invitation cancelled').then(done => { if (done) { setCancelling(null); void invites.reload(); } })}>Their link will stop working. You can invite them again at any time.</ConfirmDialog>
  </Section>;
}

function InviteDialog({ role, onClose, onCreated }: { role: MyClubRole; onClose: () => void; onCreated: (invite: Invite) => void }) {
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState<Pick<InviteInput, 'isCoach' | 'permissions'>>({ isCoach: true, permissions: [] });
  const save = useSave();
  function store() {
    if (!access.isCoach && !access.permissions.length) return save.setError('Choose what this person does: coach, or at least one thing to manage.');
    void save.run(async () => onCreated(await apiPost<Invite>(`/clubs/${role.slug}/manage/invites`, { email, ...access })));
  }
  return <FormDialog open onClose={onClose} title="Invite someone" description="They join with their own Courtly account, which they can also play with." saveLabel="Create invitation" save={save} onSave={store}>
    <Field label="Their email" hint="They have to sign in or sign up with this address"><input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="off" /></Field>
    <RoleFields me={role} value={access} onChange={setAccess} />
  </FormDialog>;
}

function LinkDialog({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent>
    <DialogTitle className="text-xl font-semibold">{invite.emailed ? 'Invitation sent' : 'Send them this link'}</DialogTitle>
    <DialogDescription className="mt-1 text-sm text-muted">{invite.emailed ? `We emailed ${invite.email}. You can also send the link yourself, for example on WhatsApp.` : `We did not email ${invite.email}. Send the link yourself, for example on WhatsApp.`} It only works for that email address, and you won’t see it again.</DialogDescription>
    <Field label="Invitation link" className="mt-5"><input readOnly value={invite.link ?? ''} onFocus={event => event.target.select()} /></Field>
    <div className="mt-5 flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => void navigator.clipboard.writeText(invite.link ?? '').then(() => setCopied(true)).catch(() => undefined)}>{copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}<span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span></Button><Button onClick={onClose}>Done</Button></div>
  </DialogContent></Dialog>;
}
