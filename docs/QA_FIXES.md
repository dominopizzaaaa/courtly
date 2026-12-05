# Pre-launch QA fix checklist

Original audit: `/Users/dominopizzaaaa/Developer/courtly-qa-2026-12-05/launch-report.md`.
Its finding IDs, reproduction steps, screenshots and coverage limits remain the
baseline. No deployment is part of this work.

| Finding | Root cause / owner | Acceptance and original scenario | Outcome |
| --- | --- | --- | --- |
| FLOW-001 | Time-sensitive cancellation / lead | Cross the deadline with an unchanged snapshot; refresh and confirm current return, refuse a changed outcome under lock | In progress |
| FLOW-002 | Mutation retry identity / financial child | Completed partial CARD/COUNTER refund replay produces one refund | In progress |
| FLOW-003 | Mutation retry identity / financial child | Replay walk-in Add, including last seat, produces one place and sale | In progress |
| FLOW-004 | Class date rule / lead | Discover and quote a class beyond table advanceDays, including direct URL | In progress |
| FLOW-005 | Move expiry / lead | Accept an unswept expired move: refuse and keep old time | In progress |
| FLOW-006 | Optimistic concurrency / lead | Submit old equal-price move after newer change: conflict | In progress |
| SEC-001 | MFA assurance / security child | Pre-enrollment session cannot replace factors or disable new MFA | In progress |
| SEC-002 | Security mail budget / security child | Bound repeated MFA change notices with bypass off and captured mail | In progress |
| SEC-003 | Explicit sign-out cleanup / security child | Clear guest draft after reset, email change and sign-out broadcast; preserve expiry draft | In progress |
| SEC-004 | Auth-shell skip link | Duplicate of UX-005 | Duplicate of UX-005 |
| SEC-005 | Required phone digits / security + accessibility children | Reject punctuation-only phone; keep formatted numbers and Unicode names | In progress |
| UX-001 | Control boundary token / accessibility child | Unfocused controls reach 3:1 on adjacent surface | In progress |
| UX-002 | Brand foreground / accessibility child | All supported normal-text colours reach 4.5:1, including reported greys | In progress |
| UX-003 | Tier foreground / accessibility child | White/light table colours retain visible numbers and outline | In progress |
| UX-004 | Required semantics / accessibility child | Required instruction and semantics; preserve custom error/focus behavior | In progress |
| UX-005 | Auth-shell bypass / accessibility child | First Tab/Enter reaches content on auth pages | In progress |
| UX-006 | Equivalent map control / accessibility child | Hero list and map share selection and taken states at 320/390px | In progress |
| OBS-001 | Multi-tab recovery / security child + lead | Establish server-expiry behavior and rerun original failed sign-out sequence | In progress |

Only focused tests, both typechecks and package builds will run. Browser suites
run sequentially, with an isolated PostgreSQL 17 cluster and no external sending
or payment. Final receipts and before/after images will be linked here.

Independent review found that a deadline could pass while a request waited for
its booking lock. Cancellation, player moves and accepting a move now read the
clock after that wait. Regression tests observe the database waiting, cross the
deadline and then release the lock, rather than relying on timing sleeps.
