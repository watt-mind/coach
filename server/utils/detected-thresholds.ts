import type { Prisma } from '@prisma/client'
import { notificationEventId } from './notifications'
import { THRESHOLD_FIELDS } from './threshold-target'

export type ThresholdMetric = 'FTP' | 'LTHR' | 'MAX_HR' | 'THRESHOLD_PACE'
export const THRESHOLD_METRICS = Object.keys(THRESHOLD_FIELDS) as ThresholdMetric[]

/** Names the notification about the thresholds that a workout suggests. */
export const thresholdNoticeEvent = (workoutId: string) => `thresholds:${workoutId}`

/** Rounding only; a pace is in seconds per km. */
const ROUNDING = 1
/** Fewer samples miss the top of a peak and move an average a little. */
const COARSE_SHARE = 0.05

/** `slack` is how far a value may be off without saying anything. */
const isStronger = (metric: string, a: number, b: number, slack: number) =>
  // A pace gets stronger as it gets lower.
  metric === 'THRESHOLD_PACE' ? a < b - slack : a > b + slack

/** Whether `a` is better than `b` by more than rounding. */
export const isClearlyStronger = (metric: ThresholdMetric, a: number, b: number) =>
  isStronger(metric, a, b, ROUNDING)

/** As far back as the automatic analysis looks. */
const LATE_STREAMS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Whether thresholds are still to be looked for when the recording changes after the analysis. One
 * that is still to finish looks for them itself. An effort from before the days that are analyzed
 * automatically says little about the athlete of today.
 */
export function isCheckedAfterAnalysis(
  workout: { aiAnalysisStatus: string | null; date: Date } | null | undefined
) {
  // The first power of a recording marks a finished analysis as outdated
  return (
    !!workout &&
    ['COMPLETED', 'OUTDATED'].includes(workout.aiAnalysisStatus ?? '') &&
    Date.now() - workout.date.getTime() <= LATE_STREAMS_MAX_AGE_MS
  )
}

export type ShownThresholds = {
  /** Null where the recording is too incomplete to tell. */
  values: Record<ThresholdMetric, number | null>
  /** Recorded or passed on with only a part of the samples. */
  isCoarse: boolean
}

/** Whether the recording shows that a value detected in it is too good. */
export function disprovesThreshold(shown: ShownThresholds, metric: ThresholdMetric, value: number) {
  const now = shown.values[metric]
  if (!now || !value) return false
  return isStronger(metric, value, now, shown.isCoarse ? value * COARSE_SHARE : ROUNDING)
}

/** Whether the recording shows a clearly better value than the one detected in it. */
export function improvesThreshold(shown: ShownThresholds, metric: ThresholdMetric, value: number) {
  const now = shown.values[metric]
  if (!now || !value) return false
  return isStronger(metric, now, value, shown.isCoarse ? value * COARSE_SHARE : ROUNDING)
}

type Recording = {
  time?: number[] | null
  heartrate?: number[] | null
  watts?: number[] | null
  velocity?: number[] | null
}

const COARSE_SECONDS = 2
const MIN_COVERED_SHARE = 0.9
/** A heart rate of 0 is a missing reading; coasting and standing are not. */
const MIN_READINGS = { heartrate: 0.8, watts: 0.5, velocity: 0.5 }

/** Whether the recording is complete enough in this channel to speak against a detected value. */
export function hasCompleteChannel(
  recording: Recording,
  channel: keyof typeof MIN_READINGS,
  durationSec: number | null
) {
  const { time } = recording
  const values = recording[channel]
  if (!time?.length || !values?.length) return false
  if (time.at(-1)! - time[0]! < (durationSec ?? 0) * MIN_COVERED_SHARE) return false
  return values.filter((value) => value > 0).length >= time.length * MIN_READINGS[channel]
}

export function isCoarseRecording(time: number[]) {
  const gaps = time.slice(1).map((second, index) => second - time[index]!)
  return (gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0) > COARSE_SECONDS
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
  await tx.userNotification.deleteMany({
    where: {
      userId,
      id: { in: workoutIds.map((id) => notificationEventId(userId, thresholdNoticeEvent(id))) }
    }
  })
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
          AND accepted."history"->>'workoutId' = milestone."workoutId"
          AND (accepted."history"->>'newValue')::double precision = milestone."value")`
}
