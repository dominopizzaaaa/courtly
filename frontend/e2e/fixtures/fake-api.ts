import type {
  ApiError, BookingTarget, BuyCoachingBundleInput, ClassSession, ClubCard, ClubSite, CoachingSlots, CreateBookingInput, MoveBookingInput, MyBooking, OpenDates, OrderDetail, Page, Quote, TableSlots, Wallet,
} from '../../src/lib/contract';
import { previewHourlyPrice, previewTablePrice } from '../../src/lib/booking/price-preview';
import { addDaysKey, atClubMinute, dateKey } from '../../src/lib/utils';
import { CLUB_SLUG, club, sampleBooking } from './club';

/**
 * A small in-memory stand-in for the parts of the API that other slices own.
 * It answers only with contract types, so the compiler keeps it honest, and it
 * keeps enough state for a booking to be made, moved and cancelled.
 */
const zone = club.timezone;
const HOUR = 3_600_000;
export type FakeAnswer = { status: number; body: unknown };
const ok = <T>(body: T, status = 200): FakeAnswer => ({ status, body });
const fail = (status: number, body: ApiError): FakeAnswer => ({ status, body });
const tables = club.outlets[0]!.floors.flatMap(floor => floor.tables);
const taken = () => fail(409, { error: 'That time was just taken. Please pick another.', code: 'SLOT_TAKEN' });
const coachingBundle = { tierId: 'coach-tier-1', tierName: 'Tier 1', sessions: 3, credits: 21_000 };
const coachingHoursBundle = { ...coachingBundle, sessions: 0, minutes: 180 };
export const hourlyClubSlug = 'hourly-coaching-club';
const hourlyRate = 10_000;
const hourlyClub: ClubSite = {
  ...club, slug: hourlyClubSlug, coachingTypes: [],
  coaches: [{ ...club.coaches[0]!, tierName: 'Tier 1', hourlyPrice: hourlyRate }],
  coachingHourOffers: [{
    tierId: coachingHoursBundle.tierId, tierName: coachingHoursBundle.tierName, hourlyPrice: hourlyRate,
    minutes: coachingHoursBundle.minutes, credits: coachingHoursBundle.credits, memberIds: [club.coaches[0]!.memberId],
  }],
};
const bundlePurchaseId = 'coaching-bundle-1';
const hourlyMove = (booking: MyBooking) => booking.club.slug === hourlyClubSlug;
const lengthOf = (booking: Pick<MyBooking, 'startAt' | 'endAt'>) => (Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000;

export class FakeApi {
  bookings: MyBooking[] = [];
  balance = 23_200;
  offersCoachingBundle = false;
  /** Sessions, or minutes for prepaid hours, left in the player's coaching bundle. */
  bundleRemaining = 0;
  private bundleHourly = false;
  private bundleKey: string | null = null;
  /** Make the next booking or quote go wrong the way a busy club does. */
  nextBooking: 'ok' | 'taken' | 'price' | 'credits' | 'lost' = 'ok';
  busy = new Set<string>();
  private keys = new Map<string, MyBooking>();
  private count = 0;

  /** True when the real API has no such endpoint in this checkout. The club
   * tools (`/manage`) always come from the real API, with the signed-in role. */
  static owns(path: string) {
    return /^\/api\/(?:public\/clubs|clubs\/(?![^/]+\/manage\/)|me\/(?:bookings|wallets|orders))/u.test(path);
  }

  handle(method: string, url: URL, input: unknown): FakeAnswer {
    const path = url.pathname.replace(/^\/api/u, '');
    const inClub = path.match(/^\/(?:public\/)?clubs\/([^/]+)(\/.*)?$/u);
    if (path === '/public/clubs') return ok(this.directory(url.searchParams.get('search') ?? ''));
    if (inClub) {
      const hourly = inClub[1] === hourlyClubSlug;
      if (inClub[1] !== CLUB_SLUG && !hourly) return fail(404, { error: 'Club not found' });
      const rest = inClub[2] ?? '';
      if (!rest) return ok(hourly ? hourlyClub : club);
      if (rest === '/open-dates') return ok(this.openDates(url.searchParams));
      if (rest === `/outlets/outlet-bm/table-slots`) return ok(this.tableSlots(url.searchParams));
      if (rest === '/classes') return ok(this.classes(url.searchParams.get('from')!, Number(url.searchParams.get('days'))));
      if (rest === '/coaching-slots') return ok(this.coachingSlots(url.searchParams));
      if (rest === '/wallet') return ok(this.wallet(hourly));
      if (rest === '/quote' && method === 'POST') return this.quote((input as { target: BookingTarget }).target, (input as { moving?: string }).moving, hourly);
      if (rest === '/bookings' && method === 'POST') return this.book(input as CreateBookingInput, hourly);
      if (rest === '/coaching-bundles' && method === 'POST' && (this.offersCoachingBundle || hourly)) {
        const purchase = input as BuyCoachingBundleInput;
        const sameTime = hourly ? purchase.expectedMinutes === coachingHoursBundle.minutes
          : purchase.coachingTypeId === 'coaching-1' && purchase.expectedSessions === coachingBundle.sessions;
        if (purchase.tierId !== coachingBundle.tierId || !sameTime || purchase.expectedCredits !== coachingBundle.credits || !purchase.idempotencyKey) return fail(400, { error: 'Check the bundle details.' });
        if (purchase.idempotencyKey !== this.bundleKey) {
          if (this.balance < coachingBundle.credits) return fail(409, { error: 'There are not enough credits for this.', code: 'NOT_ENOUGH_CREDITS' });
          this.balance -= coachingBundle.credits;
          this.bundleRemaining += hourly ? coachingHoursBundle.minutes : coachingBundle.sessions;
          this.bundleHourly = hourly;
          this.bundleKey = purchase.idempotencyKey;
        }
        return ok({ id: bundlePurchaseId }, 201);
      }
      if (rest === '/orders' && method === 'POST') return ok(this.order(), 201);
    }
    if (path === '/me/wallets') return ok([this.wallet(this.bundleHourly)]);
    if (path === '/me/bookings') {
      const past = url.searchParams.get('when') === 'past';
      const over = (booking: MyBooking) => booking.status === 'CANCELLED' || Date.parse(booking.endAt) < Date.now();
      return ok<Page<MyBooking>>({ items: this.bookings.filter(booking => over(booking) === past).sort((a, b) => a.startAt.localeCompare(b.startAt)), nextCursor: null });
    }
    const one = path.match(/^\/me\/bookings\/([^/]+)(?:\/(cancel|move))?$/u);
    const booking = this.bookings.find(item => item.placeId === one?.[1]);
    if (!booking) return fail(404, { error: 'We couldn’t find that booking.' });
    if (one![2] === 'cancel') return ok(this.cancel(booking));
    if (one![2] === 'move') return this.move(booking, input as MoveBookingInput, hourlyMove(booking));
    return ok(booking);
  }

  private directory(search: string): Page<ClubCard> {
    const card: ClubCard = { slug: club.slug, name: club.name, tagline: club.tagline, brandColor: club.brandColor, logoUrl: null, coverUrl: null, outlets: club.outlets.map(({ name, address }) => ({ name, address })), fromHourlyPrice: 1200 };
    return { items: `${card.name} ${card.outlets[0]!.address}`.toLowerCase().includes(search.toLowerCase()) ? [card] : [], nextCursor: null };
  }
  private today() { return dateKey(new Date(), zone); }
  /** The third day from now is closed, so a closed day is always on screen. */
  private closed(date: string) { return date === addDaysKey(this.today(), 2); }
  private openDates(params: URLSearchParams): OpenDates {
    return { dates: Array.from({ length: Number(params.get('days')) }, (_, index) => addDaysKey(params.get('from')!, index)).map(date => ({ date, open: !this.closed(date) })) };
  }
  /** A booking being moved never stands in its own way. */
  private freeAt(startAt: string, moving?: string | null) {
    const hour = new Date(startAt).getUTCHours() + 8;
    const own = this.bookings.find(booking => booking.placeId === moving);
    const mine = (id: string) => own?.startAt === startAt && own.tables.some(table => table.id === id);
    return tables.filter(table => !(hour === 19 && table.number <= 2) && hour !== 20 && (!this.busy.has(`${table.id}@${startAt}`) || mine(table.id))).map(table => table.id);
  }
  private tableSlots(params: URLSearchParams): TableSlots {
    const date = params.get('date')!;
    const minutes = Number(params.get('minutes'));
    const slots: TableSlots['slots'] = [];
    for (let minute = 8 * 60; !this.closed(date) && minute + minutes <= 22 * 60; minute += 30) {
      const startAt = atClubMinute(date, minute, zone).toISOString();
      if (Date.parse(startAt) > Date.now()) slots.push({ startAt, freeTableIds: this.freeAt(startAt, params.get('moving')) });
    }
    return { date, minutes, slots };
  }
  private classes(from: string, days: number): ClassSession[] {
    return Array.from({ length: days }, (_, index) => addDaysKey(from, index)).filter(date => [0, 3, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()) && date > this.today()).map(date => {
      const startAt = atClubMinute(date, 14 * 60, zone).toISOString();
      const mine = this.bookings.find(booking => booking.kind === 'CLASS' && booking.startAt === startAt && booking.status !== 'CANCELLED');
      return {
        bookingId: `session-${date}`, classTypeId: 'class-beginner', startAt, endAt: new Date(Date.parse(startAt) + 2 * HOUR).toISOString(), outletId: 'outlet-bm', outletName: 'Bukit Merah', tableNumbers: [1, 2],
        coach: { memberId: 'coach-chen', name: 'Chen Coach' }, price: 7000, capacity: 4, placesLeft: new Date(`${date}T00:00:00Z`).getUTCDay() === 3 ? 0 : 3 - Number(Boolean(mine)), requiresApproval: false, myPlaceStatus: mine?.status ?? null, myGuests: [],
      };
    });
  }
  private coachingPrice(memberId: string, minutes?: number) {
    return minutes !== undefined ? previewHourlyPrice(hourlyRate, minutes) : memberId === 'coach-lin' ? 9000 : 8000;
  }
  private coachingSlots(params: URLSearchParams): CoachingSlots {
    const date = params.get('date')!;
    const minutes = params.has('minutes') ? Number(params.get('minutes')) : undefined;
    return { date, minutes: minutes ?? 60, price: this.coachingPrice(params.get('memberId')!, minutes), nextDate: this.closed(date) ? addDaysKey(date, 1) : null, slots: this.closed(date) ? [] : [600, 660, 900, 1080].map(minute => ({ startAt: atClubMinute(date, minute, zone).toISOString() })).filter(slot => Date.parse(slot.startAt) > Date.now()) };
  }
  private wallet(hourly: boolean): Wallet {
    return {
      club: { slug: hourly ? hourlyClubSlug : club.slug, name: club.name, logoUrl: null, live: true }, balance: this.balance, usable: { TABLE: this.balance, CLASS: this.balance, COACHING: this.balance },
      lots: [{ id: 'lot-1', label: 'Welcome credits', usableFor: [], remaining: this.balance, granted: 23_200, expiresAt: null }], passes: [],
      coachingBundles: this.bundleRemaining && this.bundleHourly === hourly ? [{ id: bundlePurchaseId, tierName: coachingBundle.tierName, coachingTypeName: '1-1 coaching',
        remaining: hourly ? 0 : this.bundleRemaining, ...(hourly && { remainingMinutes: this.bundleRemaining }) }] : [],
    };
  }
  private quote(target: BookingTarget, moving?: string, hourly = false): FakeAnswer {
    let price: number, startAt: string, minutes: number, table: Quote['table'] = null, cancelHours: number;
    if (target.kind === 'TABLE') {
      const free = tables.filter(item => this.freeAt(target.startAt, moving).includes(item.id) && (!target.tierId || item.tierId === target.tierId));
      const found = target.tableId ? free.find(item => item.id === target.tableId) : free.find(item => this.bookings.some(booking => booking.placeId === moving && booking.tables[0]?.id === item.id)) ?? free[0];
      if (!found) {
        const own = this.bookings.find(item => item.status !== 'CANCELLED' && item.startAt === target.startAt && item.tables[0]?.id === target.tableId);
        return own ? fail(409, { error: 'It is held for you until you pay.', code: 'ALREADY_YOURS', placeId: own.placeId }) : taken();
      }
      ({ startAt, minutes } = target); cancelHours = club.rules.tableCancelHours;
      table = { id: found.id, number: found.number, tierId: found.tierId };
      price = previewTablePrice(club.tiers.find(tier => tier.id === found.tierId)!, startAt, minutes, zone);
    } else if (target.kind === 'CLASS') {
      const session = this.classes(target.bookingId.replace('session-', ''), 1)[0]!;
      ({ startAt, price } = session); minutes = 120; cancelHours = club.rules.classCancelHours;
    } else {
      startAt = target.startAt; price = this.coachingPrice(target.memberId, target.minutes); minutes = target.minutes ?? 60; cancelHours = club.rules.coachingCancelHours;
      // Like the API: a 1-1 moved at its own length keeps its price.
      const moved = this.bookings.find(item => item.placeId === moving);
      if (moved && lengthOf(moved) === minutes) price = moved.price;
    }
    // Like the API: moving a 1-1 paid with prepaid hours by the minute says what a
    // new length takes from, or gives back to, the same package.
    const own = this.bookings.find(item => item.placeId === moving);
    const extraMinutes = own?.method === 'BUNDLE' && own.bundleMinutes !== undefined ? minutes - own.bundleMinutes : null;
    const movingBundle = extraMinutes === null ? undefined : { extraMinutes, remainingMinutes: this.bundleRemaining, enough: extraMinutes <= this.bundleRemaining };
    const balance = this.balance;
    const endAt = new Date(Date.parse(startAt) + minutes * 60_000).toISOString();
    const overlapping = this.bookings.find(item => item.placeId !== moving && item.status !== 'CANCELLED' && item.kind !== 'CLASS' && item.startAt < endAt && item.endAt > startAt) ?? null;
    const methods: Quote['methods'] = [{ method: 'CREDITS', balance, enough: balance >= price }, { method: 'CARD' }];
    const hasBundle = !moving && (this.offersCoachingBundle || hourly) && target.kind === 'COACHING' && target.memberId === 'coach-chen';
    // Like the API: a bundle is a way to pay only when it covers this booking, and the
    // offer to buy one shows only then not, and only when it would cover it.
    const covers = hasBundle && this.bundleHourly === hourly && this.bundleRemaining >= (hourly ? minutes : 1);
    if (covers) {
      methods.unshift({ method: 'BUNDLE', purchaseId: bundlePurchaseId, tierName: coachingBundle.tierName,
        remaining: hourly ? 0 : this.bundleRemaining, ...(hourly && { remainingMinutes: this.bundleRemaining }) });
    }
    return ok<Quote>({
      price, startAt, endAt, table, refusedPasses: [], overlapping, ...(movingBundle && { movingBundle }),
      methods, needsApproval: null, freeCancelUntil: new Date(Date.parse(startAt) - cancelHours * HOUR).toISOString(),
      ...(hasBundle && !covers && (!hourly || coachingHoursBundle.minutes >= minutes) && { bundleOffer: { ...(hourly ? coachingHoursBundle : coachingBundle), balance } }),
    });
  }
  private book(input: CreateBookingInput, hourly: boolean): FakeAnswer {
    const before = this.keys.get(input.idempotencyKey);
    if (before) return ok(before);
    if (input.target.kind === 'COACHING' && input.agreed !== true) return fail(400, { error: 'Tick that your coach agrees to this booking.' });
    const trouble = this.nextBooking;
    this.nextBooking = 'ok';
    if (trouble === 'taken') { if (input.target.kind === 'TABLE') this.busy.add(`${input.target.tableId}@${input.target.startAt}`); return taken(); }
    if (trouble === 'price') return fail(409, { error: 'The price changed.', code: 'QUOTE_CHANGED' });
    if (trouble === 'credits') { this.balance = 0; return fail(409, { error: 'You don’t have enough credits.', code: 'NOT_ENOUGH_CREDITS' }); }
    const answer = this.quote(input.target, undefined, hourly);
    if (answer.status !== 200) return answer;
    const quote = answer.body as Quote;
    const { target } = input;
    const coached = target.kind === 'COACHING' ? { coachingTypeId: target.coachingTypeId ?? null, memberId: target.memberId } : null;
    const card = input.method === 'CARD';
    const bundle = input.method === 'BUNDLE';
    const bundleMinutes = bundle && hourly && target.kind === 'COACHING' ? target.minutes : undefined;
    if (bundle) {
      if (!quote.methods.some(item => item.method === 'BUNDLE' && item.purchaseId === input.bundlePurchaseId)) return fail(409, { error: 'This bundle does not cover this session.', code: 'QUOTE_CHANGED' });
      this.bundleRemaining -= bundleMinutes ?? 1;
    } else if (!card) this.balance -= quote.price;
    if (quote.table) this.busy.add(`${quote.table.id}@${quote.startAt}`);
    const booking = sampleBooking({
      placeId: `place-${++this.count}`, kind: target.kind, status: card ? 'AWAITING_PAYMENT' : 'CONFIRMED',
      title: coached ? '1-1 coaching' : target.kind === 'CLASS' ? 'Beginner class' : 'Table booking', startAt: quote.startAt, endAt: quote.endAt,
      tables: quote.table ? [{ id: quote.table.id, number: quote.table.number, tierName: club.tiers.find(tier => tier.id === quote.table!.tierId)!.name }] : [{ id: 'table-1', number: 1, tierName: 'Normal' }],
      coachName: coached ? club.coaches.find(coach => coach.memberId === coached.memberId)!.name : target.kind === 'CLASS' ? 'Chen Coach' : null, coaching: coached, guestName: input.guest?.name ?? '',
      method: input.method, price: bundle ? 0 : quote.price, holdExpiresAt: card ? new Date(Date.now() + 15 * 60_000).toISOString() : null, orderId: card ? 'order-1' : null,
      canMove: target.kind !== 'CLASS', freeCancelUntil: quote.freeCancelUntil, creditsBackNow: card || bundle ? 0 : Date.parse(quote.freeCancelUntil) > Date.now() ? quote.price : 0,
      ...(bundle && { bundleSessionBack: true }),
      ...(bundleMinutes !== undefined && { bundleMinutes }), ...(hourly && { club: { ...sampleBooking().club, slug: hourlyClubSlug } }),
    });
    this.bookings.push(booking); this.keys.set(input.idempotencyKey, booking);
    // Saved, but the answer never arrives.
    if (trouble === 'lost') return { status: 504, body: {} };
    return ok(booking, 201);
  }
  private replace(booking: MyBooking) { this.bookings = this.bookings.map(item => item.placeId === booking.placeId ? booking : item); return booking; }
  private cancel(booking: MyBooking) {
    this.balance += booking.creditsBackNow;
    if (booking.bundleSessionBack) this.bundleRemaining += booking.bundleMinutes ?? 1;
    return this.replace({ ...booking, status: 'CANCELLED', canCancel: false, canMove: false, lateCancel: booking.creditsBackNow === 0 && booking.method === 'CREDITS', creditsReturned: booking.creditsBackNow, cancelledBy: 'PLAYER', creditsBackNow: 0, ...(booking.bundleSessionBack && { bundleSessionBack: false, bundleSessionReturned: true }) });
  }
  /** Like the API: at once, 1-1s too once the player says the coach agrees, and
   * any change of price comes out of or goes back to the credits. */
  private move(booking: MyBooking, input: MoveBookingInput, hourly: boolean): FakeAnswer {
    const coached = booking.kind === 'COACHING';
    if (coached && input.agreed !== true) return fail(400, { error: 'Tick that your coach agrees to this change.' });
    const minutes = input.minutes ?? lengthOf(booking);
    const target: BookingTarget = coached
      ? { kind: 'COACHING', memberId: booking.coaching!.memberId, outletId: booking.outlet.id, startAt: input.startAt, ...(booking.coaching!.coachingTypeId ? { coachingTypeId: booking.coaching!.coachingTypeId } : { minutes }) }
      : { kind: 'TABLE', outletId: booking.outlet.id, startAt: input.startAt, minutes, tableId: input.tableId ?? null, tierId: null };
    const answer = this.quote(target, booking.placeId, hourly);
    if (answer.status !== 200) return answer;
    const quote = answer.body as Quote;
    if (quote.price !== input.expectedPrice) return fail(409, { error: 'The price changed.', code: 'QUOTE_CHANGED' });
    const hours = quote.movingBundle;
    if (hours && !hours.enough) return fail(409, { error: 'Your prepaid hours don’t cover the new length.', code: 'NOT_ENOUGH_HOURS' });
    if (hours) this.bundleRemaining -= hours.extraMinutes;
    const price = booking.method === 'BUNDLE' ? booking.price : quote.price;
    if (booking.method !== 'BUNDLE' && price - booking.price > this.balance) return fail(409, { error: 'You don’t have enough credits for this.', code: 'NOT_ENOUGH_CREDITS' });
    if (booking.method !== 'BUNDLE') this.balance += booking.price - price;
    const table = quote.table && tables.find(item => item.id === quote.table!.id)!;
    if (table) { this.busy.delete(`${booking.tables[0]?.id}@${booking.startAt}`); this.busy.add(`${table.id}@${quote.startAt}`); }
    return ok(this.replace({
      ...booking, startAt: quote.startAt, endAt: quote.endAt, price, creditsBackNow: booking.method === 'BUNDLE' ? 0 : price, ...(hours && { bundleMinutes: minutes }),
      ...(table && { tables: [{ id: table.id, number: table.number, tierName: club.tiers.find(tier => tier.id === table.tierId)!.name }] }),
    }));
  }
  private order(): OrderDetail {
    return { id: 'order-9', kind: 'PACKAGE', status: 'PENDING', method: 'CARD', description: '100 credits', amount: 9500, refundedAmount: 0, refundPending: 0, currency: 'SGD', club: { slug: club.slug, name: club.name, live: true }, paidAt: null, createdAt: new Date().toISOString(), receiptId: null, placeId: null, payBefore: null, place: null, item: { kind: 'PACKAGE', packageId: 'pack-1' }, saleChange: null };
  }
}
