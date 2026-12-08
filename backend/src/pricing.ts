import { inWindow, localTime, type ClubClock, type Window } from './club-time.js';

/** Everything bookable is a whole number of these. */
export const SLOT_MINUTES = 30;

export type TierPricing = { hourlyPrice: number; peakPrices: Array<Window & { hourlyPrice: number }> };

/**
 * The only place that works out what a table costs, in cents. Each half hour
 * is priced by when it starts, so a booking that crosses into peak time pays
 * peak for that part only. When windows overlap the dearer one counts.
 */
export function tablePrice(club: ClubClock, tier: TierPricing, startAt: Date, minutes: number) {
  let doubled = 0;
  for (let offset = 0; offset < minutes; offset += SLOT_MINUTES) {
    const local = localTime(club, new Date(startAt.getTime() + offset * 60_000));
    const peaks = tier.peakPrices.filter(peak => inWindow(peak, local)).map(peak => peak.hourlyPrice);
    doubled += peaks.length ? Math.max(...peaks) : tier.hourlyPrice;
  }
  // Summing hourly prices and halving once keeps odd cents from piling up.
  return Math.round(doubled / 2);
}

/** Hourly prices and pay are rounded once, to the nearest cent. */
export const hourlyAmount = (rate: number, minutes: number) => Math.round(rate * minutes / 60);

export type CoachRateRow = { memberId: string; price: number | null; coachPay: number | null };

/** What a player pays for a 1-1, and what the club owes the coach for it. */
export function coachedTerms(type: { price: number; coachPay: number; coachRates: CoachRateRow[] }, memberId: string | null, tierPrice?: number) {
  const rate = type.coachRates.find(candidate => candidate.memberId === memberId);
  return { price: tierPrice ?? rate?.price ?? type.price, coachPay: memberId ? rate?.coachPay ?? type.coachPay : 0 };
}
