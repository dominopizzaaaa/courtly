ALTER TABLE "CoachPayout" ADD COLUMN "sessionCount" INTEGER NOT NULL DEFAULT 0;
UPDATE "CoachPayout" p SET "sessionCount" = (SELECT count(*) FROM "Booking" b WHERE b."coachPayoutId" = p."id");
ALTER TABLE "Pass" ADD COLUMN "endWarnedAt" TIMESTAMP(3);
