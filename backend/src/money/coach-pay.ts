import type { Business, Prisma, User } from '@prisma/client';
import { recordAudit } from '../audit.js';
import { clubDate, localTime } from '../club-time.js';
import type { CoachPayDetail, CoachPaySummary } from '../contract.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockOutlets } from '../locks.js';
import { notify } from '../notify.js';
import { formatMoney } from './format.js';

type Tx = Prisma.TransactionClient;

/**
 * What the club owes its coaches. Clubs pay coaches outside Courtly and record
 * it here, so this is bookkeeping: no money moves.
 *
 * `ended` is the one definition of a session that can earn pay: a class that
 * ran, a 1-1 whose place was confirmed or cancelled too late, or anything
 * cancelled that staff chose to pay for. Whether it does is `coachPayDue`. The
 * booking slice clears that for every cancellation
 * except a late one the club still pays for (payCoachForLateCancel), and staff
 * can set it either way for one session. Giving a late cancellation back to the
 * player is between them and the club, so it changes nothing here.
 */
const ended = (businessId: string, now: Date): Prisma.BookingWhereInput => ({
  businessId, coachMemberId: { not: null }, coachPay: { gt: 0 }, endAt: { lte: now },
  OR: [
    { kind: 'CLASS', status: 'ACTIVE' },
    { kind: 'COACHING', status: 'ACTIVE', places: { some: { status: 'CONFIRMED' } } },
    // Cancelling clears coachPayDue, unless it was too late or staff set it again.
    { status: 'CANCELLED', coachPayDue: true },
    { kind: 'COACHING', status: 'CANCELLED', places: { some: { lateCancel: true } } },
  ],
});
/** Earned and in no payout that still stands. */
export const owed = (businessId: string, now = new Date()): Prisma.BookingWhereInput => ({ ...ended(businessId, now), coachPayDue: true, coachPayoutId: null });

export async function owedToCoaches(businessId: string) {
  const total = await prisma.booking.aggregate({ where: owed(businessId), _sum: { coachPay: true } });
  return total._sum.coachPay ?? 0;
}

export async function coachPaySummary(club: Business): Promise<CoachPaySummary[]> {
  const yearStart = localTime(club, new Date()).startOf('year').toJSDate();
  const [due, paid] = await Promise.all([
    prisma.booking.groupBy({ by: ['coachMemberId'], where: owed(club.id), _sum: { coachPay: true }, _count: true }),
    prisma.coachPayout.groupBy({ by: ['memberId'], where: { businessId: club.id, reversedAt: null, paidAt: { gte: yearStart } }, _sum: { amount: true } }),
  ]);
  const dueBy = new Map(due.map(row => [row.coachMemberId, row]));
  const paidBy = new Map(paid.map(row => [row.memberId, row._sum.amount ?? 0]));
  const members = await prisma.clubMember.findMany({
    where: { businessId: club.id, OR: [{ isCoach: true }, { id: { in: [...dueBy.keys(), ...paidBy.keys()].filter(id => id !== null) } }] },
    include: { user: { select: { name: true } } }, orderBy: [{ active: 'desc' }, { user: { name: 'asc' } }],
  });
  return members.map(member => ({
    memberId: member.id, name: member.user.name, active: member.active, owed: dueBy.get(member.id)?._sum.coachPay ?? 0,
    sessionCount: dueBy.get(member.id)?._count ?? 0, paidThisYear: paidBy.get(member.id) ?? 0,
  }));
}

async function memberOf(db: Tx, club: Business, memberId: string) {
  const member = await db.clubMember.findFirst({ where: { id: memberId, businessId: club.id }, include: { user: { select: { id: true, name: true } } } });
  if (!member) throw new HttpError(404, 'Coach not found');
  return member;
}

const NOT_DUE_SHOWN_DAYS = 90;
export async function coachPayDetail(club: Business, memberId: string): Promise<CoachPayDetail> {
  const member = await memberOf(prisma, club, memberId);
  const now = new Date();
  const recently = new Date(now.getTime() - NOT_DUE_SHOWN_DAYS * 86_400_000);
  const [sessions, payouts] = await Promise.all([
    prisma.booking.findMany({
      where: { ...ended(club.id, now), coachMemberId: memberId, coachPayoutId: null, AND: { OR: [{ coachPayDue: true }, { startAt: { gte: recently } }] } },
      include: { classType: { select: { name: true } }, coachingType: { select: { name: true } }, places: { select: { guestName: true, lateCancel: true, attendance: true, user: { select: { name: true } } } } },
      orderBy: { startAt: 'asc' },
    }),
    prisma.coachPayout.findMany({ where: { businessId: club.id, memberId }, orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }], take: 100 }),
  ]);
  const unpaid = sessions.map(session => {
    const place = session.kind === 'COACHING' ? session.places[0] : undefined;
    const extra = place ? `${place.guestName || place.user?.name || ''}${place.lateCancel ? ' (cancelled late)' : place.attendance === 'ABSENT' ? ' (did not come)' : ''}` : '';
    const name = session.classType?.name ?? session.coachingType?.name ?? 'Session';
    const called = session.status === 'CANCELLED' && !place?.lateCancel ? ' (cancelled)' : '';
    return { bookingId: session.id, title: `${extra ? `${name}, ${extra}` : name}${called}`, startAt: session.startAt.toISOString(), pay: session.coachPay, due: session.coachPayDue };
  });
  return {
    memberId: member.id, name: member.user.name, owed: unpaid.reduce((sum, session) => sum + (session.due ? session.pay : 0), 0), unpaid,
    payouts: payouts.map(payout => ({
      id: payout.id, amount: payout.amount, note: payout.note, paidAt: payout.paidAt.toISOString(), reversedAt: payout.reversedAt?.toISOString() ?? null, sessionCount: payout.sessionCount,
    })),
  };
}

/** Sessions are paid under the lock every change to a booking holds. Otherwise
 * one could be cancelled, or given to another coach, while it is being paid. */
async function lockSessions(tx: Tx, where: Prisma.BookingWhereInput) {
  await lockOutlets(tx, ...(await tx.booking.findMany({ where, select: { outletId: true }, distinct: ['outletId'] })).map(row => row.outletId));
}

/** Record that these sessions were paid. All of them must still be owed, so two
 * people paying the same coach cannot both count the same session. */
export async function recordPayout(club: Business, memberId: string, input: { bookingIds: string[]; paidAt: Date; note: string }, actor: User) {
  if (clubDate(club, input.paidAt) > clubDate(club, new Date())) throw new HttpError(400, 'The payment date can’t be in the future.');
  const bookingIds = [...new Set(input.bookingIds)];
  await retryingTransaction(async tx => {
    const member = await memberOf(tx, club, memberId);
    await lockSessions(tx, { businessId: club.id, id: { in: bookingIds } });
    const where = { ...owed(club.id), coachMemberId: memberId, id: { in: bookingIds } };
    const total = await tx.booking.aggregate({ where, _sum: { coachPay: true }, _count: true });
    const changed = () => new HttpError(409, 'Some of these sessions were just paid or changed. Check the list and try again.');
    if (total._count !== bookingIds.length) throw changed();
    const amount = total._sum.coachPay ?? 0;
    const payout = await tx.coachPayout.create({ data: { businessId: club.id, memberId, amount, note: input.note, paidAt: input.paidAt, recordedById: actor.id, sessionCount: bookingIds.length } });
    const claimed = await tx.booking.updateMany({ where: { id: { in: bookingIds }, coachPayoutId: null }, data: { coachPayoutId: payout.id } });
    if (claimed.count !== bookingIds.length) throw changed();
    const paid = formatMoney(amount, club.currency);
    const sessions = `${bookingIds.length} ${bookingIds.length === 1 ? 'session' : 'sessions'}`;
    await recordAudit(tx, actor, { businessId: club.id, action: 'COACH_PAID', resourceType: 'CoachPayout', resourceId: payout.id, summary: `Recorded ${paid} paid to ${member.user.name} for ${sessions}` });
    if (member.user.id !== actor.id) await notify(tx, [member.user.id], {
      type: 'PAYOUT_RECORDED', businessId: club.id, title: `${club.name} recorded a payment of ${paid}`, body: `It covers ${sessions}.${input.note ? ` Note: ${input.note}` : ''}`,
      href: `/manage/${club.slug}/my-pay`, email: { key: `payout:${payout.id}`, actionLabel: 'See your pay' },
    });
  });
}

/** Undo a payout that was recorded by mistake. Its sessions are owed again. */
export async function reversePayout(club: Business, payoutId: string, actor: User) {
  return retryingTransaction(async tx => {
    const found = await tx.coachPayout.findFirst({ where: { id: payoutId, businessId: club.id }, include: { member: { include: { user: { select: { id: true, name: true } } } } } });
    if (!found) throw new HttpError(404, 'Payment not found');
    await lockSessions(tx, { businessId: club.id, coachPayoutId: payoutId });
    const reversed = await tx.coachPayout.updateMany({ where: { id: payoutId, reversedAt: null }, data: { reversedAt: new Date() } });
    if (!reversed.count) return found.memberId;
    await tx.booking.updateMany({ where: { coachPayoutId: payoutId }, data: { coachPayoutId: null } });
    const amount = formatMoney(found.amount, club.currency);
    await recordAudit(tx, actor, { businessId: club.id, action: 'COACH_PAYMENT_UNDONE', resourceType: 'CoachPayout', resourceId: payoutId, summary: `Undid the ${amount} payment recorded for ${found.member.user.name}` });
    if (found.member.user.id !== actor.id) await notify(tx, [found.member.user.id], {
      type: 'PAYOUT_RECORDED', businessId: club.id, title: `${club.name} undid a payment record of ${amount}`, body: 'Its sessions show as not paid yet. Ask the club if you did receive the money.',
      href: `/manage/${club.slug}/my-pay`, email: { key: `payout-undone:${payoutId}`, actionLabel: 'See your pay' },
    });
    return found.memberId;
  });
}
