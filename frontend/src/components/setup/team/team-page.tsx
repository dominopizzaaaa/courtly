'use client';

import Link from 'next/link';
import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field } from '@/components/ui/form';
import { Badge, Card, LoadError, Loading, Notice, PageHeader } from '@/components/ui/surface';
import { apiDelete, apiPatch } from '@/lib/api';
import type { ClubMember, MemberInput, MyClubRole } from '@/lib/contract';
import { may, useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { initials, money } from '@/lib/utils';
import { ArchivedList, Section } from '../catalogue-ui';
import { ConfirmDialog, FormDialog } from '../form-dialog';
import { ImagePicker } from '../image-picker';
import { asTyped, useItemForm } from '../use-item-form';
import { useSave } from '../use-save';
import { CoachRequests } from './coach-requests';
import { Invitations } from './invites';
import { permissionLabel, RoleFields } from './permissions';

type Editing = { member: ClubMember; part: 'role' | 'card' | 'remove' };

export function TeamPage() {
  const role = useClubRole(); const { slug } = role;
  const { refresh } = useSession();
  const members = useApi<ClubMember[]>(`/clubs/${slug}/manage/members`);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const base = `/clubs/${slug}/manage/members`;
  function change(member: ClubMember) {
    const list = (members.data ?? []).map(candidate => (candidate.id === member.id ? member : candidate));
    members.setData([...list.filter(candidate => candidate.active), ...list.filter(candidate => !candidate.active)]);
    // My own menu depends on my role.
    if (member.id === role.memberId) void refresh();
  }
  const close = () => setEditing(null);
  const list = members.data;
  return <><PageHeader title="Coaches and staff" description="Who works at your club, what each person can do, and the coach cards players see." actions={<Button onClick={() => setInviting(true)}><UserPlus size={17} aria-hidden />Invite someone</Button>} />
    <div className="space-y-12">
      <Section title="Your team">
        {members.error && !list ? <LoadError message={members.error} retry={members.reload} /> : !list ? <Loading />
          : <><div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{list.filter(member => member.active).map(member => <MemberCard key={member.id} member={member} me={role} onEdit={part => setEditing({ member, part })} />)}</div>
            {list.filter(member => member.active).length === 1 && <Notice className="mt-4" title="It’s only you so far">Invite your coaches so players can book them, or front desk staff so they can take bookings.</Notice>}</>}
        <ArchivedList label="No longer on the team" items={list?.filter(member => !member.active) ?? []} restore={async id => change(await apiPatch<ClubMember>(`${base}/${id}`, { active: true }))} />
      </Section>
      <CoachRequests role={role} onJoined={() => void members.reload()} />
      <Invitations role={role} adding={inviting} onAdd={() => setInviting(true)} onDone={() => setInviting(false)} />
    </div>
    {editing?.part === 'role' && <RoleDialog base={base} me={role} member={editing.member} reload={members.reload} onSaved={change} onClose={close} />}
    {editing?.part === 'card' && <CardDialog slug={slug} base={base} member={editing.member} reload={members.reload} onSaved={change} onClose={close} />}
    {editing?.part === 'remove' && <RemoveDialog base={base} member={editing.member} onSaved={change} onClose={close} />}
  </>;
}

function MemberCard({ member, me, onEdit }: { member: ClubMember; me: MyClubRole; onEdit: (part: Editing['part']) => void }) {
  const self = member.id === me.memberId;
  // The same rules the API applies, so nobody is offered a button that refuses.
  const mayChangeRole = member.isOwner ? self : me.isOwner || !member.permissions.includes('TEAM');
  const mayEditCard = mayChangeRole || self;
  return <Card><div className="flex items-start gap-4">
    <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full bg-brand-soft font-semibold">{member.photoUrl ? <img src={member.photoUrl} alt="" className="h-full w-full object-cover" /> : <span aria-hidden>{initials(member.name)}</span>}</div>
    <div className="min-w-0"><h3 className="wrap-anywhere font-semibold">{member.name}{self && <span className="font-normal text-muted"> (you)</span>}</h3><p className="break-all text-sm text-muted">{member.email}</p></div></div>
    <div className="mt-3 flex flex-wrap gap-1.5">{member.isOwner && <Badge tone="brand">Owner</Badge>}{member.isCoach && <Badge tone="success">Coach</Badge>}{!member.isOwner && member.permissions.map(permission => <Badge key={permission}>{permissionLabel(permission)}</Badge>)}</div>
    {member.isCoach && member.active && <CoachSetup member={member} me={me} />}
    {member.isCoach && <p className="mt-3 text-sm text-muted">{member.coachTitle || member.coachBio ? <>{member.coachTitle && <span className="font-medium text-ink">{member.coachTitle}. </span>}<span className="line-clamp-2">{member.coachBio}</span></> : 'No coach card yet. Add a photo and a few words so players can choose them.'}</p>}
    <div className="mt-4 flex flex-wrap gap-2">
      {mayChangeRole && <Button size="sm" variant="outline" onClick={() => onEdit('role')}>{member.isOwner ? 'Do you coach?' : 'What they can do'}<span className="sr-only"> for {member.name}</span></Button>}
      {member.isCoach && mayEditCard && <Button size="sm" variant="outline" onClick={() => onEdit('card')}>Coach card<span className="sr-only"> of {member.name}</span></Button>}
      {!member.isOwner && !self && mayChangeRole && <Button size="sm" variant="ghost" onClick={() => onEdit('remove')}>Remove<span className="sr-only"> {member.name}</span></Button>}
    </div>
  </Card>;
}

type DialogProps = { base: string; member: ClubMember; onSaved: (member: ClubMember) => void; onClose: () => void };

type Access = Pick<MemberInput, 'isCoach' | 'permissions'>;
type Card = Pick<MemberInput, 'coachTitle' | 'coachBio'>;

function RoleDialog({ base, me, member, reload, onSaved, onClose }: DialogProps & { me: MyClubRole; reload: () => unknown }) {
  const { value: access, edit: setAccess, save, news, store } = useItemForm<Access, Access>({
    // An owner always has every access, so only coaching is theirs to change.
    item: member, read: ({ isCoach, permissions }) => ({ isCoach, permissions }), write: form => (member.isOwner ? { isCoach: form.isCoach } as Access : form), reload,
    say: { isCoach: ['Coach', coaches => (coaches ? 'Yes' : 'No')], permissions: ['Access', list => list.map(permissionLabel).join(', ') || 'None'] },
  });
  return <FormDialog open onClose={onClose} title={member.isOwner ? 'Do you coach here?' : `What ${member.name} can do`} description={member.isOwner ? 'As the owner you always have access to everything.' : 'We tell them when this changes.'} save={save} news={news}
    onSave={() => void store(async input => onSaved(await apiPatch<ClubMember>(`${base}/${member.id}`, input)), 'Saved').then(done => { if (done) onClose(); })}>
    {member.isOwner ? <CheckRow label="I’m also a coach" hint="Players can book you, and you get a coach card on your club’s page" checked={access.isCoach} onChange={event => setAccess({ isCoach: event.target.checked })} /> : <RoleFields me={me} value={access} onChange={setAccess} />}
  </FormDialog>;
}

function CardDialog({ slug, base, member, reload, onSaved, onClose }: DialogProps & { slug: string; reload: () => unknown }) {
  const { value, edit, save, news, store } = useItemForm<Card, Card>({
    item: member, read: ({ coachTitle, coachBio }) => ({ coachTitle, coachBio }), write: form => form, reload,
    say: { coachTitle: ['Title', asTyped], coachBio: ['About this coach', asTyped] },
  });
  const [photoUrl, setPhoto] = useState(member.photoUrl);
  return <FormDialog open onClose={onClose} title={`${member.name}’s coach card`} description="Players see this when they choose a coach." save={save} news={news}
    onSave={() => void store(async input => onSaved(await apiPatch<ClubMember>(`${base}/${member.id}`, input)), 'Coach card saved').then(done => { if (done) onClose(); })}>
    <ImagePicker slug={slug} kind="COACH" memberId={member.id} label="Photo" imageId={photoUrl?.split('/').at(-1) ?? null} url={photoUrl} className="h-24 w-24 rounded-full"
      onChange={image => { setPhoto(image?.url ?? null); onSaved({ ...member, photoUrl: image?.url ?? null }); }} />
    <Field label="Title" optional hint="Such as Head coach"><input value={value.coachTitle} onChange={event => edit({ coachTitle: event.target.value })} maxLength={80} /></Field>
    <Field label="About this coach" optional hint="Experience, who they teach, languages"><textarea rows={5} value={value.coachBio} onChange={event => edit({ coachBio: event.target.value })} maxLength={1500} /></Field>
  </FormDialog>;
}

function RemoveDialog({ base, member, onSaved, onClose }: DialogProps) {
  const save = useSave();
  return <ConfirmDialog open onClose={onClose} title={`Remove ${member.name} from your team?`} confirmLabel="Remove from team" save={save}
    onConfirm={() => void save.run(async () => onSaved(await apiDelete<ClubMember>(`${base}/${member.id}`)), `${member.name} is no longer on your team`).then(done => { if (done) onClose(); })}>
    They lose access to your club’s tools at once and we let them know. Their past sessions and pay stay in your records, and they can still play here.</ConfirmDialog>;
}

/** What a coach still needs before players can book them, and what the club pays them. */
function CoachSetup({ member, me }: { member: ClubMember; me: MyClubRole }) {
  const base = `/manage/${me.slug}`;
  const pay = member.hourlyPay;
  const rate = (value: number | null) => (value === null ? 'not set' : `${money(value)} an hour`);
  const link = 'font-semibold text-ink underline tap-around';
  return <ul className="mt-3 space-y-1 text-sm">
    <li>{member.coachTierName ? <span className="text-muted">Coach tier: <span className="font-medium text-ink">{member.coachTierName}</span></span>
      : <span className="text-warning">Not in a coach tier yet, so players can’t book 1-1 with them.{may(me, 'CATALOGUE') && <> <Link href={`${base}/classes`} className={link}>Add them to a tier</Link></>}</span>}</li>
    {pay && <li>{pay.oneToOne === null && pay.group === null
      ? <span className="text-warning">No pay rates yet.{may(me, 'MONEY') && <> <Link href={`${base}/coach-pay/${member.id}`} className={link}>Set their pay</Link></>}</span>
      : <span className="text-muted">Pay: 1-1 {rate(pay.oneToOne)}, classes {rate(pay.group)}{may(me, 'MONEY') && <> · <Link href={`${base}/coach-pay/${member.id}`} className={link}>Change</Link></>}</span>}</li>}
  </ul>;
}
