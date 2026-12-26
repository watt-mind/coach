-- Running records are now timed over the full distance. Records of athletes who have one are
-- recalculated the next time their profile is read.
UPDATE "User"
SET "personalBestsBackfilledAt" = NULL
WHERE "personalBestsBackfilledAt" IS NOT NULL
  AND "id" IN (
    SELECT "userId" FROM "PersonalBest"
    WHERE "type" IN ('RUN_400M', 'RUN_1K', 'RUN_1MI', 'RUN_5K', 'RUN_10K', 'RUN_HM', 'RUN_MARATHON')
  );
