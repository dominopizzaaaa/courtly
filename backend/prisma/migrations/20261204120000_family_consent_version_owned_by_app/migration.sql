-- This check scans every managed child, so pinning one policy version here made
-- the next version block all Family writes until every guardian had renewed.
-- It still requires an active link whose latest decision grants consent. Which
-- version counts as current is decided by the application on every request.
CREATE OR REPLACE FUNCTION "_courtly_assert_family_account_shapes"()
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "GuardianChildLink" AS link
    JOIN "User" AS guardian ON guardian."id" = link."guardianUserId"
    JOIN "User" AS child ON child."id" = link."childUserId"
    WHERE guardian."accountType" = 'CLUB'
      OR guardian."dateOfBirth" IS NULL
      OR guardian."dateOfBirth" > (
        (((link."activatedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Singapore')::date
          - INTERVAL '18 years')::date
      )
      OR child."accountType" <> 'STUDENT'
      OR child."dateOfBirth" IS NULL
      OR (link."status" = 'ACTIVE' AND (
        guardian."accountControl" <> 'SELF'
        OR guardian."accountStatus" <> 'ACTIVE'
        OR child."accountControl" <> 'GUARDIAN_MANAGED'
      ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Guardian-child links require an adult personal guardian and a managed student child';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ChildConsentRecord" AS consent
    JOIN "User" AS guardian ON guardian."id" = consent."guardianUserId"
    JOIN "User" AS child ON child."id" = consent."childUserId"
    WHERE guardian."accountType" = 'CLUB'
      OR child."accountType" <> 'STUDENT'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Child consent evidence requires a personal guardian and student child';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "User" AS child
    WHERE child."accountControl" = 'GUARDIAN_MANAGED'
      AND (
        NOT EXISTS (
          SELECT 1 FROM "GuardianChildLink" AS link
          WHERE link."childUserId" = child."id"
        )
        OR (child."accountStatus" = 'ACTIVE' AND NOT EXISTS (
          SELECT 1
          FROM "GuardianChildLink" AS link
          WHERE link."childUserId" = child."id"
            AND link."status" = 'ACTIVE'
            AND (
              SELECT consent."eventType" IN ('GRANTED', 'RENEWED')
              FROM "ChildConsentRecord" AS consent
              WHERE consent."linkId" = link."id"
                AND consent."eventType" IN ('GRANTED', 'RENEWED', 'WITHDRAWN')
              ORDER BY consent."sequence" DESC
              LIMIT 1
            ) IS TRUE
        ))
      )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'An active guardian-managed child requires active authority with current consent';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ChildAccountHandover" AS handover
    JOIN "User" AS child ON child."id" = handover."childUserId"
    WHERE handover."status" = 'PENDING'
      AND (
        child."accountType" <> 'STUDENT'
        OR child."accountControl" <> 'GUARDIAN_MANAGED'
        OR NOT EXISTS (
          SELECT 1
          FROM "GuardianChildLink" AS link
          JOIN "User" AS guardian ON guardian."id" = link."guardianUserId"
          WHERE link."childUserId" = handover."childUserId"
            AND link."guardianUserId" = handover."initiatedByGuardianUserId"
            AND link."status" = 'ACTIVE'
            AND 'HANDOVER_MANAGE' = ANY(link."permissions")
            AND guardian."accountControl" = 'SELF'
            AND guardian."accountStatus" = 'ACTIVE'
        )
      )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'A child handover requires active guardian handover authority';
  END IF;
END;
$$;
