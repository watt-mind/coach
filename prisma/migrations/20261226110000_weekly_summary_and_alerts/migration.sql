-- Weekly summaries are part of the paid plans, so they are on until the athlete turns them off.
ALTER TABLE "User" ADD COLUMN "aiWeeklySummaryEnabled" BOOLEAN NOT NULL DEFAULT true;

-- New accounts only: the switch did nothing before, but existing accounts keep what they stored.
ALTER TABLE "User" ALTER COLUMN "aiProactivityEnabled" SET DEFAULT true;
