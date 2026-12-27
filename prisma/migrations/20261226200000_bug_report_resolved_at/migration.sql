-- AlterTable
ALTER TABLE "BugReport" ADD COLUMN "resolvedAt" TIMESTAMP(3);

-- Cover web, CLI and rolling deployments without backfilling the table.
CREATE FUNCTION maintain_bug_report_resolution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'RESOLVED' THEN
    NEW."resolvedAt" := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.status <> 'RESOLVED' THEN
    NEW."resolvedAt" := CURRENT_TIMESTAMP AT TIME ZONE 'UTC';
  ELSE
    NEW."resolvedAt" := COALESCE(OLD."resolvedAt", OLD."updatedAt");
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bug_report_resolution
BEFORE INSERT OR UPDATE ON "BugReport"
FOR EACH ROW EXECUTE FUNCTION maintain_bug_report_resolution();
