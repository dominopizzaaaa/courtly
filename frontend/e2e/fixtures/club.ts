import type { ClubSite, MyBooking } from '../../src/lib/contract';

/** The same club as backend/src/sample-club.ts, as the public API shows it, plus
 * a second coach, a second room and a tables-only package to exercise choices. */
export const CLUB_SLUG = 'sample-club';
const everyDay = [0, 1, 2, 3, 4, 5, 6];
const tierFor = (number: number) => number <= 4 ? 'tier-normal' : number <= 7 ? 'tier-premium' : 'tier-private';

export const club: ClubSite = {
  slug: CLUB_SLUG, name: 'Bukit Merah Table Tennis', status: 'LIVE', tagline: 'Tables, classes and coaching near Redhill',
  description: 'Eight tournament tables, small group classes and friendly coaches.', brandColor: '#1f4f8f',
  logoUrl: null, coverUrl: null, gallery: [], publicEmail: 'hello@sample.test', publicPhone: '+65 6000 0000', whatsapp: '6580000000', websiteUrl: '',
  timezone: 'Asia/Singapore', currency: 'SGD',
  rules: { minBookingMinutes: 60, maxBookingMinutes: 180, noticeMinutes: 0, advanceDays: 30, tableCancelHours: 72, classCancelHours: 24, coachingCancelHours: 24 },
  outlets: [{
    id: 'outlet-bm', name: 'Bukit Merah', address: '1 Sample Road, Singapore 150001', directions: '10 minutes from Redhill MRT.', mapsUrl: '',
    openingHours: everyDay.map(weekday => ({ weekday, startMinute: 8 * 60, endMinute: 22 * 60 })),
    floors: [
      { id: 'floor-hall', name: 'Main hall', width: 2000, height: 1400, decorations: [{ id: 'door', type: 'DOOR', x: 1000, y: 1400, width: 160, rotation: 0 }, { id: 'desk', type: 'LABEL', x: 1500, y: 1330, text: 'Front desk' }],
        tables: Array.from({ length: 7 }, (_, index) => ({ id: `table-${index + 1}`, number: index + 1, tierId: tierFor(index + 1), x: 300 + (index % 4) * 460, y: index < 4 ? 400 : 950, rotation: 90 })) },
      { id: 'floor-room', name: 'Private room', width: 900, height: 700, decorations: [], tables: [{ id: 'table-8', number: 8, tierId: 'tier-private', x: 450, y: 350, rotation: 0 }] },
    ],
  }],
  tiers: [
    { id: 'tier-normal', name: 'Normal', description: 'Good for practice.', color: '#2f7d5b', hourlyPrice: 1200, peakPrices: [] },
    { id: 'tier-premium', name: 'Premium', description: '', color: '#2b5fa8', hourlyPrice: 1400, peakPrices: [{ weekdays: [1, 2, 3, 4, 5], startMinute: 18 * 60, endMinute: 22 * 60, hourlyPrice: 1800 }] },
    { id: 'tier-private', name: 'Private', description: 'Your own room.', color: '#8a4fa3', hourlyPrice: 1600, peakPrices: [] },
  ],
  classTypes: [{ id: 'class-beginner', name: 'Beginner class', description: 'Grip, strokes and footwork.', level: 'Beginner', ageGroup: 'Under 16', minutes: 120, capacity: 4, price: 7000, requiresApproval: false }],
  coachingTypes: [{ id: 'coaching-1', name: '1-1 coaching', description: 'One hour with a coach.', minutes: 60, price: 8000, tierId: null, coachPrices: [{ memberId: 'coach-lin', price: 9000 }] }],
  coaches: [
    { memberId: 'coach-chen', name: 'Chen Coach', title: 'Head coach', bio: 'Former national player.', photoUrl: null },
    { memberId: 'coach-lin', name: 'Lin Coach', title: 'Coach', bio: '', photoUrl: null },
  ],
  packages: [
    { id: 'package-12', name: '10 + 2 hours, Normal table', description: '', category: 'Table rental', price: 12000, credits: 14400, validityDays: 180, usableFor: ['TABLE'] },
    { id: 'package-class', name: '10 beginner classes', description: '', category: 'Classes', price: 65000, credits: 70000, validityDays: 90, usableFor: ['CLASS'] },
    { id: 'package-any', name: '100 credits', description: '', category: 'For everything', price: 9500, credits: 10000, validityDays: null, usableFor: [] },
  ],
  passPlans: [{ id: 'pass-offpeak', name: 'Off-peak membership', description: 'Normal tables on weekday mornings.', price: 15000, durationDays: 30, maxBookingsPerDay: 2, windows: [{ weekdays: [1, 2, 3, 4, 5], startMinute: 480, endMinute: 720 }], tierIds: ['tier-normal'] }],
  onlinePayment: true,
};

/** A booking as the API shows it, for unit tests and the fake API. */
export const sampleBooking = (changes: Partial<MyBooking> = {}): MyBooking => ({
  placeId: 'place-1', kind: 'TABLE', status: 'CONFIRMED', revision: 'sample-booking-revision', club: { slug: club.slug, name: club.name, logoUrl: null, whatsapp: club.whatsapp, timezone: club.timezone, live: true },
  title: 'Table booking', startAt: '2026-12-11T11:30:00.000Z', endAt: '2026-12-11T12:30:00.000Z',
  outlet: { id: 'outlet-bm', name: 'Bukit Merah', address: '1 Sample Road, Singapore 150001', mapsUrl: '' }, tables: [{ id: 'table-3', number: 3, tierName: 'Normal' }],
  coachName: null, coaching: null, guestName: '', method: 'CREDITS', price: 1200, holdExpiresAt: null, orderId: null, moveToStartAt: null,
  canCancel: true, canMove: true, freeCancelUntil: '2026-12-08T11:30:00.000Z', creditsBackNow: 1200, creditsReturned: 0, moneyReturned: 0, passDailyLimit: null, cancelledBy: null, cancelReason: '', lateCancel: false, attendance: 'UNMARKED', ...changes,
});
