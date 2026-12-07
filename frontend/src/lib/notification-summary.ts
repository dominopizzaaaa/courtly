import type { NotificationItem } from './contract';

/** Older alerts store the full email wording too. Shorten the standard
 * messages in the list and leave unfamiliar wording and action prompts intact. */
export function notificationSummary({ type, title, body, href, clubName }: NotificationItem): string {
  if (!clubName) return body;

  if (href.startsWith('/bookings/') &&
      (type === 'BOOKING_CONFIRMED' || type === 'BOOKING_REMINDER' || type === 'REQUEST_ACCEPTED')) {
    // The saved message uses clubSpan and may predate a change to the club's name.
    const timing = /^(\p{L}+ \d{1,2} \p{L}+, \d{1,2}:\d{2} (?:am|pm) to \d{1,2}:\d{2} (?:am|pm)) at /u.exec(body);
    if (timing?.[1]) return timing[1];
  }

  if (type === 'CREDITS_ADDED' && href === '/wallet' && / credits? added$/u.test(title)) {
    const clubLabel = ` at ${clubName}. `;
    const afterClub = body.lastIndexOf(clubLabel);
    if (afterClub >= 0) {
      const details = body.slice(afterClub + clubLabel.length);
      const expiry = /^(?:For (?:tables|classes|coaching) only\. )?Use the credits by (.+)\.$/u.exec(details);
      if (expiry) return `Use by ${expiry[1]}.`;
      if (details === 'The credits don’t expire.') return 'No expiry.';
    }
  }

  if (type === 'PAYMENT_REFUNDED' && title.endsWith(' refunded')) {
    const amount = title.slice(0, -' refunded'.length);
    const start = `${clubName} refunded ${amount} for `;
    if (body.startsWith(start)) return `For ${body.slice(start.length)}`
      .replace('It goes back to how you paid. Banks can take up to 10 days to show it.', 'Allow up to 10 days for it to reach your original payment method.')
      .replace('The club gave it back to you directly.', 'Refunded directly.');
  }

  return body;
}
