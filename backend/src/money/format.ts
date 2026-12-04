/** How amounts read in alerts, emails and error sentences. The browser has its
 * own copies in frontend/src/lib/utils.ts. */
export const formatMoney = (cents: number, currency: string) => new Intl.NumberFormat('en-SG', {
  style: 'currency', currency, maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
}).format(cents / 100);

/** One credit is S$1, so credits are cents too. */
export const formatCredits = (cents: number) =>
  `${new Intl.NumberFormat('en-SG', { maximumFractionDigits: 2 }).format(cents / 100)} ${Math.abs(cents) === 100 ? 'credit' : 'credits'}`;

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (minute: number) => {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 || 12}${minute % 60 ? `:${String(minute % 60).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
};
/** "Mon, Tue, Wed, 8 am to 12 pm" */
export const formatWindow = (window: { weekdays: number[]; startMinute: number; endMinute: number }) =>
  `${window.weekdays.length === 7 ? 'Every day' : [...window.weekdays].sort((a, b) => a - b).map(day => days[day]).join(', ')}, ${clock(window.startMinute)} to ${clock(window.endMinute)}`;
