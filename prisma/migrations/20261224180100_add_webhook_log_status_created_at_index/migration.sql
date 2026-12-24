-- Built without blocking writes. CONCURRENTLY cannot run in a transaction, so this file must
-- stay a single statement. If the build is interrupted, it leaves an invalid index behind:
--   DROP INDEX CONCURRENTLY IF EXISTS "WebhookLog_status_createdAt_idx";
--   prisma migrate resolve --rolled-back 20261224180100_add_webhook_log_status_created_at_index
-- and deploy again.
CREATE INDEX CONCURRENTLY "WebhookLog_status_createdAt_idx" ON "WebhookLog"("status", "createdAt");
