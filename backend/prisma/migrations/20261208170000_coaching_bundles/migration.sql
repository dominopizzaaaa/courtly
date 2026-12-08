-- AlterTable
ALTER TABLE "ClubMember" ADD COLUMN     "coachTierId" TEXT;

-- AlterTable
ALTER TABLE "Place" ADD COLUMN     "bundlePurchaseId" TEXT,
ADD COLUMN     "bundleReturned" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "CreditEntry" ADD COLUMN     "bundlePurchaseId" TEXT;

-- CreateTable
CREATE TABLE "CoachTier" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "bundleTypeId" TEXT,
    "bundleSessions" INTEGER,
    "bundleCredits" INTEGER,

    CONSTRAINT "CoachTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachingBundlePurchase" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tierId" TEXT NOT NULL,
    "coachingTypeId" TEXT NOT NULL,
    "sessions" INTEGER NOT NULL,
    "remaining" INTEGER NOT NULL,
    "credits" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachingBundlePurchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CoachTier_id_businessId_key" ON "CoachTier"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CoachTier_businessId_name_key" ON "CoachTier"("businessId", "name");

-- CreateIndex
CREATE INDEX "CoachingBundlePurchase_businessId_userId_tierId_coachingTyp_idx" ON "CoachingBundlePurchase"("businessId", "userId", "tierId", "coachingTypeId");

-- CreateIndex
CREATE INDEX "CoachingBundlePurchase_coachingTypeId_idx" ON "CoachingBundlePurchase"("coachingTypeId");

-- CreateIndex
CREATE INDEX "CoachingBundlePurchase_tierId_idx" ON "CoachingBundlePurchase"("tierId");

-- CreateIndex
CREATE UNIQUE INDEX "CoachingBundlePurchase_id_businessId_userId_key" ON "CoachingBundlePurchase"("id", "businessId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "CoachingBundlePurchase_businessId_userId_idempotencyKey_key" ON "CoachingBundlePurchase"("businessId", "userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ClubMember_coachTierId_idx" ON "ClubMember"("coachTierId");

-- CreateIndex
CREATE INDEX "Place_bundlePurchaseId_idx" ON "Place"("bundlePurchaseId");

-- CreateIndex
CREATE INDEX "CreditEntry_bundlePurchaseId_idx" ON "CreditEntry"("bundlePurchaseId");

-- AddForeignKey
ALTER TABLE "ClubMember" ADD CONSTRAINT "ClubMember_coachTierId_businessId_fkey" FOREIGN KEY ("coachTierId", "businessId") REFERENCES "CoachTier"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_bundlePurchaseId_businessId_userId_fkey" FOREIGN KEY ("bundlePurchaseId", "businessId", "userId") REFERENCES "CoachingBundlePurchase"("id", "businessId", "userId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_bundlePurchaseId_businessId_userId_fkey" FOREIGN KEY ("bundlePurchaseId", "businessId", "userId") REFERENCES "CoachingBundlePurchase"("id", "businessId", "userId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachTier" ADD CONSTRAINT "CoachTier_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachTier" ADD CONSTRAINT "CoachTier_bundleTypeId_businessId_fkey" FOREIGN KEY ("bundleTypeId", "businessId") REFERENCES "CoachingType"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachingBundlePurchase" ADD CONSTRAINT "CoachingBundlePurchase_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachingBundlePurchase" ADD CONSTRAINT "CoachingBundlePurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachingBundlePurchase" ADD CONSTRAINT "CoachingBundlePurchase_tierId_businessId_fkey" FOREIGN KEY ("tierId", "businessId") REFERENCES "CoachTier"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachingBundlePurchase" ADD CONSTRAINT "CoachingBundlePurchase_coachingTypeId_businessId_fkey" FOREIGN KEY ("coachingTypeId", "businessId") REFERENCES "CoachingType"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;


ALTER TABLE "CoachTier" ADD CONSTRAINT "CoachTier_offer_check" CHECK (
  "price" >= 0 AND (num_nonnulls("bundleTypeId", "bundleSessions", "bundleCredits") = 0 OR
  (num_nonnulls("bundleTypeId", "bundleSessions", "bundleCredits") = 3 AND "bundleSessions" BETWEEN 2 AND 1000
    AND "bundleCredits" > 0 AND "bundleCredits" < "price"::bigint * "bundleSessions")));
ALTER TABLE "CoachingBundlePurchase" ADD CONSTRAINT "CoachingBundlePurchase_balance_check" CHECK (
  "sessions" BETWEEN 2 AND 1000 AND "remaining" BETWEEN 0 AND "sessions" AND "credits" > 0);
ALTER TABLE "Place" ADD CONSTRAINT "Place_bundle_check" CHECK (
  ("method" = 'BUNDLE') = ("bundlePurchaseId" IS NOT NULL)
  AND ("method" <> 'BUNDLE' OR ("userId" IS NOT NULL AND "price" = 0))
  AND (NOT "bundleReturned" OR ("bundlePurchaseId" IS NOT NULL AND "status" = 'CANCELLED' AND NOT "lateCancel")));
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_bundle_check" CHECK (
  ("reason" = 'BUNDLE_PURCHASE') = ("bundlePurchaseId" IS NOT NULL)
  AND ("reason" <> 'BUNDLE_PURCHASE' OR ("delta" < 0 AND "placeId" IS NULL)));
