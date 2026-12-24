-- "WebhookLog_status_createdAt_idx" covers lookups by status. Keep this file a single statement.
-- If it is interrupted: prisma migrate resolve --rolled-back 20261224180200_drop_webhook_log_status_index, then deploy again.
DROP INDEX CONCURRENTLY IF EXISTS "WebhookLog_status_idx";
