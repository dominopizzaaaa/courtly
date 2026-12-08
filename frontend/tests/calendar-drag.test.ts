import { Children, createElement, isValidElement, type FormEventHandler, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clashAt, draggedSpan } from '@/components/calendar/drag';
import { MoveConfirm } from '@/components/calendar/move-confirm';
import { agreeLabel, mayReschedule, mayResize, paidWithHours } from '@/components/calendar/shared';
import type { BookingOptions, CalendarBooking, ManagePlace } from '@/lib/contract';

vi.mock('@/components/shell/manage-shell', () => ({ useClubRole: () => ({ slug: 'club', memberId: 'desk', permissions: ['BOOKINGS'] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let submit: FormEventHandler<HTMLFormElement> | undefined;
vi.mock('@/components/ui/dialog', async importOriginal => ({
  ...await importOriginal<typeof import('@/components/ui/dialog')>(),
  // Capture the form at the portal boundary so this test can run without a DOM.
  DialogContent: ({ children }: { children: ReactNode }) => {
    const form = Children.toArray(children).find(node => isValidElement<{ onSubmit: FormEventHandler<HTMLFormElement> }>(node) && node.type === 'form');
    if (isValidElement<{ onSubmit: FormEventHandler<HTMLFormElement> }>(form)) submit = form.props.onSubmit;
    return null;
  },
}));

const place = (extra: Partial<ManagePlace>): ManagePlace => ({
  id: 'p', userId: 'u', name: 'Pat Player', guestName: '', guestAge: null, phone: '', status: 'CONFIRMED', method: 'CREDITS',
  price: 1200, attendance: 'UNMARKED', holdExpiresAt: null, moveToStartAt: null, freeCancelUntil: null, ...extra,
});
const booking = (extra: Partial<CalendarBooking>): CalendarBooking => ({
  id: 'b', kind: 'TABLE', startAt: '2099-12-10T10:00:00.000Z', endAt: '2099-12-10T11:00:00.000Z', outletId: 'o', tables: [{ id: 't1', number: 1, tierName: 'Normal' }], title: 'Table booking',
  coach: null, classTypeId: null, coachingTypeId: null, capacity: null, seriesId: null, notes: '', detailsHidden: false, places: [place({})], ...extra,
});
const day = { from: 9 * 60, to: 22 * 60 };

describe('dragging a booking on the day grid', () => {
  it('snaps to half hours and stays inside the hours shown', () => {
    expect(draggedSpan({ from: 600, to: 660 }, 'move', 40, 28, day)).toEqual({ from: 630, to: 690 });
    expect(draggedSpan({ from: 600, to: 660 }, 'move', 10, 28, day)).toEqual({ from: 600, to: 660 });
    expect(draggedSpan({ from: 600, to: 660 }, 'move', -999, 28, day)).toEqual({ from: 540, to: 600 });
    expect(draggedSpan({ from: 600, to: 660 }, 'move', 9999, 28, day)).toEqual({ from: 1260, to: 1320 });
  });
  it('makes it longer or shorter, never under half an hour', () => {
    expect(draggedSpan({ from: 600, to: 660 }, 'resize', 56, 28, day)).toEqual({ from: 600, to: 720 });
    expect(draggedSpan({ from: 600, to: 660 }, 'resize', -200, 28, day)).toEqual({ from: 600, to: 630 });
    expect(draggedSpan({ from: 600, to: 660 }, 'resize', 9999, 28, day)).toEqual({ from: 600, to: 1320 });
  });
  it('finds another booking in the way, but never the booking itself', () => {
    const self = booking({});
    const other = booking({ id: 'other', tables: [{ id: 't2', number: 2, tierName: 'Normal' }] });
    const rows = [{ booking: self, from: 600, to: 660 }, { booking: other, from: 660, to: 720 }];
    expect(clashAt(rows, self, ['t1'], { from: 630, to: 690 })).toBeNull();
    expect(clashAt(rows, self, ['t2'], { from: 630, to: 690 })?.id).toBe('other');
    expect(clashAt(rows, self, ['t2'], { from: 600, to: 660 })).toBeNull();
  });
});

describe('a refused drag confirmation', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
  it.each([
    { refusal: 'a taken slot', body: { error: 'That time was just taken. Please pick another.', code: 'SLOT_TAKEN' } },
    { refusal: 'a changed booking', body: { error: 'Someone else changed this booking while you had it open. Nothing was moved. Go back to see how it is now.' } },
  ])('asks the calendar to close and reload after $refusal and shows the error', async ({ body }) => {
    const send = vi.fn(async () => Response.json(body, { status: 409 }));
    vi.stubGlobal('fetch', send);
    const options: BookingOptions = {
      timezone: 'Asia/Singapore', currency: 'SGD', outlets: [], tiers: [], classTypes: [], coachingTypes: [], coaches: [],
      rules: { minBookingMinutes: 30, maxBookingMinutes: 180, noticeMinutes: 0, advanceDays: 60, tableCancelHours: 72, classCancelHours: 24, coachingCancelHours: 24 },
    };
    const onSettled = vi.fn();
    submit = undefined;
    renderToStaticMarkup(createElement(MoveConfirm, {
      options, change: { booking: booking({}), startAt: '2099-12-10T11:00:00.000Z', endAt: '2099-12-10T12:00:00.000Z', tableIds: ['t1'] },
      onClose: vi.fn(), onSettled,
    }));
    expect(submit).toBeTypeOf('function');
    const event = { preventDefault: vi.fn() } as unknown as Parameters<FormEventHandler<HTMLFormElement>>[0];
    submit!(event);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledWith(body.error);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('who may move a booking', () => {
  const now = Date.parse('2099-12-01T00:00:00.000Z');
  const coaching = booking({ kind: 'COACHING', coach: { memberId: 'me', name: 'Chen Coach' } });
  it('the desk any booking to come, a coach only their own 1-1', () => {
    expect(mayReschedule(booking({}), { desk: true, memberId: 'x' }, now)).toBe(true);
    expect(mayReschedule(booking({}), { desk: false, memberId: 'me' }, now)).toBe(false);
    expect(mayReschedule(coaching, { desk: false, memberId: 'me' }, now)).toBe(true);
    expect(mayReschedule(coaching, { desk: false, memberId: 'someone else' }, now)).toBe(false);
  });
  it('nobody once it has started or was cancelled', () => {
    expect(mayReschedule(booking({}), { desk: true, memberId: 'x' }, Date.parse('2099-12-10T10:00:00.000Z'))).toBe(false);
    expect(mayReschedule(booking({ cancelled: true }), { desk: true, memberId: 'x' }, now)).toBe(false);
  });
  it('keeps the length of a class and of an old bundle session, but not of prepaid hours', () => {
    expect(mayResize(booking({}))).toBe(true);
    expect(mayResize(booking({ kind: 'CLASS' }))).toBe(false);
    // An hourly 1-1 paid with prepaid hours: the hours pay the difference.
    expect(mayResize(booking({ kind: 'COACHING', places: [place({ method: 'BUNDLE', price: 0 })] }))).toBe(true);
    expect(mayResize(booking({ kind: 'COACHING', coachingTypeId: 'coaching-1', places: [place({ method: 'BUNDLE', price: 0 })] }))).toBe(false);
    expect(mayResize(booking({ kind: 'COACHING', coachingTypeId: 'coaching-1', places: [place({ method: 'BUNDLE', status: 'CANCELLED' })] }))).toBe(true);
    expect(paidWithHours(booking({ kind: 'COACHING', places: [place({ method: 'BUNDLE' })] }))).toBe(true);
    expect(paidWithHours(booking({}))).toBe(false);
  });
  it('asks whoever changes a 1-1 to tick that the player agrees', () => {
    expect(agreeLabel(booking({ places: [place({}), place({ id: 'q', guestName: 'Ann' })] }), true, 'change')).toBe('I have checked with Pat Player and Ann and they agree to this change');
    expect(agreeLabel(booking({}), false, 'change')).toBe('I have checked with my student and they agree to this change');
    expect(agreeLabel(null, false, 'booking')).toBe('I have checked with my student and they agree to this booking');
  });
});
