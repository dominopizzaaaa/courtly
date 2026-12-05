# Pre-launch QA fixes and verification receipt

2026-12-05 · branch `fix/qa-launch-20261205` · Courtly 5.4.1

Release recommendation: ready for release review within the tested scope. All
16 unique confirmed audit defects are fixed and verified locally. SEC-004 is a
retained duplicate; the additional OBS-001 failure now passes. No audit blocker
remains in this patch. No deployment or production data change was performed.

The [original audit](/Users/dominopizzaaaa/Developer/courtly-qa-2026-12-05/launch-report.md)
retains finding IDs, full reproduction steps, severity and coverage limits. The
[final evidence report](/Users/dominopizzaaaa/Developer/courtly-qa-fixes-2026-12-05/fix-report.md)
links logs, before/after screenshots and independent API reproductions. Local
verification does not certify external delivery, hardware or every route/role.

## Finding outcomes

| Finding ID | Status | What changed | Verification evidence |
| --- | --- | --- | --- |
| FLOW-001 | Fixed and verified | Refresh cancellation details on opening; clamp stale credits at deadline; require reviewed revision/return and recheck under lock | BR, UI, API: two real cutoff crossings; stale confirmation 409 with booking preserved; explicit late confirmation returns zero |
| FLOW-002 | Fixed and verified | Stable refund key and durable result receipt; completed replay returns the same refund; incompatible reuse conflicts; pending worker continues | SR, RR, UI, API: CARD fake-provider and COUNTER replay/concurrency; lost browser answer; one persisted S$10 refund after identical retries |
| FLOW-003 | Fixed and verified | Claim walk-in action before seat/money changes; return original result; retain UI key after ambiguous error | SR, UI, API: one seat and sale on retry, including last seat; new key allows deliberate second addition |
| FLOW-004 | Fixed and verified | Class timetable validates calendar dates independently of table advance limits | BP, UI: class 29 days beyond table limit discovered by deep link, refresh and paging, then booked and persisted on desktop/phone |
| FLOW-005 | Fixed and verified | Share earliest move-answer deadline with sweep; reject expired moves under schedule lock | BR: unswept expiry and crossing expiry while waiting for an actual PostgreSQL advisory lock both refuse and preserve old time |
| FLOW-006 | Fixed and verified | Revision binds move to reviewed state; conflict refreshes current booking before reconfirmation | BR, UI: stale equal-price move refuses; newer stored time retained; fresh confirmation works on desktop/phone |
| SEC-001 | Fixed and verified | MFA activation revokes other sessions; session issuance and sensitive mutations recheck assurance inside shared transaction lock | AS: old cookie jars and cached in-flight context cannot replace factors or disable new MFA; enrollment session and normal MFA browser journey work |
| SEC-002 | Fixed and verified | Persistent six-change/hour person and normalized recipient budgets, atomic with mutation and notice | AS: bypass off, six changes/six notices, next 429 without mutation or mail; recipient budget survives person-counter reset; recovery still works |
| SEC-003 | Fixed and verified | Successful reset/email-change/logout and explicit cross-tab sign-out clear guest drafts; expiry retains only same-person draft | GS, UI: success/failure cleanup pairs, same/different-account reauth, cross-tab sign-out including waiting reauth tab |
| SEC-004 | Duplicate of UX-005 | Shared AuthShell fix | Same skip-link checks as UX-005 |
| SEC-005 | Fixed and verified | Frontend/backend require 6–15 phone digits while accepting ordinary formatting | PI, GS, UI: punctuation, short/long and alphabetic inputs refuse; formatted phones and Unicode names work |
| UX-001 | Fixed and verified | Separate `#75816f` control-border token; preserve error/focus/disabled states | VC, UI: at least 3.66:1 on shared surfaces; signup normal/error/disabled and no horizontal overflow at 320/390px |
| UX-002 | Fixed and verified | Choose normal-text foreground reaching 4.5:1, including black for middle tones; preserve button fill on hover | VC, UI: reported greys now 5.24:1/6.08:1; all greys and RGB grid; actual hover/focus paints; grey-brand screenshot |
| UX-003 | Fixed and verified | Map number foreground and outline adapt to tier colour | VC, local DOM/screenshot: white tiers have dark numbers/edges; free/selected/busy/blocked render cases pass |
| UX-004 | Fixed and verified | Upfront required instruction and native required semantics; retain custom inline errors and first-error focus | UI: required semantics, empty submit/errors at 320/390px; real valid signup/account journey |
| UX-005 | Fixed and verified | AuthShell starts with SkipLink and focusable main target | UI: first Tab/Enter reaches main on signup/login/forgot/reset and both email confirmation pages |
| UX-006 | Fixed and verified | Hero map has adjacent keyboard list sharing selection/taken state | UI: Enter/Space map/list parity and taken controls at 320/390px; axe/reflow and screenshots |
| OBS-001 | Fixed and verified | Explicit sign-out overrides pending reauthentication and ends its retry | UI: original final redirect passes for server revocation and cookie clearing; dedicated sign-out-during-reauth regression passes |

SEC-002 retains essential security notices for an unverified login address. The
budget refuses the next change rather than suppressing an alert after a change
has happened. Recovery remains possible at the limit.

## Focused gate receipt

Node 22.23.2, own disposable PostgreSQL 17, real Express API and production-built
Next.js on dedicated ports. Sample/synthetic accounts only. Email captured;
browser payments disabled. CARD integration tests use the existing fake provider.
No external email or payment call was made.

| Receipt | Focused check | Result |
| --- | --- | --- |
| BR | `backend/tests/booking-review.integration.test.ts` | 8 passed, including three actual lock-wait deadline regressions |
| SR | `backend/tests/staff-retries.integration.test.ts` | 14 passed: serial/concurrent receipts, CARD/COUNTER, worker continuation, last seat, incompatible key reuse, deliberate new action |
| RR | `backend/tests/refund-replay.test.ts` | 5 passed |
| AS | `backend/tests/account-security.integration.test.ts` | 10 passed against PostgreSQL; quota bypass explicitly off in budget regression |
| PI | `backend/tests/person-input.test.ts` | 8 passed |
| Nearby backend | `bookings-player`, `bookings-staff`, `card-booking`, `money-limits`, `at-the-same-moment`, `database-rules`, `money`, `register` integration files | 110 passed |
| BP / VC | Frontend `booking`, `brand`, `floor-map-contrast` files | 64 passed |
| GS | Frontend `account-sign-out`, `api`, `account-security`, `security-config` files | 37 passed |
| UI | Selected player-booking/account/staff-bookings cases; focused staff-retries, ux-accessibility and booking-review files | 32 passed: desktop Chromium and 390px Chromium phone emulation; exact commands/logs in final evidence report |
| API | Independent built-API cutoff/Add/refund reproduction | Each passed 2/2; persisted results reread |
| Types | Backend `tsc --noEmit -p tsconfig.json`; frontend `npm run typecheck` | Both passed |
| Build | `npm run build` in backend and frontend | Both passed; integrated builds used for browser checks |
| Static | `npm run security:static`; `git diff --check` | Passed; neither package defines a lint script |

155 distinct backend tests, 101 frontend tests and 32 browser cases passed.
The booking-review rerun is not counted twice. No whole suite/release gate ran.

## Coverage delta

Each Pass applies only to the scenarios recorded here. The broader original
audit's untested routes and roles remain untested unless exercised below.

| Route/workflow | Role | Browser/device or method | Scenarios | Status |
| --- | --- | --- | --- | --- |
| Public table → sign-in → booking → cancel | Visitor/player | Chromium desktop/390px emulation | Guest booking, price, persisted confirmation, credit return, lost-answer reload | Pass |
| Move table booking | Player | Same desktop/phone + DB | Normal price/table change; stale equal-price submit; conflict/review/reconfirm | Pass |
| Class timetable → booking | Player/owner setup | Same desktop/phone + API | Later-than-table-limit deep link, refresh, earlier/later paging, persisted place | Pass |
| Coaching request/cancel and move expiry | Player/coach | Desktop Chromium + API/DB | Normal request/return; expired acceptance, lock wait and original time preserved | Pass |
| Staff calendar/class cancellation | Owner | Desktop Chromium | Book/move/cancel, weekly cancellation, club cancellation of one place, retained input after injected error | Pass |
| Walk-in Add and Sales refund | Owner | Desktop Chromium + API/DB | Commit then HTTP 502, retry, new intentional action; CARD provider simulated | Pass |
| Signup/account/MFA | New player | Desktop Chromium + API/DB | Signup/edit persistence, wrong password, MFA setup/login/recovery, old-session revocation | Pass |
| Session recovery/sign-out | Same and other account | Desktop Chromium, multiple tabs | Server-revoked/cookie-cleared session, retry, same-person draft retention, other-person discard, sign-out propagation | Pass |
| Signup, auth bypass, hero example | Visitor | 320/390px emulation, keyboard, axe | Required controls, errors/focus, skip, equivalent list, no horizontal overflow | Pass |
| Custom brand/tier colours | Visitor | Local preview 1280/390px; rendered/pure tests | Greys, white-tier numbers/edges, hover/focus, colour grid | Pass |
| Delivered reset/email-change links | Player | API/DB + pure frontend checks | Token/session invalidation and guest cleanup verified; actual delivered-link browser journey not run | Partial |
| Safari/Android hardware, screen-reader speech, forced colours, native autofill | All | Not exercised | Original limits retained; CSS/Chromium emulation is not a physical-device test | Untested |
| Production deployment/provider delivery | All | Outside task | No production writes, release, Stripe sandbox call or mailbox delivery | Untested |

No performance defect required a patch; no cold/repeat benchmark is claimed.
Independent review found a further deadline edge: reading time before a schedule
lock could extend the cutoff while waiting. This is fixed and covered by three
actual lock-wait regressions. Early new test failures from an incorrect fixture
assertion and checking CSS before paint/transition settlement were corrected;
the final focused cases all pass.

The new staff-action receipt migration preserves legacy rows. The changed
cancel/move and staff financial contracts need matching frontend/API versions
when this patch is eventually released. No release was performed here.
