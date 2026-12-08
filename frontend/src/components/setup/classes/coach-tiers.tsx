'use client';

import { useRef, useState } from 'react';
import { Plus, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, MoneyInput } from '@/components/ui/form';
import { EmptyState, LoadError, Loading } from '@/components/ui/surface';
import { api, ApiError, apiPost, apiPut } from '@/lib/api';
import type { ClubMember, CoachTier, CoachTierInput, EditInput } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { credits, duration, money } from '@/lib/utils';
import { ItemCard, Section } from '../catalogue-ui';
import { FormDialog } from '../form-dialog';
import { asTyped, useItemForm } from '../use-item-form';

type Coach = Pick<ClubMember, 'id' | 'name'>;

async function loadCoachTiers(path: string) {
  try {
    return await api<CoachTier[]>(path);
  } catch (cause) {
    // The website and API may be on different versions during a release.
    if (cause instanceof ApiError && cause.status === 404 && cause.message === 'Route not found') {
      throw new Error('Coach tiers are temporarily unavailable. Try again in a few minutes.');
    }
    throw cause;
  }
}

export function CoachTiers({ slug, coaches, coachesError, reloadCoaches }: {
  slug: string; coaches: Coach[] | null; coachesError: string | null; reloadCoaches: () => unknown;
}) {
  const base = `/clubs/${slug}/manage/coach-tiers`;
  const list = useApi(base, { load: loadCoachTiers });
  const [editing, setEditing] = useState<CoachTier | 'new' | null>(null);
  const coachNames = new Map(coaches?.map(coach => [coach.id, coach.name]));

  return <Section title="1-1 coaching" description="Group coaches into tiers, set what players pay per hour, and sell prepaid coaching hours.">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-semibold">Coach tiers</h3>
      {!!list.data?.length && coaches !== null && <Button variant="outline" onClick={() => setEditing('new')}><Plus size={17} aria-hidden />Add coach tier</Button>}
    </div>
    {list.error && !list.data ? <LoadError message={list.error} retry={list.reload} />
      : coachesError && !coaches ? <LoadError message={coachesError} retry={reloadCoaches} /> : !list.data || !coaches ? <Loading />
      : !list.data.length ? <EmptyState title="No coach tiers yet" action={<Button onClick={() => setEditing('new')}><Plus size={17} aria-hidden />Add coach tier</Button>}>
        Set a shared hourly price and assign the coaches players can book at that rate.
      </EmptyState>
        : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.map(tier => {
            const assigned = tier.memberIds.flatMap(id => coachNames.get(id) ?? []);
            const hourlyPrice = tier.hourlyPrice;
            return <ItemCard key={tier.id} title={tier.name} price={hourlyPrice == null ? `${money(tier.price)} per session` : `${money(hourlyPrice)} per hour`}
              lines={[
                assigned.join(', ') || 'No coaches assigned',
                tier.hourBundle && bundleText(tier.hourBundle),
                hourlyPrice == null && 'Edit this tier to set an hourly price.',
              ]} onEdit={() => setEditing(tier)} />;
          })}
        </div>}
    {editing && coaches !== null && <CoachTierDialog tier={editing === 'new' ? null : editing} tiers={list.data ?? []} coaches={coaches}
      reload={list.reload} onClose={() => setEditing(null)}
      onSave={async (id, input) => {
        const saved = await (id ? apiPut<CoachTier>(`${base}/${id}`, input) : apiPost<CoachTier>(base, input));
        void list.reload();
        return saved;
      }} />}
  </Section>;
}

const bundleText = (bundle: NonNullable<CoachTierInput['hourBundle']>) => `${duration(bundle.minutes)} for ${credits(bundle.credits)}`;
const MAX_AMOUNT = 10_000_000;
type BundleForm = { hundredthHours: number | null; credits: number | null };
type TierForm = Pick<CoachTierInput, 'name' | 'memberIds'> & { priorPrice: number | null; hourlyPrice: number | null; bundle: BundleForm | null };

function CoachTierDialog({ tier, tiers, coaches, reload, onClose, onSave }: {
  tier: CoachTier | null; tiers: CoachTier[]; coaches: Coach[];
  reload: () => unknown; onClose: () => void; onSave: (id: string | null, input: CoachTierInput | EditInput<CoachTierInput>) => Promise<CoachTier>;
}) {
  const coachNames = new Map(coaches.map(coach => [coach.id, coach.name]));
  const otherTiers = new Map(tiers.filter(item => item.id !== tier?.id).flatMap(item => item.memberIds.map(id => [id, item.name] as const)));
  const { value, edit, save, news, store } = useItemForm<CoachTierInput, TierForm>({
    item: tier,
    blank: { name: '', priorPrice: null, hourlyPrice: null, memberIds: [], bundle: null },
    read: ({ name, price, hourlyPrice, memberIds, hourBundle }) => ({
      name, priorPrice: price, hourlyPrice: hourlyPrice ?? null, memberIds,
      bundle: hourBundle ? { hundredthHours: hourBundle.minutes / 60 * 100, credits: hourBundle.credits } : null,
    }),
    write: ({ name, priorPrice, hourlyPrice, memberIds, bundle }) => ({
      name, price: priorPrice ?? hourlyPrice!, hourlyPrice: hourlyPrice!, memberIds, offer: null,
      hourBundle: bundle ? { minutes: bundle.hundredthHours! * 60 / 100, credits: bundle.credits! } : null,
    }),
    say: {
      name: ['Name', asTyped], price: ['Previous session price', money],
      hourlyPrice: ['Hourly price', amount => amount == null ? 'No hourly price yet' : money(amount)],
      memberIds: ['Coaches', ids => ids.flatMap(id => coachNames.get(id) ?? []).join(', ') || 'None'],
      offer: ['Previous session bundle', offer => offer ? `${offer.sessions} sessions for ${credits(offer.credits)}` : 'Off'],
      hourBundle: ['Coaching hours bundle', offer => offer ? bundleText(offer) : 'Off'],
    },
    reload,
  });
  const { hourlyPrice, memberIds, bundle } = value;
  const lastBundle = useRef<BundleForm | null>(null);
  const availableCoaches = coaches.filter(coach => !otherTiers.has(coach.id));
  const assignedElsewhere = coaches.filter(coach => otherTiers.has(coach.id));
  const hundredthHours = bundle?.hundredthHours ?? 0;
  const bundlePrice = bundle?.credits ?? 0;
  const validQuantity = hundredthHours >= 50 && hundredthHours <= 100_000 && hundredthHours % 50 === 0;
  const hoursError = 'Enter 0.5 to 1,000 hours in half-hour steps.';
  const separatePrice = hourlyPrice !== null && hourlyPrice <= MAX_AMOUNT && validQuantity ? Math.round(hourlyPrice * hundredthHours / 100) : null;
  const bundlePriceError = bundlePrice > MAX_AMOUNT ? 'Enter at most 100,000 credits.'
    : bundle?.credits === 0 ? 'Enter a price above 0 credits.'
      : separatePrice === 0 ? 'Set a price above S$0 per hour before selling a bundle.'
        : bundlePrice > 0 && separatePrice !== null && bundlePrice >= separatePrice
        ? `Set a price below ${credits(separatePrice)} to offer a saving.` : undefined;
  const savings = separatePrice !== null && bundlePrice > 0 && !bundlePriceError ? separatePrice - bundlePrice : null;
  function changeBundle(changes: Partial<BundleForm>) {
    if (bundle) edit({ bundle: { ...bundle, ...changes } });
  }
  async function submit() {
    if (hourlyPrice === null || hourlyPrice > MAX_AMOUNT) return save.setError('Enter an hourly price between S$0 and S$100,000.');
    if (bundle) {
      if (!validQuantity) return save.setError(hoursError);
      if (!bundlePrice || bundlePriceError) return save.setError(bundlePriceError ?? 'Enter the total bundle price in credits.');
    }
    if (await store(input => onSave(tier?.id ?? null, input), tier ? 'Coach tier saved' : 'Coach tier added')) onClose();
  }
  return <FormDialog open wide pinnedActions onClose={onClose} title={tier ? 'Edit coach tier' : 'Add coach tier'}
    description="Players choose how long to book. The hourly price includes the table."
    saveLabel={tier ? 'Save changes' : 'Create tier'} save={save} news={news} onSave={() => void submit()}>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
      <Field label="Tier name"><input value={value.name} onChange={event => edit({ name: event.target.value })} placeholder="e.g. Tier 1" maxLength={80} required /></Field>
      <Field label="Price per hour"><MoneyInput value={hourlyPrice} onChange={next => edit({ hourlyPrice: next })} placeholder="0.00" required /></Field>
    </div>

    <fieldset className="min-w-0 border-t border-line pt-4">
      <legend className="sr-only">Coaches</legend>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold">Coaches</h3>
        {availableCoaches.length > 0 && <p className="text-sm tabular-nums text-muted" role="status">{memberIds.length} selected</p>}
      </div>
      <p className="mt-1 text-sm text-muted">Choose who charges this rate. You can assign coaches later.</p>
      {availableCoaches.length > 0 && <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
        {availableCoaches.map(coach => <label key={coach.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2 font-medium transition-colors hover:bg-sunken has-checked:border-brand has-checked:bg-brand-soft">
          <input type="checkbox" checked={memberIds.includes(coach.id)} onChange={event => edit({
            memberIds: event.target.checked ? [...memberIds, coach.id].sort() : memberIds.filter(id => id !== coach.id),
          })} />
          <span className="min-w-0 wrap-anywhere">{coach.name}</span>
        </label>)}
      </div>}
      {coaches.length === 0 && <p className="mt-3 rounded-xl bg-sunken px-3 py-2 text-sm text-muted">There are no coaches on your team yet.</p>}
      {assignedElsewhere.length > 0 && <details className="mt-2">
        <summary className="tap w-fit text-sm font-medium text-muted">Already in another tier ({assignedElsewhere.length})</summary>
        <ul className="divide-y divide-line rounded-xl border border-line px-3 text-sm">
          {assignedElsewhere.map(coach => <li key={coach.id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2.5 wrap-anywhere">
            <span className="font-medium">{coach.name}</span><span className="text-muted">{otherTiers.get(coach.id)}</span>
          </li>)}
        </ul>
        <p className="mt-2 text-sm text-muted">Remove a coach from their current tier before assigning them here.</p>
      </details>}
    </fieldset>

    <div className="rounded-2xl border border-line bg-canvas">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 px-4 py-3.5">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-ink"><Ticket size={18} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Sell prepaid hours</span>
          <span className="mt-0.5 block text-sm text-muted">Players buy a bundle with credits and use the hours with any coach in this tier.</span>
        </span>
        <span className="relative mt-1 shrink-0">
          <input type="checkbox" className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0" checked={bundle !== null}
            onChange={event => {
              if (bundle) lastBundle.current = bundle;
              edit({ bundle: event.target.checked ? lastBundle.current ?? { hundredthHours: 1000, credits: null } : null });
            }} />
          <span aria-hidden className="block h-6 w-11 rounded-full border border-muted bg-sunken transition-colors before:absolute before:left-1 before:top-1 before:size-4 before:rounded-full before:bg-muted before:transition-transform peer-checked:border-brand peer-checked:bg-brand peer-checked:before:translate-x-5 peer-checked:before:bg-brand-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand" />
        </span>
      </label>
      {bundle && <div className="space-y-4 border-t border-line p-4">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
          <Field label="Coaching hours" error={bundle.hundredthHours !== null && !validQuantity ? hoursError : undefined}><MoneyInput prefix="" value={bundle.hundredthHours} onChange={hundredthHours => changeBundle({ hundredthHours })} required /></Field>
          <Field label="Total credits" error={bundlePriceError}><MoneyInput prefix="" value={bundle.credits} onChange={credits => changeBundle({ credits })} placeholder="0.00" required /></Field>
        </div>
        {separatePrice !== 0 && <div aria-live="polite" aria-atomic="true" className="rounded-xl border border-line bg-surface px-3.5 py-3 text-sm">
          {savings === null ? <p className="text-muted">{separatePrice !== null && separatePrice > 0
            ? `This time costs ${credits(separatePrice)} at the hourly price.`
            : 'Enter an hourly price and number of hours to see the savings.'}</p>
            : <><p className="font-semibold text-ink">Players save {credits(savings)}</p>
              <p className="mt-0.5 text-muted">{credits(separatePrice!)} at the hourly price.</p></>}
        </div>}
        {!memberIds.length && <p className="text-sm text-muted">Players can buy this bundle once you assign a coach to the tier.</p>}
      </div>}
      {tier?.offer && <p className="border-t border-line px-4 py-3 text-sm text-muted">Setting an hourly price ends sales of the old session bundle. Players keep the sessions they already bought.</p>}
    </div>
  </FormDialog>;
}
