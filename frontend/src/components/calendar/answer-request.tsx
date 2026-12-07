'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { apiPost, errorMessage } from '@/lib/api';
import { giveFocusBack, placeToReturnTo } from '@/lib/focus-return';
import type { CalendarBooking, ManagePlace } from '@/lib/contract';
import { shortDate, time } from '@/lib/utils';
import { personName } from './shared';

/** Names the coach unless it is the person looking. */
const what = (booking: CalendarBooking, memberId: string) => booking.coach && booking.coach.memberId !== memberId ? `${booking.title} with ${booking.coach.name}` : booking.title;

/** Accept or decline one request, or one ask to move. Used on Today and in the
 * booking drawer. */
export function AnswerRequest({ slug, booking, place, timezone, onDone }: { slug: string; booking: CalendarBooking; place: ManagePlace; timezone: string; onDone: (booking: CalendarBooking) => void }) {
  const { memberId } = useClubRole();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const moving = place.moveToStartAt;
  // An answered request leaves the page, and the button that was pressed with it.
  // The keyboard and a screen reader then go on from what was around it, not from the top.
  const answeredFrom = useRef<HTMLElement[] | null>(null);
  useEffect(() => () => {
    const from = answeredFrom.current;
    if (from) setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) giveFocusBack(from); });
  }, []);
  async function answer(choice: 'accept' | 'decline') {
    setBusy(choice); setFailure(null);
    try {
      const updated = await apiPost<CalendarBooking>(`/clubs/${slug}/manage/places/${place.id}/${choice}`, choice === 'decline' ? { reason } : {});
      toast.success(choice === 'accept' ? (moving ? 'Moved' : place.method === 'CARD' ? 'Accepted. They have been asked to pay.' : 'Accepted') : moving ? 'Declined. It stays at the old time.' : 'Declined');
      answeredFrom.current = placeToReturnTo();
      onDone(updated);
    } catch (cause) { setFailure(errorMessage(cause)); } finally { setBusy(null); }
  }
  const when = (at: string) => `${shortDate(at, timezone)}, ${time(at, timezone)}`;
  return <div className="space-y-3">
    <p>{moving ? <><strong>{personName(place)}</strong> asked to move {what(booking, memberId)} from {when(booking.startAt)} to <strong>{when(moving)}</strong>.</>
      : <><strong>{personName(place)}</strong> asked for {what(booking, memberId)}, <strong>{when(booking.startAt)}</strong>.</>}
      {!moving && place.holdExpiresAt && <span className="block text-sm text-muted">Answer by {when(place.holdExpiresAt)}, or it ends by itself.</span>}</p>
    {failure && <Notice tone="danger">{failure}</Notice>}
    {declining ? <form className="space-y-3" onSubmit={event => { event.preventDefault(); void answer('decline'); }}>
      <Field label="Reason" hint="The player sees this." optional><input autoFocus value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Field>
      <div className="flex flex-wrap gap-2"><Button type="submit" variant="destructive" busy={busy === 'decline'}>Decline</Button><Button variant="ghost" onClick={() => setDeclining(false)}>Back</Button></div>
    </form> : <div className="flex flex-wrap gap-2"><Button busy={busy === 'accept'} onClick={() => void answer('accept')}>{moving ? 'Accept the move' : 'Accept'}</Button><Button variant="outline" disabled={busy !== null} onClick={() => setDeclining(true)}>Decline</Button></div>}
  </div>;
}
