/**
 * Every API shape, and the only definition of it. Types only: no imports and no
 * runtime code, so the frontend can re-export this file (frontend/src/lib/contract.ts).
 *
 * Conventions
 * - Money and credits are integer cents. One credit is S$1, so a price of 1200
 *   costs S$12.00 or 12 credits.
 * - Instants are ISO 8601 UTC strings. `date` is YYYY-MM-DD on the club's clock.
 * - Weekday 0 is Sunday. Minutes count from midnight on the club's clock.
 * - Errors are `{ error: string, code?: string }`. `error` is a sentence for people.
 * - Lists that can grow take `?cursor=` and answer `{ items, nextCursor }`.
 * - `:slug` is the club's slug. `/api/public/...` needs no sign-in.
 */

export type Page<T> = { items: T[]; nextCursor: string | null };
export type ApiError = { error: string; code?: ApiErrorCode; /** Only with ALREADY_YOURS. */ placeId?: string; /** Only with CHANGED_SINCE: what is saved now. */ latest?: object };
export type ApiErrorCode =
  /** The session is over. The browser asks the person to sign in again. */
  | 'SIGNED_OUT'
  | 'RECENT_AUTH_REQUIRED' | 'EMAIL_VERIFICATION_REQUIRED' | 'LEGAL_DOCUMENTS_CHANGED'
  /** An emailed link for one account was opened while signed in as another. */
  | 'EMAIL_VERIFICATION_OTHER_ACCOUNT' | 'EMAIL_CHANGE_OTHER_ACCOUNT'
  /** Someone else took the table, or the coach is busy. Reload and pick again. */
  | 'SLOT_TAKEN'
  /** Nobody took it: the club is closed then, or it is too soon, too late or too far ahead. */
  | 'TIME_NOT_BOOKABLE'
  /** The person has this very booking already. */
  | 'ALREADY_YOURS'
  | 'NOT_ENOUGH_CREDITS'
  /** The price or terms moved between showing and confirming. */
  | 'QUOTE_CHANGED'
  /** Someone else saved the same thing after this form was opened. Nothing was stored. */
  | 'CHANGED_SINCE'
  | 'CLUB_NOT_LIVE' | 'ONLINE_PAYMENT_UNAVAILABLE' | 'CHECKOUT_REVIEW_CHANGED' | 'PAYMENT_PROCESSING'
  /** The club changed what an unpaid purchase would give or cost, or took it off
   *  sale. It can no longer be paid: start again (OrderDetail.item) at today's terms. */
  | 'PRICE_CHANGED' | 'NO_LONGER_ON_SALE'
  /** A booking the club made free stays on its kind of table when its player moves it. */
  | 'FREE_KEEPS_KIND'
  /** The player's prepaid 1-1 hours for this coach's tier don't cover the whole session.
   *  Nothing is split: use their credits for all of it, or nothing is booked. */
  | 'NOT_ENOUGH_HOURS';

export type ClubStatus = 'DRAFT' | 'PENDING' | 'LIVE' | 'SUSPENDED';
export type ClubPermission = 'BOOKINGS' | 'PLAYERS' | 'CATALOGUE' | 'MONEY' | 'TEAM' | 'SETTINGS';
export type BookingKind = 'TABLE' | 'CLASS' | 'COACHING' | 'BLOCK';
export type PlaceStatus = 'REQUESTED' | 'AWAITING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
export type PaymentMethod = 'CREDITS' | 'CARD' | 'PASS' | 'BUNDLE' | 'COUNTER' | 'FREE';
/** What credits can pay for. An empty list means tables, classes and 1-1. */
export type CreditUse = 'TABLE' | 'CLASS' | 'COACHING';
export type Attendance = 'UNMARKED' | 'PRESENT' | 'ABSENT';
export type TimeWindow = { weekdays: number[]; startMinute: number; endMinute: number };

/* ------------------------------------------------------------------------- *
 * Account
 * ------------------------------------------------------------------------- */

/** POST /api/auth/register, then answers Me. */
export type RegisterInput = {
  name: string; email: string; phone: string; password: string;
  /** The single tick box. */
  accepted: true;
  termsVersion: string; privacyPolicyVersion: string; policySetHash: string;
};
/** POST /api/auth/login, then answers Me or MfaRequired (202). */
export type LoginInput = { email: string; password: string };
export type MfaRequired = { mfaRequired: true; challengeId: string; methods: Array<'TOTP' | 'RECOVERY_CODE'>; expiresAt: string };

/** GET /api/auth/me. */
export type Me = {
  user: { id: string; name: string; email: string; phone: string; emailVerified: boolean };
  /** Clubs where this person is an owner, coach or staff. */
  clubs: MyClubRole[];
  unreadNotifications: number;
};
export type MyClubRole = {
  slug: string; name: string; logoUrl: string | null; status: ClubStatus;
  memberId: string; isOwner: boolean; isCoach: boolean;
  /** Effective: an owner has all of them. */
  permissions: ClubPermission[];
};
/** PATCH /api/auth/me */
export type UpdateMeInput = { name?: string; phone?: string };

/** GET /api/me/notifications -> Page<NotificationItem>; POST /api/me/notifications/read { ids?: string[] } */
export type NotificationType =
  | 'BOOKING_CONFIRMED' | 'BOOKING_CANCELLED' | 'BOOKING_MOVED' | 'BOOKING_REMINDER'
  | 'REQUEST_RECEIVED' | 'REQUEST_ACCEPTED' | 'REQUEST_DECLINED' | 'REQUEST_EXPIRED'
  | 'PAYMENT_NEEDED' | 'PAYMENT_RECEIVED' | 'PAYMENT_REFUNDED'
  | 'CREDITS_ADDED' | 'CREDITS_EXPIRING' | 'PASS_ADDED'
  | 'COACH_ASSIGNED' | 'PAYOUT_RECORDED' | 'CLUB_STATUS' | 'STRIPE_ATTENTION' | 'PRIVACY_REQUEST';
export type NotificationItem = {
  id: string; type: NotificationType; title: string; body: string; href: string;
  clubName: string | null; readAt: string | null; createdAt: string;
};

/* ------------------------------------------------------------------------- *
 * Public club site
 * ------------------------------------------------------------------------- */

/** GET /api/public/clubs?search= -> Page<ClubCard>. LIVE clubs only. */
export type ClubCard = {
  slug: string; name: string; tagline: string; brandColor: string;
  logoUrl: string | null; coverUrl: string | null;
  outlets: Array<{ name: string; address: string }>;
  /** Cheapest active tier, in cents per hour. */
  fromHourlyPrice: number | null;
};

/** GET /api/public/clubs/:slug. Everything the club pages need except live times.
 *  A club that is not LIVE answers 404 to everyone but its own team. */
export type ClubSite = {
  slug: string; name: string; status: ClubStatus; tagline: string; description: string; brandColor: string;
  logoUrl: string | null; coverUrl: string | null; gallery: Array<{ url: string; alt: string }>;
  publicEmail: string; publicPhone: string; whatsapp: string; websiteUrl: string;
  timezone: string; currency: string;
  rules: BookingRules;
  outlets: OutletSite[];
  tiers: Tier[];
  classTypes: ClassType[];
  coachingTypes: CoachingType[];
  coaches: CoachCard[];
  /** Prepaid 1-1 hours offered by tiers with an active coach. */
  coachingHourOffers?: CoachingHourOffer[];
  packages: PackageOffer[];
  passPlans: PassPlan[];
  /** False hides every "pay by card" button. */
  onlinePayment: boolean;
};
export type BookingRules = {
  minBookingMinutes: number; maxBookingMinutes: number; noticeMinutes: number; advanceDays: number;
  tableCancelHours: number; classCancelHours: number; coachingCancelHours: number;
};
export type OutletSite = {
  id: string; name: string; address: string; directions: string; mapsUrl: string;
  openingHours: OpeningHour[]; floors: FloorMap[];
};
export type OpeningHour = { weekday: number; startMinute: number; endMinute: number };
/** Centimetres. A table tennis table is 274 by 152.5, drawn around its centre. */
export type FloorMap = {
  id: string; name: string; width: number; height: number;
  decorations: MapDecoration[]; tables: MapTable[];
};
export type MapTable = { id: string; number: number; tierId: string; x: number; y: number; rotation: number };
export type MapDecoration =
  | { id: string; type: 'WALL' | 'DIVIDER'; x1: number; y1: number; x2: number; y2: number }
  | { id: string; type: 'DOOR'; x: number; y: number; width: number; rotation: number }
  | { id: string; type: 'CHAIR'; x: number; y: number; rotation: number }
  | { id: string; type: 'FRIDGE'; x: number; y: number; rotation: number }
  | { id: string; type: 'ADMIN_AREA'; x: number; y: number; width: number; depth: number }
  | { id: string; type: 'LABEL'; x: number; y: number; text: string };
export type Tier = {
  id: string; name: string; description: string; color: string; hourlyPrice: number;
  peakPrices: Array<TimeWindow & { hourlyPrice: number }>;
};
export type ClassType = {
  id: string; name: string; description: string; level: string; ageGroup: string;
  minutes: number; capacity: number; price: number; requiresApproval: boolean;
};
export type CoachingType = {
  id: string; name: string; description: string; minutes: number;
  /** Includes the table. `coachPrices` lists coaches who cost something else. */
  price: number; tierId: string | null;
  coachPrices: Array<{ memberId: string; price: number }>;
};
export type CoachTierInput = {
  name: string;
  price: number;
  hourlyPrice?: number;
  hourBundle?: { minutes: number; credits: number } | null;
  memberIds: string[];
  offer: { coachingTypeId: string; sessions: number; credits: number } | null;
};
export type CoachTier = CoachTierInput & { id: string };
export type CoachingHourOffer = {
  tierId: string; tierName: string; hourlyPrice: number; minutes: number; credits: number; memberIds: string[];
};
export type BuyCoachingBundleInput = {
  tierId: string; coachingTypeId?: string; expectedSessions?: number; expectedMinutes?: number; expectedCredits: number; idempotencyKey: string;
};
export type CoachCard = { tierName?: string; hourlyPrice?: number; memberId: string; name: string; title: string; bio: string; photoUrl: string | null };
export type PackageOffer = {
  id: string; name: string; description: string; category: string;
  price: number; credits: number; validityDays: number | null;
  usableFor: CreditUse[];
};
export type PassPlan = {
  id: string; name: string; description: string; price: number; durationDays: number;
  maxBookingsPerDay: number | null; windows: TimeWindow[]; tierIds: string[];
};

/** GET /api/public/clubs/:slug/outlets/:outletId/table-slots?date=&minutes=&tierId=&moving=
 *  Start times a player may choose that day, every half hour while open. */
export type TableSlots = {
  date: string; minutes: number;
  slots: Array<{ startAt: string; freeTableIds: string[] }>;
};
/** GET /api/public/clubs/:slug/open-dates?outletId=&minutes=&tierId=&from=&days=&moving= (days up to 42) */
export type OpenDates = { dates: Array<{ date: string; open: boolean }> };

/** GET /api/public/clubs/:slug/classes?from=&days= (days up to 42) */
export type ClassSession = {
  bookingId: string; classTypeId: string; startAt: string; endAt: string;
  outletId: string; outletName: string; tableNumbers: number[];
  coach: { memberId: string; name: string } | null;
  price: number; capacity: number; placesLeft: number; requiresApproval: boolean;
  /** Set when the signed-in person already has a place themselves. */
  myPlaceStatus: PlaceStatus | null;
  /** Names the signed-in person booked places for. */
  myGuests: string[];
};

/** GET /api/public/clubs/:slug/coaching-slots?coachingTypeId=&memberId=&outletId=&date=&moving=
 *  Only times when the coach is free everywhere and a suitable table is free. */
export type CoachingSlots = {
  date: string; minutes: number; price: number; slots: Array<{ startAt: string }>;
  /** When there are no slots: the next date with one, within four weeks. */
  nextDate: string | null;
};

/* ------------------------------------------------------------------------- *
 * Player: booking
 * ------------------------------------------------------------------------- */

/** What is being booked. The same target is quoted and then booked. */
export type BookingTarget =
  | { kind: 'TABLE'; outletId: string; startAt: string; minutes: number; tableId: string | null; tierId: string | null }
  | { kind: 'CLASS'; bookingId: string }
  | { kind: 'COACHING'; coachingTypeId?: string; minutes?: number; memberId: string; outletId: string; startAt: string };

/** POST /api/clubs/:slug/quote { target, moving? } -> Quote. `moving` is the place
 *  being moved: here and in the slot lists, its own time then counts as free. */
export type Quote = {
  price: number;
  startAt: string; endAt: string;
  /** Set for a table, including the one picked for "any free table". */
  table: { id: string; number: number; tierId: string } | null;
  /** Methods this person can use now, best first. */
  methods: Array<
    /** Available credits at this club. */
    | { method: 'CREDITS'; balance: number; enough: boolean }
    | { method: 'PASS'; passId: string; name: string }
    | { method: 'CARD' }
    | { method: 'BUNDLE'; purchaseId: string; tierName: string; remaining: number; remainingMinutes?: number }>;
  bundleOffer?: { tierId: string; tierName: string; sessions: number; minutes?: number; credits: number; balance: number };
  needsApproval: 'COACH' | 'CLUB' | null;
  /** Last moment to cancel or move without losing anything. */
  freeCancelUntil: string;
  /** Memberships this person has that don't pay for this table, and the first
   *  rule each one breaks. Empty for a class and a 1-1. */
  refusedPasses: Array<{ pass: PassSummary; reason: PassRefusal }>;
  /** A table or 1-1 this person already has here at an overlapping time, so they
   *  don't book twice by accident. Never the booking being moved. */
  overlapping: (Pick<MyBooking, 'placeId' | 'kind' | 'title' | 'startAt' | 'endAt' | 'tables' | 'coachName' | 'guestName'> & { status: PlaceStatus }) | null;
  /** Moving a 1-1 paid with prepaid hours by the minute (present for every such move,
   *  `extraMinutes` 0 when it keeps its length): the same package pays the difference.
   *  `extraMinutes` above 0 is taken from it, below 0 is given back. `remainingMinutes`
   *  is what the package has now. `enough` false refuses the move (NOT_ENOUGH_HOURS).
   *  Absent otherwise. */
  movingBundle?: { extraMinutes: number; remainingMinutes: number; enough: boolean };
};
/** TIER: another kind of table. DATES: before it starts or after it ends. TIME:
 *  outside its hours. IN_USE: it holds another table then. DAY_LIMIT: that day's
 *  bookings are used up. */
export type PassRefusal = 'TIER' | 'DATES' | 'TIME' | 'IN_USE' | 'DAY_LIMIT';
/** POST /api/clubs/:slug/bookings -> MyBooking. A CARD booking comes back
 *  AWAITING_PAYMENT with orderId, or REQUESTED when it needs approval first. */
export type CreateBookingInput = {
  target: BookingTarget;
  method: 'CREDITS' | 'CARD' | 'PASS' | 'BUNDLE';
  bundlePurchaseId?: string;
  passId?: string;
  /** The price the person saw. A different price answers QUOTE_CHANGED. */
  expectedPrice: number;
  guest?: { name: string; age: number | null };
  /** A random string the browser keeps for retries of this same booking. */
  idempotencyKey: string;
  /** Required true for COACHING: "I have checked with my coach and they agree". A 1-1 is then
   *  booked at once, with no answer from the coach (owner decision, 2026-12-08). */
  agreed?: boolean;
};

/** GET /api/me/bookings?when=upcoming|past&cursor= -> Page<MyBooking>; GET /api/me/bookings/:placeId */
export type MyBooking = {
  placeId: string; kind: 'TABLE' | 'CLASS' | 'COACHING'; status: PlaceStatus;
  /** The state the player reviewed. Send it back when moving or cancelling. */
  revision: string;
  club: { slug: string; name: string; logoUrl: string | null; whatsapp: string; timezone: string; /** False when the club is hidden, so nothing may link to its page. */ live: boolean };
  title: string;
  startAt: string; endAt: string;
  outlet: { id: string; name: string; address: string; mapsUrl: string };
  tables: Array<{ id: string; number: number; tierName: string }>;
  coachName: string | null;
  /** 1-1 only: what the browser asks `coaching-slots` for when moving it. */
  coaching: { coachingTypeId: string | null; memberId: string } | null;
  guestName: string;
  method: PaymentMethod; price: number;
  holdExpiresAt: string | null;
  /** Pay this order to keep the place. Null once the time to pay is over. */
  orderId: string | null;
  moveToStartAt: string | null;
  canCancel: boolean; canMove: boolean; freeCancelUntil: string;
  /** What cancelling now would give back, in credit cents. */
  creditsBackNow: number;
  bundleMinutes?: number;
  bundleSessionBack?: boolean;
  bundleSessionReturned?: boolean;
  /** Credits that did come back when it was cancelled, whenever that was. */
  creditsReturned: number;
  /** Money of this booking's own payment the club gave back, or is giving back. */
  moneyReturned: number;
  /** Bookings a day the membership that paid allows. Null for no limit or no membership. */
  passDailyLimit: number | null;
  cancelledBy: 'PLAYER' | 'CLUB' | 'SYSTEM' | null; cancelReason: string; lateCancel: boolean;
  attendance: Attendance;
};
/** POST /api/me/bookings/:placeId/cancel -> MyBooking. Changed booking/return answers 409 CHANGED_SINCE. */
export type CancelBookingInput = { revision: string; expectedCreditsBack: number; expectedLateCancel: boolean };
/** POST /api/me/bookings/:placeId/move -> MyBooking. Moves at once, 1-1s too.
 *  `minutes` makes a table or an hourly 1-1 longer or shorter (default: as now). The price
 *  is the quote's for the new time and length (quote with `moving`); a 1-1 that keeps its
 *  length keeps its price. More costs credits, less comes back as credits. `agreed` is
 *  required true for a 1-1: "I have checked with my coach and they agree". */
export type MoveBookingInput = { revision: string; startAt: string; tableId?: string | null; minutes?: number; expectedPrice: number; agreed?: boolean };

/* ------------------------------------------------------------------------- *
 * Player: wallet and checkout
 * ------------------------------------------------------------------------- */

/** GET /api/me/wallets -> Wallet[] (one per club), GET /api/clubs/:slug/wallet -> Wallet */
export type Wallet = {
  coachingBundles?: Array<{ id: string; tierName: string; coachingTypeName: string; remaining: number; remainingMinutes?: number }>;
  /** `live` is false when the club is hidden: nothing can be bought or booked there. */
  club: { slug: string; name: string; logoUrl: string | null; live: boolean };
  /** Everything, limited credits included. */
  balance: number;
  /** Kept for older clients. All three values equal the balance. */
  usable: Record<CreditUse, number>;
  lots: Array<{ id: string; label: string; usableFor: CreditUse[]; remaining: number; granted: number; expiresAt: string | null }>;
  passes: PassSummary[];
};
export type PassSummary = {
  id: string; name: string; startsAt: string; endsAt: string; windows: TimeWindow[]; tierIds: string[]; maxBookingsPerDay: number | null;
  /** Only in a wallet, for a membership bought ahead that its holder may start
   *  today: when it would then end. `later` is set when more of the same
   *  membership wait behind it: how many, when the next one starts if it is left
   *  where it is, and when the last one ends if they are brought forward to
   *  follow this one back to back.
   *  POST /api/clubs/:slug/passes/:passId/start { bringLater?: boolean } -> Wallet.
   *  Without `bringLater` only this one moves. */
  startToday?: { endsAt: string; later?: { count: number; nextStartsAt: string; broughtEndsAt: string } | null } | null;
};
/** GET /api/clubs/:slug/wallet/history -> Page<CreditHistoryItem> */
export type CreditHistoryItem = {
  id: string; delta: number; reason: 'GRANT' | 'SPEND' | 'BUNDLE_PURCHASE' | 'RETURN' | 'ADJUST' | 'EXPIRE' | 'REVOKE';
  label: string; createdAt: string;
};

/** POST /api/clubs/:slug/orders { item } -> OrderDetail (PENDING). Booking a CARD
 *  place makes its order itself. */
export type OrderItem = { kind: 'PACKAGE'; packageId: string } | { kind: 'PASS'; passPlanId: string };
export type OrderStatus = 'PENDING' | 'PAID' | 'CANCELLED' | 'REFUNDED';
/** GET /api/me/orders -> Page<OrderDetail>; GET /api/me/orders/:orderId */
export type OrderDetail = {
  id: string; kind: 'PACKAGE' | 'PASS' | 'PLACE'; status: OrderStatus; method: 'CARD' | 'COUNTER';
  description: string; amount: number; refundedAmount: number; currency: string;
  /** `live` is false while Courtly hides the club, so its pages can't be opened. */
  club: { slug: string; name: string; live: boolean };
  paidAt: string | null; createdAt: string; receiptId: string | null;
  placeId: string | null; payBefore: string | null;
  /** What became of the booking this paid for. Null for a package or membership. */
  place: Pick<MyBooking, 'kind' | 'status' | 'cancelledBy' | 'lateCancel' | 'creditsReturned'> | null;
  /** On its way back through Stripe, not yet in refundedAmount. */
  refundPending: number;
  /** What to ask POST /api/clubs/:slug/orders for to buy the same again. Null for a place. */
  item: OrderItem | null;
  /** An unpaid online purchase the club has since changed or taken off sale. It
   *  can no longer be paid; paying answers 409 with the same code. */
  saleChange: 'PRICE_CHANGED' | 'NO_LONGER_ON_SALE' | null;
};
/** GET /api/me/orders/:orderId/checkout -> CheckoutReview, shown before paying.
 *  POST /api/me/orders/:orderId/checkout { acceptance, idempotencyKey } -> CheckoutSession
 *  POST /api/me/orders/:orderId/checkout/refresh {} -> OrderDetail, after asking Stripe how the open payment is doing */
export type CheckoutReview = {
  reviewHash: string; amount: number; currency: string;
  merchant: { name: string; legalName: string; registrationNumber: string | null; supportEmail: string; supportAddress: string; gstRegistrationNumber: string | null; pricesIncludeGst: boolean | null };
  item: { name: string; details: string[] };
  cancellation: { summary: string; version: string };
  termsVersion: string; packageTermsVersion: string | null;
};
export type CheckoutAcceptance = { accepted: true; reviewHash: string; termsVersion: string; cancellationPolicyVersion: string; packageTermsVersion: string | null };
export type CheckoutSession = { intentId: string; status: string; clientSecret: string | null; publishableKey: string; stripeAccountId: string };
/** GET /api/me/receipts/:id. What was accepted and paid never changes; the refund amounts are live. */
export type Receipt = Pick<CheckoutReview, 'merchant' | 'item' | 'cancellation' | 'amount' | 'currency'> & {
  id: string; number: string; issuedAt: string; orderId: string;
  club: { slug: string; name: string; timezone: string };
  purchaser: { name: string; email: string };
  refundedAmount: number; refundPending: number;
};

/* ------------------------------------------------------------------------- *
 * Club team. All under /api/clubs/:slug/manage, guarded by ClubPermission.
 * ------------------------------------------------------------------------- */

/** POST /api/clubs { name } -> { slug }. Any signed-in person; becomes owner. */
/** GET /manage/settings, PATCH /manage/settings (SETTINGS) */
export type ClubSettings = {
  slug: string; name: string; status: ClubStatus; statusNote: string;
  tagline: string; description: string; brandColor: string;
  publicEmail: string; publicPhone: string; whatsapp: string; websiteUrl: string;
  rules: BookingRules; payCoachForLateCancel: boolean;
  business: {
    legalName: string; registrationNumber: string | null; supportEmail: string; supportAddress: string;
    gstRegistrationStatus: 'NOT_DECLARED' | 'REGISTERED' | 'NOT_REGISTERED'; gstRegistrationNumber: string | null; pricesIncludeGst: boolean | null;
  };
  images: ClubImage[];
  /** What is still missing before the club can be submitted. */
  checklist: Array<{ key: 'OUTLET' | 'HOURS' | 'TABLES' | 'PROFILE' | 'BUSINESS_DETAILS' | 'PAYMENTS' | 'PACKAGES' | 'SELLING'; label: string; done: boolean; required: boolean }>;
};
type ClubSettingsFields = Partial<Omit<ClubSettings, 'slug' | 'status' | 'statusNote' | 'images' | 'checklist' | 'rules' | 'business'>>
  & { slug?: string; rules?: Partial<BookingRules>; business?: Partial<ClubSettings['business']> };
/** PATCH /manage/settings. `was` works as in EditInput, with the same nesting: the
 *  settings as the form had them. 409 CHANGED_SINCE's `latest` is ClubSettings. */
export type UpdateClubSettingsInput = ClubSettingsFields & { was?: ClubSettingsFields };
/** POST /manage/submit {} -> ClubSettings */
/** POST /manage/images?kind=&memberId=&alt= with the raw image bytes; DELETE /manage/images/:id.
 *  GET /api/public/images/:id serves it, kept an hour by shared caches and a day by browsers. */
export type ClubImage = { id: string; kind: 'LOGO' | 'COVER' | 'GALLERY' | 'COACH'; memberId: string | null; url: string; alt: string };

/** The body of a PATCH in club setup: the fields to change and, in `was`, every
 *  field as the form had it when it was opened. Answers 409 CHANGED_SINCE, and
 *  stores nothing, when a changed field, or one that belongs with it such as the
 *  credits for a price, is no longer what `was` says. Without `was` nothing is compared. */
export type EditInput<Input> = Partial<Input> & { was?: Partial<Input> };

/** GET /manage/outlets (any member); POST, DELETE, PATCH /manage/outlets/:id with
 *  EditInput<OutletInput> (CATALOGUE) */
export type ManageOutlet = OutletSite & {
  active: boolean;
  /** `bookings` is how many are still on it, for the team to move or cancel. */
  closures: Array<Closure & { bookings: number }>;
  /** Names the map exactly as it is now. Send it back when saving one. */
  mapVersion: string;
};
export type OutletInput = { name: string; address: string; directions: string; mapsUrl: string; active?: boolean; openingHours: OpeningHour[] };
export type Closure = { id: string; startAt: string; endAt: string; reason: string };
/** POST /manage/outlets/:id/closures, DELETE /manage/closures/:id. Both answer ManageOutlet. */
export type ClosureInput = { startAt: string; endAt: string; reason: string };
/** PUT /manage/outlets/:id/map (CATALOGUE). Saves every floor at once. Rows
 *  without an id are new. A table left out is removed, which is refused with
 *  409 while it has future bookings. Also 409 when the map is no longer the one
 *  `version` (ManageOutlet's `mapVersion`) names. Answers ManageOutlet. */
export type SaveMapInput = {
  version: string;
  floors: Array<{
    id?: string; name: string; width: number; height: number; decorations: MapDecoration[];
    tables: Array<{ id?: string; number: number; tierId: string; x: number; y: number; rotation: number }>;
  }>;
};

/** GET|POST /manage/tiers, PATCH|DELETE /manage/tiers/:id (CATALOGUE). The same
 *  pattern holds for classes, coaching, packages and pass-plans. DELETE archives.
 *  PATCH takes an EditInput of the same fields, and `active: true` brings an archived
 *  one back. Lists include archived items, last. Anyone on the team may read them;
 *  `coachPay` is 0 without CATALOGUE or MONEY. */
export type TierInput = Omit<Tier, 'id'>;
export type ManageTier = Tier & { active: boolean; tableCount: number };
export type ManageClassType = ClassType & { coachPay: number; active: boolean };
export type ClassTypeInput = Omit<ManageClassType, 'id' | 'active'>;
export type ManageCoachingType = CoachingType & { coachPay: number; active: boolean };
export type CoachingTypeInput = Omit<ManageCoachingType, 'id' | 'active' | 'coachPrices'>;
export type ManagePackage = PackageOffer & { active: boolean; soldCount: number };
export type PackageInput = Omit<PackageOffer, 'id' | 'usableFor'>;
export type ManagePassPlan = PassPlan & { active: boolean; soldCount: number };
export type PassPlanInput = Omit<PassPlan, 'id'>;

/** GET /manage/members (TEAM; CATALOGUE, BOOKINGS and MONEY get active coaches
 *  only, with an empty email) */
export type ClubMember = {
  id: string; name: string; email: string; isOwner: boolean; isCoach: boolean; permissions: ClubPermission[]; active: boolean;
  coachTitle: string; coachBio: string; photoUrl: string | null;
  /** MONEY or TEAM only; otherwise empty. */
  rates: CoachRate[];
  /** The coach tier players book this coach in; without one they cannot be booked for 1-1. */
  coachTierName: string | null;
  /** What the club pays them per hour (set in Coach pay). MONEY or TEAM only; otherwise null. */
  hourlyPay: { oneToOne: number | null; group: number | null } | null;
};
export type CoachRate = { classTypeId: string | null; coachingTypeId: string | null; coachPay: number | null; price: number | null };
/** PUT /manage/members/:id/rates replaces them all (TEAM or MONEY). `was` works as in EditInput. */
export type CoachRatesInput = { rates: CoachRate[]; was?: { rates: CoachRate[] } };
/** PATCH /manage/members/:id with EditInput<MemberInput>, DELETE deactivates (TEAM). */
export type MemberInput = { isCoach: boolean; permissions: ClubPermission[]; coachTitle: string; coachBio: string; active: boolean };
/** GET|PATCH /manage/my-coach-page: a coach's own card. They may also upload and
 *  remove their own COACH image. */
export type MyCoachPage = { memberId: string; name: string; coachTitle: string; coachBio: string; photoId: string | null; photoUrl: string | null };
export type MyCoachPageInput = EditInput<{ coachTitle: string; coachBio: string }>;
/** GET|POST /manage/invites, DELETE /manage/invites/:id. `link` and
 *  `emailed` (whether Courtly also sent it) only on creation. */
export type InviteInput = { email: string; isCoach: boolean; permissions: ClubPermission[] };
export type Invite = InviteInput & { id: string; expiresAt: string; link?: string; emailed?: boolean };
/** GET /api/public/invites/:token -> InvitePreview; POST /api/invites/:token/accept
 *  -> Me. `:token` is the link's secret, or the invitation's id for someone signed
 *  in with the invited, verified address. */
export type InvitePreview = { clubName: string; email: string; isCoach: boolean; permissions: ClubPermission[]; expiresAt: string };

/** Someone asking to coach at a club. GET|POST|DELETE /api/clubs/:slug/coach-request is the
 *  asker's side: their latest request, or null (POST with CoachRequestInput asks, DELETE
 *  withdraws a waiting one). GET /manage/coach-requests lists waiting ones (TEAM);
 *  POST /manage/coach-requests/:id/accept|decline answers one -> { ok: true }. */
export type CoachRequestInput = { message: string };
export type MyCoachRequest = { id: string; status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN'; createdAt: string; answeredAt: string | null; askAgainFrom: string | null };
export type CoachRequest = { id: string; name: string; email: string; emailVerified: boolean; message: string; createdAt: string };

/** GET /manage/calendar?from=&to=&outletId=&memberId= -> CalendarRange.
 *  Both dates are included, at most 14 days. `cancelled` are the ones the club or a player
 *  called off, which no longer hold their time but can still be opened to give credits back. BOOKINGS sees everything; a coach
 *  gets full details of their own sessions, and other bookings as busy only. */
export type CalendarRange = { bookings: CalendarBooking[]; cancelled: CalendarBooking[]; closures: Closure[] };
export type CalendarBooking = {
  id: string; kind: BookingKind; startAt: string; endAt: string; outletId: string;
  /** `tierName` names a table the way people do: "Normal Table 4". */
  tables: Array<{ id: string; number: number; tierName: string }>;
  title: string; coach: { memberId: string; name: string } | null;
  classTypeId: string | null; coachingTypeId: string | null; capacity: number | null;
  seriesId: string | null; notes: string;
  /** Empty when the viewer may only see that the time is taken. Cancelled
   * places are only listed by GET /manage/bookings/:id and in the calendar's `cancelled`. */
  places: ManagePlace[]; detailsHidden: boolean;
  /** Left out where it is not cancelled. */
  cancelled?: boolean;
  /** MONEY only: whether this session still pays its coach. */
  coachPayDue?: boolean;
};
export type ManagePlace = {
  id: string; userId: string | null; name: string; guestName: string; guestAge: number | null; phone: string;
  status: PlaceStatus; method: PaymentMethod; price: number; attendance: Attendance;
  holdExpiresAt: string | null; moveToStartAt: string | null;
  /** Cancelled after the limit, and nothing has been given back. */
  lateCancel?: boolean;
  /** By the limit this person booked under. Null on a block. */
  freeCancelUntil: string | null;
};
/** GET /manage/bookings/:id -> CalendarBooking */

/** GET /manage/booking-options (any member, whatever the club's status): what the
 *  calendar and its booking form choose from. Only active things. */
export type BookingOptions = {
  timezone: string; currency: string; rules: BookingRules;
  outlets: OutletSite[]; tiers: Tier[]; classTypes: ClassType[]; coachingTypes: CoachingType[];
  coaches: Array<{ memberId: string; name: string; hourlyPrice?: number }>;
};

/** Who an admin or coach is booking for. */
export type BookFor = { userId: string; guest?: { name: string; age: number | null } } | { walkIn: string };
/** POST /manage/bookings -> { bookings: CalendarBooking[] }. All dates or none;
 *  a clash answers 409 SLOT_TAKEN and names every date that clashes. BOOKINGS,
 *  except a coach may create COACHING for themselves with method CREDITS or BUNDLE
 *  (the form asks them to tick that the player agrees). Empty `tableIds` picks a free table, for COACHING only.
 *  BUNDLE spends the player's prepaid hours for the coach's tier at this club: for each
 *  date, their oldest package with time left for the whole session. Never split with
 *  credits: one that doesn't cover every date answers 409 NOT_ENOUGH_HOURS. */
export type StaffBookingInput = {
  outletId: string; startAt: string; tableIds: string[];
  /** Same weekday and time each week, this many times in all. 1 is a single booking. */
  weeks: number; notes: string;
  /** Weekly dates to leave out, by their start, such as ones that clash. They still count as a week. */
  leaveOut?: string[];
} & (
  /** PASS is the player's own membership. It covers one table, and a date it does not cover is a clash. */
  | { kind: 'TABLE'; minutes: number; for: BookFor; method: 'FREE' | 'CREDITS' | 'COUNTER' | 'PASS'; /** COUNTER only: what was taken for each date. */ price?: number }
  | { kind: 'BLOCK'; minutes: number; title: string }
  | { kind: 'CLASS'; classTypeId: string; memberId: string | null }
  | { kind: 'COACHING'; coachingTypeId?: string; minutes?: number; memberId: string; for: BookFor; method: 'FREE' | 'CREDITS' | 'COUNTER' | 'BUNDLE'; price?: number });
/** POST /manage/bookings/preview takes the same input and books nothing: what it
 *  would cost, every clash, and whether the player's credits are enough (null
 *  when credits are not used). */
export type StaffBookingPreview = {
  total: number; each: Array<{ startAt: string; endAt: string; price: number }>;
  clashes: Array<{ startAt: string; reason: string }>; enough: boolean | null;
  /** For a 1-1 for a player the club knows: whether their prepaid hours for this coach's
   *  tier cover every date in full (BUNDLE can be used). null for anything else. */
  prepaidHours: boolean | null;
  /** What the player's prepaid 1-1 time for this coach's tier holds, shown to the coach
   *  and the desk (owner decision, 2026-12-08: coaches see packages, never credits). null
   *  when `prepaidHours` is null. SESSIONS for an older per-session bundle. `left` is all
   *  their packages together, `largest` the most one package holds: a session never takes
   *  from two. `need` is what one date takes, `dates` how many dates. */
  prepaidStatus: { tierName: string; unit: 'MINUTES' | 'SESSIONS'; left: number; largest: number; need: number; dates: number; packages: number } | null;
  /** Dates in one of the outlet's closures. Staff may book them, so these only warn. */
  closed: Array<{ startAt: string; reason: string }>;
};
/** POST /manage/bookings/:id/move. `series` also moves every later date by the same amount.
 *  `minutes` changes the length. A coach without BOOKINGS may move and resize their own 1-1
 *  on one table (the calendar asks them to tick that the player agrees); staff move anything.
 *  Players' prices stay as they were, except a 1-1 paid with prepaid hours by the minute:
 *  a new length takes the extra time from that package or gives it back (409
 *  NOT_ENOUGH_HOURS when the package lacks it). */
export type StaffMoveInput = {
  startAt: string; minutes?: number; tableIds: string[]; memberId?: string | null; series: boolean;
  /** The booking as it was on screen. Answers 409 when someone changed it since. */
  was?: { startAt: string; endAt: string; tableIds: string[]; memberId: string | null };
};
/** POST /manage/bookings/:id/cancel. Everyone gets everything back. */
export type StaffCancelInput = { reason: string; series: boolean };
/** GET /manage/bookings/:id/cancel, for the same people: who cancelling would affect. */
export type StaffCancelPreview = { one: CancelEffect; /** With every later date. Null when there is none. */ series: CancelEffect | null };
export type CancelEffect = {
  /** Dates that end, and how many of those someone is booked on. */
  dates: number; bookedDates: number;
  /** Everyone with an account, once each. They are told, with the reason. */
  players: string[];
  /** Some of them paid, so they get it back; and some of that becomes credits that don't expire. */
  givesBack: boolean; moneyBecomesCredits: boolean;
  /** No account, so nobody tells them and money is handed back by hand. One for each date. */
  walkIns: Array<{ name: string; startAt: string; price: number }>;
};
/** POST /manage/bookings/:id/places adds someone to a class. */
export type AddPlaceInput = { idempotencyKey: string; for: BookFor; method: 'FREE' | 'CREDITS' | 'COUNTER'; price?: number };
/** POST /manage/places/:id/accept | /decline { reason }. The session's coach, or BOOKINGS. Also answers move requests. */
/** POST /manage/places/:id/cancel. `giveBack` overrides the cancellation limit,
 *  also for a place that was already cancelled late. `byClub` takes one person
 *  out of a class in the club's own name: everything comes back, always. */
export type StaffCancelPlaceInput = { reason: string; giveBack: boolean; byClub?: boolean };
/** POST /manage/places/:id/attendance { attendance } once the session has started. */
/** PATCH /manage/bookings/:id { notes?, notesWere?, coachPayDue? }. `notesWere` is
 *  the text that was on screen: 409 when someone changed it since. */

/** GET /manage/live?outletId= -> who is on each table now and next (BOOKINGS) */
export type LiveTables = { now: string; tables: Array<{ tableId: string; current: CalendarBooking | null; next: CalendarBooking | null }> };

/** GET /manage/today -> Home screen. Parts the viewer may not see are null. */
export type ClubToday = {
  requests: CalendarBooking[];
  sessionsToday: CalendarBooking[];
  owedToCoaches: number | null;
  /** Money paid since the 1st, less refunds of it. */
  takenThisMonth: number | null;
  mySessions: CalendarBooking[];
};

/** GET /manage/players?search=&cursor= -> Page<ClubPlayer> (PLAYERS) */
export type ClubPlayer = { userId: string; name: string; email: string; phone: string; balance: number; activePass: string | null; lastBookingAt: string | null };
/** GET /manage/player-search?q= -> PlayerMatch[] (BOOKINGS or coach). The club's
 *  own players only. `enoughFor` is filled when ?price= and ?use= are given. */
export type PlayerMatch = {
  userId: string; name: string; enoughFor: boolean | null;
  /** "ends 4567", to tell two people with one name apart. */
  hint?: string;
};
/** POST /manage/players { email } adds an existing account by its exact email,
 *  once the club is live. */
/** GET /manage/players/:userId */
export type PlayerDetail = ClubPlayer & {
  notes: string; wallet: Wallet; history: CreditHistoryItem[]; upcoming: CalendarBooking[]; orders: OrderDetail[];
};
/** PATCH /manage/players/:userId { notes } */
/** POST /manage/players/:userId/credits (PLAYERS). Positive adds a lot; negative takes away. */
export type AdjustCreditsInput = { /** The same for every try of one change, which then happens once. */ idempotencyKey?: string; amount: number; note: string; expiresAt?: string | null };
/** PATCH /manage/credit-lots/:id { expiresAt } (PLAYERS) */
/** GET /manage/sellable (PLAYERS): what staff can sell at the counter, whatever the club's status. */
export type Sellable = { packages: PackageOffer[]; passPlans: PassPlan[] };
/** POST /manage/players/:userId/sales (PLAYERS). Paid at the counter, so it is PAID at once. */
export type CounterSaleInput = { /** As in AdjustCreditsInput. */ idempotencyKey?: string; item: OrderItem; amount: number; note: string };

/* Money (MONEY) */
/** GET /manage/orders?status=&search=&from=&to=&cursor= -> ManageOrders; GET /manage/orders.csv.
 *  Dates are when it was paid, or started when it is not paid. */
export type ManageOrders = Page<ManageOrder> & {
  /** Money taken less money refunded, for everything the filter matches. */
  taken: number;
};
export type ManageOrder = OrderDetail & {
  playerName: string; playerUserId: string | null; recordedBy: string | null; note: string;
  /** Credits from this order that a refund would take back. Null when it gave none. */
  unusedCredits: number | null;
};
/** POST /manage/orders/:id/refund -> ManageOrder. Card money goes back through Stripe; counter
 *  money is recorded as handed back. Unused credits or the pass are taken back.
 *  An amount of 0 is only for an order that cost nothing: it takes back what was given. */
export type RefundInput = { idempotencyKey: string; amount: number; reason: string };
export type RefundOrderInput = RefundInput;
/** GET /manage/coach-pay -> CoachPaySummary[] */
export type CoachHourlyRates = { oneToOneHourlyPay: number | null; groupHourlyPay: number | null };
export type CoachPaySummary = { hourlyRates?: CoachHourlyRates; owedMinutes?: { oneToOne: number; group: number }; memberId: string; name: string; active: boolean; owed: number; sessionCount: number; paidThisYear: number };
/** GET /manage/coach-pay/:memberId (MONEY, or the coach themselves) */
export type CoachPayDetail = {
  hourlyRates?: CoachHourlyRates; owedMinutes?: { oneToOne: number; group: number };
  memberId: string; name: string; owed: number;
  unpaid: CoachPaySession[];
  payouts: Array<{ id: string; amount: number; note: string; paidAt: string; reversedAt: string | null; sessionCount: number }>;
};
export type CoachPaySession = { minutes?: number; hourlyPay?: number | null; bookingId: string; title: string; startAt: string; pay: number; due: boolean };
/** POST /manage/coach-pay/:memberId/payouts { bookingIds, paidAt, note }; POST /manage/payouts/:id/reverse {} */

/** GET /manage/stripe -> StripeStatus (?refresh=true asks Stripe first); POST /manage/stripe/connect { startOver?, email? } -> { url };
 *  POST /manage/stripe/switch { on } */
export type StripeStatus = {
  platformReady: boolean;
  state: 'NOT_CONNECTED' | 'PENDING' | 'RESTRICTED' | 'ACTIVE' | 'DISABLED' | 'DEAUTHORIZED';
  switchedOff: boolean; acceptingPayments: boolean; requirementsDue: string[]; canStartOver: boolean;
  missingBusinessDetails: string[];
  /** Stripe's practice mode: no real money moves. */
  testMode: boolean;
};
/** GET /manage/audit -> Page<AuditItem> (SETTINGS). Parts about players, bookings,
 *  money or the team also need the permission for those. */
export type AuditItem = { id: string; actorName: string; summary: string; createdAt: string };

/* ------------------------------------------------------------------------- *
 * Courtly operator. /api/admin, named operator session.
 * ------------------------------------------------------------------------- */

/** GET /api/admin/clubs?status=; POST /api/admin/clubs/:slug/approve | /send-back | /suspend { note } */
/** GET /api/admin/clubs?status=&q=&after= answers at most this many clubs. A full
 *  page may have more after it: ask again with `after` set to its last slug. `q`
 *  finds a name, web address or owner's email. */
export type AdminClubsPageSize = 200;
export type AdminClub = {
  slug: string; name: string; status: ClubStatus; statusNote: string; ownerName: string; ownerEmail: string;
  legalName: string; registrationNumber: string | null; submittedAt: string | null; createdAt: string;
  counts: { outlets: number; tables: number; players: number; bookings: number };
  /** What its page says, because an operator cannot open the page before it is live. */
  page: { tagline: string; description: string; contact: string[]; addresses: string[]; pictures: Array<{ url: string; alt: string }> };
};
/** GET /api/admin/overview */
export type AdminOverview = { clubs: Record<ClubStatus, number>; people: number; bookingsThisWeek: number; paidOrdersThisMonth: number };
