-- Legacy sale/credit receipts have no result. New actions keep both their
-- immutable request fingerprint and original result in the same transaction.
ALTER TABLE "StaffWrite" ADD COLUMN "requestHash" TEXT, ADD COLUMN "resultId" TEXT;
ALTER TABLE "StaffWrite" ADD CONSTRAINT "StaffWrite_receipt_shape_check" CHECK (
  ("requestHash" IS NULL AND "resultId" IS NULL)
  OR ("requestHash" IS NOT NULL AND "requestHash" ~ '^[0-9a-f]{64}$'
      AND "resultId" IS NOT NULL AND length("resultId") > 0)
);
