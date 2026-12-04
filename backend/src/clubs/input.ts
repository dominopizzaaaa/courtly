import { z } from 'zod';

/** Field rules shared by the club setup forms. Messages are shown to people. */
export const id = z.string().trim().min(1).max(64);
export const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`);
export const name = (what: string, max = 80) => z.string().trim().min(1, `Give ${what} a name`).max(max, `Keep the name under ${max} characters`);
export const color = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Choose a colour');
/** Cents. The ceiling only catches a slipped decimal point. */
export const cents = z.number().int().min(0, 'Enter an amount of S$0 or more').max(10_000_000, 'That amount is too large');
export const halfHours = (what: string, max = 720) => z.number().int().min(30, `${what} is at least 30 minutes`).max(max, `${what} is too long`)
  .refine(minutes => minutes % 30 === 0, `${what} goes in steps of 30 minutes`);

/** People paste "www.club.sg" as often as a full address. */
export const webAddress = z.string().trim().max(500).transform((value, context) => {
  if (!value) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/iu.test(value) ? value : `https://${value}`);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') && !url.username && !url.password) return url.toString();
  } catch { /* Reported below. */ }
  context.addIssue({ code: 'custom', message: 'Enter a web address such as https://example.com' });
  return z.NEVER;
});
export const optionalEmail = z.string().trim().toLowerCase().max(254).refine(value => !value || z.string().email().safeParse(value).success, 'Enter an email address such as hello@example.com');

const minute = z.number().int().min(0).max(1440).refine(value => value % 30 === 0, 'Times go in steps of 30 minutes');
export const timeWindow = z.object({
  weekdays: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one day').max(7).transform(days => [...new Set(days)].sort((a, b) => a - b)),
  startMinute: minute, endMinute: minute,
}).strict();
export const endsAfterStart = (window: { startMinute: number; endMinute: number }) => window.endMinute > window.startMinute;
export const endsAfterStartMessage = 'The end time has to be after the start time';

export const openingHours = z.array(z.object({ weekday: z.number().int().min(0).max(6), startMinute: minute, endMinute: minute }).strict()
  .refine(endsAfterStart, 'Closing time has to be after opening time')).max(28)
  .superRefine((hours, context) => {
    const sorted = [...hours].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
    if (sorted.some((hour, index) => sorted[index - 1]?.weekday === hour.weekday && sorted[index - 1]!.endMinute > hour.startMinute)) {
      context.addIssue({ code: 'custom', message: 'Two opening times on the same day overlap' });
    }
  });

/** "Table 4", "Tables 4 and 5", "Tables 4, 5 and 6". */
export const listed = (items: Array<string | number>) => items.length < 2 ? String(items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const dollars = (amount: number) => `S$${(amount / 100).toFixed(amount % 100 ? 2 : 0)}`;
