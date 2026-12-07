-- When a club changes what a package or membership sells, or takes it off sale,
-- the deal that ended and the moment it ended are kept. A payment Stripe took
-- before that moment is honoured on the terms it was sold (owner decision,
-- 2026-12-07). Only a new table: the API before this one neither reads nor
-- writes it, and a change it makes is simply not recorded, which means "refund".
CREATE TABLE "DealChange" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "packageId" TEXT,
    "passPlanId" TEXT,
    "before" JSONB NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DealChange_packageId_at_idx" ON "DealChange"("packageId", "at");
CREATE INDEX "DealChange_passPlanId_at_idx" ON "DealChange"("passPlanId", "at");

ALTER TABLE "DealChange" ADD CONSTRAINT "DealChange_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DealChange" ADD CONSTRAINT "DealChange_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DealChange" ADD CONSTRAINT "DealChange_passPlanId_fkey" FOREIGN KEY ("passPlanId") REFERENCES "PassPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
