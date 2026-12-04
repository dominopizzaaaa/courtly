-- A retried booking request finds the place it already made.
ALTER TABLE "Place" ADD COLUMN "idempotencyKey" TEXT, ADD COLUMN "moveRequestedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Place_businessId_userId_idempotencyKey_key" ON "Place"("businessId", "userId", "idempotencyKey");

-- A move the coach has not answered only makes sense on a booked 1-1, and
-- always has the moment it was asked, so that it can lapse.
ALTER TABLE "Place" ADD CONSTRAINT "Place_move_request_check" CHECK (
  ("moveToStartAt" IS NULL) = ("moveRequestedAt" IS NULL) AND ("moveToStartAt" IS NULL OR "status" = 'CONFIRMED'));

-- The reminder job asks for these every pass.
CREATE INDEX "Booking_reminder_due" ON "Booking" ("startAt") WHERE "status" = 'ACTIVE' AND "reminderSentAt" IS NULL;
