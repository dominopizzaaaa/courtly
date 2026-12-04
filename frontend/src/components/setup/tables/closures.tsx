'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CheckRow, Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { apiDelete, apiPost } from '@/lib/api';
import type { ClosureInput, ManageOutlet } from '@/lib/contract';
import { addDaysKey, atClubMinute, dateKey, shortDate, time } from '@/lib/utils';
import { FormDialog } from '../form-dialog';
import { TimeSelect } from '../time-windows';
import { useSave } from '../use-save';

const closureLabel = ({ startAt, endAt }: ClosureInput, timezone: string) => {
  const midnight = (value: string) => time(value, timezone) === '12:00 AM';
  const lastMoment = new Date(new Date(endAt).getTime() - 1);
  if (midnight(startAt) && midnight(endAt)) return dateKey(startAt, timezone) === dateKey(lastMoment, timezone) ? `${shortDate(startAt, timezone)}, all day` : `${shortDate(startAt, timezone)} to ${shortDate(lastMoment, timezone)}`;
  return `${shortDate(startAt, timezone)}, ${time(startAt, timezone)} to ${dateKey(startAt, timezone) === dateKey(endAt, timezone) ? '' : `${shortDate(endAt, timezone)}, `}${time(endAt, timezone)}`;
};

export function Closures({ slug, outlet, timezone, canEdit, onChange }: { slug: string; outlet: ManageOutlet; timezone: string; canEdit: boolean; onChange: (outlet: ManageOutlet) => void }) {
  const [adding, setAdding] = useState(false);
  const save = useSave();
  return <div><h4 className="text-sm font-semibold">Closed days</h4>
    {save.error && <Notice tone="danger" className="mt-2">{save.error}</Notice>}
    {!outlet.closures.length ? <p className="mt-1 text-sm text-muted">None coming up.</p> : <ul className="mt-1 space-y-1">{outlet.closures.map(closure => <li key={closure.id} className="flex items-center justify-between gap-2 text-sm"><span>{closureLabel(closure, timezone)}{closure.reason && <span className="text-muted"> · {closure.reason}</span>}</span>
      {canEdit && <Button size="icon" variant="ghost" disabled={save.busy} aria-label={`Remove the closure on ${closureLabel(closure, timezone)}`} onClick={() => void save.run(async () => onChange(await apiDelete<ManageOutlet>(`/clubs/${slug}/manage/closures/${closure.id}`)), 'Open as usual again')}><Trash2 size={16} aria-hidden /></Button>}</li>)}</ul>}
    {canEdit && <Button size="sm" variant="outline" className="mt-3" onClick={() => setAdding(true)}>Add closed days</Button>}
    {adding && <ClosureDialog slug={slug} outlet={outlet} timezone={timezone} onChange={onChange} onClose={() => setAdding(false)} />}
  </div>;
}

function ClosureDialog({ slug, outlet, timezone, onChange, onClose }: { slug: string; outlet: ManageOutlet; timezone: string; onChange: (outlet: ManageOutlet) => void; onClose: () => void }) {
  const today = dateKey(new Date(), timezone);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [start, setStart] = useState(9 * 60);
  const [end, setEnd] = useState(18 * 60);
  const [reason, setReason] = useState('');
  const save = useSave();
  function store() {
    if (!from || !to) return save.setError('Choose both dates');
    const at = (date: string, minute: number) => (minute === 1440 ? atClubMinute(addDaysKey(date, 1), 0, timezone) : atClubMinute(date, minute, timezone)).toISOString();
    const input: ClosureInput = { startAt: at(from, allDay ? 0 : start), endAt: at(to, allDay ? 1440 : end), reason };
    void save.run(async () => onChange(await apiPost<ManageOutlet>(`/clubs/${slug}/manage/outlets/${outlet.id}/closures`, input)), 'Closed days added').then(done => { if (done) onClose(); });
  }
  return <FormDialog open onClose={onClose} title={`Close ${outlet.name} for a while`} description="Players can’t book during this time. Bookings already made stay until you move or cancel them in the calendar." saveLabel="Add closed days" save={save} onSave={store}>
    <div className="grid grid-cols-2 gap-4">
      <Field label="First day"><input type="date" value={from} min={today} required onChange={event => { setFrom(event.target.value); if (to < event.target.value) setTo(event.target.value); }} /></Field>
      <Field label="Last day"><input type="date" value={to} min={from} required onChange={event => setTo(event.target.value)} /></Field>
    </div>
    <CheckRow label="All day" checked={allDay} onChange={event => setAllDay(event.target.checked)} />
    {!allDay && <div className="grid grid-cols-2 gap-4"><Field label="Closed from"><TimeSelect value={start} to={1410} onChange={setStart} /></Field><Field label="Open again at"><TimeSelect value={end} from={30} onChange={setEnd} /></Field></div>}
    <Field label="Reason" optional hint="Such as Chinese New Year"><input value={reason} maxLength={200} onChange={event => setReason(event.target.value)} /></Field>
  </FormDialog>;
}
