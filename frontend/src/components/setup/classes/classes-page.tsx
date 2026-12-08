'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, MoneyInput } from '@/components/ui/form';
import { Badge, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { ClassTypeInput, ClubMember, ManageClassType } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { duration, money } from '@/lib/utils';
import { ArchiveButton, ArchivedList, ItemCard, Section } from '../catalogue-ui';
import { FormDialog } from '../form-dialog';
import { WholeNumber } from '../number-field';
import { useCatalogue } from '../use-catalogue';
import { asTyped, useItemForm, type Say } from '../use-item-form';
import { CoachTiers } from './coach-tiers';

type Classes = ReturnType<typeof useCatalogue<ManageClassType, ClassTypeInput>>;

export function ClassesPage() {
  const role = useClubRole(); const { slug } = role;
  const classes: Classes = useCatalogue(slug, 'classes');
  const members = useApi<ClubMember[]>(`/clubs/${slug}/manage/members`);
  const coaches = members.data?.filter(member => member.isCoach && member.active) ?? null;
  const [editingClass, setEditingClass] = useState<ManageClassType | 'new' | null>(null);
  return <><PageHeader title="Classes and 1-1" description="Set what players can book and what they pay."
    actions={may(role, 'MONEY') ? <Button asChild variant="outline"><Link href={`/manage/${slug}/coach-pay`}>Coach pay</Link></Button> : undefined} />
    <div className="space-y-12">
      <Section title="Group classes" description="Set the class price and number of places. Assign a coach when you schedule a date in the calendar." action={classes.items && classes.items.length > 0 && <Button variant="outline" onClick={() => setEditingClass('new')}><Plus size={17} aria-hidden />Add a class</Button>}>
        {classes.error && !classes.items ? <LoadError message={classes.error} retry={classes.reload} /> : !classes.items ? <Loading />
          : !classes.items.length ? <EmptyState title="Do you run classes?" action={<Button onClick={() => setEditingClass('new')}>Add your first class</Button>}>Describe it once here, such as “Beginners, under 16”. Then put its dates in the calendar, once or every week.</EmptyState>
            : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{classes.items.map(type => <ItemCard key={type.id} title={type.name} price={`${money(type.price)} for ${duration(type.minutes)}`} onEdit={() => setEditingClass(type)}
              badges={<>{[type.level, type.ageGroup].filter(Boolean).map(text => <Badge key={text}>{text}</Badge>)}{type.requiresApproval && <Badge tone="warning">You approve bookings</Badge>}</>}
              lines={[`Up to ${type.capacity} ${type.capacity === 1 ? 'player' : 'players'}`]} />)}</div>}
        <ArchivedList items={classes.archived} restore={classes.restore} />
      </Section>

      <CoachTiers slug={slug} coaches={coaches} coachesError={members.error} reloadCoaches={members.reload} />
    </div>
    {editingClass && <ClassDialog type={editingClass === 'new' ? null : editingClass} classes={classes} onClose={() => setEditingClass(null)} />}
  </>;
}

const lengths = Array.from({ length: 12 }, (_, index) => (index + 1) * 30);
const LengthSelect = ({ value, onChange, ...props }: { value: number; onChange: (minutes: number) => void; id?: string }) =>
  <select {...props} value={value} onChange={event => onChange(Number(event.target.value))}>{[...new Set([...lengths, value])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{duration(minutes)}</option>)}</select>;

/** A box can be empty while someone types. */
type ClassForm = Omit<ClassTypeInput, 'capacity' | 'price'> & { capacity: number | null; price: number | null };
const sayClass: Say<ClassTypeInput> = {
  name: ['Name', asTyped], description: ['What players will do', asTyped], level: ['Level', asTyped], ageGroup: ['Ages', asTyped], minutes: ['Length', duration], capacity: ['Players at most', String],
  price: ['Price per player', money], coachPay: ['Coach gets per session', money], requiresApproval: ['We approve each booking', on => (on ? 'Yes' : 'No')],
};

function ClassDialog({ type, classes, onClose }: { type: ManageClassType | null; classes: Classes; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<ClassTypeInput, ClassForm>({
    item: type, blank: { name: '', description: '', level: '', ageGroup: '', minutes: 90, capacity: 8, price: null, coachPay: 0, requiresApproval: false },
    read: ({ name, description, level, ageGroup, minutes, capacity, price, coachPay, requiresApproval }) => ({ name, description, level, ageGroup, minutes, capacity, price, coachPay, requiresApproval }),
    write: form => ({ ...form, capacity: form.capacity!, price: form.price! }),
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
    </div>
    <CheckRow label="We approve each booking" hint="Players ask for a place, and you accept or decline. Leave it off to let them book at once." checked={value.requiresApproval} onChange={event => edit({ requiresApproval: event.target.checked })} />
  </FormDialog>;
}
