'use client';

import { useState } from 'react';
import { MoneyInput } from '@/components/ui/form';
import { apiPut } from '@/lib/api';
import type { ClubMember, CoachRate, ManageClassType, ManageCoachingType } from '@/lib/contract';
import { money } from '@/lib/utils';
import { FormDialog } from '../form-dialog';
import { useSave } from '../use-save';

/** "1-1 coaching: players pay S$95, coach gets S$60" */
export function rateLines(rates: CoachRate[], classes: ManageClassType[], coaching: ManageCoachingType[]) {
  return rates.flatMap(rate => {
    const type = classes.find(item => item.id === rate.classTypeId) ?? coaching.find(item => item.id === rate.coachingTypeId);
    if (!type) return [];
    return `${type.name}: ${[rate.price !== null && `players pay ${money(rate.price)}`, rate.coachPay !== null && `coach gets ${money(rate.coachPay)}`].filter(Boolean).join(', ')}`;
  });
}

/** One coach's exceptions. An empty box keeps the usual amount. */
export function CoachRatesDialog({ slug, member, classes, coaching, onSaved, onClose }: {
  slug: string; member: ClubMember; classes: ManageClassType[]; coaching: ManageCoachingType[]; onSaved: (member: ClubMember) => void; onClose: () => void;
}) {
  const [rates, setRates] = useState(member.rates);
  const save = useSave();
  const key = (type: { id: string }, kind: 'class' | 'coaching') => ({ classTypeId: kind === 'class' ? type.id : null, coachingTypeId: kind === 'coaching' ? type.id : null });
  const same = (rate: CoachRate, target: ReturnType<typeof key>) => rate.classTypeId === target.classTypeId && rate.coachingTypeId === target.coachingTypeId;
  function change(target: ReturnType<typeof key>, next: Partial<CoachRate>) {
    const current = rates.find(rate => same(rate, target)) ?? { ...target, coachPay: null, price: null };
    setRates([...rates.filter(rate => !same(rate, target)), { ...current, ...next }]);
  }
  const rows = [...coaching.map(type => ({ type, kind: 'coaching' as const })), ...classes.map(type => ({ type, kind: 'class' as const }))];
  return <FormDialog open wide onClose={onClose} title={`${member.name}’s own prices and pay`} description="Leave a box empty to use the usual amount. A change counts for sessions booked from now on." save={save}
    onSave={() => void save.run(async () => onSaved(await apiPut<ClubMember>(`/clubs/${slug}/manage/members/${member.id}/rates`, { rates: rates.filter(rate => rate.price !== null || rate.coachPay !== null) })), 'Prices and pay saved').then(done => { if (done) onClose(); })}>
    {!rows.length && <p className="text-sm text-muted">Add a class or a 1-1 session first.</p>}
    {rows.map(({ type, kind }) => {
      const target = key(type, kind); const rate = rates.find(candidate => same(candidate, target));
      return <fieldset key={type.id} className="rounded-xl border border-line p-4"><legend className="px-1 font-semibold">{type.name}</legend><div className="grid gap-4 sm:grid-cols-2">
        {kind === 'coaching' && <label>Players pay<span className="mt-1.5 block"><MoneyInput value={rate?.price ?? null} placeholder={`${type.price / 100} as usual`} onChange={price => change(target, { price })} /></span></label>}
        <label>{member.name} gets<span className="mt-1.5 block"><MoneyInput value={rate?.coachPay ?? null} placeholder={`${type.coachPay / 100} as usual`} onChange={coachPay => change(target, { coachPay })} /></span></label>
      </div></fieldset>;
    })}
  </FormDialog>;
}
