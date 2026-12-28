ALTER TABLE "PlannedWorkout" ADD COLUMN "completedManually" BOOLEAN;

UPDATE "PlannedWorkout"
SET "completedManually" = TRUE
WHERE "completed" IS TRUE
  AND NOT EXISTS (
    SELECT 1 FROM "Workout"
    WHERE "plannedWorkoutId" = "PlannedWorkout"."id"
      AND "isDuplicate" IS FALSE
  );
