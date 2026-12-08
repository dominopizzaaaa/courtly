import type { CoachHourlyRates, CoachPayDetail } from '@/lib/contract';
import { duration, money } from '@/lib/utils';

export const hourlyPayText = (cents: number | null) => cents === null ? 'Not set' : `${money(cents)}/hr`;

export function HourlyRates({ rates }: { rates: CoachHourlyRates }) {
  return <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-x-4 gap-y-2 text-sm">
    <div><dt className="text-muted">1-1 hourly rate</dt><dd className="font-semibold">{hourlyPayText(rates.oneToOneHourlyPay)}</dd></div>
    <div><dt className="text-muted">Group hourly rate</dt><dd className="font-semibold">{hourlyPayText(rates.groupHourlyPay)}</dd></div>
  </dl>;
}

export function OwedTime({ minutes }: { minutes?: CoachPayDetail['owedMinutes'] }) {
  if (!minutes || (!minutes.oneToOne && !minutes.group)) return null;
  const parts = [
    minutes.oneToOne ? `${duration(minutes.oneToOne)} of 1-1 coaching` : null,
    minutes.group ? `${duration(minutes.group)} of group classes` : null,
  ];
  return <p className="text-sm text-muted">{parts.filter(Boolean).join(' · ')}</p>;
}
