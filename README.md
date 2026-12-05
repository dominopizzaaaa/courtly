# Courtly

Bookings for table tennis clubs. One Courtly, many clubs: each live club has its
own page where players book tables, classes and 1-1 coaching, and buy credits or
memberships. Clubs run everything from their own tools: a map of their tables, a
calendar, players, sales and what they owe their coaches.

- What it does and why: [docs/CLUB_PLATFORM.md](docs/CLUB_PLATFORM.md)
- How the code is organised and how to work on it: [AGENTS.md](AGENTS.md)
- Receipts: [docs/PAYMENT_RECEIPTS.md](docs/PAYMENT_RECEIPTS.md)
- Running it: [docs/operations](docs/operations) and [docs/compliance](docs/compliance)

## Run it locally

You need Node 22 and npm. PostgreSQL comes with the repository, or use your own.

```bash
npm ci && npm ci --prefix backend && npm ci --prefix frontend
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
npm run db:local          # PostgreSQL on 127.0.0.1:55432; leave it running
npm run db:migrate --prefix backend
npm run db:seed           # a complete sample club, and its logins
npm run dev               # site on :3000, API on :4000
```

Open <http://localhost:3000/c/sample-club>. The seed prints an owner, a coach and
a player to sign in with.

To approve a new club locally, set `ADMIN_PASSWORD` in `backend/.env` for looking
around `/admin`; approving needs a named operator (`ADMIN_OPERATORS_JSON`).

An operator is stopped after 10 wrong sign-ins from one network address, or 20
from all of them, in an hour. To get back in sooner, delete those counters in
the database: `DELETE FROM "RateLimitCounter" WHERE "namespace" IN
('admin-login-operator', 'admin-login-operator-address');`.

## Checks

```bash
npm test --prefix backend                                   # needs PostgreSQL
npm run build --prefix backend
npm run typecheck --prefix frontend && npm test --prefix frontend
npm run build --prefix frontend
(cd frontend && npx playwright test)                        # needs both servers and the sample club
```

Start the API with `E2E_DISABLE_RATE_LIMITS=true` for the browser tests. It has
no effect in production.

## Where it runs

The site and the API are two Vercel projects in Singapore, the database is Neon,
email is Resend and card payments are Stripe. `AGENTS.md` §5 has the exact
projects and the rules for touching them. `backend/.env.example` explains every
setting.

A release goes: API first (its production build runs the migrations), check
`/api/health` says `"schema":"ready"`, then the site. Changing `BACKEND_URL` or
`PUBLIC_APP_ORIGIN` needs a new site build.

In production, sign-up and checkout stay closed until
`LEGAL_DOCUMENTS_APPROVED_VERSION` and `LEGAL_DOCUMENTS_APPROVED_HASH` match the
policies in this version, and card payments also need
`PAYMENT_COMMERCIAL_APPROVED_VERSION`. Those values record a person's decision;
do not set them just to make something work.

### Stripe configuration and limits

`PAYMENTS_MODE` is `disabled` unless set to `stripe`, which needs `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET`. The key prefixes must both be test or both be live. Stripe's webhook is `POST /api/payments/webhooks/stripe`, for events from **connected accounts**, through the public frontend `/api` proxy. The signature is checked on the untouched raw body, and each event is stored once and applied once.

Configuration readiness is not commercial or tax approval. Before accepting
live customer funds, complete and approve the
[`seller/agent/GST decision record`](docs/compliance/SELLER_AGENT_GST_DECISION.md)
for every enabled flow and club type. The schema stores club-supplied merchant
identity and GST declarations for checkout gating, but does not independently
verify them, decide the contracting seller, or calculate a tax rate or tax
amount. Do not infer an approved legal or tax position from those declarations,
a club, UEN or Stripe connected account.
Production also requires `PAYMENT_COMMERCIAL_APPROVED_VERSION` to equal the
current `CHECKOUT_POLICY_VERSION` in `backend/src/payments/compliance.ts`. This is an independent
fail-closed switch: legal-document publication does not approve the commercial
or tax model, and setting the switch is not evidence that the review occurred.

Clubs connect themselves: **Online payment → Connect with Stripe** in the club tools creates one Stripe account for the club and opens Stripe's own page. The club is the merchant of record, pays Stripe's fees, and has the full Stripe Dashboard; Stripe collects its requirements and carries negative balances. Courtly takes no fee. Players see card payment only when the club is live, Stripe has enabled charges, the currencies match, the club's business details are complete, and the club has not switched it off. `/api/health` reports the configured payment mode.

Set up one Stripe account (sandbox or live) like this:

1. **Connect:** enable Connect, then set the platform's name, icon and colour in Connect settings; Stripe's onboarding page shows them. Turn on PayNow under the platform's payment method settings for connected accounts; Courtly asks for it on each Singapore club's account.
2. **Webhook:** add one endpoint for events from **Connected accounts**, API version `2026-11-18.endive`, URL `https://YOUR-FRONTEND-DOMAIN/api/payments/webhooks/stripe`, with exactly these events: `account.updated`, `account.application.deauthorized`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `radar.early_fraud_warning.created`, `radar.early_fraud_warning.updated`.
3. **API environment:** `PAYMENTS_MODE=stripe`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` (that endpoint's signing secret), `PUBLIC_APP_ORIGIN`, plus the legal and commercial approval values below. `STRIPE_CONNECT_WEBHOOK_SECRET` is only for a second endpoint on the same URL.

Locally, forward events with `scripts/courtly-stripe.sh listen --all-snapshot --forward-to localhost:4000/api/payments/webhooks/stripe --forward-connect-to localhost:4000/api/payments/webhooks/stripe` and use the signing secret it prints.

An `Order` is what someone buys; a `PaymentIntent` is one attempt to pay it. An order has at most one open attempt, so reloading or a second tab resumes it, and changed terms close the old one at Stripe first. The order is delivered once, by whichever of the webhook, the returning browser or the minute-by-minute sweep hears of the payment first. Money that arrives when nothing can be delivered any more is refunded in full automatically. Refunds are recorded before Stripe is asked and finished by the sweep if Stripe does not answer.

Production marks the exact current legal-policy set approved only when
`LEGAL_DOCUMENTS_APPROVED_VERSION` and `LEGAL_DOCUMENTS_APPROVED_HASH` match the
constants in `backend/src/legal-policy.ts`. Set them only after the accountable
approval record is complete. In production, that approval is required before
new registration or online checkout. A missing or
different value means the set is reported unapproved; the environment values
are a technical gate, not evidence that the documents or commercial position
were legally approved.

### Google Calendar (optional)

Google Calendar uses an OAuth web client and the public Vercel origin. The callback still reaches the API through the existing same-origin `/api/*` rewrite. Configure it as follows:

1. In a Google Cloud project, enable the **Google Calendar API**, configure the OAuth consent screen, and add the users who may connect while the application remains in testing mode. Courtly requests `openid`, `email`, and `https://www.googleapis.com/auth/calendar.events`: identity ties the grant to the signed-in Courtly user, while the Calendar scope writes Courtly events and reads only the fields needed to derive private busy intervals. Complete Google's publishing and verification requirements before offering the integration beyond those test users.
2. Create an **OAuth 2.0 Client ID** with application type **Web application**.
3. Add the exact production redirect URI `https://YOUR-VERCEL-DOMAIN/api/calendar/google/callback` under **Authorized redirect URIs**. Replace the placeholder with the canonical Vercel or custom frontend domain; do not use the API domain and do not add a trailing slash. For local development, separately register `http://localhost:3000/api/calendar/google/callback`. Google requires an exact match.
4. Generate a 32-byte token-encryption key:

   ```bash
   openssl rand -base64 32
   ```

   Copy the output directly into the API project's environment variables, for example as `CALENDAR_TOKEN_ENCRYPTION_KEYS=v1:OUTPUT_FROM_OPENSSL`, and set `CALENDAR_TOKEN_ACTIVE_KEY_ID=v1`. Do not commit the output, paste it into tickets or chat, or leave it in a checked-in `.env` file.
5. Set all five Calendar variables on the API project: `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REDIRECT_URI`, `CALENDAR_TOKEN_ENCRYPTION_KEYS`, and `CALENDAR_TOKEN_ACTIVE_KEY_ID`. The redirect variable must be the same Vercel callback registered in step 3. Redeploy the backend.
6. Check `https://YOUR-API-DOMAIN/api/health`. Its `capabilities.googleCalendar` value is `"configured"` only when the complete server-side configuration is usable; otherwise it is `"disabled"`. A configured capability says the OAuth feature is available, not that any particular user is connected.

The API process also runs the durable Calendar sync, event-cleanup, OAuth-revocation, and free/busy refresh worker. Calendar outages do not roll back Courtly changes; relevant work is coalesced in the outbox and retries asynchronously. A grant returned by Google is recorded as an encrypted revocation job until the callback has durably saved the connection, so a database failure after token exchange does not silently strand access. Disabled deployments and users without a relevant connection or projection do not accumulate booking-sync jobs. Monitor reconnect-required states and provider errors after releases.

For encryption-key rotation, add the new `keyId:base64` entry to `CALENDAR_TOKEN_ENCRYPTION_KEYS`, switch `CALENDAR_TOKEN_ACTIVE_KEY_ID`, and redeploy. Keep every old key in the list until no stored token uses it; removing a key prematurely makes those connections unreadable and forces users to reconnect. Rotate the Google client secret independently in Google Cloud and the API project. Preview domains need individually registered callback URIs and matching backend configuration; Google does not accept a wildcard Vercel callback.
