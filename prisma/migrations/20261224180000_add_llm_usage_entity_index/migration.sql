-- Built without blocking writes. CONCURRENTLY cannot run in a transaction, so this file must
-- stay a single statement. If the build is interrupted, it leaves an invalid index behind:
--   DROP INDEX CONCURRENTLY IF EXISTS "LlmUsage_entityId_entityType_createdAt_idx";
--   prisma migrate resolve --rolled-back 20261224180000_add_llm_usage_entity_index
-- and deploy again.
CREATE INDEX CONCURRENTLY "LlmUsage_entityId_entityType_createdAt_idx" ON "LlmUsage"("entityId", "entityType", "createdAt");
