# Courtly club platform: product and engineering contract

Agreed with the owner on 2026-12-04. Reference for behaviour (not for copying
text or artwork): https://xiaobaiqiu.rezerv.co. When code and this file
disagree, investigate before changing either.

## 1. What it is

A booking site for table tennis clubs. One Courtly, many clubs. Each live club
has its own page (`/c/<slug>`: Home, Pricing, Book tables, Classes, 1-1
coaching) with its logo, photos and colour. Players use one login everywhere
and can browse clubs.

Removed on purpose: separate student/coach/club account types, chat, coach
feedback, waiting lists, Family accounts, training groups, saved clubs, demo
workspaces, the off-platform "club safeguard", and every sport except table
tennis. Do not bring them back without an owner decision.

## 2. People

- Every account is a person who can play. Sign-up asks for name, email, phone,
  password and one tick box: "I'm 13 or older and I agree to the Terms and
  Privacy Notice". No username, birthday or role.
  All are marked required. A phone has 6–15 digits; ordinary spaces, brackets,
  plus and hyphens are accepted.
- A club is created by a person, who becomes its **owner**. `ClubMember` links a
  person to a club: owner, coach (`isCoach`) and/or staff (`permissions`).
  A coach keeps playing and booking with the same login.
- Someone who runs a club, as its owner or staff, has a **club account** view
  (owner decision, 2026-12-08). They sign in and sign up at `/for-clubs`, start
  in their club's tools (or a list of their clubs), and never see the player
  site's menus: no Clubs, My bookings, Credits or Coaching. They can still open
  club pages, for example to preview their own. Someone who only coaches stays
  on the player side with a Coaching page. It is still one login per person.
- Club sign-up is one guided flow: your details (the same fields as above),
  then your club's name and address, with a confirmation email in between
  where Courtly needs one.
- A club starts as `DRAFT`. Someone with SETTINGS can publish it directly as
  `LIVE` once the required checklist is complete. Existing `PENDING` clubs can
  publish the same way. The server checks current setup inside the transaction
  under the club row lock. Publishing records approvedAt for compatibility,
  audits the change and informs other owners; no operator approval email is sent.
  Only `LIVE` clubs are public or can take bookings and money from players.
  `SUSPENDED` clubs cannot self-publish: operators retain suspension and restoration.
  Messages about existing holdings continue without links to hidden club pages.
  Creating a club needs a confirmed email where Courtly can send one.
- Publishing requires an address, opening hours and tables at every open outlet,
  a description with one way to contact it, and business details. Online payment
  and things to sell are optional. The publish button is disabled and lighter
  until required steps are done, with an explanation on hover and keyboard focus
  that screen readers can read. The team can preview its page before publishing.
- A live club keeps what it needed to go live (an open outlet with its address,
  hours and tables, its description and a way to contact it, its business
  details) for as long as anyone has a booking ahead there or money with it:
  credits not yet used or expired, a membership running or about to start, a
  purchase or refund on its way. The edit is refused with the reason. With no
  booking ahead and no money held, its team may take any of it away.
- Staff can add a player by email only once the club is live, because the answer
  shows who that person is.
- The club's history is for whoever runs the page. Its parts about bookings,
  players, money and the team also need that permission.
- Only the owner connects the club's Stripe account: starting, continuing and
  starting it over. Others with the money permission see how it stands, can ask
  Stripe again, and refund.
- Only the owner gives or takes access to the team, and nobody changes the
  owner's access. Others can only give access they have. The owner can also be a
  coach. Someone with sessions ahead cannot stop coaching until those are given
  to another coach or cancelled.
- A person becomes a club's coach in one of two ways, and the club decides both.
  The club invites them by email as a coach (Coaches and staff) and they accept;
  or, signed in with a confirmed email, they press "Ask to coach here" on the
  club's page with an optional note (up to 500 characters), and someone with TEAM
  accepts or declines it under Coach requests (owner decision, 2026-12-08).
  Accepting gives exactly what an invitation as a coach gives: coach, no other
  access. One request waits per person and club; the asker can take it back; a
  declined person may ask again after 30 days. The team is told of a new request,
  and the asker of the answer. Someone already on the team cannot ask.
- Then the club puts the coach in a coach tier (what players pay) and sets their
  hourly pay (Coach pay). The team page says which of those a coach still lacks.
  Until a coach is in an hourly tier, players cannot book them for 1-1.
- Every page, player side and club tools, has the same account menu (the
  person's initials): their clubs' tools, Coaching, their bookings, credits,
  account settings and signing out.
- Club tools (`/manage/<slug>`) are for owners and staff. Someone who only coaches
  at a club never sees them (owner decision, 2026-12-08): they work from
  **Coaching** (`/coaching`) in the main menu (on phones, at the top of Account),
  with tabs Today (any requests still to answer, next sessions, Book a 1-1), Calendar, My pay
  and Coach card, and a choice of club when they coach at several. Any club-tools
  address, as in emails and alerts, opens the same screen there. A coach who is
  also staff or the owner keeps club tools too.
- An invitation is for one email address, works once and lasts 14 days. It is
  accepted from its link, or from the alert in Courtly when the account's address
  is verified. A new invitation replaces the old one. It stops working when whoever
  sent it can no longer give that access.
- Nothing a club sells is deleted. It is archived, and can be brought back.
- Two people of a club can edit the same thing at once. Changes to different parts
  are both kept. When one would replace what the other just saved, or a part that
  belongs with it such as the credits for a price, nothing is stored: the later
  person sees what is saved now, keeps what they typed, and decides.
- Confirming an email address or an email change needs both the emailed link and
  the account's own session. Opened signed out, the page asks to sign in and then
  confirms.
- When a session ends on an open page, the person signs in again there and goes on.
  If someone else signs in, nothing the first person typed is kept or sent.
  Explicit sign-out, password reset and confirmed email changes forget the tab's
  guest details; an explicit sign-out reaches other open tabs, including one
  waiting for sign-in again.
- Turning on two-step sign-in ends every older session and preserves only the
  session that proved enrollment. Security mutations recheck that live session
  inside their transaction. Successful MFA changes share a persistent budget of
  six per hour for both the person and recipient address, including an unverified
  address. Recovery still works at the limit and sends its essential notice.
- Booking for a child: choose "Someone else" under "Who is it for" and type their
  name, and an age if wanted. A class only asks for the name: Courtly never checks
  ages, and "Under 16" is only what the club says about it.
  The booker's account pays and gets the emails. The child has no account.

## 3. Money and credits

- All money is integer cents. **One credit is S$1 of list price**, so credits
  are also integer cents and every bookable thing has one `price`. Discounts
  come from top-ups granting more credits than they cost, such as 100 for S$80,
  and prepaid coaching hours that cost fewer credits than booking those hours one by one.
- Credits belong to one player at one club and cover any booking there. A top-up
  shows its price, credit amount and expiry. At checkout players can use their
  club balance or pay for the individual booking if online payment is available.
  On every club page, signed-in players see their balance for that club in the
  site header and can press it to open their wallet.
  Legacy activity-specific offers were retired. Prior payments and receipts
  keep their original records, and their credits keep their amount and expiry
  with broader use at the club. A payment taken before retirement still gives
  general credits on the original price, amount and expiry terms.
- `CreditLot` is one grant with its own expiry. `CreditEntry` is the append-only
  history. Spending uses the lot that expires soonest. Only `credits.ts` writes
  either table in normal operation.
- Ways to pay: `CREDITS`, `CARD` (card or PayNow through the club's own Stripe
  account), `PASS` (a membership covers the table), `COUNTER` (an admin took
  cash or a transfer), `FREE` (admin only) and `BUNDLE` (prepaid 1-1 time, or one session of an older bundle).
- Players can buy credits and memberships online through Stripe. Staff can also
  record a top-up or membership sale after payment at the counter.
- A club that takes no online payment says so, with its contact buttons, before
  anyone is asked for an account. Its players book with credits or a membership
  the club gave them.
- Passes (shown to people as "memberships") cover chosen tiers inside chosen
  weekday/time windows for one fixed period, with an optional limit on bookings
  per day. One membership holds one table at a time. Its
  owner may use it to book for someone else. No auto-renewal.
- Credit top-ups have their own optional setup step once the required club
  details are complete.
- Every top-up has its own validity in days, or none. Admins can extend a
  player's credits. Players are emailed before credits expire.
- Buying the same pass again before it ends starts the new one when the old one
  ends. Owners are reminded 3 days before a pass ends, and 14 days before credits
  expire.
- When the earlier pass is refunded or taken back, the one bought after it still
  starts on its date, and nothing moves by itself. Its holder may choose to start
  it today instead (owner decision, 2026-12-07): it keeps its length, so it ends
  that much sooner, and the choice cannot be undone. The refund notice says so.
  Only the next one in line can be started, never past a booking it already pays
  for, and only at a club that is live. When more of the same pass wait behind
  it, its holder also chooses (owner decision, 2026-12-07) whether those come
  forward too: each then starts when the one before it ends and keeps its length,
  so they run back to back; otherwise they stay on their dates and there is a gap.
  Staying is what happens unless they pick the other. One that comes forward is
  never moved past a booking it already pays for either: then nothing moves, and
  the message names that pass and booking.
- An open purchase does not keep an old price (owner decision, 2026-12-07). When
  the club changes the price of a credit top-up or pass, what it gives (credits, how
  long and for what they work; a pass's length, tables, times and daily limit), or
  takes it off sale, an unpaid order for it can no longer be paid: the buyer is
  told the price changed and starts again at the new one. Money that still arrives
  for it is refunded in full by itself, with one exception (owner decision,
  2026-12-07): a payment Stripe took before the club's change, by Stripe's own
  payment time, is honoured on the terms it was sold, however late the news
  reaches Courtly and also when the page has closed the order meanwhile. Nobody
  can start or confirm a payment at the old deal after the change. Without a time
  from Stripe the money goes back. A new name or description changes nothing.
  A card booking keeps the price its 15-minute hold was made at.
- A refund takes back all the credits still unused, or ends the pass, even when
  only part of the money goes back. Credits already spent stay spent, and an
  existing booking stays until someone cancels it. Cancelling then returns
  nothing for credits whose purchase was refunded in full, because that money has
  already gone back. If Stripe refuses the refund, the buyer gets everything back, including credits that came back after an earlier refund. Money from a booking cancelled in time while the refund was on its way becomes credits, as cancelling would have made it, and the player and staff are told. The difference of a move to a cheaper time made meanwhile becomes credits the same way, also after a late cancellation, whose own price stays with the club. A refund still on its way when the club's Stripe account is disconnected or replaced can no longer be checked: it is closed as unknown, nothing it took is returned, the money it covers never becomes credits, and the club is asked to look in its Stripe Dashboard. If Stripe reports on it later, that outcome is applied. Credits that expired meanwhile get 30 more days. Money that arrived after its place had ended, or an order already refunded in full, gets nothing back this way. A partial refund made in the Stripe Dashboard
  only changes the money.
- A payment that arrives when nothing can be delivered is refunded in full by
  itself.
- Today and Sales show money paid less refunds, counted on the day it was paid.
- `Order` is what someone bought and whether it was paid. `PaymentIntent` is
  one attempt to pay an order at Stripe. Reversals and refunds never delete.
- Retrying one refund or staff class addition after a lost answer repeats its
  original result, even after it completed. A deliberate new action has a new key.

## 4. Tables

- A club has one or more **outlets** (addresses), each with one or more
  **floors** (rooms). Each floor is a canvas holding tables plus walls, doors,
  labels, table tennis dividers, chairs, fridges and marked admin areas. These
  features appear on the player and staff maps. Staff can resize an admin area
  by dragging its corner or entering its length and breadth. Table numbers
  are unique within an outlet.
- A **tier** (Normal, Premium, Private, …) has one hourly price and optional
  peak prices for chosen weekdays and hours. Price is worked out per half hour
  by `pricing.ts`, the only place that does so.
- A map can only be saved over the one it was drawn from. If someone else saved it
  meanwhile, the later person is told and nothing is written over. Closed days keep
  the bookings already on them, and the outlet shows how many there are.
- Someone who already has a table or 1-1 at an overlapping time at the club is told
  before booking, and can go on: two tables for friends are fine.
- Players choose date, start, length (1 to 3 hours in half hours by default),
  then choose a free table on the map or from a list of names ("Normal Table 4"),
  whichever they prefer, or take "any free table": the one that costs least at
  that time, peak prices included, which is the price shown.
  Table bookings confirm at once.
- Admin bookings: for a player or a typed walk-in name; free, the
  player's credits or membership (one table, on dates it covers), or paid at the
  counter; block tables; repeat weekly; several tables at once.
  A weekly booking is made for all its dates or none. Dates that clash are named
  and can be left out; dates when the outlet is closed are pointed out too.
  Admins may ignore opening hours, notice, length and advance limits. Nobody can
  double-book a table or a coach: PostgreSQL exclusion constraints enforce it.
- Paying by card holds the table (or class place) for 15 minutes. One person may
  have at most 5 unpaid card bookings at a club.

## 5. Classes

- A class type has price, length, level, age text, capacity and a switch for
  "club approves each booking" (off by default). An admin schedules dates with a
  coach and tables, once or weekly. Players book single dates; a "10 sessions"
  deal is simply a credit top-up. Classes can be booked until they start: notice and
  advance limits are for tables and 1-1. One place per person, plus one for each
  named guest, so a parent with a place can still add a child. A class that needs
  approval holds the place until the club accepts or declines. An unanswered
  request ends after 24 hours or 2 hours before the start, whichever is sooner.
  Credits are taken with the request and come back in full on a decline or when it
  ends; by card it is paid after acceptance, and released if unpaid.

## 6. 1-1 coaching

- 1-1 coaching is priced by the hour (owner decision, 2026-12-08). Clubs make any
  number of named coach tiers, assign each coach to at most one, and give each tier
  an hourly price that **includes the table**. A player picks a coach and how long
  (half hours, up to the club's longest booking) and pays the hourly price for that
  length, rounded once to the cent (`hourlyAmount()` in `pricing.ts`). Only coaches
  in a tier with an hourly price can be booked for hourly 1-1; any free table is used.
  Club setup lists tiers from the dearest hourly price down (owner request,
  2026-12-08), then older per-session tiers.
- Club setup no longer has 1-1 session types. Types created before keep working
  for the bookings and bundles that use them, and a coach without an hourly tier
  can still be booked on an active old type at its old price.
- Clubs sell credit top-ups. Players use club credits to pay the applicable
  hourly price for 1-1 coaching. Coaching bundle sales and setup have ended.
  Previously purchased hours and sessions stay in the player's wallet and
  remain usable with coaches in the original tier. The whole booking must fit
  within one balance. Unused time does not expire. Saving a tier change clears
  its retired offers and leaves existing purchases available.
- The production API reports `capabilities.coachTiers` and `capabilities.hourlyCoaching` in `/api/health` so
  a release can verify coach-tier support through the website as well as
  directly. While editing a tier, staff see how many coaches are selected.
  If another staff member sets an hourly price while a per-session tier is open
  for editing, a conflicting save shows the new price and keeps what was typed.
  If the website temporarily reaches an older API, club setup explains that
  coach tiers are unavailable and lets the club retry.
- A player picks a coach and any time the club is open, the coach is free at
  every club, and a suitable table is free. A 1-1 no longer waits for the coach's
  answer (owner decision, 2026-12-08): before booking, the player ticks "I have
  checked with my coach and they agree", and without that tick nothing is booked.
  Notice and advance limits are the club's, as for tables.
- With credits or a bundle it is booked at once. By card the table and coach are
  held for 15 minutes while the player pays, as for tables, and released if unpaid.
  The coach gets an alert and an email once it is booked ("Pat Player booked 1-1
  coaching with you"): at once, or when the card payment arrives. A card booking
  never paid is no news to the coach.
- Requests made before 2026-12-08 still work as they did: the coach (or an admin)
  accepts or declines; unanswered ones end after 24 hours or 2 hours before the
  start; credits come back in full on a decline or expiry; by card they are paid
  after acceptance, and the coach hears when it is paid. Nothing new makes them.
- A coach or admin can book a session for a player directly, outside opening
  hours too. A coach pays it with what the player already has: their prepaid hours
  or their credits, after ticking that the player agrees (the tick is on the form
  only). The coach sees only "enough" or "not enough", never how much is left.
  The table costs the coach nothing.
- Prepaid hours (owner decision, 2026-12-08): a coach or the desk may pay a 1-1 with
  the player's own package for the coach's tier at this club (the tier the coach is in
  when it is booked or moved), when it has time left for the whole session; each date of a
  weekly booking takes the oldest package that still covers it, and two dates never
  count the same time. A session is never split between a package and credits: if no
  package covers it, the coach uses the player's credits for all of it, and if those
  are not enough either, nothing is booked (`NOT_ENOUGH_HOURS`, `NOT_ENOUGH_CREDITS`).
  A weekly booking that a package does not cover on every date is refused as a whole.
  The staff form's preview says whether the player's prepaid hours cover every date
  (`prepaidHours`), so it can offer them first, and shows the coach and the desk what
  the player's packages for that tier hold and what the booking needs (`prepaidStatus`,
  owner decision, 2026-12-08): coaches see packages, never the player's credits. A
  refused booking says the same. Walk-ins have no prepaid hours. The
  player is told which hours paid ("Paid with 1 hour of your Senior prepaid hours"),
  and the club's history says prepaid hours were used.
  A coach's own practice is an ordinary paid table booking.
- Without the booking desk's access a coach's own session uses one table. The
  club's longest booking also caps new sessions and weekly series. A coach
  may make their own 1-1 longer or shorter, up to that same length, when
  the player agrees (owner decision, 2026-12-08); what the player paid stays as it
  was, and the coach's pay follows the new length at the rate the session was booked
  with. Nobody moves a session to more than a day ago.
- A coach with a clashing commitment cannot be booked, and the clash is shown.
  Their own play counts, a booking for their guest does not. Another club's clash
  shows only as "busy elsewhere". Google Calendar times, when fresh, hide times
  from players but never stop staff.

## 7. Paying coaches

Players never pay coaches. In Coach pay, someone with MONEY sets two hourly rates
for each coach (owner decision, 2026-12-08): one for 1-1 coaching and one for group
classes. The group rate is the same for every class, whatever players pay for it.
A booking's pay is the coach's rate for its length, rounded once to the cent, and is
snapshotted on the booking with the rate used (`Booking.coachHourlyPay`), so a new
rate only affects bookings made or reassigned afterwards; staff changing a booking's
length recalculates its pay at the rate it was booked with. A session booked while
its coach has no rate for that kind is recorded without pay, and setting the rate
later gives it that rate unless it was already paid out. Without a group rate, a class
with a per-session pay of its own, and an old 1-1 type, keep that pay. Coach pay shows each coach's rates and the 1-1 and
group hours owed. The club dashboard shows what is owed to each coach: sessions that have
ended, were not cancelled, and are not yet in a payout. An admin pays outside
Courtly and records the payout. The club chooses whether a late cancellation or
no-show still pays the coach (default: yes). That rule is applied when it
happens and kept on the booking (`coachPayDue`), so changing the setting later
does not rewrite the past, and staff can decide either way for one session; marking attendance afterwards does not undo that decision. A no-show taken back is owed again, also when the club changed its rule in between. Giving a late cancellation back is about the player's money and does not change the coach's pay. That includes a class or 1-1 the club cancelled, which otherwise pays
nothing. A class that ran always pays. Coaches see their own pay only.

## 8. Cancelling and moving

Separate limits in hours for tables, classes and 1-1 (defaults 72, 24, 24). A place
keeps the limit it was booked under, so a club that raises its limit does not take
back what people were promised. A kinder limit set later applies to everyone.
Before the limit: credits return to where they came from; a card payment
becomes club credits that do not expire; a pass booking is simply released.
After it: nothing is returned, and a pass booking still counts for that day.
Admins can always return credits or refund a card.
Bundle time (or an older bundle's session) comes back to the same bundle when a cancellation
normally gives everything back, when a coach declines, or when a request expires.
The desk can also give it back after a late cancellation. A session paid with
prepaid hours by the minute may change length when the player, its coach or the desk
moves it (owner decision, 2026-12-08): a longer one takes the extra time from the same
package (refused with `NOT_ENOUGH_HOURS` when it lacks it, never topped up with
credits), a shorter one gives the difference back to it, and the time recorded on the
place follows, so a later cancellation returns the right amount. Its price stays 0.
The player's move quote shows what the package pays (`movingBundle`), and a player
told of a move by the coach or desk reads how much time came from or went back to
their prepaid hours. An older per-session bundle keeps its redemption and length.
Returned credits whose lot has expired get 30 more days.
Before the limit a player can move a table booking or a 1-1 at once (owner
decision, 2026-12-08). A 1-1 moves only after the player ticks "I have checked with
my coach and they agree"; the coach must be free at every club (Google Calendar
included) and a suitable table free, and the coach is told. A player can also make
a table or an hourly 1-1 longer or shorter when moving it, in half hours, within the
club's longest booking and its opening hours. A 1-1 that keeps its length keeps its
price; a new length costs what booking it would now. A table costs its list price at
the new time and length. The difference is taken from credits (refused when there
are not enough) or comes back as credits, and the quote for the move shows exactly
that price. A 1-1 paid with prepaid hours pays a new length in hours, as above.
Club-free bookings, older per-session bundle sessions and older per-session 1-1
types keep their length when the player moves them. A player moving their own
table booking can look up dates and times at the length the desk chose, even
when it falls outside the usual limits.
Classes are cancelled and rebooked. If the club or coach cancels, the
player always gets everything back. That includes one person the club takes out of
a class in its own name while the class goes on. Someone who asks staff to cancel counts as
cancelling themselves: the usual limit decides, staff can give it back anyway, and
the message says it was at their request. Before cancelling later dates of a series
too, staff see how many people on how many dates are affected, and all of them get
the reason. Afterwards the booking and its payment show what actually came back.

Moving a table keeps the same table when it is free and of the kind asked for.
Otherwise the page says which table it becomes.
A booking the club made free keeps to its kind of table when its player moves it
(owner decision, 2026-12-07): any free time, on a table of the tier it has now, and
only those are offered. Staff can move it to another kind. A player who moves a
booking staff sold at a special counter price pays the difference up to the list
price of the new time.

Moves a player asked a coach for before 2026-12-08 keep their old time until the
coach accepts; an unanswered one lapses like a request, and a direct move settles
it. A request nobody has accepted can always be withdrawn for everything back. A
booking never blocks its own move, so it can shift by half an hour or grow into
its own time. When staff move a booking, what was paid stays the same.
Moving later dates too leaves each date its own coach, unless another is chosen. A
change is refused when someone else changed the booking meanwhile. Staff
can give a late cancellation back afterwards: the calendar lists what was
cancelled that day. A walk-in who paid has no account, so staff hand the money
back and record the refund under Sales. A coach may move and cancel their
own 1-1 sessions; classes and tables belong to the booking desk.

Before a player cancels, the current booking and what comes back are checked
again. If either changes before confirmation, nothing is cancelled until the
player has reviewed the new details. A move carries the booking the player saw,
so an older tab cannot replace a newer move.

When a player cancels an agreed booking, staff with BOOKINGS get an alert, and an
email too if it was to start within 24 hours. Coaches are always emailed about
their own 1-1s. Coaches edit their own photo, title and description; photos are
shrunk in the browser and the API refuses more than 600 KB.

## 9. Engineering rules

- Booking confirmations, acceptances and reminders show the session time and
  club. Press the notice to open that booking and see the outlet address.
  Credit top-up and refund notices show a short summary and open the wallet or payment.

- One owner per fact: `pricing.ts` (price), `bookings/availability.ts` (what is free),
  `bookings/engine.ts` (create/move/cancel), `money/credits.ts` (balances),
  `money/passes.ts` (what a membership covers), `money/orders.ts` (purchases), `notify.ts` (alert + email), `access.ts` (who may do what).
  Routes parse, authorise, call one of these and serialise.
- `backend/src/contract.ts` is the only definition of API shapes. It has types
  only, and the frontend re-exports it. Change it first, then both sides.
- A `Booking` occupies tables and perhaps a coach; a `Place` is one person in it
  and holds their payment state. Tables and 1-1 have exactly one place, a class
  has up to its capacity, a block has none.
- Every club query filters by `businessId`. `requireClub()` resolves the club
  from the URL; there is no "selected workspace" in the session.
- Times are stored in UTC. People see the club's time zone. Weekday 0 is Sunday.
- Transactions that read then write a schedule or a balance take the advisory
  locks in `locks.ts`, in this order:
  order, outlet, coach, player credits.
  Time-sensitive cancellation, move and move-acceptance checks read the clock
  after acquiring those locks, so waiting cannot extend a deadline.
- Provider calls (Stripe, Google, Resend) never run inside a transaction.
