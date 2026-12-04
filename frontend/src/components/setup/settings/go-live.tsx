'use client';

import { CheckCircle2, ChevronRight, Circle } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge, Card, Notice } from '@/components/ui/surface';
import { apiPost } from '@/lib/api';
import type { ClubSettings } from '@/lib/contract';
import { useSave } from '../use-save';

const places: Record<ClubSettings['checklist'][number]['key'], string> = { OUTLET: '/tables', HOURS: '/tables', TABLES: '/tables', PROFILE: '/settings#club-page', BUSINESS_DETAILS: '/settings#business', SELLING: '/packages', PAYMENTS: '/payments' };

/** What is left before players can find the club, each line leading to its page. */
export function GoLive({ settings, onChange }: { settings: ClubSettings; onChange: (settings: ClubSettings) => void }) {
  const save = useSave();
  const { status, statusNote, checklist, slug } = settings;
  const left = checklist.filter(item => item.required && !item.done);
  const list = status === 'LIVE' ? checklist.filter(item => !item.done) : checklist;
  if (status === 'LIVE' && !list.length) return null;
  const noPayment = checklist.some(item => item.key === 'PAYMENTS' && !item.done);
  return <Card className="p-0"><div className="p-5"><h2 className="text-lg font-semibold">{status === 'DRAFT' ? 'Get your club live' : status === 'PENDING' ? 'Courtly is checking your club' : status === 'SUSPENDED' ? 'Your club is hidden' : 'Do more with your club'}</h2>
    <p className="mt-0.5 text-sm text-muted">{status === 'DRAFT' ? 'Finish these, then submit your club. Courtly looks at every new club before players can see it.' : status === 'PENDING' ? 'We’ll let you know when it is approved. You can keep changing things meanwhile.' : status === 'SUSPENDED' ? 'Players can’t see or book it for now. Your team can still use every tool.' : 'Your club is live. These are optional.'}</p>
    {noPayment && status !== 'SUSPENDED' && <Notice tone="warning" title="New players can’t book by themselves yet" className="mt-4">Until online payment is on, players can only book with credits or a membership you have given them. {status === 'LIVE' ? 'Turn it on below' : 'Set it up before you share your page'}, or sell them at the counter under Players.</Notice>}
    {statusNote && status !== 'LIVE' && <Notice tone="warning" title="Note from Courtly" className="mt-4">{statusNote}</Notice>}</div>
    <ul className="divide-y divide-line border-t border-line">{list.map(item => <li key={item.key}><Link href={`/manage/${slug}${places[item.key]}`} className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-sunken">
      {item.done ? <CheckCircle2 size={20} className="shrink-0 text-success" aria-hidden /> : <Circle size={20} className="shrink-0 text-muted" aria-hidden />}
      <span className={item.done ? 'text-muted' : 'font-medium'}><span className="sr-only">{item.done ? 'Done: ' : 'To do: '}</span>{item.label}</span>{!item.required && <Badge>Optional</Badge>}<ChevronRight size={18} className="ml-auto shrink-0 text-muted" aria-hidden /></Link></li>)}</ul>
    {status === 'DRAFT' && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-5"><p className="text-sm text-muted">{left.length ? `${left.length} ${left.length === 1 ? 'thing' : 'things'} left to do` : 'Everything needed is ready.'}</p>
      <Button busy={save.busy} disabled={left.length > 0} onClick={() => void save.run(async () => onChange(await apiPost<ClubSettings>(`/clubs/${slug}/manage/submit`)), 'Submitted. We’ll look at it soon.')}>Submit for approval</Button>
      {save.error && <Notice tone="danger" className="w-full">{save.error}</Notice>}</div>}
  </Card>;
}
