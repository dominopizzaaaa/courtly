'use client';

import { useRef, useState } from 'react';
import { Plus, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, MoneyInput } from '@/components/ui/form';
import { EmptyState, LoadError, Loading } from '@/components/ui/surface';
import { api, ApiError, apiPost, apiPut } from '@/lib/api';
import type { ClubMember, CoachTier, CoachTierInput, EditInput, ManageCoachingType } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { credits, duration, money } from '@/lib/utils';
import { ItemCard, Section } from '../catalogue-ui';
import { FormDialog } from '../form-dialog';
import { WholeNumber } from '../number-field';
import { asTyped, useItemForm } from '../use-item-form';

type Session = Pick<ManageCoachingType, 'id' | 'name' | 'minutes'>;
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

export function CoachTiers({ slug, coaches, coachesError, reloadCoaches, sessions, archivedSessions }: {
  slug: string; coaches: Coach[] | null; coachesError: string | null; reloadCoaches: () => unknown;
  sessions: Session[]; archivedSessions: Array<Pick<Session, 'id' | 'name'>>;
}) {
  const base = `/clubs/${slug}/manage/coach-tiers`;
  const list = useApi(base, { load: loadCoachTiers });
  const [editing, setEditing] = useState<CoachTier | 'new' | null>(null);
  const sessionNames = new Map([...sessions, ...archivedSessions].map(session => [session.id, session.name]));
  const coachNames = new Map(coaches?.map(coach => [coach.id, coach.name]));
  const add = (label: string) => <Button variant="outline" onClick={() => setEditing('new')}><Plus size={17} aria-hidden />{label}</Button>;

  return <Section title="Coach tiers" description="Set what players pay for a 1-1 session with each group of coaches."
    action={!!list.data?.length && coaches !== null && add('Add coach tier')}>
    {list.error && !list.data ? <LoadError message={list.error} retry={list.reload} />
      : coachesError && !coaches ? <LoadError message={coachesError} retry={reloadCoaches} /> : !list.data || !coaches ? <Loading />
      : !list.data.length ? <EmptyState title="No coach tiers yet" action={<Button onClick={() => setEditing('new')}><Plus size={17} aria-hidden />Add coach tier</Button>}>
        Give coaches a shared price and optionally sell sessions in advance.
      </EmptyState>
        : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.map(tier => {
            const assigned = tier.memberIds.flatMap(id => coachNames.get(id) ?? []);
            return <ItemCard key={tier.id} title={tier.name} price={`${money(tier.price)} per 1-1 session`}
              lines={[
                assigned.join(', ') || 'No coaches assigned',
                tier.offer && `${tier.offer.sessions} sessions for ${credits(tier.offer.credits)} · ${sessionNames.get(tier.offer.coachingTypeId) ?? '1-1 coaching'}`,
              ]} onEdit={() => setEditing(tier)} />;
          })}
        </div>}
    {editing && coaches !== null && <CoachTierDialog tier={editing === 'new' ? null : editing} tiers={list.data ?? []} coaches={coaches}
      sessions={sessions} sessionNames={sessionNames} reload={list.reload} onClose={() => setEditing(null)}
      onSave={async (id, input) => {
        const saved = await (id ? apiPut<CoachTier>(`${base}/${id}`, input) : apiPost<CoachTier>(base, input));
        void list.reload();
        return saved;
      }} />}
  </Section>;
}

type OfferForm = { coachingTypeId: string; sessions: number | null; credits: number | null };
type TierForm = Omit<CoachTierInput, 'price' | 'offer'> & { price: number | null; offer: OfferForm | null };

function CoachTierDialog({ tier, tiers, coaches, sessions, sessionNames, reload, onClose, onSave }: {
  tier: CoachTier | null; tiers: CoachTier[]; coaches: Coach[]; sessions: Session[]; sessionNames: Map<string, string>;
  reload: () => unknown; onClose: () => void; onSave: (id: string | null, input: CoachTierInput | EditInput<CoachTierInput>) => Promise<CoachTier>;
}) {
  const coachNames = new Map(coaches.map(coach => [coach.id, coach.name]));
  const otherTiers = new Map(tiers.filter(item => item.id !== tier?.id).flatMap(item => item.memberIds.map(id => [id, item.name] as const)));
  const { value, edit, save, news, store } = useItemForm<CoachTierInput, TierForm>({
    item: tier,
    blank: { name: '', price: null, memberIds: [], offer: null },
    read: ({ name, price, memberIds, offer }) => ({ name, price, memberIds, offer }),
    write: ({ name, price, memberIds, offer }) => ({
      name, price: price!, memberIds,
      offer: offer ? { coachingTypeId: offer.coachingTypeId, sessions: offer.sessions!, credits: offer.credits! } : null,
    }),
    say: {
      name: ['Name', asTyped], price: ['Single-session price', money],
      memberIds: ['Coaches', ids => ids.flatMap(id => coachNames.get(id) ?? []).join(', ') || 'None'],
      offer: ['Session bundle', offer => offer ? `${offer.sessions} sessions for ${credits(offer.credits)}` : 'Off'],
    },
    reload,
  });
  const { price, memberIds, offer } = value;
  const lastOffer = useRef<OfferForm | null>(null);
  const availableCoaches = coaches.filter(coach => !otherTiers.has(coach.id));
  const assignedElsewhere = coaches.filter(coach => otherTiers.has(coach.id));
  const sessionsInBundle = offer?.sessions ?? 0;
  const bundlePrice = offer?.credits ?? 0;
  const validQuantity = sessionsInBundle >= 2 && sessionsInBundle <= 1000;
  const separatePrice = price !== null && price <= 10_000_000 && validQuantity ? price * sessionsInBundle : null;
  const bundlePriceError = bundlePrice > 10_000_000 ? 'Enter at most 100,000 credits.'
    : offer?.credits === 0 ? 'Enter a price above 0 credits.'
      : bundlePrice > 0 && separatePrice !== null && bundlePrice >= separatePrice
        ? `Set a price below ${credits(separatePrice)} to offer a saving.` : undefined;
  const savings = separatePrice !== null && bundlePrice > 0 && !bundlePriceError ? separatePrice - bundlePrice : null;
  function changeOffer(changes: Partial<OfferForm>) {
    if (offer) edit({ offer: { ...offer, ...changes } });
  }
  async function submit() {
    if (price === null || price > 10_000_000) return save.setError('Enter a single-session price between S$0 and S$100,000.');
    if (offer) {
      if (!offer.coachingTypeId) return save.setError('Choose which 1-1 session the bundle covers.');
      if (!offer.sessions || offer.sessions < 2 || offer.sessions > 1000) return save.setError('Enter between 2 and 1,000 sessions.');
      if (!offer.credits || bundlePriceError) return save.setError(bundlePriceError ?? 'Enter the total bundle price in credits.');
    }
    if (await store(input => onSave(tier?.id ?? null, input), tier ? 'Coach tier saved' : 'Coach tier added')) onClose();
  }
  return <FormDialog open wide pinnedActions onClose={onClose} title={tier ? 'Edit coach tier' : 'Add coach tier'}
    description="Players pay this rate for any 1-1 session with these coaches. The table is included."
    saveLabel={tier ? 'Save changes' : 'Create tier'} save={save} news={news} onSave={() => void submit()}>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
      <Field label="Tier name"><input value={value.name} onChange={event => edit({ name: event.target.value })} placeholder="e.g. Tier 1" maxLength={80} required /></Field>
      <Field label="Price per 1-1 session"><MoneyInput value={price} onChange={next => edit({ price: next })} placeholder="0.00" required /></Field>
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
      <label className="flex min-h-11 cursor-pointer items-start gap-3 px-4 py-3.5 has-disabled:cursor-default">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-ink"><Ticket size={18} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Sell a session bundle</span>
          <span className="mt-0.5 block text-sm text-muted">{sessions.length || offer ? 'Optional · Players pay up front with club credits.' : 'Add a 1-1 session type to enable bundles.'}</span>
        </span>
        <span className="relative mt-1 shrink-0">
          <input type="checkbox" className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-default" checked={offer !== null} disabled={!offer && !sessions.length}
            onChange={event => {
              if (offer) lastOffer.current = offer;
              edit({ offer: event.target.checked ? lastOffer.current ?? { coachingTypeId: sessions.length === 1 ? sessions[0]!.id : '', sessions: 10, credits: null } : null });
            }} />
          <span aria-hidden className="block h-6 w-11 rounded-full border border-muted bg-sunken transition-colors before:absolute before:left-1 before:top-1 before:size-4 before:rounded-full before:bg-muted before:transition-transform peer-checked:border-brand peer-checked:bg-brand peer-checked:before:translate-x-5 peer-checked:before:bg-brand-ink peer-disabled:opacity-50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand" />
        </span>
      </label>
      {offer && <div className="space-y-4 border-t border-line p-4">
        <Field label="Session type covered">
          <select value={offer.coachingTypeId} onChange={event => changeOffer({ coachingTypeId: event.target.value })} required>
            <option value="" disabled>Choose a 1-1 session</option>
            {!sessions.some(session => session.id === offer.coachingTypeId) && offer.coachingTypeId && <option value={offer.coachingTypeId}>{sessionNames.get(offer.coachingTypeId) ?? 'Previous session type'} (archived)</option>}
            {sessions.map(session => <option key={session.id} value={session.id}>{session.name} · {duration(session.minutes)}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
          <Field label="Sessions" error={offer.sessions !== null && !validQuantity ? 'Enter 2 to 1,000 sessions.' : undefined}><WholeNumber value={offer.sessions} onChange={sessions => changeOffer({ sessions })} required /></Field>
          <Field label="Total credits" error={bundlePriceError}><MoneyInput prefix="" value={offer.credits} onChange={credits => changeOffer({ credits })} placeholder="0.00" required /></Field>
        </div>
        <div aria-live="polite" aria-atomic="true" className="rounded-xl border border-line bg-surface px-3.5 py-3 text-sm">
          {savings === null ? <p className="text-muted">{separatePrice !== null && separatePrice > 0
            ? `These sessions cost ${credits(separatePrice)} when booked separately.`
            : separatePrice === 0 ? 'Set a price above S$0 per session to offer a discount.' : 'Enter a session price and quantity to see the bundle savings.'}</p>
            : <><p className="font-semibold text-ink">Players save {credits(savings)}</p>
              <p className="mt-0.5 text-muted">{credits(Math.round(bundlePrice / sessionsInBundle))} per session on average. {credits(separatePrice!)} for all {sessionsInBundle} when booked separately.</p></>}
        </div>
        {!memberIds.length && <p className="text-sm text-muted">Players can buy this bundle once you assign a coach to the tier.</p>}
      </div>}
      {tier?.offer && !offer && <p className="border-t border-line px-4 py-3 text-sm text-muted">Players can still use the sessions they already bought.</p>}
    </div>
  </FormDialog>;
}
