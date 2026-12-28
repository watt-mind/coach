-- One table per migration: a migration holds its locks to the end, and two locked tables can
-- deadlock with running requests. Not CONCURRENTLY, see 20261224180000_index_usage_entity_and_webhook_claim.

-- CreateIndex
CREATE INDEX "ChatTurn_userMessageId_createdAt_idx" ON "ChatTurn"("userMessageId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatTurn_status_createdAt_idx" ON "ChatTurn"("status", "createdAt");
