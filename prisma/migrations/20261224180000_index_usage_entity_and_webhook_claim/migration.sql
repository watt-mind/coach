-- Not CONCURRENTLY on purpose: that build deadlocks with a second `prisma migrate deploy`, and when
-- interrupted it leaves an invalid index and a failed migration, which stops every later start.
-- A plain build rolls back as a whole. It blocks writes to these two tables for a few seconds.

-- CreateIndex
CREATE INDEX "LlmUsage_entityId_entityType_createdAt_idx" ON "LlmUsage"("entityId", "entityType", "createdAt");

-- CreateIndex
CREATE INDEX "WebhookLog_status_createdAt_idx" ON "WebhookLog"("status", "createdAt");

-- DropIndex
DROP INDEX "WebhookLog_status_idx";
