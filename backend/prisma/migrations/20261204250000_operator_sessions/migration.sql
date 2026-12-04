-- An operator's sign-in lasts while its row is here, so signing out ends every
-- copy of the cookie. Only a digest is kept: reading this table signs nobody in.
CREATE TABLE "OperatorSession" (
    "idHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OperatorSession_pkey" PRIMARY KEY ("idHash"),
    CONSTRAINT "OperatorSession_idHash_check" CHECK ("idHash" ~ '^[0-9a-f]{64}$')
);
