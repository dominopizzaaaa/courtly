import { DateTime } from 'luxon';

/** Clubs think in their own clock; the database stores UTC. Every conversion
 * between the two goes through here. */
export type ClubClock = { timezone: string };

/** 0 is Sunday, as in the contract. */
export const weekdayOf = (local: DateTime) => local.weekday % 7;
export const localTime = (club: ClubClock, at: Date) => DateTime.fromJSDate(at, { zone: club.timezone });
/** `date` is YYYY-MM-DD and `minute` counts from midnight on the club's clock. */
export const atClubMinute = (club: ClubClock, date: string, minute: number) => {
  const day = DateTime.fromISO(date, { zone: club.timezone });
  return day.plus({ days: Math.floor(minute / 1440) }).set({ hour: Math.floor((minute % 1440) / 60), minute: minute % 60 }).toJSDate();
};
export const clubDate = (club: ClubClock, at: Date) => localTime(club, at).toISODate()!;
export const minuteOfDay = (local: DateTime) => local.hour * 60 + local.minute;
/** The same wall-clock time `weeks` later. */
export const weeksLater = (club: ClubClock, at: Date, weeks: number) => localTime(club, at).plus({ weeks }).toJSDate();
/** "Fri 4 Dec, 7:30 pm" for alerts and emails. */
export const clubWhen = (club: ClubClock, at: Date) => localTime(club, at).setLocale('en-SG').toFormat('ccc d LLL, h:mm a').replace(/ (AM|PM)$/i, half => half.toLowerCase());

/** "Fri 4 Dec, 7:30 pm to 9:00 pm" */
export const clubSpan = (club: ClubClock, startAt: Date, endAt: Date) => `${clubWhen(club, startAt)} to ${localTime(club, endAt).setLocale('en-SG').toFormat('h:mm a').toLowerCase()}`;

export type Window = { weekdays: number[]; startMinute: number; endMinute: number };
export const inWindow = (window: Window, local: DateTime) =>
  window.weekdays.includes(weekdayOf(local)) && minuteOfDay(local) >= window.startMinute && minuteOfDay(local) < window.endMinute;
