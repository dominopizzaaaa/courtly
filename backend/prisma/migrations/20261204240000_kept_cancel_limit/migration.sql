-- A place keeps the cancellation limit it was booked under, so a club that
-- raises its limit does not take back what people were promised.
ALTER TABLE "Place" ADD COLUMN "cancelHours" INTEGER;
ALTER TABLE "Place" ADD CONSTRAINT "Place_cancel_hours_check" CHECK ("cancelHours" >= 0);

UPDATE "Place" p SET "cancelHours" = CASE b."kind"
  WHEN 'TABLE' THEN c."tableCancelHours" WHEN 'CLASS' THEN c."classCancelHours" WHEN 'COACHING' THEN c."coachingCancelHours" END
FROM "Booking" b JOIN "Business" c ON c."id" = b."businessId" WHERE b."id" = p."bookingId";
