import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { createBookingAccountAlerts } from './account-notifications.js';
import { notifyWorkspace, type WorkspaceEmail } from './notifications.js';

type Tx = Prisma.TransactionClient;

/**
 * A refund is due for review when money recorded for a booking no longer pays
 * for a place: the Class or the student's place was cancelled, or a package
 * now covers it. It is read from the ledger every time, so reversing the
 * payment or rejoining the Class clears it without any bookkeeping. Only the
 * club's decision to keep the money is stored (`Payment.refundKeptAt`).
 * Courtly never decides this and never promises a student a refund. A payment
 * whose refund is already under way is left out, which covers the late card
 * payments that fulfilment refunds by itself; a failed refund brings it back.
 */
const refundDue = Prisma.sql`
  FROM "Payment" AS payment
  JOIN "Booking" AS booking ON booking."id" = payment."bookingId"
  JOIN "Participant" AS participant
    ON participant."bookingId" = payment."bookingId" AND participant."studentId" = payment."studentId"
  WHERE payment."kind" = 'STUDENT_TO_CLUB' AND payment."reversedAt" IS NULL AND payment."refundKeptAt" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM "PaymentRefund" AS refund WHERE refund."paymentId" = payment."id" AND refund."status" = 'PENDING')
    AND booking."paymentRoute" = 'CLUB'
    AND (booking."status" = 'CANCELLED' OR participant."cancelledAt" IS NOT NULL OR participant."packageId" IS NOT NULL)`;

export async function countRefundsDue(db: Pick<Tx, '$queryRaw'>, businessId: string) {
  const [row] = await db.$queryRaw<Array<{ count: number }>>`
    SELECT count(*)::int AS "count" ${refundDue} AND payment."businessId" = ${businessId}`;
  return row?.count ?? 0;
}

/** A club may already have returned part of a card payment in Stripe. */
const outstandingAmount = (payment: { amount: number; refunds: Array<{ amount: number }> }) =>
  payment.amount - payment.refunds.reduce((sum, refund) => sum + refund.amount, 0);

/** Oldest session first, as the other operations-inbox categories are. */
export async function listRefundsDue(db: Tx, businessId: string, options: {
  take: number; after?: { startAt: Date; includeEqualTime: boolean; paymentIdAfter?: string };
}) {
  const { after } = options;
  const start = after && Prisma.sql`(${after.startAt}::timestamptz AT TIME ZONE 'UTC')`;
  const position = after ? Prisma.sql`AND (booking."startAt" > ${start} ${after.includeEqualTime
    ? Prisma.sql`OR (booking."startAt" = ${start} ${after.paymentIdAfter === undefined
      ? Prisma.empty : Prisma.sql`AND payment."id" COLLATE "C" > ${after.paymentIdAfter}`})`
    : Prisma.empty})` : Prisma.empty;
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT payment."id" ${refundDue} AND payment."businessId" = ${businessId} ${position}
    ORDER BY booking."startAt" ASC, payment."id" COLLATE "C" ASC LIMIT ${options.take}`;
  if (!rows.length) return [];
  const payments = await db.payment.findMany({
    where: { id: { in: rows.map(row => row.id) }, businessId },
    include: {
      student: { select: { name: true } },
      booking: { select: { startAt: true, service: { select: { name: true } } } },
      refunds: { where: { status: 'SUCCEEDED' }, select: { amount: true } },
    },
  });
  const byId = new Map(payments.map(payment => [payment.id, payment]));
  return rows.flatMap(row => {
    const payment = byId.get(row.id);
    return payment?.booking && payment.student ? [{
      ...payment, booking: payment.booking, student: payment.student, outstanding: outstandingAmount(payment),
    }] : [];
  });
}

export async function isRefundDue(tx: Tx, paymentId: string) {
  const rows = await tx.$queryRaw<unknown[]>`SELECT payment."id" ${refundDue} AND payment."id" = ${paymentId}`;
  return rows.length > 0;
}

export const livePlacePayments = (bookingId: string, studentId: string) => ({
  bookingId, studentId, kind: { not: 'CLUB_TO_COACH' }, reversedAt: null,
}) satisfies Prisma.PaymentWhereInput;

/**
 * Money already recorded for this place when its student rejoins a Class. The
 * rows are locked because a reversal updates them without taking the
 * instructor lock; either order then leaves `paid` agreeing with the ledger.
 */
export async function reapplyPlacePayments(tx: Tx, bookingId: string, studentId: string, price: number) {
  await tx.$queryRaw`
    SELECT "id" FROM "Payment" WHERE "bookingId" = ${bookingId} AND "studentId" = ${studentId} ORDER BY "id" FOR UPDATE`;
  const where = livePlacePayments(bookingId, studentId);
  const { _sum } = await tx.payment.aggregate({ where, _sum: { amount: true } });
  const collected = _sum.amount ?? 0;
  if (!collected) return false;
  // The money pays for a place again, so an earlier decision to keep it after
  // cancellation no longer describes it and must not answer the next one.
  await tx.payment.updateMany({
    where: { ...where, refundKeptAt: { not: null } },
    data: { refundKeptAt: null, refundKeptByUserId: null, refundKeptReason: '' },
  });
  return collected >= price;
}

/** Make a place agree with the ledger after one of its payments was reversed. */
export async function syncPlaceAfterReversal(tx: Tx, place: {
  bookingId: string; studentId: string; userId: string | null;
  /** True when the student already heard about this exact refund. */
  alreadyTold?: boolean;
}) {
  const participant = await tx.participant.findFirst({
    where: { bookingId: place.bookingId, studentId: place.studentId },
    include: { booking: { select: { status: true } } },
  });
  if (!participant || participant.packageId) return;
  const remaining = await tx.payment.aggregate({
    where: livePlacePayments(place.bookingId, place.studentId), _sum: { amount: true },
  });
  const stillPaid = (remaining._sum.amount ?? 0) >= participant.price;
  if (participant.paid !== stillPaid) {
    await tx.participant.update({ where: { id: participant.id }, data: { paid: stillPaid } });
  }
  if (stillPaid || place.alreadyTold) return;
  const cancelled = !!participant.cancelledAt || participant.booking.status === 'CANCELLED';
  await createBookingAccountAlerts(
    tx, place.bookingId, cancelled ? 'PAYMENT_REVERSED_CANCELLED' : 'PAYMENT_REVERSED', [place.userId],
  );
}

/**
 * Tell the club and coach that a place or a whole Class was cancelled. Coaches
 * and booking staff see the cancellation; money is a separate PAYMENT alert,
 * which only people with payment access can read. The club account gets one
 * email covering both.
 */
export async function notifyCancellation(tx: Tx, input: {
  businessId: string; instructorId: string; bookingId: string;
  title: string; message: string; actionNeeded?: boolean; actorUserId?: string | null;
  /** The students whose places this cancellation ended. */
  studentIds: string[];
  /** False when the caller sends its own email about the same event. */
  email?: boolean;
}) {
  const payments = input.studentIds.length ? await tx.payment.findMany({
    where: {
      bookingId: input.bookingId, studentId: { in: input.studentIds }, kind: 'STUDENT_TO_CLUB', reversedAt: null,
      refunds: { none: { status: 'PENDING' } },
    },
    select: { amount: true, refunds: { where: { status: 'SUCCEEDED' }, select: { amount: true } }, student: { select: { name: true } } },
  }) : [];
  const booking = payments.length ? await tx.booking.findUniqueOrThrow({
    where: { id: input.bookingId },
    select: { startAt: true, service: { select: { name: true } }, business: { select: { currency: true, timezone: true } } },
  }) : null;
  const total = booking
    ? `${booking.business.currency} ${(payments.reduce((sum, payment) => sum + outstandingAmount(payment), 0) / 100).toFixed(2)}` : '';
  const refundNote = booking
    ? `${total} was already paid for this. Decide under your cancellation policy whether to refund it, then record the decision in Payments.`
    : '';

  const emails: WorkspaceEmail[] = input.email === false ? [] : [
    { to: 'COACH', eventType: 'BOOKING_CANCELLED' },
    {
      to: 'CLUB', eventType: 'BOOKING_CANCELLED', actionNeeded: !!booking,
      message: [input.message, refundNote].filter(Boolean).join(' '),
    },
  ];
  await notifyWorkspace(tx, {
    businessId: input.businessId, instructorId: input.instructorId, bookingId: input.bookingId,
    type: 'CANCELLATION', title: input.title, message: input.message, actionNeeded: input.actionNeeded,
    actorUserId: input.actorUserId, emails,
  });
  if (booking) {
    const names = [...new Set(payments.map(payment => payment.student?.name).filter(Boolean))].join(', ');
    const when = DateTime.fromJSDate(booking.startAt, { zone: booking.business.timezone }).setLocale('en-SG').toFormat('ccc, d LLL yyyy');
    await notifyWorkspace(tx, {
      businessId: input.businessId, bookingId: input.bookingId, type: 'PAYMENT', actionNeeded: true,
      title: `Refund to review · ${names}`,
      message: `${total} was paid for ${booking.service.name} on ${when}, which was cancelled. Decide under your cancellation policy whether to refund or keep it, then record that in Payments. Courtly has not refunded anything.`,
    });
  }
  return { refundNote };
}
