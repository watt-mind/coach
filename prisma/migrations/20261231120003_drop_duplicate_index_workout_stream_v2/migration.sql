-- One table per migration, see 20261231120000_index_webhook_log_processed_at.
-- The unique index on the same columns answers the same queries.

-- DropIndex
DROP INDEX "WorkoutStreamV2_workoutId_idx";
