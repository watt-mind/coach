-- AlterTable
ALTER TABLE "WebhookLog" ADD COLUMN     "message" TEXT,
ADD COLUMN     "secretStatus" TEXT;

-- Move what generic OAuth rows kept in "error" into the new columns. The secret
-- verdict of an already processed row was overwritten and cannot be recovered.
-- Older rows of other providers are left as they are, to avoid rewriting the
-- whole table: a non-FAILED one can still hold an outcome note in "error".
UPDATE "WebhookLog"
SET
  "secretStatus" = CASE
    WHEN "error" IN ('SECRET_MATCHED', 'SECRET_MISMATCH', 'NO_SECRET_PROVIDED') THEN "error"
  END,
  "message" = CASE
    WHEN "status" <> 'FAILED'
      AND "error" NOT IN ('SECRET_MATCHED', 'SECRET_MISMATCH', 'NO_SECRET_PROVIDED') THEN "error"
  END,
  "error" = CASE
    WHEN "status" <> 'FAILED' THEN NULL
    WHEN "error" IN ('SECRET_MATCHED', 'SECRET_MISMATCH', 'NO_SECRET_PROVIDED')
      THEN 'Invalid or missing webhook secret'
    ELSE "error"
  END
WHERE "provider" = 'oauth-generic' AND "error" IS NOT NULL;
