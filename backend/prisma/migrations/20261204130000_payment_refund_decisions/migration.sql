-- A cancelled place that was paid for leaves money for the club to refund or
-- keep. Whether a refund is due is derived from the ledger; only the explicit
-- decision to keep the money needs storing. Additive and nullable, so older
-- API replicas keep working while this deploys.
ALTER TABLE "Payment"
  ADD COLUMN "refundKeptAt" TIMESTAMP(3),
  ADD COLUMN "refundKeptByUserId" TEXT,
  ADD COLUMN "refundKeptReason" TEXT NOT NULL DEFAULT '';

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_refund_decision_check" CHECK (
  ("refundKeptAt" IS NULL AND "refundKeptByUserId" IS NULL AND "refundKeptReason" = '')
  OR ("refundKeptAt" IS NOT NULL AND "refundKeptByUserId" IS NOT NULL
    AND btrim("refundKeptReason") <> '' AND "bookingId" IS NOT NULL AND "studentId" IS NOT NULL)
);
