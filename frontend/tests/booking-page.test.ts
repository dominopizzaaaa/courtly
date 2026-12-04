import { describe, expect, it } from 'vitest';
import {
  asksForGuardian, isMinorBirthDate, nextOpenSlot, paymentNote, restoredSelectionNotice,
} from '../src/components/booking/booking-copy';
import {
  clubPageDescription, clubPageTitle, clubStructuredData, isUnknownClubResponse, safeJsonLd,
} from '../src/components/booking/club-metadata';
import type { PublicBusiness, Slot } from '../src/lib/types';

const club: PublicBusiness = {
  business: {
    name: 'Riverside Rackets', slug: 'riverside', ownerName: 'Private Owner', timezone: 'Asia/Singapore', currency: 'SGD',
    color: '#174c3c', tagline: 'Friendly coaching', cancellationHours: 24, kind: 'CLUB',
    supportEmail: 'hello@riverside.example', publicPhone: '+65 6123 4567', websiteUrl: 'https://riverside.example/',
  },
  instructors: [{ id: 'c', name: 'Casey', initials: 'C', color: '#000', specialty: '', active: true }],
  locations: [
    { id: 'court', name: 'East Courts', address: '1 Court Lane', type: 'FACILITY', color: '#000', requiresApproval: false, active: true },
    { id: 'home', name: 'Your home', address: 'Player address', type: 'HOME', color: '#000', requiresApproval: false, active: true },
  ],
  services: [{
    id: 's', name: 'Lesson', description: '', category: 'Tennis', type: 'PRIVATE', duration: 60, price: 8_000, capacity: 1,
    bufferMinutes: 0, noticeHours: 0, color: 'sage', active: true,
    locations: [{ locationId: 'court', price: 8_000, duration: 60, instructorIds: ['c'] }],
  }],
};

describe('club page metadata', () => {
  it('names the club and says what can be booked', () => {
    expect(clubPageTitle(club)).toBe('Riverside Rackets — Book a class | Courtly');
    expect(clubPageDescription(club)).toMatch(/^Friendly coaching\. See Tennis classes, coaches and open times at Riverside Rackets, from S?\$80 a class\.$/);
    const long = clubPageDescription({ ...club, business: { ...club.business, description: 'A long\nclub story. '.repeat(40) } });
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).not.toContain('\n');
  });

  it('describes the club from public fields only', () => {
    const data = clubStructuredData(club);
    expect(data).toMatchObject({
      '@type': 'SportsActivityLocation', name: 'Riverside Rackets', email: 'hello@riverside.example',
      telephone: '+65 6123 4567', sameAs: ['https://riverside.example/'],
      location: [{ '@type': 'Place', name: 'East Courts', address: '1 Court Lane' }],
    });
    expect(JSON.stringify(data)).not.toMatch(/Private Owner|Player address/);
  });

  it('cannot be broken out of by club-entered text', () => {
    const name = '</script><script>alert(1)</script><!-- & \u2028';
    const json = safeJsonLd(clubStructuredData({ ...club, business: { ...club.business, name } }));
    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(json).name).toContain('</script><script>alert(1)</script>');
  });

  it('treats only Courtly’s own answer as a missing club', () => {
    expect(isUnknownClubResponse(404, { error: 'Booking page not found' })).toBe(true);
    expect(isUnknownClubResponse(404, { error: 'Route not found' })).toBe(false);
    expect(isUnknownClubResponse(404, { message: 'Application not found' })).toBe(false);
    expect(isUnknownClubResponse(503, { error: 'Booking page not found' })).toBe(false);
    expect(isUnknownClubResponse(404, null)).toBe(false);
  });
});

describe('booking page wording and questions', () => {
  it('asks about a guardian only where one applies', () => {
    expect(asksForGuardian({ ageBand: 'ADULT', parentName: 'Robin' })).toBe(false);
    expect(asksForGuardian({ ageBand: 'TEEN', parentName: '' })).toBe(true);
    expect(asksForGuardian({ ageBand: 'UNKNOWN', parentName: 'Robin' })).toBe(true);
    expect(asksForGuardian({ ageBand: 'UNKNOWN', parentName: ' ' })).toBe(false);
    expect(asksForGuardian(null)).toBe(false);
  });

  it('recognises a birth date under 18 from the day before the birthday', () => {
    expect(isMinorBirthDate('2008-12-05', '2026-12-04')).toBe(true);
    expect(isMinorBirthDate('2008-12-04', '2026-12-04')).toBe(false);
    expect(isMinorBirthDate('', '2026-12-04')).toBe(false);
    expect(isMinorBirthDate('2027-01-01', '2026-12-04')).toBe(false);
  });

  it('never claims a charge or a legal recipient', () => {
    const notes = [
      paymentNote({ clubName: 'Riverside' }),
      paymentNote({ clubName: 'Riverside', childName: 'Riley' }),
      paymentNote({ clubName: 'Riverside', packageName: 'Ten-class' }),
    ];
    expect(notes.every(note => note.startsWith('Nothing is charged here.') && !/legal|recipient/i.test(note))).toBe(true);
    expect(notes[1]).toContain('for Riley');
    expect(notes[2]).toContain('package covers this booking');
  });

  it('offers the first open time from the empty day, or else the earliest', () => {
    const slot = (startAt: string, available = true): Slot => ({ startAt, endAt: startAt, available, placesRemaining: 1 });
    // 17:00Z is already the next day in Singapore.
    const slots = [slot('2026-12-08T02:00:00.000Z'), slot('2026-12-05T17:00:00.000Z'), slot('2026-12-05T01:00:00.000Z', false)];
    expect(nextOpenSlot(slots, '2026-12-06', 'Asia/Singapore')?.startAt).toBe('2026-12-05T17:00:00.000Z');
    expect(nextOpenSlot(slots, '2026-12-07', 'Asia/Singapore')?.startAt).toBe('2026-12-08T02:00:00.000Z');
    expect(nextOpenSlot(slots, '2026-12-20', 'Asia/Singapore')?.startAt).toBe('2026-12-05T17:00:00.000Z');
    expect(nextOpenSlot([], '2026-12-06', 'Asia/Singapore')).toBeNull();
  });

  it('says which earlier choices could not be kept', () => {
    const all = { service: true, venue: true, coach: true };
    expect(restoredSelectionNotice({ requested: all, applied: all })).toBe('');
    expect(restoredSelectionNotice({ requested: all, applied: { ...all, venue: false, coach: false } }))
      .toBe('The place and coach you chose are no longer available for this class.');
    expect(restoredSelectionNotice({ requested: all, applied: { service: false, venue: false, coach: false } }))
      .toBe('The class you chose is no longer open for booking.');
  });
});
