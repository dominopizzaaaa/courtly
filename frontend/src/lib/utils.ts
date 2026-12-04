import { clsx, type ClassValue } from 'clsx';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { twMerge } from 'tailwind-merge';
export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }
/** "S$12": a bare "$" would not say whose dollars. Same as the API's formatMoney. */
export function money(value: number, currency = 'SGD') {
  const text = new Intl.NumberFormat('en-SG', { style: 'currency', currency, maximumFractionDigits: value % 100 === 0 ? 0 : 2 }).format(value / 100);
  return currency === 'SGD' ? text.replace('$', () => 'S$') : text;
}
export const dateKey = (value: Date | string = new Date(), timezone = 'Asia/Singapore') => formatInTimeZone(value, timezone, 'yyyy-MM-dd');
/** "7:30 pm", as in opening hours, prices and emails. */
export const time = (value: Date | string, timezone = 'Asia/Singapore') => formatInTimeZone(value, timezone, 'h:mm aaa');
export const shortDate = (value: Date | string, timezone = 'Asia/Singapore') => formatInTimeZone(value, timezone, 'EEE, d MMM');
export function shortDateKey(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('en-SG', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)));
}
/** Name the month a calendar day falls in. Pass the selected day: the first day of its week can belong to the month before. */
export function monthLabelForKey(key: string, style: 'long' | 'short' = 'long') {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('en-SG', { month: style, ...(style === 'long' ? { year: 'numeric' } : {}), timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}
// Kept in step with `initials` in backend/src/http.ts. Parenthesized text is
// descriptive rather than part of a person's name, so complete and unfinished
// qualifiers are removed before reading the first two words.
export function initials(name: string) {
  const normalized = name.normalize('NFC');
  const withoutQualifiers = normalized.replace(/[(（][^)）]*(?:[)）]|$)/gu, ' ');
  const words = withoutQualifiers
    .split(/\s+/)
    .map(word => word.replace(/^[^\p{L}\p{N}]+/u, ''))
    .filter(word => word.length > 0);
  const letters = words.slice(0, 2).map(word => [...word][0]).join('');
  return (letters || [...withoutQualifiers].find(character => /[\p{L}\p{N}]/u.test(character)) || '?').toUpperCase();
}

/** One credit is S$1, so credits are cents too: 1200 shows as "12 credits". */
export const credits = (value: number) => {
  const amount = new Intl.NumberFormat('en-SG', { maximumFractionDigits: 2 }).format(value / 100);
  return `${amount} ${value === 100 || value === -100 ? 'credit' : 'credits'}`;
};
/** "1 hour", "1.5 hours", "30 min". */
export const duration = (minutes: number) => minutes < 60 ? `${minutes} min` : `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}`;
/** Minutes after midnight as "7:30 pm". 1440 is midnight. */
export const clockTime = (minute: number) => {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 || 12}${minute % 60 ? `:${String(minute % 60).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
};
export const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** YYYY-MM-DD plus whole days, with no time zone involved. */
export const addDaysKey = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** The instant when the club's clock shows this date and minute. */
export const atClubMinute = (key: string, minute: number, timezone: string) =>
  fromZonedTime(`${key}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`, timezone);
/** "7:30 pm – 8:30 pm" */
export const timeRange = (startAt: string, endAt: string, timezone: string) => `${time(startAt, timezone)} – ${time(endAt, timezone)}`;
