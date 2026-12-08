import type { CreditUse } from '../contract.js';

/** How amounts read in alerts, emails and error sentences. The browser has its
 * own copies in frontend/src/lib/utils.ts. */
export function formatMoney(cents: number, currency: string) {
  const text = new Intl.NumberFormat('en-SG', { style: 'currency', currency, maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
  // "S$12": a bare "$" would not say whose dollars.
  return currency === 'SGD' ? text.replace('$', () => 'S$') : text;
}

/** One credit is S$1, so credits are cents too. */
export const formatCredits = (cents: number) =>
  `${new Intl.NumberFormat('en-SG', { maximumFractionDigits: 2 }).format(cents / 100)} ${Math.abs(cents) === 100 ? 'credit' : 'credits'}`;

const uses = { TABLE: 'tables', CLASS: 'classes', COACHING: '1-1' } as const;
/** "For tables only", "For classes and 1-1", or nothing when credits work for
 * everything. Same words as frontend/src/lib/credit-use.ts. */
export function formatCreditUse(usableFor: readonly CreditUse[]) {
  const named = (Object.keys(uses) as CreditUse[]).filter(use => usableFor.includes(use)).map(use => uses[use]);
  if (!named.length || named.length === Object.keys(uses).length) return '';
  return named.length === 1 ? `For ${named[0]} only` : `For ${named.join(' and ')}`;
}

/** "Normal Table 4", the same as frontend/src/lib/booking/words.ts. */
export const tableName = (table: { number: number; tier: { name: string } }) => {
  const tier = table.tier.name.trim();
  return !tier ? `Table ${table.number}` : /\btable$/iu.test(tier) ? `${tier} ${table.number}` : `${tier} Table ${table.number}`;
};
/** "Normal Table 3, Normal Table 4 and Premium Table 5": each by its kind, as words.ts tableText() does. */
export const tablesName = (tables: Array<{ number: number; tier: { name: string } }>) =>
  tables.length ? new Intl.ListFormat('en-SG').format([...tables].sort((a, b) => a.number - b.number).map(tableName)) : 'No table';

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (minute: number) => {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 || 12}${minute % 60 ? `:${String(minute % 60).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
};
/** "Mon, Tue, Wed, 8 am to 12 pm" */
export const formatWindow = (window: { weekdays: number[]; startMinute: number; endMinute: number }) =>
  `${window.weekdays.length === 7 ? 'Every day' : [...window.weekdays].sort((a, b) => a - b).map(day => days[day]).join(', ')}, ${clock(window.startMinute)} to ${clock(window.endMinute)}`;
/** "1 hour", "1 hour 30 minutes", "30 minutes": prepaid 1-1 time in messages. */
export const formatDuration = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} hour${hours === 1 ? '' : 's'}` : '', rest ? `${rest} minute${rest === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ') || '0 minutes';
};
