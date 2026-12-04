-- A student's bookings, progress, conflicts and package history are all looked
-- up by studentId, which the (bookingId, studentId) unique index cannot serve.
CREATE INDEX "Participant_studentId_idx" ON "Participant"("studentId");
