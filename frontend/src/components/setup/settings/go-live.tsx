'use client';

import { useId } from 'react';
import { CheckCircle2, ChevronRight, Circle } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge, Card, Notice } from '@/components/ui/surface';
import { apiPost } from '@/lib/api';
import type { ClubSettings } from '@/lib/contract';
import { cn } from '@/lib/utils';
import { useSave } from '../use-save';

const places: Record<ClubSettings['checklist'][number]['key'], string> = { OUTLET: '/tables', HOURS: '/tables', TABLES: '/tables', PROFILE: '/settings#club-page', BUSINESS_DETAILS: '/settings#business', PACKAGES: '/packages', SELLING: '/packages', PAYMENTS: '/payments' };
/** What a club would otherwise only find out from a player who could not book. */
const notes: Partial<typeof places> = { PAYMENTS: 'Until then, players can only book with credits or a membership you have given them' };

/** What is left before players can find the club, each line leading to its page. */
export function GoLive({ settings, onChange }: { settings: ClubSettings; onChange: (settings: ClubSettings) => void }) {
  const save = useSave();
  const hintId = useId();
  const publishable = settings.status === 'DRAFT' || settings.status === 'PENDING';
  const { status, statusNote, checklist, slug } = settings;
  const left = checklist.filter(item => item.required && !item.done);
  const list = status === 'LIVE' ? checklist.filter(item => !item.done) : checklist;
  const next = publishable ? (left[0] ?? checklist.find(item => item.key === 'PACKAGES' && !item.done)) : undefined;
  const steps = next ? [next, ...list.filter(item => item !== next)] : list;
  if (status === 'LIVE' && !list.length) return null;
  return <Card className="p-0"><div className="p-5"><h2 className="text-lg font-semibold">{publishable ? 'Get your club live' : status === 'SUSPENDED' ? 'Your club is hidden' : 'Do more with your club'}</h2>
    <p className="mt-0.5 text-sm text-muted">{publishable ? 'Finish the required steps, then publish your club so players can find it and book.' : status === 'SUSPENDED' ? 'Players can’t see or book it for now. Your team can still use every tool.' : 'Your club is live. These are optional.'}</p>
    {statusNote && status !== 'LIVE' && <Notice tone="warning" title="Note from Courtly" className="mt-4">{statusNote}</Notice>}</div>
    <ul className="divide-y divide-line border-t border-line">{steps.map(item => <li key={item.key}><Link href={`/manage/${slug}${places[item.key]}`} className="flex min-h-14 flex-wrap items-center gap-3 px-5 py-3 hover:bg-sunken">
      {item.done ? <CheckCircle2 size={20} className="shrink-0 text-success" aria-hidden /> : <Circle size={20} className="shrink-0 text-muted" aria-hidden />}
      <span className={cn('min-w-0', item.done ? 'text-muted' : 'font-medium')}><span className="sr-only">{item.done ? 'Done: ' : 'To do: '}</span>{item.key === 'PACKAGES' ? 'Set up credit top-ups' : item.label}{!item.done && notes[item.key] && <span className="block text-sm font-normal text-muted">{notes[item.key]}</span>}</span>{item === next && <Badge>Next step</Badge>}{!item.required && <Badge>Optional</Badge>}<ChevronRight size={18} className="ml-auto shrink-0 text-muted" aria-hidden /></Link></li>)}</ul>
    {publishable && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-5"><p className="text-sm text-muted">{left.length ? `${left.length} ${left.length === 1 ? 'thing' : 'things'} left to do` : 'Everything needed is ready.'}</p>
      <span className="group relative inline-flex" tabIndex={left.length ? 0 : undefined} aria-label={left.length ? 'Publish club unavailable' : undefined} aria-describedby={left.length ? hintId : undefined}>
        <Button busy={save.busy} disabled={left.length > 0} aria-describedby={left.length ? hintId : undefined} onClick={() => void save.run(async () => onChange(await apiPost<ClubSettings>(`/clubs/${slug}/manage/submit`)), 'Your club is published.')}>Publish club</Button>
        {left.length > 0 && <span id={hintId} role="tooltip" className="pointer-events-none absolute right-0 bottom-full z-10 mb-2 w-64 rounded-lg bg-ink p-3 text-sm text-white opacity-0 group-hover:opacity-100 group-focus:opacity-100">Finish the required setup steps before publishing your club.</span>}
      </span>
      {save.error && <Notice tone="danger" className="w-full">{save.error}</Notice>}</div>}
  </Card>;
}
