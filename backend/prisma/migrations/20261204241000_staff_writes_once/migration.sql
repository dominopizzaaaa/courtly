-- A sale or credit change sent twice by one press is recorded once.
CREATE TABLE "StaffWrite" (
    "businessId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffWrite_pkey" PRIMARY KEY ("businessId", "idempotencyKey")
);
