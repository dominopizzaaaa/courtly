'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, MoneyInput, Segmented } from '@/components/ui/form';
import { Badge, EmptyState, LoadError, Loading, Notice, PageHeader } from '@/components/ui/surface';
import type { ClassTypeInput, CoachingTypeInput, CreditUse, ManageClassType, ManageCoachingType, ManagePackage, ManagePassPlan, ManageTier, PackageInput, PassPlanInput, TierInput } from '@/lib/contract';
import { credits as creditText, money } from '@/lib/utils';
import { NeedsAccess } from '../access';
import { ArchiveButton, ArchivedList, ItemCard, Section } from '../catalogue-ui';
import { FormDialog } from '../form-dialog';
import { WholeNumber } from '../number-field';
import { WindowsEditor } from '../time-windows';
import { useCatalogue } from '../use-catalogue';
import { useSave } from '../use-save';
import { allUses, packageBonus, packageExample, passExample, usesText, validityText, type Prices } from './describe';

type Packages = ReturnType<typeof useCatalogue<ManagePackage, PackageInput>>;
type Plans = ReturnType<typeof useCatalogue<ManagePassPlan, PassPlanInput>>;
const sold = (count: number) => (count ? <Badge tone="brand">{count} sold</Badge> : null);

export function PackagesPage() { return <NeedsAccess to="CATALOGUE"><PackagesAndMemberships /></NeedsAccess>; }

function PackagesAndMemberships() {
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

function PackageDialog({ pack, packages, prices, onClose }: { pack: ManagePackage | null; packages: Packages; prices: Prices; onClose: () => void }) {
  const [value, setValue] = useState({ name: pack?.name ?? '', description: pack?.description ?? '', category: pack?.category ?? '' });
  const [price, setPrice] = useState<number | null>(pack?.price ?? null);
  const [credits, setCredits] = useState<number | null>(pack?.credits ?? null);
  const [expires, setExpires] = useState(pack ? pack.validityDays !== null : true);
  const [validityDays, setDays] = useState<number | null>(pack?.validityDays ?? 180);
  const [limited, setLimited] = useState(Boolean(pack?.usableFor.length));
  const [uses, setUses] = useState<CreditUse[]>(pack?.usableFor.length ? pack.usableFor : ['TABLE']);
  const save = useSave();
  const usableFor = limited ? uses : [];
  const field = (key: keyof typeof value) => ({ value: value[key], onChange: (event: { target: { value: string } }) => setValue({ ...value, [key]: event.target.value }) });
  async function store() {
    const problem = price === null ? 'Enter what the package costs.' : !credits ? 'Enter how many credits people get.' : expires && !validityDays ? 'Enter how many days the credits last.' : limited && !uses.length ? 'Tick at least one thing the credits can be used for.' : null;
    if (problem) return save.setError(problem);
    if (await save.run(() => packages.save(pack?.id ?? null, { ...value, price: price!, credits: credits!, validityDays: expires ? validityDays : null, usableFor }), pack ? 'Package saved' : 'Package added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={pack ? `Edit ${pack.name}` : 'Add a credit package'} description={pack?.soldCount ? 'Changes are for new buyers. Packages already sold stay as they were.' : undefined} save={save} onSave={() => void store()}
    extra={pack && <ArchiveButton name={pack.name} archive={() => packages.archive(pack.id)} onDone={onClose} explain="Nobody can buy it any more. Players keep the credits they have, and you can bring it back later." />}>
    <Field label="Name"><input {...field('name')} maxLength={80} required placeholder="10 + 2 hours" /></Field>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Price"><MoneyInput value={price} onChange={setPrice} required /></Field>
      <Field label="Credits they get" hint="1 credit pays for S$1"><MoneyInput value={credits} onChange={setCredits} prefix="" required /></Field>
    </div>
    <div aria-live="polite">{price !== null && Boolean(credits) && <Notice tone={credits! < price ? 'warning' : 'brand'}>{packageExample(price, credits!, usableFor, prices)}.{credits! < price && ' That is less than they pay, so nobody would gain from it.'}</Notice>}</div>
    <div className="space-y-3"><h3 className="text-sm font-semibold">What can these credits be used for?</h3>
      <Segmented label="What can these credits be used for?" value={limited ? 'some' : 'all'} options={[{ value: 'all', label: 'Everything' }, { value: 'some', label: 'Only some things' }]} onChange={choice => setLimited(choice === 'some')} />
      {limited && <><div className="flex flex-wrap gap-x-6 gap-y-3">{allUses.map(use => <CheckRow key={use.value} label={use.label} checked={uses.includes(use.value)} onChange={event => setUses(event.target.checked ? [...uses, use.value] : uses.filter(other => other !== use.value))} />)}</div></>}
      <p className="text-sm text-muted">Limit a discounted table package to tables, so its cheaper credits don’t also pay for coaching.</p></div>
    <div className="space-y-3"><CheckRow label="Credits expire" checked={expires} onChange={event => setExpires(event.target.checked)} />
      {expires && <Field label="Days they last" hint="Counted from the day of buying"><WholeNumber value={validityDays} onChange={setDays} suffix="days" /></Field>}</div>
    <Field label="List it under" optional hint="Packages with the same heading are shown together, such as Table rental"><input {...field('category')} maxLength={60} /></Field>
    <Field label="Description" optional><textarea rows={2} {...field('description')} maxLength={2000} /></Field>
  </FormDialog>;
}

function PlanDialog({ plan, plans, tiers, onClose }: { plan: ManagePassPlan | null; plans: Plans; tiers: ManageTier[]; onClose: () => void }) {
  const [name, setName] = useState(plan?.name ?? '');
  const [description, setDescription] = useState(plan?.description ?? '');
  const [price, setPrice] = useState<number | null>(plan?.price ?? null);
  const [durationDays, setDays] = useState<number | null>(plan?.durationDays ?? 30);
  const [limit, setLimit] = useState<number | null>(plan?.maxBookingsPerDay ?? null);
  const [tierIds, setTierIds] = useState(plan?.tierIds ?? (tiers.length === 1 ? [tiers[0]!.id] : []));
  const [windows, setWindows] = useState(plan?.windows ?? []);
  const save = useSave();
  async function store() {
    const problem = price === null ? 'Enter what the membership costs.' : !durationDays ? 'Enter how many days it lasts.' : !tierIds.length ? 'Tick the tables this membership covers.' : windows.some(window => !window.weekdays.length) ? 'Choose the days for each time.' : null;
    if (problem) return save.setError(problem);
    if (await save.run(() => plans.save(plan?.id ?? null, { name, description, price: price!, durationDays: durationDays!, maxBookingsPerDay: limit || null, windows, tierIds }), plan ? 'Membership saved' : 'Membership added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={plan ? `Edit ${plan.name}` : 'Add a membership'} description={plan?.soldCount ? 'Changes are for new buyers. Memberships already sold stay as they were.' : undefined} save={save} onSave={() => void store()}
    extra={plan && <ArchiveButton name={plan.name} archive={() => plans.archive(plan.id)} onDone={onClose} explain="Nobody can buy it any more. People who have it keep it until it ends, and you can bring it back later." />}>
    <Field label="Name"><input value={name} onChange={event => setName(event.target.value)} maxLength={80} required placeholder="Off-peak membership" /></Field>
    <div className="grid gap-5 sm:grid-cols-3">
      <Field label="Price"><MoneyInput value={price} onChange={setPrice} required /></Field>
      <Field label="Lasts"><WholeNumber value={durationDays} onChange={setDays} suffix="days" required /></Field>
      <Field label="Bookings a day"><WholeNumber value={limit} onChange={setLimit} placeholder="No limit" /></Field>
    </div>
    <fieldset><legend className="text-sm font-semibold">Tables it covers</legend><div className="mt-2 flex flex-wrap gap-x-6 gap-y-3">{tiers.map(tier => <CheckRow key={tier.id} label={tier.name} checked={tierIds.includes(tier.id)} onChange={event => setTierIds(event.target.checked ? [...tierIds, tier.id] : tierIds.filter(other => other !== tier.id))} />)}</div></fieldset>
    <div><h3 className="text-sm font-semibold">When it can be used</h3><p className="mb-3 mt-0.5 text-sm text-muted">{windows.length ? 'Bookings have to fit inside one of these times.' : 'Any time you are open. Add a time to limit it.'}</p>
      <WindowsEditor value={windows} onChange={setWindows} addLabel="Add a time" itemLabel="Time" create={() => ({ weekdays: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1020 })} /></div>
    <Field label="Description" optional><textarea rows={2} value={description} onChange={event => setDescription(event.target.value)} maxLength={2000} /></Field>
    {Boolean(durationDays) && <Notice tone="brand">{passExample({ tierNames: tierNames(tiers, tierIds), windows, durationDays: durationDays!, maxBookingsPerDay: limit || null })}</Notice>}
  </FormDialog>;
}
