-- One table per migration, see 20261231120000_index_webhook_log_processed_at.
-- The index on ("userId", "date") answers the same queries.

-- DropIndex
DROP INDEX "MetricHistory_userId_idx";
