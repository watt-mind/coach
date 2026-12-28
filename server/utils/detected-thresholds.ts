import type { Prisma } from '@prisma/client'
import { THRESHOLD_FIELDS } from './threshold-target'

export type ThresholdMetric = 'FTP' | 'LTHR' | 'MAX_HR' | 'THRESHOLD_PACE'
export const THRESHOLD_METRICS = Object.keys(THRESHOLD_FIELDS) as ThresholdMetric[]

/** Rounding only; a pace is in seconds per km. */
const TOLERANCE = 1

/** Whether a recording that now gives `shown` still supports a value detected in it. */
export function supportsThreshold(metric: string, value: number, shown: number | null | undefined) {
  if (!shown) return false
  // A pace gets stronger as it gets lower.
  return metric === 'THRESHOLD_PACE' ? shown <= value + TOLERANCE : shown >= value - TOLERANCE
}

/**
 * Takes back what was detected in these workouts, because they are about to be deleted or show
 * something else now: the waiting recommendations, and the milestones of values that the athlete
 * did not accept. Call it in a transaction that called `lockUser` first.
 */
export async function withdrawDetectedThresholds(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutIds: string[],
  metrics: ThresholdMetric[] = THRESHOLD_METRICS
) {
  if (workoutIds.length === 0) return
  await tx.$queryRaw`
    DELETE FROM "Recommendation"
    WHERE "userId" = ${userId} AND "sourceType" = 'workout' AND "status" = 'ACTIVE'
      AND "metric" = ANY(${metrics}) AND "history"->>'workoutId' = ANY(${workoutIds})`
  await tx.$queryRaw`
    DELETE FROM "MetricHistory" AS milestone
    WHERE milestone."userId" = ${userId} AND milestone."workoutId" = ANY(${workoutIds})
      AND milestone."source" = 'AUTOMATIC' AND milestone."type" = ANY(${metrics})
      AND NOT EXISTS (
        SELECT 1 FROM "Recommendation" AS accepted
        WHERE accepted."userId" = ${userId} AND accepted."sourceType" = 'workout'
          AND accepted."status" = 'COMPLETED' AND accepted."metric" = milestone."type"
          AND accepted."history"->>'workoutId' = milestone."workoutId")`
}
