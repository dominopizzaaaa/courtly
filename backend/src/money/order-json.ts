import type { Prisma } from '@prisma/client';
import { clubDate } from '../club-time.js';
import { placeReturned } from '../bookings/ending.js';
import type { ManageOrder, MyBooking, OrderDetail } from '../contract.js';
import { orderItem, orderLots, refundPending, saleChange } from './orders.js';

type Tx = Prisma.TransactionClient;

export const orderInclude = {
  business: { select: { slug: true, name: true, timezone: true, status: true } }, receipt: { select: { id: true } }, user: { select: { name: true } },
  place: { select: { id: true, userId: true, status: true, holdExpiresAt: true, guestName: true, price: true, lateCancel: true, cancelledBy: true, booking: { select: { kind: true } } } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export async function orderJson(tx: Tx, order: OrderRow): Promise<OrderDetail> {
  const { place } = order;
  return {
    id: order.id, kind: order.kind, status: order.status, method: order.method as OrderDetail['method'],
    description: order.description, amount: order.amount, refundedAmount: order.refundedAmount, currency: order.currency,
    club: { slug: order.business.slug, name: order.business.name, live: order.business.status === 'LIVE' },
    paidAt: order.paidAt?.toISOString() ?? null, createdAt: order.createdAt.toISOString(), receiptId: order.receipt?.id ?? null,
    placeId: order.placeId, payBefore: order.status === 'PENDING' && order.place?.status === 'AWAITING_PAYMENT' ? order.place.holdExpiresAt!.toISOString() : null,
    place: place && {
      kind: place.booking.kind as MyBooking['kind'], status: place.status, cancelledBy: place.cancelledBy, lateCancel: place.lateCancel,
      creditsReturned: place.status === 'CANCELLED' ? (await placeReturned(tx, place)).credits : 0,
    },
    refundPending: order.status === 'PAID' && order.method === 'CARD' ? await refundPending(tx, order.id) : 0,
    // Also once it was closed, so the page can still say why and offer today's terms.
    item: orderItem(order), saleChange: order.status === 'PENDING' || order.status === 'CANCELLED' ? await saleChange(tx, order) : null,
  };
}

export async function manageOrderJson(tx: Tx, order: OrderRow): Promise<ManageOrder> {
  const [recorder, lots] = await Promise.all([
    order.recordedById ? tx.user.findUnique({ where: { id: order.recordedById }, select: { name: true } }) : null,
    order.status === 'PAID' && order.userId ? tx.creditLot.findMany({ where: orderLots(order), select: { remaining: true } }) : [],
  ]);
  return {
    ...await orderJson(tx, order), playerName: order.user?.name ?? order.place?.guestName ?? '', playerUserId: order.userId,
    recordedBy: recorder?.name ?? null, note: order.note, unusedCredits: lots.length ? lots.reduce((sum, lot) => sum + lot.remaining, 0) : null,
  };
}

/** Spreadsheets run cells that start like a formula, and names are typed by
 * strangers, so those are made plain text. */
const cell = (value: string | number) => {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/u.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const decimal = (cents: number) => (cents / 100).toFixed(2);

export function ordersCsv(orders: OrderRow[]) {
  const rows = orders.map(order => [
    order.id, clubDate(order.business, order.createdAt), order.paidAt ? clubDate(order.business, order.paidAt) : '', order.user?.name ?? order.place?.guestName ?? '',
    order.description, order.method === 'CARD' ? 'Online' : 'Counter', order.status, order.currency, decimal(order.amount), decimal(order.refundedAmount),
    decimal(order.status === 'PAID' || order.status === 'REFUNDED' ? order.amount - order.refundedAmount : 0), order.note,
  ]);
  const header = ['Order', 'Created', 'Paid', 'Player', 'Item', 'Paid by', 'Status', 'Currency', 'Amount', 'Refunded', 'Kept', 'Note'];
  // The mark at the start makes Excel read names in any language correctly.
  return `﻿${[header, ...rows].map(row => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
