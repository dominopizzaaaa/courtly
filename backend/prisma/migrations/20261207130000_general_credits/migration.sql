BEGIN;

-- Preserve the deal that was sold for card payments taken before the change.
LOCK TABLE "Package" IN SHARE ROW EXCLUSIVE MODE;
WITH retired AS (
  UPDATE "Package"
  SET "active" = false
  WHERE "active" AND cardinality("usableFor") > 0
  RETURNING "id", "businessId", "price", "credits", "validityDays", "usableFor"
)
INSERT INTO "DealChange" ("id", "businessId", "packageId", "before", "at")
SELECT 'general-credits:' || "id", "businessId", "id",
  jsonb_build_object('price', "price", 'terms', jsonb_build_array(
    "credits", "validityDays",
    (SELECT jsonb_agg(activity::text ORDER BY activity::text COLLATE "C")
     FROM unnest("usableFor") AS activity)
  )),
  statement_timestamp() AT TIME ZONE 'UTC'
FROM retired;

ALTER TABLE "Package" ADD CONSTRAINT "Package_active_general_credits_check"
  CHECK (NOT "active" OR COALESCE(cardinality("usableFor"), 0) = 0);

-- A player's amount, expiry, and original purchase stay attached to the lot.
UPDATE "CreditLot" SET "usableFor" = ARRAY[]::"CreditUse"[]
WHERE cardinality("usableFor") > 0;

COMMIT;
