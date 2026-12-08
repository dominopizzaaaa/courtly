'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CheckRow, Field, Segmented } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { apiPost, errorCode, errorMessage, query } from '@/lib/api';
import type { BookingOptions, CalendarBooking, CalendarRange, StaffBookingInput, StaffBookingPreview } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { atClubMinute, credits, dateKey, duration, money, shortDate, time } from '@/lib/utils';
import { agreeLabel, prepaidStatusText, type NewBooking } from './shared';
import { TablePicker } from './table-picker';
import { useKeepTyped } from './use-keep-typed';
import { usePreview } from './use-preview';
import { WhenFields } from './when-fields';
import { forTable, nobody, whoInput, WhoFields, withoutPass, type Who } from './who-fields';

type Kind = StaffBookingInput['kind'];
const kinds: Array<{ value: Kind; label: string }> = [{ value: 'TABLE', label: 'Table' }, { value: 'CLASS', label: 'Class' }, { value: 'COACHING', label: '1-1' }, { value: 'BLOCK', label: 'Block' }];

const count = ({ length }: { length: number }, one: string, many: string) => `${length} ${length === 1 ? one : many}`;
const isWeekOf = (first: string, date: string, weeks: number) => { const week = (Date.parse(date) - Date.parse(first)) / 604_800_000; return Number.isInteger(week) && week >= 0 && week < weeks; };
/** Dates with something to know about, and a way past them in a weekly booking. */
function Dates({ tone, title, dates, onLeaveOut }: { tone: 'danger' | 'warning'; title: string; dates: StaffBookingPreview['clashes']; onLeaveOut?: (dates: StaffBookingPreview['clashes']) => void }) {
  return <Notice tone={tone} title={title}><ul className="mt-1 list-disc pl-5">{dates.map(date => <li key={date.startAt}>{date.reason}</li>)}</ul>
    {onLeaveOut && <Button size="sm" variant="outline" className="mt-3 text-ink" onClick={() => onLeaveOut(dates)}>Leave {dates.length > 1 ? 'them' : 'it'} out</Button>}</Notice>;
}

/** How a 1-1 for a player is paid: their prepaid hours when they cover every date,
 * otherwise their credits. What the hours hold is shown; the credits only as enough or not. */
function Payment({ useHours, wantsHours, prepaid, enough, status }: { useHours: boolean; wantsHours: boolean; prepaid: boolean | null; enough: boolean | null; status: StaffBookingPreview['prepaidStatus'] }) {
  const held = status && <span className="mt-1 block">{prepaidStatusText(status)}</span>;
  if (useHours) return <Notice tone="success">Uses their prepaid 1-1 hours for this coach.{held}</Notice>;
  if (wantsHours && prepaid === false) {
    return enough === false ? <Notice tone="warning">Their prepaid hours don’t cover this whole session, and they don’t have enough credits for it either. Ask them to top up, or pick a shorter time.{held}</Notice>
      : <Notice>Their prepaid hours don’t cover this whole session, so it uses their credits.{enough && ' They have enough credits.'}{held}</Notice>;
  }
  if (enough === null) return null;
  return <Notice tone={enough ? 'success' : 'warning'}>{enough ? 'This player has enough credits.' : 'This player does not have enough credits for this.'}</Notice>;
}

/** Book anything for anyone. A coach without the booking desk's access gets the
 * same form with only their own 1-1 sessions in it. Mount it to open it. */
export function BookingDialog({ options, start, onClose, onBooked }: { options: BookingOptions; start: NewBooking; onClose: () => void; onBooked: (bookings: CalendarBooking[]) => void }) {
  const role = useClubRole();
  const desk = may(role, 'BOOKINGS');
  const { timezone, currency } = options;
  const [kind, setKind] = useState<Kind>(desk ? start.kind ?? 'TABLE' : 'COACHING');
  const [outletId, setOutletId] = useState(start.outletId);
  const [date, setDate] = useState(start.date);
  const [minute, setMinute] = useState(start.minute);
  const [minutes, setMinutes] = useState(start.minutes ?? 60);
  const [tableIds, setTableIds] = useState(start.tableIds);
  const [classTypeId, setClassTypeId] = useState(options.classTypes[0]?.id ?? '');
  // A length already picked chooses the session type that lasts that long.
  const [coachingTypeId, setCoachingTypeId] = useState((options.coachingTypes.find(type => type.minutes === start.minutes) ?? options.coachingTypes[0])?.id ?? '');
  const [memberId, setMemberId] = useState(desk ? '' : role.memberId);
  const [who, setWho] = useState<Who>(nobody);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [weekly, setWeekly] = useState(false);
  const [weeks, setWeeks] = useState(4);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ input: string; reason: string } | null>(null);
  const { guard } = useKeepTyped();

  const classType = options.classTypes.find(type => type.id === classTypeId);
  const coach = options.coaches.find(item => item.memberId === memberId);
  const hourly = kind === 'COACHING' && coach?.hourlyPrice !== undefined;
  const coachChoices = options.coachingTypes.length ? options.coaches : options.coaches.filter(item => item.hourlyPrice !== undefined);
  const coachingType = options.coachingTypes.find(type => type.id === coachingTypeId);
  const length = kind === 'CLASS' ? classType?.minutes ?? 60 : kind === 'COACHING' && !hourly ? coachingType?.minutes ?? 60 : minutes;
  const startAt = atClubMinute(date, minute, timezone);
  const endAt = new Date(startAt.getTime() + length * 60_000);

  // Show which tables are taken before anyone presses Book.
  const day = useApi<CalendarRange>(`/clubs/${role.slug}/manage/calendar${query({ from: date, to: date, outletId })}`);
  const taken = new Set((day.data?.bookings ?? []).filter(booking => Date.parse(booking.startAt) < endAt.getTime() && Date.parse(booking.endAt) > startAt.getTime()).flatMap(booking => booking.tables.map(table => table.id)));

  // Only dates of the series as it now stands, so another time or day starts afresh.
  const skipped = weekly ? leftOut.filter(at => atClubMinute(dateKey(at, timezone), minute, timezone).getTime() === Date.parse(at) && isWeekOf(date, dateKey(at, timezone), weeks)) : [];
  const common = { outletId, startAt: startAt.toISOString(), tableIds, weeks: weekly ? weeks : 1, notes, ...(skipped.length ? { leaveOut: skipped } : {}) };
  const payer = kind === 'TABLE' ? forTable(who) : withoutPass(who);
  const person = whoInput(payer);
  const input = ((): StaffBookingInput | { missing: string } => {
    if (kind !== 'COACHING' && !tableIds.length) return { missing: 'Choose at least one table.' };
    if (kind === 'BLOCK') return { ...common, kind, minutes, title: title.trim() };
    if (kind === 'CLASS') return classTypeId ? { ...common, kind, classTypeId, memberId: memberId || null } : { missing: 'Choose a class.' };
    if (kind === 'COACHING' && !memberId) return { missing: 'Choose a coach.' };
    if (kind === 'COACHING' && !hourly && !coachingTypeId) return { missing: 'Set an hourly tier price for this coach.' };
    if ('missing' in person) return person;
    if (kind === 'TABLE') return { ...common, kind, minutes, ...person };
    const session = whoInput(withoutPass(who));
    return 'missing' in session ? session : { ...common, kind, ...(hourly ? { minutes } : { coachingTypeId }), memberId, ...session };
  })();
  // Prepaid 1-1 hours are asked about as credits: the preview then says both
  // whether the hours cover every date and whether the credits would do.
  const complete = 'missing' in input ? null : input;
  const { preview, error: previewError, checking, refresh } = usePreview(role.slug, complete);
  const coachingFor = complete?.kind === 'COACHING' && 'userId' in complete.for;
  // Remembered while only the notes change, so the choice doesn't flicker.
  const hoursKey = coachingFor ? JSON.stringify({ ...complete, notes: '' }) : '';
  const [known, setKnown] = useState<{ key: string; prepaid: boolean | null } | null>(null);
  // A preview is only ever of the form as it stands now, so it belongs to this key.
  useEffect(() => { if (preview && hoursKey) setKnown({ key: hoursKey, prepaid: preview.prepaidHours }); }, [preview, hoursKey]);
  const prepaid = coachingFor && known?.key === hoursKey ? known.prepaid : null;
  // A coach always uses the player's prepaid hours when they cover it, otherwise
  // credits; the desk does too until it picks another way to pay.
  const wantsHours = coachingFor && (!desk || !who.chosen || who.method === 'BUNDLE');
  const useHours = wantsHours && prepaid === true;
  const sent: StaffBookingInput | null = complete && useHours && complete.kind === 'COACHING' ? { ...complete, method: 'BUNDLE' } : complete;
  const short = !useHours && preview?.enough === false;
  // A coach books their student only once the student agrees (owner decision, 2026-12-08).
  const needsTick = !desk && kind === 'COACHING';
  const blocked = !complete || Boolean(preview?.clashes.length) || short || Boolean(previewError) || (needsTick && !agreed);

  // Only about what was sent: choosing something else starts afresh.
  const failure = failed && failed.input === JSON.stringify(complete) ? failed.reason : null;
  const failureBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (failure) failureBox.current?.scrollIntoView({ block: 'nearest' }); }, [failure]);

  const leaveOut = (dates: StaffBookingPreview['clashes']) => setLeftOut([...skipped, ...dates.map(one => one.startAt)]);

  async function submit() {
    if (!complete || !sent) return;
    setBusy(true); setFailed(null);
    try {
      const { bookings } = await apiPost<{ bookings: CalendarBooking[] }>(`/clubs/${role.slug}/manage/bookings`, sent);
      toast.success(bookings.length > 1 ? `Booked ${bookings.length} dates` : `Booked for ${shortDate(startAt, timezone)}, ${time(startAt, timezone)}`);
      onBooked(bookings);
    } catch (cause) {
      const code = errorCode(cause);
      // The hours or credits ran out since the preview: say so, and ask again.
      setFailed({ input: JSON.stringify(complete), reason: errorMessage(cause) });
      if (code === 'NOT_ENOUGH_HOURS' || code === 'NOT_ENOUGH_CREDITS') { setKnown(null); refresh(); }
      void day.reload();
    } finally { setBusy(false); }
  }

  const noSessions = kind === 'CLASS' ? !options.classTypes.length && 'Add a class under “Classes and 1-1” first.' : kind === 'COACHING' ? (desk ? coachChoices.length === 0 : coach?.hourlyPrice === undefined && !options.coachingTypes.length) && 'Assign a coach to a priced tier under “Classes and 1-1” first.' : false;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className="sm:max-w-xl" {...guard}>
    <DialogTitle className="text-xl font-semibold">{desk ? 'New booking' : 'Book a 1-1 session'}</DialogTitle>
    <DialogDescription className="mt-1 text-sm text-muted">{desk ? 'You can book outside opening hours and any time ahead.' : 'You can book outside opening hours. The table is included.'}</DialogDescription>
    <form className="mt-5 space-y-5" onSubmit={event => { event.preventDefault(); void submit(); }}>
      {desk && <Segmented label="What to book" value={kind} options={kinds} onChange={setKind} />}
      {options.outlets.length > 1 && <Field label="Outlet"><select value={outletId} onChange={event => { setOutletId(event.target.value); setTableIds([]); }}>{options.outlets.map(outlet => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select></Field>}
      {noSessions ? <Notice tone="warning">{noSessions}</Notice> : <>
        {kind === 'CLASS' && <Field label="Class"><select value={classTypeId} onChange={event => setClassTypeId(event.target.value)}>{options.classTypes.map(type => <option key={type.id} value={type.id}>{type.name} ({duration(type.minutes)}, {type.capacity} places)</option>)}</select></Field>}
        {kind === 'COACHING' && coach && !hourly && options.coachingTypes.length > 0 && <Field label="Session"><select value={coachingTypeId} onChange={event => setCoachingTypeId(event.target.value)}>{options.coachingTypes.map(type => <option key={type.id} value={type.id}>{type.name} ({duration(type.minutes)})</option>)}</select></Field>}
        {desk && (kind === 'CLASS' || kind === 'COACHING') && <Field label="Coach" optional={kind === 'CLASS'}><select value={memberId} onChange={event => setMemberId(event.target.value)}>
          <option value="">{kind === 'CLASS' ? 'No coach yet' : 'Choose a coach'}</option>{(kind === 'COACHING' ? coachChoices : options.coaches).map(coach => <option key={coach.memberId} value={coach.memberId}>{coach.name}</option>)}</select></Field>}
        <WhenFields date={date} minute={minute} minutes={length} onDate={setDate} onMinute={setMinute} onMinutes={kind === 'TABLE' || kind === 'BLOCK' || hourly ? setMinutes : undefined} />
        <TablePicker key={outletId} options={options} outletId={outletId} value={tableIds} taken={taken} onChange={setTableIds} hint={kind === 'COACHING' ? 'Leave it empty for any free table.' : undefined} />
        {(kind === 'TABLE' || kind === 'COACHING') && <WhoFields slug={role.slug} desk={desk} membership={kind === 'TABLE'} hours={kind === 'COACHING' && prepaid === true} value={useHours ? { ...payer, method: 'BUNDLE' } : payer} onChange={setWho} each={weekly} />}
        {needsTick && <CheckRow label={agreeLabel(null, false, 'booking')} checked={agreed} required onChange={event => setAgreed(event.target.checked)} />}
        {kind === 'BLOCK' && <Field label="Reason" hint="Only your team sees this." optional><input value={title} maxLength={120} placeholder="Repairs, private event…" onChange={event => setTitle(event.target.value)} /></Field>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><CheckRow label="Repeat every week" checked={weekly} onChange={event => setWeekly(event.target.checked)} />
          {weekly && <label className="flex items-center gap-2">for<select className="!w-auto" value={weeks} aria-label="Number of weeks" onChange={event => setWeeks(Number(event.target.value))}>{Array.from({ length: 51 }, (_, index) => index + 2).map(count => <option key={count} value={count}>{count} weeks</option>)}</select></label>}</div>
        <Field label="Notes for your team" optional><textarea rows={2} maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} /></Field>
      </>}
      <div aria-live="polite" className="space-y-3">
        {/* Clear of the buttons that stay at the bottom. */}
        {failure && <div ref={failureBox} className="scroll-mb-28"><Notice tone="danger">{failure}</Notice></div>}
        {!failure && previewError && <Notice tone="danger">{previewError}</Notice>}
        {preview && preview.clashes.length > 0 && <Dates tone="danger" title={!weekly ? 'This time clashes' : `${count(preview.clashes, 'date clashes', 'dates clash')}, so nothing can be booked yet`} dates={preview.clashes} onLeaveOut={weekly ? leaveOut : undefined} />}
        {preview && preview.closed.length > 0 && <Dates tone="warning" title={!weekly ? 'The club is closed then. You can still book it.' : `The club is closed on ${count(preview.closed, 'date', 'dates')}. You can still book.`} dates={preview.closed} onLeaveOut={weekly ? leaveOut : undefined} />}
        {skipped.length > 0 && <Notice><div className="flex flex-wrap items-center justify-between gap-2"><span>Left out: {skipped.map(at => shortDate(at, timezone)).join('; ')}</span><Button size="sm" variant="outline" onClick={() => setLeftOut([])}>Put back</Button></div></Notice>}
        {preview && <Payment useHours={useHours} wantsHours={wantsHours} prepaid={prepaid} enough={preview.enough} status={coachingFor ? preview.prepaidStatus : null} />}
      </div>
      <div className="sticky -bottom-6 -mx-6 -mb-6 flex items-center justify-between gap-3 border-t border-line bg-surface px-6 py-4">
        <p className="text-sm">{'missing' in input ? <span className="text-muted">{input.missing}</span> : checking ? <span className="text-muted">Checking…</span>
          // The whole story is above, perhaps out of view.
          : failure ? <span className="font-medium text-danger">Something went wrong. See above.</span>
          : previewError ? <span className="font-medium text-danger">This can’t be booked. See why above.</span>
          : preview?.clashes.length ? <span className="font-medium text-danger">{weekly ? count(preview.clashes, 'date clashes', 'dates clash') : 'This time clashes'}</span>
          : short ? <span className="font-medium text-danger">{wantsHours && prepaid === false ? 'Not enough prepaid hours or credits' : 'Not enough credits'}</span>
          : needsTick && !agreed ? <span className="text-muted">Tick that your student agrees.</span>
          : preview && <><strong>{time(startAt, timezone)} – {time(endAt, timezone)}</strong>{useHours ? ', from their prepaid hours' : preview.total > 0 && <>, {kind !== 'CLASS' && payer.method === 'CREDITS' ? credits(preview.total) : money(preview.total, currency)}{preview.each.length > 1 && ' in all'}</>}</>}</p>
        <Button type="submit" busy={busy} disabled={blocked || checking || Boolean(noSessions)}>{kind === 'BLOCK' ? 'Block' : 'Book'}{weekly ? ` ${count({ length: weeks - skipped.length }, 'date', 'dates')}` : ''}</Button>
      </div>
    </form>
  </DialogContent></Dialog>;
}
