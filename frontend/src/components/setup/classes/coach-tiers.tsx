'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, MoneyInput } from '@/components/ui/form';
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

  return <Section title="Coach tiers" description="Group your coaches by price and offer prepaid 1-1 session bundles."
    action={!!list.data?.length && coaches !== null && add('Add a coach tier')}>
    {list.error && !list.data ? <LoadError message={list.error} retry={list.reload} />
      : coachesError && !coaches ? <LoadError message={coachesError} retry={reloadCoaches} /> : !list.data || !coaches ? <Loading />
      : !list.data.length ? <EmptyState title="Set your coaching prices by tier" action={add('Add your first coach tier')}>
        For example, charge S$100 per session with a Tier 1 coach, or offer 10 sessions for 900 credits.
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
  function changeOffer(changes: Partial<OfferForm>) {
    if (offer) edit({ offer: { ...offer, ...changes } });
  }
  async function submit() {
    if (price === null || price > 10_000_000) return save.setError('Enter a single-session price between S$0 and S$100,000.');
    if (offer) {
      if (!offer.coachingTypeId) return save.setError('Choose which 1-1 session the bundle covers.');
      if (!offer.sessions || offer.sessions < 2 || offer.sessions > 1000) return save.setError('Enter between 2 and 1,000 sessions.');
      if (!offer.credits || offer.credits > 10_000_000) return save.setError('Enter a bundle price between 0.01 and 100,000 credits.');
      if (offer.credits >= price * offer.sessions) return save.setError('Set a bundle price below the cost of booking those sessions individually.');
    }
    if (await store(input => onSave(tier?.id ?? null, input), tier ? 'Coach tier saved' : 'Coach tier added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={tier ? `Edit ${tier.name}` : 'Add a coach tier'} save={save} news={news} onSave={() => void submit()}>
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
      <Field label="Name"><input value={value.name} onChange={event => edit({ name: event.target.value })} placeholder="Tier 1" maxLength={80} required /></Field>
      <Field label="Single-session price" hint="Applies to every 1-1 session type with these coaches and includes the table.">
        <MoneyInput value={price} onChange={next => edit({ price: next })} required />
      </Field>
    </div>
    <fieldset><legend className="mb-2 font-medium">Coaches in this tier</legend>
      {coaches.length === 0 && <p className="text-sm text-muted">Add a coach to your team before assigning them to a tier.</p>}
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        {coaches.map(coach => {
          const assigned = otherTiers.get(coach.id);
          return <CheckRow key={coach.id} label={<span className="wrap-anywhere">{coach.name}</span>}
            hint={assigned ? `In ${assigned}` : undefined} disabled={!!assigned} checked={memberIds.includes(coach.id)}
            onChange={event => edit({ memberIds: event.target.checked ? [...memberIds, coach.id].sort() : memberIds.filter(id => id !== coach.id) })} />;
        })}
      </div>
    </fieldset>
    <div className="space-y-4 border-t border-line pt-4">
      <CheckRow label="Sell a session bundle" checked={offer !== null} disabled={!offer && !sessions.length}
        hint={sessions.length || offer ? 'Players buy the bundle with club credits. Turning off sales preserves sessions already bought.' : 'Add a 1-1 session type before setting up a bundle.'}
        onChange={event => edit({ offer: event.target.checked ? { coachingTypeId: sessions[0]?.id ?? '', sessions: 10, credits: null } : null })} />
      {offer && <>
        <Field label="Session type" hint="Each bundle session covers this type with a coach in this tier.">
          <select value={offer.coachingTypeId} onChange={event => changeOffer({ coachingTypeId: event.target.value })} required>
            <option value="" disabled>Choose a session type</option>
            {!sessions.some(session => session.id === offer.coachingTypeId) && offer.coachingTypeId && <option value={offer.coachingTypeId}>{sessionNames.get(offer.coachingTypeId) ?? 'Previous session type'} (archived)</option>}
            {sessions.map(session => <option key={session.id} value={session.id}>{session.name} · {duration(session.minutes)}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Sessions in bundle"><WholeNumber value={offer.sessions} onChange={sessions => changeOffer({ sessions })} required /></Field>
          <Field label="Bundle price in credits"><MoneyInput prefix="" value={offer.credits} onChange={credits => changeOffer({ credits })} required /></Field>
        </div>
      </>}
    </div>
  </FormDialog>;
}
