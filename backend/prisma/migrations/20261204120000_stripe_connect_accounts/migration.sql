BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

-- What a club still has to do at Stripe, and whether it switched online
-- payment off in Courtly. Turning checkout off never touches the connected
-- account ID, which refunds, disputes and past checkouts still need.
ALTER TABLE "BusinessPaymentAccount"
  ADD COLUMN "requirementsDue" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "pendingVerification" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "disabledReason" TEXT,
  ADD COLUMN "checkoutDisabledAt" TIMESTAMP(3),
  ADD COLUMN "deauthorizedAt" TIMESTAMP(3);

ALTER TABLE "BusinessPaymentAccount"
  ADD CONSTRAINT "BusinessPaymentAccount_deauthorized_check" CHECK (
    "deauthorizedAt" IS NULL OR ("onboardingState" = 'DISABLED' AND NOT "chargesEnabled" AND NOT "payoutsEnabled")
  );

-- Backoff marker for the sweep that closes abandoned checkouts at Stripe.
ALTER TABLE "PaymentIntent" ADD COLUMN "closeAttemptedAt" TIMESTAMP(3);
CREATE INDEX "PaymentIntent_open_stripe_checkout_idx"
  ON "PaymentIntent" ("closeAttemptedAt" NULLS FIRST, "createdAt")
  WHERE "provider" = 'STRIPE' AND "status" IN ('REQUIRES_CONFIRMATION', 'FAILED');

-- A checkout that never reached Stripe can now be closed, not only left open.
ALTER TABLE "PaymentIntent" DROP CONSTRAINT "PaymentIntent_reference_check";
ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_reference_check" CHECK (
  btrim("idempotencyKey") <> ''
  AND (("provider" = 'SIMULATED_STRIPE'
      AND "providerAccountReference" = ''
      AND btrim(COALESCE("providerReference", '')) <> '')
    OR ("provider" = 'STRIPE'
      AND btrim("providerAccountReference") <> ''
      AND (btrim(COALESCE("providerReference", '')) <> ''
        OR "status" IN ('REQUIRES_CONFIRMATION', 'CANCELLED'))))
);

COMMIT;
