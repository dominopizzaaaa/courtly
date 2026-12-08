'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CheckRow } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { apiPost, errorCode, errorMessage } from '@/lib/api';
import { tableText } from '@/lib/booking/words';
import type { BookingOptions, CalendarBooking, StaffMoveInput } from '@/lib/contract';
import { may } from '@/lib/session';
import { duration, shortDate, timeRange } from '@/lib/utils';
import { agreeLabel, bookingLabel, minutesLong, notEnoughHoursText, paidWithHours, tablesOf, type Reschedule } from './shared';

/** Asks before a booking dragged on the calendar moves: before and after, who is
 * told, and for a 1-1 the tick that the player agrees. Only this date changes. */
export function MoveConfirm({ options, change, onClose, onMoved, onFailed }: {
  options: BookingOptions; change: Reschedule; onClose: () => void; onMoved: (booking: CalendarBooking) => void; /** Shows the calendar as it is now. */ onFailed: () => void;
}) {
  const role = useClubRole();
  const desk = may(role, 'BOOKINGS');
  const { timezone } = options;
  const { booking, startAt, endAt, tableIds } = change;
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const minutes = minutesLong({ startAt, endAt });
  const longer = minutes !== minutesLong(booking);
  const moved = Date.parse(startAt) !== Date.parse(booking.startAt) || tableIds.length !== booking.tables.length || tableIds.some(id => !booking.tables.some(table => table.id === id));
  const tables = tablesOf(options, booking.outletId).filter(table => tableIds.includes(table.id)).map(({ id, number, tierName }) => ({ id, number, tierName }));
  const when = (from: string, to: string, at: CalendarBooking['tables']) => `${shortDate(from, timezone)}, ${timeRange(from, to, timezone)}, ${tableText(at) ?? 'no table'}`;
  const label = bookingLabel(booking);
  const active = booking.places.filter(place => place.status !== 'CANCELLED');
  const players = active.filter(place => place.userId);
  const coachTold = booking.coach !== null && booking.coach.memberId !== role.memberId;
  const told = [players.length === 1 ? players[0].name : players.length > 1 ? 'everyone booked on it' : '', coachTold ? booking.coach!.name : ''].filter(Boolean);
  const walkIns = booking.kind === 'BLOCK' ? [] : active.filter(place => !place.userId);
  const needsTick = booking.kind === 'COACHING';

  const confirm = async () => {
    setBusy(true); setFailure(null);
    const body: StaffMoveInput = {
      startAt, tableIds, series: false, ...(longer ? { minutes } : {}),
      // The booking as it was drawn, so a change someone made meanwhile is never undone.
      was: { startAt: booking.startAt, endAt: booking.endAt, tableIds: booking.tables.map(table => table.id), memberId: booking.coach?.memberId ?? null },
    };
    try {
      const updated = await apiPost<CalendarBooking>(`/clubs/${role.slug}/manage/bookings/${booking.id}/move`, body);
      toast.success(told.length ? 'Moved. Everyone has been told.' : 'Moved');
      onMoved(updated);
    } catch (cause) { setFailure(errorCode(cause) === 'NOT_ENOUGH_HOURS' ? notEnoughHoursText('move') : errorMessage(cause)); onFailed(); } finally { setBusy(false); }
  };

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent>
    <DialogTitle className="text-xl font-semibold">{moved ? `Move ${label}?` : `Change the length of ${label}?`}</DialogTitle>
    <DialogDescription className="mt-1 text-sm text-muted">{moved ? 'Nothing changes until you confirm.' : `From ${duration(minutesLong(booking))} to ${duration(minutes)}. Nothing changes until you confirm.`}</DialogDescription>
    <form className="mt-5 space-y-4" onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <dl className="grid grid-cols-[4rem_1fr] gap-y-2">
        <dt className="text-muted">Now</dt><dd>{when(booking.startAt, booking.endAt, booking.tables)}</dd>
        <dt className="font-semibold">New</dt><dd className="font-semibold">{when(startAt, endAt, tables)}</dd>
      </dl>
      {booking.seriesId && <p className="text-sm">This changes this date only. The other weekly dates stay as they are.</p>}
      {told.length > 0 && <p className="text-sm">{told.join(' and ').replace(/^./u, first => first.toUpperCase())} {told.length > 1 || players.length > 1 ? 'are' : 'is'} told.</p>}
      {walkIns.length > 0 && <p className="text-sm">{walkIns.length === 1 ? `${walkIns[0].guestName || walkIns[0].name} has no account, so please tell them yourself.` : `${walkIns.length} walk-ins have no account, so please tell them yourself.`}</p>}
      {longer && paidWithHours(booking) ? <p className="text-sm">{minutes > minutesLong(booking) ? `Takes ${duration(minutes - minutesLong(booking))} more from the player’s prepaid hours.` : `Gives ${duration(minutesLong(booking) - minutes)} back to the player’s prepaid hours.`}</p>
        : active.some(place => place.price > 0) && <p className="text-sm text-muted">What was paid stays the same.</p>}
      {needsTick && <CheckRow label={agreeLabel(booking, desk, 'change')} checked={agreed} required onChange={event => setAgreed(event.target.checked)} />}
      {failure && <Notice tone="danger">{failure}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={busy} disabled={needsTick && !agreed}>{moved ? 'Move it' : 'Change it'}</Button>
        <Button variant="ghost" onClick={onClose}>Keep it as it was</Button>
      </div>
    </form>
  </DialogContent></Dialog>;
}
