import { formatInTimeZone } from 'date-fns-tz';
import type { OrderDetail, TimeWindow } from './contract';
import type { Tone } from '@/components/ui/surface';
import { clockTime, weekdayNames } from './utils';

/** "3 Jun 2027" */
export const longDate = (value: Date | string, timezone = 'Asia/Singapore') => formatInTimeZone(value, timezone, 'd MMM yyyy');

/** "Mon to Fri, 8 am to 12 pm" */
export function windowText(window: TimeWindow) {
  const days = [...window.weekdays].sort((a, b) => (a || 7) - (b || 7));
  const names = days.map(day => weekdayNames[day]!.slice(0, 3));
  const inARow = days.length > 2 && days.every((day, index) => index === 0 || (day || 7) === (days[index - 1] || 7) + 1);
  return `${days.length === 7 ? 'Every day' : inARow ? `${names[0]} to ${names.at(-1)}` : names.join(', ')}, ${window.startMinute === 0 && window.endMinute === 1440 ? 'all day' : `${clockTime(window.startMinute)} to ${clockTime(window.endMinute)}`}`;
}

/** The one wording of an order's state, for players and staff. */
export function orderState(order: Pick<OrderDetail, 'status' | 'refundedAmount' | 'refundPending'>): { label: string; tone: Tone } {
  if (order.refundPending) return { label: 'Refund on its way', tone: 'warning' };
  if (order.status === 'REFUNDED') return { label: 'Refunded', tone: 'neutral' };
  if (order.status === 'CANCELLED') return { label: 'Not paid', tone: 'neutral' };
  if (order.status === 'PENDING') return { label: 'Waiting for payment', tone: 'warning' };
  return order.refundedAmount ? { label: 'Partly refunded', tone: 'neutral' } : { label: 'Paid', tone: 'success' };
}

export function topUpValidity(days: number | null) {
  return days === null ? 'Doesn’t expire' : `Use within ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function purchaseName(order: Pick<OrderDetail, 'kind' | 'description'>) {
  return order.kind === 'PACKAGE' ? 'Credit top-up' : order.description;
}
