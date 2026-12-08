# AGENTS.md — Courtly

**Version 5.27.1** · Last updated 2026-12-09

Read this page before exploring; it should save you most of the exploring.

**What it is.** A booking site for table tennis clubs in Singapore. Many clubs,
one login. Players book tables, classes and 1-1 coaching with credits, a
membership or a card. Clubs draw a map of their tables, run a calendar, sell
credit top-ups and see what they owe coaches. The owner, Dominic, is not an engineer:
write to them plainly.

**How to start a task**

1. Find your row in "Where to go" below and open those files first.
2. Read the section of `docs/CLUB_PLATFORM.md` named there. It is the behaviour
   the owner agreed to. Do not change that behaviour without asking them.
3. Read §2 if you touch the API, §3 if you touch a screen.
4. Change `backend/src/contract.ts` first when an API shape changes; TypeScript
   then shows you every place to update on both sides.
5. Update this file and the spec in the same commit, and raise the version
   (patch: correction, minor: new behaviour, major: reshaped model).

## Where to go

Backend paths start at `backend/src/`, screens at `frontend/src/components/`.
Pages in `frontend/src/app` are thin and only place a component.

| Task | API | Screens | Spec | Tests |
| --- | --- | --- | --- | --- |
| What times or tables are free | `bookings/availability.ts` | `booking/time-picker.tsx`, `table-chooser.tsx` | 4, 6 | `bookings-availability` |
| Price of a table or session | `pricing.ts` only | `lib/booking/price-preview.ts` | 4 | `pricing`, `price-preview` |
| A player books, moves, cancels | `bookings/target.ts`, `engine.ts`, `ending.ts` | `booking/` | 4–8 | `bookings-player`, `card-booking` |
| Staff or coach calendar, live tables, drag and resize | `bookings/staff.ts`, `places.ts`, `today.ts` | `calendar/` (`day-grid.tsx`, `use-block-drag.ts`, `move-confirm.tsx`) | 4–6 | `bookings-staff`, `calendar-drag` |
| Credits and memberships | `money/credits.ts`, `passes.ts` | `money/` | 3 | `database-rules`, `money`, `owner-decisions` |
| Buying, refunds, receipts, Stripe | `money/orders.ts`, `payments/` | `money/order-page.tsx`, `manage-money/` | 3 | `money`, `payment-*` |
| Coach tiers, hourly 1-1 and prepaid hours | `clubs/coach-tiers.ts`, `money/coaching-bundles.ts`, `pricing.ts`, `coachingPlan()` in `bookings/target.ts` | `setup/classes/`, `booking/coaching-chooser.tsx`, `booking/confirm-booking.tsx` | 3, 6, 8 | `coaching-bundles`, `hourly-coaching` |
| Coach pay and coaches' hourly rates | `money/coach-pay.ts` | `manage-money/coach-pay-*` | 7 | `coach-pay` |
| Table map and its editor | `clubs/map.ts` | `map/floor-map.tsx`, `setup/map/` | 4 | `clubs-map` |
| Prices, classes, packages, outlets | `clubs/catalogue.ts`, `outlets.ts`, `changes.ts` | `setup/` | 3–6 | `clubs-setup`, `clubs-changes` |
| Club page and public club list | `clubs/site.ts`, `settings.ts` | `club/`, `home/` | 1 | `clubs-setup` |
| Coaches, staff, invitations, roles | `access.ts`, `clubs/team*.ts`, `invites.ts`, `coach-requests.ts` | `setup/team/`, `club/ask-to-coach.tsx` | 2 | `clubs-team`, `clubs-changes`, `coach-requests` |
| Sign-up, sign-in, security | `auth.ts`, `account-security.ts` | `auth/`, `account-security/` | 2 | `register`, `account-security` |
| Club front door, club sign-up and sign-in (`/for-clubs`) | `auth.ts`, `clubs/create.ts` | `club-auth/`, `auth/use-login.tsx`, `auth/use-signup.tsx`, `setup/create-club.tsx` | 2 | `club-auth`, `club-auth` (e2e) |
| Approving clubs | `admin.ts`, sign-in in `admin-session.ts` | `admin/` | 2 | `admin-*` |
| Alerts and emails | `notify.ts`, then the sender (`bookings/news.ts`, `money/`) | `account/notifications.tsx` | | `outbound-*` |
| Repeated work | the area's `jobs.ts` | | | `*-jobs` |
| Menus | | `shell/site-header.tsx`, `account-menu.tsx`; club tools: `manage-shell.tsx`, `club-nav.ts` (who opens what), `club-menu.tsx`, `club-tab-bar.tsx`, `club-switcher.tsx`, `club-picker.tsx` (`/manage`) | | `club-nav` |
| A coach's own work | the club's `/manage` routes | `coaching/coaching-page.tsx` | 2, 6 | `coaching` (e2e) |

## Words

Screens and code use different words for a few things.

| People see | Code | Meaning |
| --- | --- | --- |
| Club | `Business` | One seller. `slug` is its address |
| Membership | `PassPlan` on sale, `Pass` bought | Covers tables for a period |
| Credit top-up | `Package` on sale, `CreditLot` bought | Credits with one expiry |
| Credits | integer cents | 1 credit is S$1, so 1200 is 12 credits |
| Booking | `Booking` | A stretch of time holding tables and perhaps a coach |
| My booking | `Place` | One person in a booking, with their payment state |
| Purchase or sale | `Order` | `PaymentIntent` is one attempt to pay it |
| Coach, staff, owner | `ClubMember` | One person's role at one club. Not the Stripe or pass kind of member |
| Player | `ClubPlayer` | A person this club knows |
| 1-1 | `COACHING` | |

People only ever read "credit top-up". The database, the API path `/packages`, the
policy key `packageTerms` and `PACKAGE_TERMS` on stored checkout records keep the
old name on purpose: renaming them would rewrite payment history for nothing anyone
sees. Old addresses (`/legal/package-terms`, `/manage/<slug>/packages`) redirect.

A request waiting for an answer is an `ACTIVE` booking whose only place is
`REQUESTED`. It already holds the table and the coach. Since 5.23.0 only classes that
need the club's approval create new ones: a 1-1 is booked and moved at once once the
player sends `agreed: true` (owner decision, 2026-12-08). Code answering old 1-1
requests and move requests stays for those already stored.

A 1-1 package is a `CoachingBundlePurchase` ("prepaid 1-1 hours" on screen). Since 5.24.0
the player, their coach and the desk can all spend it (`method: 'BUNDLE'`), only for a
coach of the tier it was bought for, including when moving a session. It must cover
the whole session (`NOT_ENOUGH_HOURS`). A coach booking a table on a club's page is asked
whether they're coaching; yes opens the 1-1 form on Coaching (`lib/booking/coach-booking.ts`).

## 1. Map

```
backend/                Express + Prisma API (TypeScript, ESM), PostgreSQL
  prisma/schema.prisma  Data model. migrations/ holds the SQL, including the rules Prisma cannot express
  src/contract.ts       Every API shape. Types only. Change this first
  src/app.ts            Mount order: public, auth, operator, signed-in, club team
  src/access.ts         requireLiveClub, requireTeam, requirePermission
  src/auth.ts           Sign-up, sign-in, sessions, /auth/me
  src/admin-session.ts  Operator sign-in: a signed cookie plus an OperatorSession row. Both are needed
  src/locks.ts          Advisory locks and their order
  src/club-time.ts      UTC <-> the club's clock
  src/pricing.ts        What a table or a coached session costs
  src/notify.ts         In-app alert plus email. The only writer of Notification
  src/audit.ts          What staff changed
  src/bookings/         availability.ts what is free · target.ts quote and decide ·
                        engine.ts player · staff.ts desk and coach · places.ts one
                        person's place · ending.ts cancel, give back, release ·
                        news.ts every message · json.ts · jobs.ts
  src/money/            Credits, passes, orders, players, coach pay
  src/payments/         Stripe Connect: checkout, webhooks, refunds, receipts, risk
  src/clubs/            Club page, setup, map, catalogue, team, invitations. json.ts turns rows
                        into contract shapes; team-rules.ts says who may give whom access
  src/outbound-*.ts     Durable email outbox and worker
  src/calendar*.ts      One-way Google Calendar sync for a person
  src/sample-club.ts    The complete club used by tests, seed and browser journeys
frontend/               Next.js App Router, Tailwind
  src/lib/contract.ts   Re-exports the backend contract's types
  src/lib/api.ts        The only way to call the API; use-api.ts loads one endpoint
  src/lib/session.tsx   Who is signed in and their club roles, shared between
                        tabs. sign-in-coordinator.ts asks again when a session ends
  src/components/ui/    Button, Dialog, Field, Card, Badge, Notice, EmptyState …
  src/components/map/   FloorMap: the one drawing of tables
  src/components/calendar/ Today, calendar, tables now, booking form and drawer
  src/components/club-auth/ The club side's front door (/for-clubs), its sign-up in steps and sign-in, on deep ink
  src/components/shell/ Player header, club workspace shell. `club-nav.ts`'s menu table also decides who may open each page
  src/components/setup/ Club setup pages and the map editor. Its state is the pure reducer in map/editor-state.ts
  src/components/admin/ Operator console at /admin
  src/app/(site)/       Player pages and club pages (/c/<slug>)
  src/proxy.ts          `/` is /home for someone with a session cookie
  src/lib/backend.ts    The API as the server reads it while rendering a page. club-site.ts lets a
                        club's own team see its page before it is live
  src/lib/booking/      Choices kept in the address, the words for a booking, the price shown while choosing
  src/components/booking/  The table, class and 1-1 choosers, the one confirm step, my bookings
  e2e/fixtures/         A typed stand-in API for browser journeys (E2E_FIXTURES=1)
  src/app/manage/[slug] Club tools
```

## 2. Rules that keep it correct

- **One definition per fact.** Price, availability, credit balance, permission,
  club time and the API shape each have one owner (§1 and the spec §9). If you
  need the same rule twice, move it, do not copy it.
- **PostgreSQL has the last word** on double bookings (`BookingTable_no_overlap`,
  `Booking_coach_no_overlap`), credit history, append-only records and order
  shape. Check first for a friendly message, but never weaken a constraint to
  make code pass. New ones go in a migration and in `schema-health.ts`.
- Take locks in this order: order, outlets, coaches, wallet. Read after locking.
  `lockBookings()` does this for existing bookings; every change to a booking
  holds its outlet lock. A place ends only through `endPlace()`.
- `Booking.coachPayDue` alone says whether a past session is owed to its coach,
  whatever its status: cancelling clears it unless the club pays for late ones.
  Giving a late cancellation back never changes it (`endPlace({ afterLimit })`), and
  once someone with MONEY sets it for a session, marking attendance no longer does.
- An expired hold stops counting at once; `livePlace()` and `holdsItsTime()` are
  the filters. The sweep only tidies up. PostgreSQL still counts such a hold, so
  anything that writes a schedule lets go of expired holds at that time first. A
  move nobody answered in time stops counting at once too (`movePending()`). A series
  move lets go of expired holds for every date's own coach. A booking time is
  between 2000 and 2199 (`instant` in `bookings/input.ts`), like a date.
  Anything that refuses "bookings to come" (removing a table, closing an outlet,
  releasing a coach) lets go of expired holds first too.
- A place's own `cancelHours` decides when it was free to cancel, through
  `freeCancelUntil()`. What came back is `placeReturned()` in `bookings/ending.ts`:
  never show the price instead.
- A request without a live session answers 401 with the code `SIGNED_OUT`. The browser
  asks to sign in over the page and sends the request again, so a route must not have
  done anything before it answers that.
- `TIME_NOT_BOOKABLE` means nobody took that time (closed, too soon, too far).
  `SLOT_TAKEN` means someone did. The page's heading follows the code.
- A staff write that moves money carries an `idempotencyKey`; `alreadyDone()` claims
  it in the same transaction. `mapVersion()` is worked out from the stored map, and a
  map save without the current one answers 409.
- Integer cents everywhere, credits included. Never a float.
- Every query about a club filters by `businessId`. Ids from the browser are
  looked up inside that club before use, and the wrong club answers 404. A list's
  cursor too: `pageFrom()` (`paging.ts`) lets it count only for the person's or the
  club's own rows.
- Provider calls (Stripe, Google, Resend) never happen inside a transaction.
  Serializable work goes through `serializableTransaction()`.
- An edit in club setup carries `was`, the values its sender was looking at.
  `changesTo()` in `clubs/changes.ts` compares them under the lock, answers 409
  `CHANGED_SINCE` with what is saved now, and returns only what really changes.
  Nothing changed means no audit row.
- Zod `.strict()` on every body. Errors are sentences in `HttpError`, with a
  `code` from the contract when the browser must react.
- Money movement, refunds, payouts, team access and Stripe need
  `requireRecentAuth`. The browser asks for the password by itself.
- Only the club's owner connects Stripe (`requireOwner` in `access.ts`); MONEY
  still reads the status, switches payments and refunds.
- A Stripe success is always applied, whatever was recorded before it. A refund
  that fails with nobody watching tells the club. A refund still pending when the
  club's Stripe account is disconnected or replaced is closed as `OUTCOME_UNKNOWN`
  without asking Stripe: it gives nothing back and still counts as standing.
- An unpaid package or membership order is only payable on the club's terms of
  this moment: `saleChange()` in `money/orders.ts` decides, pay and success both
  ask it, and `closeChangedSale()` closes it. Money Stripe took while the deal
  still stood is honoured: `dealStoodAt()` compares Stripe's own payment time
  (`ProviderPaymentIntent.paidAt`, never our clock) with `DealChange`, which
  `endedDeal()` writes for whoever edits or archives a package or membership.
  `dealOf()` is the one list of what the deal is. A place keeps the price of its hold.
- A membership bought ahead starts early only by its holder's choice
  (`startTodayUntil()` in `money/passes.ts`); nothing moves a pass by itself. With
  `bringLater` the later ones of that plan follow back to back (`broughtForward()`).
  A pass never moves past a booking it already pays for: its holder cancels or
  moves that booking first (owner decision, 2026-12-07).
- Someone no longer on the team has no access to edit: only bringing them back
  changes it, and that goes through `assertMayChangeAccess`. Whoever changes the
  team is read again under `lockTeam()` (`teamManager()`), for invitations too.
- Without PLAYERS an email matches a search only when typed in full
  (`emailSearch()` in `access.ts`), in Sales and in the staff player search.
- A live club keeps what approval required while anyone has a booking ahead or
  money with it: `keepsWhatApprovalRequired()` in `clubs/settings.ts`, called
  around any edit that can take it away, under the club row then the outlet.
- A message may name a club's page; `openHref()` in `notify.ts` turns that into
  `/wallet` while the club is not live. Never link a player to `/c/<slug>` any
  other way.
- `notify()` and `recordAudit()` belong in the same transaction as the change.
  The audit row's `resourceType` decides who may read it (`historyFor()`).
- Every route is listed with its audience in `tests/access-matrix.integration.test.ts`,
  which fails for a new one until it is added. A route that sends messages, calls
  a provider or stores files has a `personRateLimit()`: limits per network
  address alone do not stop anyone with many addresses. Money routes that email
  someone or call Stripe have one too; reading a club's Stripe status is not limited,
  asking Stripe again is.
- Payments, orders, credits, payouts and audit rows are never deleted. Reverse.
- An unverified email is only a login name. Never grant access or link a record
  because an unverified address matches. Confirming an address, or an email change,
  needs both the emailed link and that account's own session.
- Sign-in counts wrong passwords per account per network address (10) and per
  account (50) an hour; a password reset clears both. Issuing a session rechecks the
  password under the account lock. A map save locks the club row (`FOR NO KEY UPDATE`,
  never `FOR UPDATE`, which would block bookings' foreign keys), then the outlet.
- Comments say why. Keep files small enough to read in one go (aim under 400
  lines) and named after what they own.

## 3. Interface rules

- Plain words: "membership" for a pass, "credits", "free", "booked". No jargon,
  ids or status codes on screen. Say what happens next and what it costs before
  someone confirms.
- Build from `components/ui` and the colour tokens in `globals.css`. Club pages
  set `brandStyle(club.brandColor)` on one wrapper and use `brand`, never hex.
- Works at 390px, by keyboard and with a screen reader. Every field uses
  `Field`. The map always has a list beside it that does the same job.
- Every page handles loading, empty, error and "someone took that time".
- Public pages set a title; signed-in pages set `robots: noindex`. A new public
  page goes in `PUBLIC_PAGE_PATHS`.
- Stripe and the map editor load on demand, not with every page. So does the QR
  code (`lib/qr-code.ts`): draw it in the browser, never through a service, because
  it holds a secret.
- Every shell starts with `SkipLink`, and its target has `tabIndex={-1}`.
- Club tools are for owners and staff (`usesClubTools()` in `lib/session.tsx`). Someone
  who only coaches is sent from any `/manage/<slug>` address to `/coaching`
  (`coachingHref()`), which shows the same club screens under `ClubRoleProvider`. A new
  coach screen goes in its tabs, not only in the club-tools menu.
- A club account (`runsAClub()`: owner or staff somewhere) works in the club workspace: an ink
  sidebar on wide screens, an ink top bar and a bottom bar of daily tools plus More on phones.
  It never sees the player menus: `/` sends it to `clubWorkspaceHref()`, and on player pages
  (its own club page, say) the header only offers the way back (owner decision, 2026-12-08).
  Someone who only coaches keeps the player site and Coaching.
- Clubs come in through their own pages: `/for-clubs`, `/for-clubs/signup` (You → Your club → Confirm
  email when Courtly can send one) and `/for-clubs/login`, in `ClubAuthShell`, never the player header.
  Both sign-ups share `useSignup`/`SignupFields` and both sign-ins `useLogin`; only where they go differs.
  Club sign-in goes to `next`, else `clubSignInDestination()` (the club's workspace), else says the
  account runs no club. A club typed before the email is confirmed waits in that tab for that account
  (`keepClubDraft()`), never with a password. `/create-club` redirects to the club sign-up.
- Both shells carry the one `AccountMenu` (`shell/account-menu.tsx`) and Sign out. A player's
  lists their bookings, credits and Coaching; a club account's lists its clubs, account settings
  and notifications. Put a link for everyone there, not in one shell only.
- On a touch screen every control is 44px under the finger: `Button size="sm"` and
  `CheckRow` grow by themselves; a link standing alone takes `tap`, a link inside a
  row of text `tap-around` (`globals.css`). Tables on a map are the exception,
  because the list beside it does the same job.
- A bar fixed to the bottom of a phone takes `keyboard-away` (`globals.css`): iPhone
  Safari keeps it above the keyboard, on top of the form. A panel that fills the
  screen and has boxes to type in renders `AboveKeyboard` from `ui/dialog.tsx`.
- A dialog people type in also tells `useUnsaved`: `FormDialog` and `useKeepTyped`
  do. Back never closes a dialog; it leaves the page and asks first. When an action
  removes the row it was pressed in, the focus goes to what was around it
  (`giveFocusBack`), never to the top of the page.
- Two small boxes side by side use an `auto-fit` grid measured in rem
  (`calendar/when-fields.tsx`), so enlarged text stacks them instead of hiding
  their values.
- A form for something the whole team can edit uses `useItemForm`
  (`setup/use-item-form.ts`), never the live list behind it.
- What a player has chosen lives in the address, so it survives signing in.
  Names and ages of guests never do: `lib/booking/guest.ts` keeps them in the tab
  until booked or signed out. Anything that signs a person out calls `forgetGuest()`.
- Only a 401 means signed out. Use `SessionLoading` where a page waits for `me`; it
  shows an outage. Every dialog panel is `DialogContent` or `DialogPanel`, which give
  the focus back. `border-brand` and `outline-brand` are the club's colour, or dark
  ink when that is too light: use them, not `--brand`, for a choice, an edge or focus.
- The page uses `viewport-fit=cover`, so `env(safe-area-inset-*)` is live: anything fixed to a
  screen edge pads itself for the notch and home bar (the bottom bars and `DialogContent` sheets do).
  On a phone, a choice whose confirm step sits far below the list gets a `BookingBar` that leads
  down to it (`Review` in `booking/move-booking.tsx`). Search boxes and filters a desk returns to
  live in the address (`manage-money/use-address-value.ts`), so Back and reload keep them.
- `StartAtTop` in the root layout makes every opened page start at its top.
- A form with its own Save calls `useUnsaved(changed)` from `shell/unsaved-guard.tsx`,
  and a settings form sends only what changed (`useEdits`). A dialog people type in
  spreads `useKeepTyped().guard`. A date box in the calendar is `calendar/date-input.tsx`:
  a controlled `type=date` loses what people type.
- A form that stays open after saving goes on from what the API answered
  (`afterSave()` in `use-item-form.ts`). A settings section uses `useSection`, which
  shows what is saved now and offers to cancel after a refused save.
- A table is called by its tier and number, "Normal Table 4", everywhere
  (`tableName`, also in `backend/src/money/format.ts` for emails). Several tables
  are each named that way (`tablesName()`, `tableText()`); only a calendar block too
  small for that uses `tableShort()`.
- Bottom sheets keep the focused field above the iPhone keyboard (`ui/dialog.tsx`).
  On phones a grid with breakpoint columns starts at `grid-cols-1`, and a name in a
  flex row uses `wrap-anywhere`, so long names and 200% text never scroll sideways. The map and the list always offer the same choice.
- The price shown while choosing is a preview of `backend/src/pricing.ts`, and a
  test keeps the two equal. The quote decides.
- Times read "7:30 pm" on screens and in emails (`time`, `clubWhen`, `clubSpan`).
- A person's own booking is never "taken": `decide()` answers `ALREADY_YOURS`. So does
  the last class place held for them until they pay.
  Pass `moving` (the place) to the slot lists and the quote when moving one.
  A booking the club made free keeps its length when its player moves it, and a free
  table keeps its kind (`keptTier()` in `bookings/target.ts`). Slot lists given `moving`
  offer that kind and let the player keep a length the desk chose outside the usual limits.
  One sold at a counter price is brought up to the list price by a move.

## 4. Working here

- Node 22 first on PATH. Install with `npm ci` in `backend` and `frontend`.
- Local PostgreSQL 17, no Docker. Use your own database, never a shared one:
  tests write to whatever `DATABASE_URL` names.
- `npm run db:migrate --prefix backend`, then `npm run db:seed` gives
  `/c/sample-club` and the logins it prints. API on :4000, site on :3000.
- Run only tests for what you changed, plus `tsc` in both packages. Backend:
  `npx vitest run --no-file-parallelism tests/<file>`. A rule about money, time or
  access gets an integration test against PostgreSQL; a pure helper gets a unit
  test; something a person does on a page gets a Playwright journey in
  `frontend/e2e`. CI runs everything.
- The live database is PostgreSQL 18, so back it up with a `pg_dump` of that
  version. An older one fails and leaves an empty file.
- The site imports only *types* from `backend`. Vercel installs just the site's
  packages, so a real import from `backend/src` breaks its build. Tests may
  import it; `tsconfig.build.json` keeps them out.
- Strange type errors from `frontend/.next` after changing branches are old
  generated files. Delete that folder.
- A production build over plain http shows unstyled in WebKit (it upgrades to
  https): strip the `Content-Security-Policy` header in the test, or use `next dev`.
- `validation-words.ts` holds the default sentences for refused input. Zod counts an
  emoji as one character, so password minimums use `value.length`.
- `overrides` in `backend/package.json` patch packages inside Prisma 6. Remove them
  when Prisma is upgraded. Use `npx npm@11 install` to change vitest: npm 10 installs
  that lockfile but crashes when it works it out again.
- Schema changes are new migrations. Never edit one that has been released.
- Commits use `domksj23@gmail.com` as author and committer. The repository is
  public: no secrets, and no real people's details.
- `.github/workflows/ci.yml` runs security checks, backend and frontend tests,
  builds, and browser journeys. The CodeQL "missing CSRF middleware" alert is a
  known false alarm: the origin check and SameSite cookie do that job.

## 5. Hosting and external accounts

Courtly must cost nothing to host (owner decision, 2026-12-04). The GitHub
repository `dominopizzaaaa/courtly` is public, so never commit or paste
credentials into it, its issues, its pull requests, or its CI logs.

| Part | Where |
| --- | --- |
| Website | Vercel project `booking-website`, root `frontend`, region `sin1`, `https://booking-website-xi.vercel.app` |
| API | Vercel project `courtly-api`, root `backend`, region `sin1`, `https://courtly-api.vercel.app` |
| Database | Neon `courtly-db`, free plan, Singapore, provisioned through the Vercel Marketplace and connected only to `courtly-api` production |
| Background jobs | After a request, once 30 minutes have passed (`api/index.js`), and every hour by 24 daily Vercel crons in `backend/vercel.json`, for when nobody visits. `/api/health` shows `backgroundJobs.lastFullPassAt`: older than about an hour means the schedule is not reaching the API. `.github/workflows/background-jobs.yml` is an extra that GitHub often skips |
| Payments | Courtly's own Stripe sandbox; see below |

- Pushing `main` deploys the website to production. The API is **not** connected
  to GitHub and is deployed by hand. The owner has approved releasing Courtly
  work once checks pass; not live Stripe keys, spending, or deleting data.
- **Release order:** prepare the release on a clean checkout based on
  `origin/main`. For API changes, run `vercel deploy --prod` in `backend`
  (its build migrates the database). Confirm `"schema":"ready"` and any new
  capability at `/api/health` through both the API and website domains before
  pushing or merging to `main`. Then check the changed feature on the live site.
  The Vercel CLI is at `~/.local/share/vercel-cli/node_modules/.bin/vercel`.
- The original Railway project was deleted on 2026-10-29 with its database; no
  backup was found. `backend/railway.toml` remains for
  hosts that keep a process alive. Do not recreate Railway services: they cost
  money, and the Railway account holds other products.
- `backend/api/index.js` is the Vercel entry point and `src/index.ts` the
  long-running one. Vercel freezes a process between requests, so
  timers never run there. `background-jobs.ts` runs one pass of every job behind
  `CRON_SECRET` or after a request when one is due, and a successful write also runs
  the jobs marked `afterWrites`.
  **Add repeated work to an area's `jobs.ts`; nothing else needs wiring.** One that
  calls a provider starts no new call after `until`: Vercel ends the function at
  60 seconds and the other jobs need their share. It gives back what it claimed
  but did not reach, so the next run can take it at once.
- `CRON_SECRET` must match in the `courtly-api` environment and the GitHub
  Actions secret. Vercel's free plan allows each cron once a day, so there is one
  per hour. Never depend on the GitHub schedule: it had not run once on its first day.
- Production builds of `courtly-api` migrate over `DATABASE_URL_UNPOOLED`.
  Runtime uses the pooled `DATABASE_URL`, so use only transaction-scoped
  advisory locks (`pg_advisory_xact_lock`), never session-scoped ones.
- Neon's free plan allows a limited number of compute hours a month and sleeps
  when idle. Do not poll the database on a short schedule.
- Vercel's free plan is for non-commercial use. Taking real payments needs a
  paid plan or another host first: **OPEN**, owner decision.

**Stripe: never mix Courtly with the owner's other product.** The default
Stripe CLI profile on the owner's Mac (`~/.config/stripe/config.toml`) belongs
to a different product, RallyOne.

- Never run bare `stripe` for Courtly. Use `scripts/courtly-stripe.sh <args>`.
  It uses `~/.config/stripe-courtly/config.toml` and stops unless the key
  belongs to Courtly's account.
- Never run `stripe login` without `--config` and `--project-name courtly`,
  never choose a RallyOne account, sandbox, or "Test mode" for Courtly, and
  never copy keys, webhook secrets, customers, or connected accounts between
  the two products.
- Courtly has its own Stripe login and live account, `acct_1UioyDE37JOsQjtV`
  (Singapore, not yet activated), although RallyOne Pte. Ltd. runs both
  products. Testing uses its sandbox, `acct_1UinyaE96vs7QYvC` (SGD).
- Production runs `PAYMENTS_MODE=stripe` with the sandbox's test keys, approved
  by the owner on 2026-12-04. No real money can move. Before live keys: GST and
  the paid-hosting decision are still **OPEN**, and the owner must ask for it.
  Clubs can connect their own accounts; README "Stripe configuration" lists the
  Dashboard, webhook and environment settings.
- The CLI login holds no API key. It can make API calls and forward webhooks,
  but a deployment and the browser card form need real keys from the Dashboard.
- Email uses Courtly's own Resend account, sending from `courtly.rallyone.sg`.
  Its DNS records live with `rallyone.sg` at Exabytes: never edit RallyOne's
  `mail.rallyone.sg` records for Courtly.
- Live keys need the owner's explicit request and the existing legal and
  commercial gates.

**Google Calendar.** Google Cloud project `courtly-516711`, owned by
courtly.sg@gmail.com, free and without billing. It is published but not verified
by Google, so people see a warning when they connect and only 100 people ever
can. Never put it back to "Testing": Google then ends every connection after 7
days. Asking for verification needs a domain Courtly owns, so it waits for one.
A new site address needs its callback added to the project's web client.
Busy times are trusted for 150 minutes, longer than two hourly passes can be
apart; a test ties that to `vercel.json`.

**Operators.** `ADMIN_OPERATORS_JSON` and `ADMIN_SESSION_SECRET` on `courtly-api`
hold the owner's `/admin` login. The readable copy is on the owner's Mac in
`~/.config/courtly-operator`, never in the repository.

**Old data.** The database still holds the test data from before version 5 in the
schema `legacy_20261204`. Nothing reads it.


## 6. Legal and payment gates

- Policies live in `frontend/src/content/policies.json`. The version names the
  text (`2026-12-08.2` is the second set that day) and `effectiveDate` is the day.
  Their version and
  content hash are repeated in `frontend/src/lib/policies.ts`,
  `backend/src/legal-policy.ts` and `backend/src/payments/compliance.ts`; tests
  fail when they disagree. Production sign-up and checkout stay closed until
  `LEGAL_DOCUMENTS_APPROVED_VERSION` and `_HASH` match, so changing a word needs
  the owner's approval and new environment values at release.
- Clubs are the sellers and own refunds, disputes and tax. Courtly (RallyOne Pte.
  Ltd.) only provides the platform, takes no fee and excludes liability as far as
  the law allows. Keep the carve-outs for negligence causing death or injury,
  fraud and mandatory consumer rights.
- Live checkout also needs `PAYMENT_COMMERCIAL_APPROVED_VERSION`. GST treatment is
  **OPEN**. Marketing email is switched off in code.
- `docs/compliance/` is the Singapore operating register. Unknown facts stay
  marked `OPEN` or `BLOCKED`.

## Changelog

### 5.27.1 — 2026-12-09

Bug-fix release. Booking moves keep club-free lengths and check prepaid coach tiers.
Players can find times at the length the desk booked for them.
Coach tier edits clear retired bundle offers and detect when someone else set
an hourly price first. Coaches without booking desk access can create 1-1s up
to the club's longest booking. Confirming the email in another tab during club
sign-up no longer lets the same club be made twice, and signing out forgets the
club typed. A calendar drag that fails closes its dialog and says why. Staff
screens say prepaid 1-1 time comes back, not one session.

### 5.27.0 — 2026-12-09

Mobile pass in phone browsers (Chromium and WebKit, 320–430 wide, plus tablet and desktop).
The page reaches an iPhone's edges, so sheets and bars keep clear of the home bar and the notch.
Moving a booking on a phone shows a bar with the new time that leads down to Move. A wrong or
old link to a booking or payment says it can't be found instead of offering Try again. Account
details show errors beside the box. Sign-in, sign-up and club sign-up fit 320px with large text,
and Back asks before dropping a half-typed sign-up. Coaching tabs fit 320px, the calendar's
controls take two rows, and the Players search and Sales filters survive Back and reload. The
account menu closes with Escape in Safari.

### 5.26.2 — 2026-12-08

Coaching bundle sales and setup are retired. Players pay the coaching rate with
club credits and can still use hours or sessions they bought before sales ended.

### 5.26.1 — 2026-12-08

Club pages link to prepaid 1-1 hours. Players can see what each coach tier
sells and buy it with club credits before picking a lesson time.

### 5.26.0 — 2026-12-08

Clubs have their own side (owner decision). Owners and staff work in a club workspace: a deep
ink sidebar with the club's name, status and a switcher on wide screens, and a bottom bar of
Today, Calendar, Tables now, Players and More on phones. They no longer see the player menus
(Clubs, My bookings, Credits, Coaching); `/` opens their club, or `/manage` lists several. Clubs
come in through `/for-clubs`, with its own sign-in and a sign-up in steps (you, your club, then
confirming the email where needed). `/create-club` leads there.

### 5.25.1 — 2026-12-08

A club's home page is compact, after a player found it too spread out: a shorter hero,
tighter sections, and on wide screens prices, classes and coaches beside a column with
where to find the club, how to ask it and coaching there. Price rows keep the name and
price on one line on phones.

### 5.25.0 — 2026-12-08

Coaches and the desk booking a 1-1 for a player see what the player's prepaid 1-1 time
for that coach's tier holds and what the booking needs, also when it isn't enough
(owner decision: coaches see packages, never credits). Policy set `2026-12-08.2`, approved
by the owner: the Privacy Notice says so.

### 5.24.0 — 2026-12-08

Coaches and the booking desk can pay a 1-1 with the player's prepaid 1-1 hours when they
cover the whole session for that coach's tier; otherwise the player's credits pay all of
it, and without enough credits it can't be booked. A coach booking a table at a club they
coach at is asked whether they're coaching a player, and can book it as a 1-1 instead. A
1-1 paid with prepaid hours can be made longer or shorter when moved, taking or giving back
hours. Policy set `2026-12-08.1`, approved by the owner: 1-1s are booked and moved at once
after confirming with the coach, bookings can change length, and prepaid 1-1 hours have
their own terms.

### 5.23.0 — 2026-12-08

1-1 coaching no longer waits for the coach. A player ticks that they checked with
their coach and the 1-1 is booked at once; moving one works the same way, and the
coach is told. Players can make a table booking or an hourly 1-1 longer or shorter
when they move it, paying the difference in credits or getting it back. Staff drag
any booking on the day calendar to another time or table and drag its edge to change
its length; coaches do the same with their own 1-1s, ticking that their student
agrees, and tick the same when they book a 1-1 for a player.

### 5.22.0 — 2026-12-08

Coaches work from a Coaching page in the main menu (on phones, at the top of
Account): requests to answer, next sessions, booking a 1-1, calendar, pay and
coach card, for each club they coach at. Someone who only coaches no longer sees
the club tools; links to them, including in emails, open Coaching instead.

### 5.21.0 — 2026-12-08

Players can press "Ask to coach here" on a club's page, with a note. The club's
team accepts or declines under Coach requests on Coaches and staff; accepting
makes them a coach with no other access. A declined person can ask again after
30 days, and anyone can take a waiting request back.

### 5.20.0 — 2026-12-08

The player site and club tools share one account menu with every club's tools, my
bookings, credits, account settings and Sign out, so club tools no longer hide
the account and sign-out. Coach tiers list from the dearest hourly price down.
The team page shows each coach's tier and pay, or what is missing before players
can book them, and the account page explains how to become a club's coach.

### 5.19.0 — 2026-12-08

1-1 coaching is priced by the hour. Each coach tier has an hourly price, players
choose how long to book, and tiers can sell prepaid hours (for example 10 hours
for 900 credits); a booking uses its own length from the bundle. Club setup no
longer has 1-1 session types; older types, bundles and bookings keep working.
Coach pay sets each coach's hourly rate for 1-1 and for group classes, records the
rate on each booking, and shows the hours owed.

### 5.18.2 — 2026-12-08

The coach-tier form keeps its save action visible, groups available coaches
and shows the player's savings as staff enter a bundle price.

### 5.18.1 — 2026-12-08

Coach tiers report a temporary outage when the website is ahead of the API.
API readiness reports whether the deployed API supports coach tiers.

### 5.18.0 — 2026-12-08

Clubs can name their own coach tiers, set a shared 1-1 price for each tier
and sell optional session bundles for credits. Players use the prepaid
sessions at checkout and can see how many are left in their wallet.

### 5.17.1 — 2026-12-08

Routine booking, credit top-up and refund notifications are shorter, including
ones already in the list. Press a booking confirmation, acceptance or reminder
to see the address on that booking.

### 5.17.0 — 2026-12-07

Signed-in players can see their credit balance for the current club in the
header of every club page. Pressing the balance opens their wallet.

### 5.16.0 — 2026-12-07

Players booking a table see the club's map and the numbered list together on
every screen, phones included, and can press a table on either. Staff booking and
moving forms show the outlet's map too, where tables can be pressed as well as
chosen by number.
### 5.15.1 — 2026-12-07

Fourth QA round, phones with real keyboards (iOS Simulator Safari, Android emulator
Chrome, WebKit). The player's bottom menu no longer floats over a form on iPhone;
the map editor keeps a table's number above the keyboard; the operator's privacy
form no longer zooms; Back asks before dropping a typed staff booking or setup
form; the focus stays beside an answered request or a reviewed club.

### 5.15.0 — 2026-12-07

Policy set `2026-12-07.1`, approved by the owner: the legal text says credit top-up
instead of package and no longer says a club may limit credits to some activities.
The terms are at `/legal/top-up-terms` and club setup at `/manage/<slug>/top-ups`;
the old addresses redirect. The setup checklist and the Stripe description say
top-up too.

### 5.14.0 — 2026-12-07

Credits cover any booking at their club. Restricted offers are retired and
existing credits keep their amount and expiry. Players see one balance and
credit top-ups by amount and price. Original purchases and receipts stay in
the payment history.

### 5.13.0 — 2026-12-07

Clubs sell credit top-ups. Players can use eligible credits or pay for one booking
at checkout. New top-ups cover all bookings at the club by default.

### 5.12.0 — 2026-12-07

Clubs publish themselves once required setup is complete, including previously
pending clubs. The disabled Publish club button explains missing setup on hover
and keyboard focus. Operators still suspend and restore clubs.


### 5.11.0 — 2026-12-07

Club maps can show fridges and clearer chair drawings. Staff can resize admin
areas on the map or enter their length and breadth.

### 5.10.0 — 2026-12-07

Club maps can show table tennis dividers, chairs and admin areas. Credit
packages have a separate optional step in the club setup checklist.

### 5.9.1 — 2026-12-07

Fourth QA round, phones. Small buttons, tick boxes, menu and footer links and links
standing alone are 44px on touch screens; with enlarged text the time menus of
staff bookings and opening hours, the club search and the order page stay
readable; the staff player page names tables by kind.

### 5.9.0 — 2026-12-07

Owner decisions of 2026-12-07, second part. A payment Stripe took before the club
changed or stopped selling a package or membership is honoured on the terms it was
sold, however late the news arrives; later ones are refunded as before. Starting a
waiting membership today now asks whether the ones behind it come forward too.

### 5.8.0 — 2026-12-07

Owner decisions of 2026-12-07. A membership bought ahead can be started today by
its holder when the one before it is refunded or taken back; it keeps its length.
An open purchase no longer keeps an old price: after the club changes or stops
selling a package or membership, an unpaid order for it cannot be paid, and money
that still arrives is refunded. A booking the club made free stays on its kind of
table when its player moves it.

### 5.7.0 — 2026-12-07

Fourth QA round, access and setup. Nobody can write access onto someone who left
the team; the desk's player search no longer spells out emails; a burst of emails
and calendar copies leaves in one pass; a hold that ran out no longer blocks
removing its table, closing its outlet or releasing its coach; a coach's Google
busy times hold through a quiet hour; settings say what someone else saved and
offer to cancel; a coach can save their page twice. Owner decisions, 2026-12-07: a
suspended club's messages keep going without a link to its hidden page, and a live
club keeps what it needed to go live while anyone has a booking or money there.

### 5.6.0 — 2026-12-07

Fourth QA round, money. Only the owner connects the club's Stripe account (owner
decision, 2026-12-07). A payment success is never dropped; simultaneous Dashboard
refund events are both recorded; a refund refused after its sender stopped waiting
tells the club; a refund on its way when the club disconnects or replaces Stripe is
closed as unknown instead of staying pending, never returning both money and
credits; a cheaper move during a refund that fails returns its difference, also
after a late cancellation.

### 5.5.2 — 2026-12-07

Fourth QA round, bookings. Moving a series is no longer stopped by a lapsed request
to a stand-in coach elsewhere; a no-show taken back pays the coach again whatever
the rule is now; staff cancelling for a player reads the clock after the lock; a
weekly booking longer than a week says so; the last class place held for you reads
as yours to pay for; a named table of another kind is quoted as itself; times
outside 2000–2199 are refused instead of failing; saving a booking unchanged no
longer sends a player back to review a cancellation.

### 5.5.1 — 2026-12-06

Phone fixes from using the site on an iPhone simulator, Android and narrow
browsers: the keyboard no longer hides the field and button of a bottom sheet
("Sign in again", staff booking forms); Today, Tables now, the club menu, request
answers and setup pages fit 320px, long names and 200% text; small links are 44px
tall. The staff calendar names tables by kind, and a request whose hold ran out no
longer offers Accept or Decline.

### 5.5.0 — 2026-12-06

Third QA round, second part. Confirming an email or an email change needs the
account's own session as well as the link, so nobody can take an address by signing
up with it. A sign-in racing a password reset leaves no session. Invitations, privacy
requests, calendar and team changes have per-person limits, invitations stop working
when their sender can no longer give that access, and a stranger at one address can
no longer lock someone out. Club settings refuse to overwrite what someone else just
saved; approval checks the submission list again; operators can search and page the
club list. Email keeps moving when the provider limits or refuses Courtly, and goes
first in every background pass; health shows when the last pass ran. Maps and price
archiving take turns, removed pictures stop showing within an hour, schema health
checks every rule the code relies on, and no list pages from someone else's row.

### 5.4.2 — 2026-12-06

Third QA round. A refund Stripe refuses gives back exactly what it took, also
after an earlier refund, and money from a booking cancelled while it was on its way
becomes credits, which the player and staff are told; money that paid for nothing
never does. Expired credits stay expired when a booking returns some; receipt
numbers use the club's date. A coach can accept a 1-1 move over expired holds and
their own Google busy times; an unanswered move stops counting at once. Giving a
late 1-1 back keeps the coach's pay, attendance no longer undoes a money decision,
coach and parent reminders survive another place ending, booking jobs keep to their
time, and several tables are named by kind. Money routes that email or call Stripe
are limited per person.

### 5.4.1 — 2026-12-05

Pre-launch QA corrections: cancellation confirms the current return, player moves
check the booking that was reviewed, and staff refunds and class additions carry
a retry key. Deadlines are checked after schedule locks, and classes remain
discoverable beyond table advance limits. Turning on MFA ends older sessions;
security-change notices have account and recipient budgets. Explicit sign-out
forgets guest drafts across tabs. Forms, club colours and map numbers meet their
contrast thresholds, auth pages have skip links, and the example map has a list.
The implementation and focused verification receipt is in `docs/QA_FIXES.md`.

### 5.4.0 — 2026-12-05

Every booking asks who it is for; a class only wants a name, because Courtly never
checks ages. A club can take one person out of a class in its own name, always for
everything back. Two people setting up one club no longer undo each other's prices,
hours, packages, access or coach cards. Signing out of `/admin` ends the session on
the server, two-step sign-in shows a QR code, and every shell has the same skip
link. Zod 4, and no open package advisories.

### 5.3.0 — 2026-12-04

Fixes from a pre-launch check of the whole product. Places keep the cancellation
limit they were booked under; clubs without online payment say how to pay before
sign-up; background work runs every hour; retries after a lost answer never book,
sell or give credits twice; people stay where they were when a session ends; maps,
settings and series changes no longer overwrite each other; privacy requests reach
the operator; and keyboard, zoom, iPhone and light-colour problems are gone.

### 5.2.2 — 2026-12-04

Using the site runs any background work that is due, because GitHub's timer never fired.

### 5.2.1 — 2026-12-04

Version 5 is live. Connecting Google Calendar copies existing bookings at once.

### 5.2.0 — 2026-12-04

Added a start here guide, where to go for each task, the words that differ
between screens and code, and the release order.

Club side, after using it end to end: the team can open the club page before it
is live, weekly bookings can leave out clashing or closed dates, the calendar
shows closures and cancelled bookings, Sales shows what was taken, and operators
see a club's page before approving it.

Fixes from using the whole player side: "any free table" is the cheapest one at
that time, a booking can move by half an hour, a parent can add a child to a class
they joined, coming back from payment says the table is yours, alerts and emails
name tables fully and give the address and the last free moment to cancel.

Security and correctness review of the whole backend. Corrected what comes back
after refunds and moves, coach pay for a late cancellation that was forgiven, and
races with a payout or a leaving coach. Players can only be added once a club is
live, the club's history shows each person their own part, limits count per
account, and large clubs' calendars, open dates and sales files work.

### 5.1.0 — 2026-12-04

Added the player site: home, club directory, club pages, booking a table, class
or 1-1, my bookings, sign-up, account and notifications. New policy set
`2026-12-04.2`; the Child Privacy Notice became part of the Privacy Notice.

Bookings: availability, player and staff booking, requests, moves, reminders,
calendar sync for places, and the Today, Calendar and Tables now screens.

Club setup: creating a club, its page, map editor, prices, classes, packages,
memberships, team, invitations, and the operator console that approves clubs.

### 5.0.0 — 2026-12-04

Rebuilt around clubs with tables. One account per person with club roles,
replacing the student, coach and club account types. Credits, packages,
memberships, table tiers with a drawn floor map, class timetable, 1-1 requests
and coach pay. Removed chat, feedback, waiting lists, Family accounts, training
groups, demo workspaces and the old booking model. The database starts again
from one migration.
