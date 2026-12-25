-- One table per migration: a migration holds its locks to the end, and two locked tables can
-- deadlock with running requests. Not CONCURRENTLY, see 20261224180000_index_usage_entity_and_webhook_claim.

-- CreateIndex
CREATE INDEX "Workout_plannedWorkoutId_idx" ON "Workout"("plannedWorkoutId");

-- CreateIndex
CREATE INDEX "Workout_duplicateOf_idx" ON "Workout"("duplicateOf");
