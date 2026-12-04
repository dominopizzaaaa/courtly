import type { ClubSite, OpeningHour, OutletSite, TimeWindow } from './contract';
import { clockTime, weekdayNames } from './utils';

/** What a club page offers, so the menu never links to an empty page. */
export const clubOffers = (club: ClubSite) => ({
  tables: club.outlets.some(outlet => outlet.floors.some(floor => floor.tables.length)) && club.tiers.length > 0,
  classes: club.classTypes.length > 0,
  coaching: club.coachingTypes.length > 0 && club.coaches.length > 0,
  pricing: club.packages.length > 0 || club.passPlans.length > 0 || club.tiers.length > 0,
});

export const directionsUrl = (outlet: { name: string; address: string; mapsUrl: string }) =>
  /^https:\/\//iu.test(outlet.mapsUrl) ? outlet.mapsUrl
    : `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: outlet.address || outlet.name })}`;
/** A chat link, or null when there is no usable number. */
export function whatsappUrl(number: string, text?: string) {
  const digits = number.replace(/\D/gu, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
/** A club types its own link, so only ordinary web addresses are followed. */
export const safeWebsite = (url: string) => /^https?:\/\//iu.test(url) ? url : null;

const weekOrder = [1, 2, 3, 4, 5, 6, 0];
const short = (weekday: number) => weekdayNames[weekday]!.slice(0, 3);
/** [1,2,3,4,5] is "Mon – Fri"; [1,3] is "Mon, Wed"; all seven is "Every day". */
export function weekdayRange(weekdays: number[]) {
  const days = weekOrder.filter(day => weekdays.includes(day));
  if (days.length === 7) return 'Every day';
  const runs: number[][] = [];
  for (const day of days) {
    const run = runs.at(-1);
    if (run && weekOrder.indexOf(run.at(-1)!) + 1 === weekOrder.indexOf(day)) run.push(day); else runs.push([day]);
  }
  return runs.map(run => run.length > 2 ? `${short(run[0]!)} – ${short(run.at(-1)!)}` : run.map(short).join(', ')).join(', ');
}
export const minuteRange = (window: { startMinute: number; endMinute: number }) => `${clockTime(window.startMinute)} – ${clockTime(window.endMinute)}`;
export const windowText = (window: TimeWindow) => `${weekdayRange(window.weekdays)}, ${window.startMinute === 0 && window.endMinute === 1440 ? 'all day' : minuteRange(window)}`;

/** Opening hours with equal days joined, Monday first. Closed days are listed too. */
export function openingLines(hours: OpeningHour[]) {
  const byDay = weekOrder.map(weekday => ({
    weekday, text: hours.filter(hour => hour.weekday === weekday).sort((a, b) => a.startMinute - b.startMinute).map(minuteRange).join(', ') || 'Closed',
  }));
  return [...new Set(byDay.map(day => day.text))].map(text => ({ days: weekdayRange(byDay.filter(day => day.text === text).map(day => day.weekday)), text }));
}

const isoTime = (minute: number) => minute >= 1440 ? '23:59' : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
/** schema.org facts for search engines: one entry per address. */
export function clubStructuredData(club: ClubSite, origin: URL) {
  const page = new URL(`/c/${club.slug}`, origin).toString();
  const image = [club.coverUrl, club.logoUrl].filter((url): url is string => Boolean(url)).map(url => new URL(url, origin).toString());
  return {
    '@context': 'https://schema.org',
    '@graph': club.outlets.map((outlet: OutletSite) => ({
      '@type': 'SportsActivityLocation', '@id': `${page}#${outlet.id}`, url: page, sport: 'Table tennis',
      name: club.outlets.length > 1 ? `${club.name}, ${outlet.name}` : club.name,
      ...(club.description && { description: club.description }), ...(image.length && { image }),
      address: outlet.address, hasMap: directionsUrl(outlet),
      ...(club.publicPhone && { telephone: club.publicPhone }), ...(club.publicEmail && { email: club.publicEmail }),
      openingHoursSpecification: outlet.openingHours.map(hour => ({
        '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${weekdayNames[hour.weekday]}`, opens: isoTime(hour.startMinute), closes: isoTime(hour.endMinute),
      })),
    })),
  };
}
/** Text that is safe inside a <script> element, whatever a club typed. */
export const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</gu, '\\u003c');
