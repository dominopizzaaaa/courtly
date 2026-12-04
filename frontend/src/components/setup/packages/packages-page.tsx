'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, MoneyInput, Segmented } from '@/components/ui/form';
import { Badge, EmptyState, LoadError, Loading, Notice, PageHeader } from '@/components/ui/surface';
import type { ClassTypeInput, CoachingTypeInput, CreditUse, ManageClassType, ManageCoachingType, ManagePackage, ManagePassPlan, ManageTier, PackageInput, PassPlanInput, TierInput } from '@/lib/contract';
import { windowText } from '@/lib/money-text';
import { credits as creditText, money } from '@/lib/utils';
import { ArchiveButton, ArchivedList, ItemCard, Section } from '../catalogue-ui';
import { FormDialog } from '../form-dialog';
import { WholeNumber } from '../number-field';
import { WindowsEditor } from '../time-windows';
import { useCatalogue } from '../use-catalogue';
import { asTyped, useItemForm, type Say } from '../use-item-form';
import { allUses, packageBonus, packageExample, passExample, usesText, validityText, type Prices } from './describe';

type Packages = ReturnType<typeof useCatalogue<ManagePackage, PackageInput>>;
type Plans = ReturnType<typeof useCatalogue<ManagePassPlan, PassPlanInput>>;
const sold = (count: number) => (count ? <Badge tone="brand">{count} sold</Badge> : null);

export function PackagesPage() {
  const { slug } = useClubRole();
  const packages: Packages = useCatalogue(slug, 'packages');
  const plans: Plans = useCatalogue(slug, 'pass-plans');
  const tiers = useCatalogue<ManageTier, TierInput>(slug, 'tiers');
  const classes = useCatalogue<ManageClassType, ClassTypeInput>(slug, 'classes');
  const coaching = useCatalogue<ManageCoachingType, CoachingTypeInput>(slug, 'coaching');
  const prices: Prices = { tiers: tiers.items ?? [], classes: classes.items ?? [], coaching: coaching.items ?? [] };
  const [editingPackage, setEditingPackage] = useState<ManagePackage | 'new' | null>(null);
  const [editingPlan, setEditingPlan] = useState<ManagePassPlan | 'new' | null>(null);
  return <><PageHeader title="Packages and memberships" description="Ways for regular players to pay less. Changing one never changes what someone already bought." />
    <div className="space-y-12">
      <Section title="Credit packages" description="Players pay once and spend the credits as they book. One credit is worth S$1 of your normal prices." action={packages.items && packages.items.length > 0 && <Button variant="outline" onClick={() => setEditingPackage('new')}><Plus size={17} aria-hidden />Add a package</Button>}>
        {packages.error && !packages.items ? <LoadError message={packages.error} retry={packages.reload} /> : !packages.items ? <Loading />
          : !packages.items.length ? <EmptyState title="Reward players who pay ahead" action={<Button onClick={() => setEditingPackage('new')}>Add your first package</Button>}>For example, pay S$120 and get 144 credits: 12 hours on a S$12 table for the price of 10.</EmptyState>
            : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{packages.items.map(pack => <ItemCard key={pack.id} title={pack.name} price={`${money(pack.price)} for ${creditText(pack.credits)}`} onEdit={() => setEditingPackage(pack)}
              badges={<>{pack.category && <Badge>{pack.category}</Badge>}{packageBonus(pack.price, pack.credits) && <Badge tone={pack.credits > pack.price ? 'success' : 'warning'}>{packageBonus(pack.price, pack.credits)}</Badge>}{sold(pack.soldCount)}</>}
              lines={[usesText(pack.usableFor), packageExample(pack.price, pack.credits, pack.usableFor, prices), validityText(pack.validityDays)]} />)}</div>}
        <ArchivedList items={packages.archived} restore={packages.restore} />
      </Section>

      <Section title="Memberships" description="Players pay once, then book the tables it covers for nothing until it ends. It does not renew by itself." action={plans.items && plans.items.length > 0 && <Button variant="outline" onClick={() => setEditingPlan('new')}><Plus size={17} aria-hidden />Add a membership</Button>}>
        {plans.error && !plans.items ? <LoadError message={plans.error} retry={plans.reload} /> : !plans.items || !tiers.items ? <Loading />
          : !tiers.items.length ? <EmptyState title="Set your table prices first" action={<Button asChild><Link href={`/manage/${slug}/tables`}>Set table prices</Link></Button>}>A membership covers one or more kinds of table.</EmptyState>
            : !plans.items.length ? <EmptyState title="Fill your quiet hours" action={<Button onClick={() => setEditingPlan('new')}>Add a membership</Button>}>For example, S$150 for 30 days of Normal tables on weekday mornings.</EmptyState>
              : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{plans.items.map(plan => <ItemCard key={plan.id} title={plan.name} price={`${money(plan.price)} for ${plan.durationDays} ${plan.durationDays === 1 ? 'day' : 'days'}`} onEdit={() => setEditingPlan(plan)} badges={sold(plan.soldCount)}
                lines={[passExample({ ...plan, tierNames: tierNames(tiers.items!, plan.tierIds) })]} />)}</div>}
        <ArchivedList items={plans.archived} restore={plans.restore} />
      </Section>
    </div>
    {editingPackage && <PackageDialog pack={editingPackage === 'new' ? null : editingPackage} packages={packages} prices={prices} onClose={() => setEditingPackage(null)} />}
    {editingPlan && <PlanDialog plan={editingPlan === 'new' ? null : editingPlan} plans={plans} tiers={tiers.items ?? []} onClose={() => setEditingPlan(null)} />}
  </>;
}
const tierNames = (tiers: ManageTier[], ids: string[]) => tiers.filter(tier => ids.includes(tier.id)).map(tier => tier.name);

/** Boxes can be empty while someone types. No days typed yet is 0, as null is credits that never expire;
 * nothing ticked yet is an empty list, as null is credits for everything. */
type PackageForm = Omit<PackageInput, 'price' | 'credits' | 'usableFor'> & { price: number | null; credits: number | null; usableFor: CreditUse[] | null };
const sayPackage: Say<PackageInput> = {
  name: ['Name', asTyped], description: ['Description', asTyped], category: ['List it under', asTyped], price: ['Price', money], credits: ['Credits they get', creditText],
  validityDays: ['How long credits last', validityText], usableFor: ['What they can be used for', usesText],
};

function PackageDialog({ pack, packages, prices, onClose }: { pack: ManagePackage | null; packages: Packages; prices: Prices; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<PackageInput, PackageForm>({
    item: pack, blank: { name: '', description: '', category: '', price: null, credits: null, validityDays: 180, usableFor: null },
    read: ({ name, description, category, price, credits, validityDays, usableFor }) => ({ name, description, category, price, credits, validityDays, usableFor: usableFor.length ? usableFor : null }),
    write: form => ({ ...form, price: form.price!, credits: form.credits!, usableFor: form.usableFor ?? [] }),
    say: sayPackage, reload: packages.reload,
  });
  const { price, credits, validityDays, usableFor: uses } = value;
  const field = (key: 'name' | 'description' | 'category') => ({ value: value[key], onChange: (event: { target: { value: string } }) => edit({ [key]: event.target.value }) });
  async function store() {
    const problem = price === null ? 'Enter what the package costs.' : !credits ? 'Enter how many credits people get.' : validityDays === 0 ? 'Enter how many days the credits last.' : uses?.length === 0 ? 'Tick at least one thing the credits can be used for.' : null;
    if (problem) return save.setError(problem);
    if (await send(input => packages.save(pack?.id ?? null, input), pack ? 'Package saved' : 'Package added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={pack ? `Edit ${pack.name}` : 'Add a credit package'} description={pack?.soldCount ? 'Changes are for new buyers. Packages already sold stay as they were.' : undefined} save={save} news={news} onSave={() => void store()}
    extra={pack && <ArchiveButton name={pack.name} archive={() => packages.archive(pack.id)} onDone={onClose} explain="Nobody can buy it any more. Players keep the credits they have, and you can bring it back later." />}>
    <Field label="Name"><input {...field('name')} maxLength={80} required placeholder="10 + 2 hours" /></Field>
    <div className="grid items-end gap-5 sm:grid-cols-2">
      <Field label="Price"><MoneyInput value={price} onChange={next => edit({ price: next })} required /></Field>
      <Field label="Credits they get" hint="1 credit pays for S$1"><MoneyInput value={credits} onChange={next => edit({ credits: next })} prefix="" required /></Field>
    </div>
    <div aria-live="polite">{price !== null && Boolean(credits) && <Notice tone={credits! < price ? 'warning' : 'brand'}>{packageExample(price, credits!, uses ?? [], prices)}.{credits! < price && ' That is less than they pay, so nobody would gain from it.'}</Notice>}</div>
    <div className="space-y-3"><h3 className="text-sm font-semibold">What can these credits be used for?</h3>
      <Segmented label="What can these credits be used for?" value={uses ? 'some' : 'all'} options={[{ value: 'all', label: 'Everything' }, { value: 'some', label: 'Only some things' }]} onChange={choice => edit({ usableFor: choice === 'all' ? null : pack?.usableFor.length ? pack.usableFor : ['TABLE'] })} />
      {uses && <div className="flex flex-wrap gap-x-6 gap-y-3">{allUses.map(use => <CheckRow key={use.value} label={use.label} checked={uses.includes(use.value)} onChange={event => edit({ usableFor: allUses.map(other => other.value).filter(other => (other === use.value ? event.target.checked : uses.includes(other))) })} />)}</div>}
      <p className="text-sm text-muted">Limit a discounted table package to tables, so its cheaper credits don’t also pay for coaching.</p></div>
    <div className="space-y-3"><CheckRow label="Credits expire" checked={validityDays !== null} onChange={event => edit({ validityDays: event.target.checked ? pack?.validityDays ?? 180 : null })} />
      {validityDays !== null && <Field label="Days they last" hint="Counted from the day of buying"><WholeNumber value={validityDays || null} onChange={days => edit({ validityDays: days ?? 0 })} suffix="days" /></Field>}</div>
    <Field label="List it under" optional hint="Packages with the same heading are shown together, such as Table rental"><input {...field('category')} maxLength={60} /></Field>
    <Field label="Description" optional><textarea rows={2} {...field('description')} maxLength={2000} /></Field>
  </FormDialog>;
}

type PlanForm = Omit<PassPlanInput, 'price' | 'durationDays'> & { price: number | null; durationDays: number | null };
const sayPlan = (tiers: ManageTier[]): Say<PassPlanInput> => ({
  name: ['Name', asTyped], description: ['Description', asTyped], price: ['Price', money], durationDays: ['Lasts', days => (days === 1 ? '1 day' : `${days} days`)],
  maxBookingsPerDay: ['Bookings a day', limit => (limit === null ? 'No limit' : String(limit))], tierIds: ['Tables it covers', ids => tierNames(tiers, ids).join(', ') || 'Another kind of table'],
  windows: ['When it can be used', windows => windows.map(windowText).join('; ') || 'Any time you are open'],
});

function PlanDialog({ plan, plans, tiers, onClose }: { plan: ManagePassPlan | null; plans: Plans; tiers: ManageTier[]; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<PassPlanInput, PlanForm>({
    item: plan, blank: { name: '', description: '', price: null, durationDays: 30, maxBookingsPerDay: null, tierIds: tiers.length === 1 ? [tiers[0]!.id] : [], windows: [] },
    read: ({ name, description, price, durationDays, maxBookingsPerDay, tierIds, windows }) => ({ name, description, price, durationDays, maxBookingsPerDay, tierIds, windows }),
    write: form => ({ ...form, price: form.price!, durationDays: form.durationDays!, maxBookingsPerDay: form.maxBookingsPerDay || null }),
    say: sayPlan(tiers), reload: plans.reload,
  });
  const { price, durationDays, maxBookingsPerDay: limit, tierIds, windows } = value;
  async function store() {
    const problem = price === null ? 'Enter what the membership costs.' : !durationDays ? 'Enter how many days it lasts.' : !tierIds.length ? 'Tick the tables this membership covers.' : windows.some(window => !window.weekdays.length) ? 'Choose the days for each time.' : null;
    if (problem) return save.setError(problem);
    if (await send(input => plans.save(plan?.id ?? null, input), plan ? 'Membership saved' : 'Membership added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={plan ? `Edit ${plan.name}` : 'Add a membership'} description={plan?.soldCount ? 'Changes are for new buyers. Memberships already sold stay as they were.' : undefined} save={save} news={news} onSave={() => void store()}
    extra={plan && <ArchiveButton name={plan.name} archive={() => plans.archive(plan.id)} onDone={onClose} explain="Nobody can buy it any more. People who have it keep it until it ends, and you can bring it back later." />}>
    <Field label="Name"><input value={value.name} onChange={event => edit({ name: event.target.value })} maxLength={80} required placeholder="Off-peak membership" /></Field>
    <div className="grid gap-5 sm:grid-cols-3">
      <Field label="Price"><MoneyInput value={price} onChange={next => edit({ price: next })} required /></Field>
      <Field label="Lasts"><WholeNumber value={durationDays} onChange={days => edit({ durationDays: days })} suffix="days" required /></Field>
      <Field label="Bookings a day"><WholeNumber value={limit} onChange={next => edit({ maxBookingsPerDay: next })} placeholder="No limit" /></Field>
    </div>
    <fieldset><legend className="text-sm font-semibold">Tables it covers</legend><div className="mt-2 flex flex-wrap gap-x-6 gap-y-3">{tiers.map(tier => <CheckRow key={tier.id} label={tier.name} checked={tierIds.includes(tier.id)} onChange={event => edit({ tierIds: event.target.checked ? [...tierIds, tier.id].sort() : tierIds.filter(other => other !== tier.id) })} />)}</div></fieldset>
    <div><h3 className="text-sm font-semibold">When it can be used</h3><p className="mb-3 mt-0.5 text-sm text-muted">{windows.length ? 'Bookings have to fit inside one of these times.' : 'Any time you are open. Add a time to limit it.'}</p>
      <WindowsEditor value={windows} onChange={next => edit({ windows: next })} addLabel="Add a time" itemLabel="Time" create={() => ({ weekdays: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1020 })} /></div>
    <Field label="Description" optional><textarea rows={2} value={value.description} onChange={event => edit({ description: event.target.value })} maxLength={2000} /></Field>
    {Boolean(durationDays) && <Notice tone="brand">{passExample({ tierNames: tierNames(tiers, tierIds), windows, durationDays: durationDays!, maxBookingsPerDay: limit || null })}</Notice>}
  </FormDialog>;
}
