import { describe, expect, it } from 'vitest';
import { renderTransactionalEmail } from '../src/email-templates.js';

describe('transactional email templates', () => {
  it('renders accessible text and HTML while escaping user content', () => {
    const result = renderTransactionalEmail({ eventType: 'BOOKING_CONFIRMED', recipientName: '<Avery>', title: 'Booking <confirmed>', message: 'Court & coach', actionUrl: 'https://courtly.test/manage?tab=home&x=1', actionLabel: 'View booking' });
    expect(result.text).toContain('View booking: https://courtly.test/manage?tab=home&x=1');
    expect(result.html).toContain('Hi &lt;Avery&gt;,');
    expect(result.html).toContain('Booking &lt;confirmed&gt;');
    expect(result.html).toContain('Court &amp; coach');
    expect(result.html).not.toContain('<Avery>');
  });

  it('renders an invitation with its link and expiry', () => {
    const result = renderTransactionalEmail({
      eventType: 'CLUB_INVITATION', recipientName: 'Rowan & Casey', clubName: 'Redhill TT', isCoach: true,
      invitationUrl: 'https://courtly.test/invite/one&two', expiresAt: '2026-10-02T09:30:00.000Z',
    });
    expect(result.subject).toBe('Redhill TT invited you to coach');
    expect(result.text).toContain('2 Oct 2026');
    expect(result.html).toContain('Hi Rowan &amp; Casey,');
    expect(result.html).toContain('invite/one&amp;two');
    expect(result.html).not.toContain('because you have a Courtly account');
  });

  it('says in plain words, on the clock people here use, how long a link works', () => {
    const result = renderTransactionalEmail({ eventType: 'PASSWORD_RESET', recipientName: 'Pat', resetUrl: 'https://courtly.test/account/reset-password#token=x', expiresAt: '2026-12-04T10:11:00.000Z' });
    expect(result.text).toMatch(/until 4 Dec 2026, 6:11\spm \(Singapore time\)/u);
    expect(result.text).not.toContain('UTC');
  });
});
