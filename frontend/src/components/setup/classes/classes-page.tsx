'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, MoneyInput } from '@/components/ui/form';
import { Badge, Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { ClassTypeInput, ClubMember, CoachingTypeInput, ManageClassType, ManageCoachingType, ManageTier, TierInput } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { duration, money } from '@/lib/utils';
import { ArchiveButton, ArchivedList, ItemCard, Section } from '../catalogue-ui';
import { FormDialog } from '../form-dialog';
import { WholeNumber } from '../number-field';
import { useCatalogue } from '../use-catalogue';
import { asTyped, useItemForm, type Say } from '../use-item-form';
import { CoachRatesDialog, rateLines } from './coach-rates';
import { CoachTiers } from './coach-tiers';

type Classes = ReturnType<typeof useCatalogue<ManageClassType, ClassTypeInput>>;
type Coaching = ReturnType<typeof useCatalogue<ManageCoachingType, CoachingTypeInput>>;

export function ClassesPage() {
  const role = useClubRole(); const { slug } = role;
  const classes: Classes = useCatalogue(slug, 'classes');
  const coaching: Coaching = useCatalogue(slug, 'coaching');
  const tiers = useCatalogue<ManageTier, TierInput>(slug, 'tiers');
  const members = useApi<ClubMember[]>(`/clubs/${slug}/manage/members`);
  const coaches = members.data?.filter(member => member.isCoach && member.active) ?? null;
  const [editingClass, setEditingClass] = useState<ManageClassType | 'new' | null>(null);
  const [editingSession, setEditingSession] = useState<ManageCoachingType | 'new' | null>(null);
  const [editingCoach, setEditingCoach] = useState<ClubMember | null>(null);
  const seesPay = may(role, 'TEAM', 'MONEY');
  return <><PageHeader title="Classes and 1-1" description="What your coaches teach, what it costs and what they are paid. Put dates in the calendar." />
    <div className="space-y-12">
      <Section title="Classes" description="A class has a coach and several players. Players book one date at a time." action={classes.items && classes.items.length > 0 && <Button variant="outline" onClick={() => setEditingClass('new')}><Plus size={17} aria-hidden />Add a class</Button>}>
        {classes.error && !classes.items ? <LoadError message={classes.error} retry={classes.reload} /> : !classes.items ? <Loading />
          : !classes.items.length ? <EmptyState title="Do you run classes?" action={<Button onClick={() => setEditingClass('new')}>Add your first class</Button>}>Describe it once here, such as “Beginners, under 16”. Then put its dates in the calendar, once or every week.</EmptyState>
            : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{classes.items.map(type => <ItemCard key={type.id} title={type.name} price={`${money(type.price)} for ${duration(type.minutes)}`} onEdit={() => setEditingClass(type)}
              badges={<>{[type.level, type.ageGroup].filter(Boolean).map(text => <Badge key={text}>{text}</Badge>)}{type.requiresApproval && <Badge tone="warning">You approve bookings</Badge>}</>}
              lines={[`Up to ${type.capacity} ${type.capacity === 1 ? 'player' : 'players'}`, `Coach gets ${money(type.coachPay)} a session`]} />)}</div>}
        <ArchivedList items={classes.archived} restore={classes.restore} />
      </Section>

      <Section title="1-1 coaching" description="A player picks a coach and a time, and the coach accepts. The price includes the table." action={coaching.items && coaching.items.length > 0 && <Button variant="outline" onClick={() => setEditingSession('new')}><Plus size={17} aria-hidden />Add a 1-1 session</Button>}>
        {coaching.error && !coaching.items ? <LoadError message={coaching.error} retry={coaching.reload} /> : !coaching.items ? <Loading />
          : !coaching.items.length ? <EmptyState title="Do your coaches teach 1-1?" action={<Button onClick={() => setEditingSession('new')}>Add a 1-1 session</Button>}>Set the length and price once. Every coach can teach it, and you can give a coach another price.</EmptyState>
            : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{coaching.items.map(type => <ItemCard key={type.id} title={type.name} price={`${money(type.price)} for ${duration(type.minutes)}`} onEdit={() => setEditingSession(type)}
              lines={[type.tierId ? `On a ${tiers.items?.find(tier => tier.id === type.tierId)?.name ?? 'chosen'} table` : 'On any free table', `Coach gets ${money(type.coachPay)} a session`]} />)}</div>}
        <ArchivedList items={coaching.archived} restore={coaching.restore} />
      </Section>

      <CoachTiers slug={slug} coaches={coaches} coachesError={members.error} reloadCoaches={members.reload}
        sessions={coaching.items ?? []} archivedSessions={coaching.archived} />

      <Section title="Coaches with their own price or pay" description="Set individual coach pay, or a player price for coaches without a tier.">
        {members.error && !members.data ? <LoadError message={members.error} retry={members.reload} /> : !coaches ? <Loading />
          : !coaches.length ? <EmptyState title="No coaches yet" action={may(role, 'TEAM') && <Button asChild><Link href={`/manage/${slug}/team`}>Invite a coach</Link></Button>}>{may(role, 'TEAM') ? 'Invite your coaches so players can book them.' : 'Ask whoever manages the team to invite your coaches.'}</EmptyState>
            : <Card className="divide-y divide-line p-0">{coaches.map(coach => {
              const lines = rateLines(coach.rates, classes.items ?? [], coaching.items ?? []);
              return <div key={coach.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="font-medium">{coach.name}</p><p className="text-sm text-muted">{seesPay ? lines.join(' · ') || 'Usual prices and pay' : 'Only people who manage the team or money see this.'}</p></div>
                {seesPay && <Button size="sm" variant="outline" onClick={() => setEditingCoach(coach)}>Change<span className="sr-only"> {coach.name}’s prices and pay</span></Button>}</div>;
            })}</Card>}
      </Section>
    </div>
    {editingClass && <ClassDialog type={editingClass === 'new' ? null : editingClass} classes={classes} onClose={() => setEditingClass(null)} />}
    {editingSession && <SessionDialog type={editingSession === 'new' ? null : editingSession} coaching={coaching} tiers={tiers.items ?? []} onClose={() => setEditingSession(null)} />}
    {editingCoach && <CoachRatesDialog slug={slug} member={editingCoach} classes={classes.items ?? []} coaching={coaching.items ?? []} reload={members.reload} onClose={() => setEditingCoach(null)} onSaved={saved => members.setData(members.data!.map(member => (member.id === saved.id ? saved : member)))} />}
  </>;
}

const lengths = Array.from({ length: 12 }, (_, index) => (index + 1) * 30);
const LengthSelect = ({ value, onChange, ...props }: { value: number; onChange: (minutes: number) => void; id?: string }) =>
  <select {...props} value={value} onChange={event => onChange(Number(event.target.value))}>{[...new Set([...lengths, value])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{duration(minutes)}</option>)}</select>;

/** A box can be empty while someone types. */
type ClassForm = Omit<ClassTypeInput, 'capacity' | 'price' | 'coachPay'> & { capacity: number | null; price: number | null; coachPay: number | null };
const sayClass: Say<ClassTypeInput> = {
  name: ['Name', asTyped], description: ['What players will do', asTyped], level: ['Level', asTyped], ageGroup: ['Ages', asTyped], minutes: ['Length', duration], capacity: ['Players at most', String],
  price: ['Price per player', money], coachPay: ['Coach gets per session', money], requiresApproval: ['We approve each booking', on => (on ? 'Yes' : 'No')],
};

function ClassDialog({ type, classes, onClose }: { type: ManageClassType | null; classes: Classes; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<ClassTypeInput, ClassForm>({
    item: type, blank: { name: '', description: '', level: '', ageGroup: '', minutes: 90, capacity: 8, price: null, coachPay: null, requiresApproval: false },
    read: ({ name, description, level, ageGroup, minutes, capacity, price, coachPay, requiresApproval }) => ({ name, description, level, ageGroup, minutes, capacity, price, coachPay, requiresApproval }),
    write: form => ({ ...form, capacity: form.capacity!, price: form.price!, coachPay: form.coachPay ?? 0 }),
    say: sayClass, reload: classes.reload,
  });
  const { capacity, price } = value;
  const field = (key: 'name' | 'description' | 'level' | 'ageGroup') => ({ value: value[key], onChange: (event: { target: { value: string } }) => edit({ [key]: event.target.value }) });
  async function store() {
    if (price === null || capacity === null) return save.setError(price === null ? 'Enter a price. Use 0 if it is free.' : 'Enter how many players fit.');
    if (await send(input => classes.save(type?.id ?? null, input), type ? 'Class saved' : 'Class added. Now put its dates in the calendar.')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={type ? `Edit ${type.name}` : 'Add a class'} description={type ? 'Dates already in the calendar keep their length, number of places and coach pay.' : undefined} save={save} news={news} onSave={() => void store()}
    extra={type && <ArchiveButton name={type.name} archive={() => classes.archive(type.id)} onDone={onClose} explain="You can no longer schedule it. Past dates stay in your records, and you can bring it back later." />}>
    <Field label="Name"><input {...field('name')} maxLength={80} required placeholder="Beginner class" /></Field>
    <Field label="What players will do" optional><textarea rows={3} {...field('description')} maxLength={2000} /></Field>
    <div className="grid items-end gap-5 sm:grid-cols-2">
      <Field label="Level" optional><input {...field('level')} maxLength={60} placeholder="Beginner" /></Field>
      <Field label="Ages" optional><input {...field('ageGroup')} maxLength={60} placeholder="Under 16" /></Field>
      <Field label="Length"><LengthSelect value={value.minutes} onChange={minutes => edit({ minutes })} /></Field>
      <Field label="Players at most"><WholeNumber value={capacity} onChange={next => edit({ capacity: next })} required /></Field>
      <Field label="Price per player"><MoneyInput value={price} onChange={next => edit({ price: next })} required /></Field>
      <Field label="Coach gets per session" hint="Players never see this"><MoneyInput value={value.coachPay} onChange={coachPay => edit({ coachPay })} placeholder="0" /></Field>
    </div>
    <CheckRow label="We approve each booking" hint="Players ask for a place, and you accept or decline. Leave it off to let them book at once." checked={value.requiresApproval} onChange={event => edit({ requiresApproval: event.target.checked })} />
  </FormDialog>;
}

type SessionForm = Omit<CoachingTypeInput, 'price' | 'coachPay'> & { price: number | null; coachPay: number | null };
const saySession = (tiers: ManageTier[]): Say<CoachingTypeInput> => ({
  name: ['Name', asTyped], description: ['Description', asTyped], minutes: ['Length', duration], price: ['Player pays', money], coachPay: ['Coach gets', money],
  tierId: ['Table used', id => (id ? `${tiers.find(tier => tier.id === id)?.name ?? 'Another kind'} only` : 'Any free table')],
});

function SessionDialog({ type, coaching, tiers, onClose }: { type: ManageCoachingType | null; coaching: Coaching; tiers: ManageTier[]; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<CoachingTypeInput, SessionForm>({
    item: type, blank: { name: coaching.items?.length ? '' : '1-1 coaching', description: '', minutes: 60, price: null, coachPay: null, tierId: null },
    read: ({ name, description, minutes, price, coachPay, tierId }) => ({ name, description, minutes, price, coachPay, tierId }),
    write: form => ({ ...form, price: form.price!, coachPay: form.coachPay ?? 0 }),
    say: saySession(tiers), reload: coaching.reload,
  });
  async function store() {
    if (value.price === null) return save.setError('Enter a price. Use 0 if it is free.');
    if (await send(input => coaching.save(type?.id ?? null, input), type ? 'Session saved' : 'Session added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={type ? `Edit ${type.name}` : 'Add a 1-1 session'} save={save} news={news} onSave={() => void store()}
    extra={type && <ArchiveButton name={type.name} archive={() => coaching.archive(type.id)} onDone={onClose} explain="Players can no longer ask for it. Sessions already booked go ahead, and you can bring it back later." />}>
    <Field label="Name"><input value={value.name} onChange={event => edit({ name: event.target.value })} maxLength={80} required /></Field>
    <Field label="Description" optional><textarea rows={3} value={value.description} onChange={event => edit({ description: event.target.value })} maxLength={2000} /></Field>
    <div className="grid items-end gap-5 sm:grid-cols-2">
      <Field label="Length"><LengthSelect value={value.minutes} onChange={minutes => edit({ minutes })} /></Field>
      <Field label="Table used"><select value={value.tierId ?? ''} onChange={event => edit({ tierId: event.target.value || null })}><option value="">Any free table</option>{tiers.map(tier => <option key={tier.id} value={tier.id}>{tier.name} only</option>)}</select></Field>
      <Field label="Player pays" hint="Includes the table"><MoneyInput value={value.price} onChange={price => edit({ price })} required /></Field>
      <Field label="Coach gets" hint="Players never see this"><MoneyInput value={value.coachPay} onChange={coachPay => edit({ coachPay })} placeholder="0" /></Field>
    </div>
  </FormDialog>;
}
