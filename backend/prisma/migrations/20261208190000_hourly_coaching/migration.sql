-- AlterTable
ALTER TABLE "ClubMember" ADD COLUMN     "groupHourlyPay" INTEGER,
ADD COLUMN     "oneToOneHourlyPay" INTEGER;

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "coachHourlyPay" INTEGER;

-- AlterTable
ALTER TABLE "Place" ADD COLUMN     "bundleMinutesUsed" INTEGER;

-- AlterTable
ALTER TABLE "CoachTier" ADD COLUMN     "hourBundleCredits" INTEGER,
ADD COLUMN     "hourBundleMinutes" INTEGER,
ADD COLUMN     "hourlyPrice" INTEGER;

-- AlterTable
ALTER TABLE "CoachingBundlePurchase" ADD COLUMN     "minutes" INTEGER,
ADD COLUMN     "remainingMinutes" INTEGER,
ALTER COLUMN "coachingTypeId" DROP NOT NULL;


-- Keep old bookings and purchases intact. New bookings and bundles measure
-- flexible 1-1 coaching by time, without needing a catalogue session type.
ALTER TABLE "Booking" DROP CONSTRAINT "Booking_shape_check",
  ADD CONSTRAINT "Booking_shape_check" CHECK (
    "endAt" > "startAt" AND "coachPay" >= 0
    AND ("classTypeId" IS NOT NULL) = ("kind" = 'CLASS') AND ("capacity" IS NOT NULL) = ("kind" = 'CLASS')
    AND ("coachingTypeId" IS NULL OR "kind" = 'COACHING')
    AND ("coachMemberId" IS NULL) = ("coachUserId" IS NULL)
    -- An hourly 1-1 booked before its coach has a 1-1 rate has neither a type nor a
    -- rate yet: it pays nothing until the rate is set (setCoachHourlyRates).
    AND ("kind" <> 'COACHING' OR "coachMemberId" IS NOT NULL)
    AND ("kind" NOT IN ('TABLE', 'BLOCK') OR "coachMemberId" IS NULL)
    AND ("coachHourlyPay" IS NULL OR ("coachMemberId" IS NOT NULL AND "coachHourlyPay" BETWEEN 0 AND 10000000))
    AND ("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL));

ALTER TABLE "ClubMember" ADD CONSTRAINT "ClubMember_hourly_pay_check" CHECK (
  ("oneToOneHourlyPay" IS NULL OR "oneToOneHourlyPay" BETWEEN 0 AND 10000000)
  AND ("groupHourlyPay" IS NULL OR "groupHourlyPay" BETWEEN 0 AND 10000000));

ALTER TABLE "CoachTier" ADD CONSTRAINT "CoachTier_hour_bundle_check" CHECK (
  ("hourlyPrice" IS NULL OR "hourlyPrice" BETWEEN 0 AND 10000000)
  AND (num_nonnulls("hourBundleMinutes", "hourBundleCredits") = 0 OR
    ("hourlyPrice" IS NOT NULL AND num_nonnulls("hourBundleMinutes", "hourBundleCredits") = 2
     AND "hourBundleMinutes" BETWEEN 30 AND 60000 AND "hourBundleMinutes" % 30 = 0
     AND "hourBundleCredits" BETWEEN 1 AND 10000000
     AND "hourBundleCredits" < ("hourlyPrice"::bigint * "hourBundleMinutes" + 30) / 60)));

ALTER TABLE "CoachingBundlePurchase" DROP CONSTRAINT "CoachingBundlePurchase_balance_check",
  ADD CONSTRAINT "CoachingBundlePurchase_balance_check" CHECK (
    "credits" > 0 AND (
      ("coachingTypeId" IS NOT NULL AND "minutes" IS NULL AND "remainingMinutes" IS NULL
       AND "sessions" BETWEEN 2 AND 1000 AND "remaining" BETWEEN 0 AND "sessions")
      OR ("coachingTypeId" IS NULL AND "minutes" IS NOT NULL AND "remainingMinutes" IS NOT NULL
          AND "sessions" = 0 AND "remaining" = 0 AND "minutes" BETWEEN 30 AND 60000 AND "minutes" % 30 = 0
          AND "remainingMinutes" BETWEEN 0 AND "minutes" AND "remainingMinutes" % 30 = 0)));

ALTER TABLE "Place" ADD CONSTRAINT "Place_bundle_minutes_check" CHECK (
  "bundleMinutesUsed" IS NULL OR
    ("bundlePurchaseId" IS NOT NULL AND "bundleMinutesUsed" BETWEEN 30 AND 1440 AND "bundleMinutesUsed" % 30 = 0));
