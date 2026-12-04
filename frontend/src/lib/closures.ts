import type { ClosureInput } from './contract';
import { dateKey, shortDate, time } from './utils';

/** "Fri, 25 Dec, all day", wherever a closure is named. */
export const closureLabel = ({ startAt, endAt }: ClosureInput, timezone: string) => {
  const midnight = (value: string) => time(value, timezone) === '12:00 am';
  const lastMoment = new Date(new Date(endAt).getTime() - 1);
  if (midnight(startAt) && midnight(endAt)) return dateKey(startAt, timezone) === dateKey(lastMoment, timezone) ? `${shortDate(startAt, timezone)}, all day` : `${shortDate(startAt, timezone)} to ${shortDate(lastMoment, timezone)}`;
  return `${shortDate(startAt, timezone)}, ${time(startAt, timezone)} to ${dateKey(startAt, timezone) === dateKey(endAt, timezone) ? '' : `${shortDate(endAt, timezone)}, `}${time(endAt, timezone)}`;
};
