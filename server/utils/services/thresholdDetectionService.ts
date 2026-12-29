import type { Prisma } from '@prisma/client'
import { prisma as globalPrisma } from '../db'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { canDetectFtp, hasOwnFtp, usesGeneralFtp } from '../workout-ftp'
import {
  findThresholdTarget,
  isFromOtherSport,
  readStoredThreshold,
  THRESHOLD_FIELDS
} from '../threshold-target'
import {
  disprovesThreshold,
  hasCompleteChannel,
  improvesThreshold,
  isClearlyStronger,
  isCheckedAfterAnalysis,
  isCoarseRecording,
  type ShownThresholds,
  THRESHOLD_METRICS,
  type ThresholdMetric,
  withdrawDetectedThresholds
} from '../detected-thresholds'
import { findPeakEfforts, sampleCoverageSeconds } from '../interval-detection'
import { createUserNotification } from '../notifications'
import { queueThresholdUpdateEmail } from '../workout-insight-email'
import { isRecentForNotices } from '../workout-notice-age'
import { logger } from '@trigger.dev/sdk/v3'
import { workoutStreamRepository } from '../repositories/workoutStreamRepository'
import { formatPromptPace } from '../ai-prompt-format'
import { calculateHrZones, calculatePaceZones, calculatePowerZones } from '../zones'
import { getHrStats, getPlausibleHrPeak } from '../workout-analysis-facts'
import { calculateAge } from '../date'
import { hasRunningPace, sportFamily, thresholdProfile } from '../../../shared/sport-family'
import { normalizeWorkoutSport } from '../../../shared/workout-support-matrix'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'

/**
 * Threshold pace is taken directly off the best sustained 40 minute effort (no
 * scaling coefficient, unlike the 20 minute HR/power branches).
 *
 * The missing coefficient is deliberate and stays that way (CW-413 reviewed it):
 * the 20 minute buckets are scaled by 0.95 because a maximal 20 minute effort
 * sits *above* threshold, whereas an effort held at threshold intensity for 40
 * minutes is, by definition, threshold pace. What the raw formula needs is not a
 * discount but proof that the 40 minutes really were at threshold intensity —
 * see `corroborateThresholdEffortWithHr`. Scaling instead would have been a
 * blanket pessimism applied equally to real threshold efforts and to easy runs.
 */
export const THRESHOLD_PACE_PEAK_DURATION_SEC = 2400

/** The samples that each threshold is read from. */
const METRIC_CHANNELS: Record<ThresholdMetric, string> = {
  LTHR: 'heartrate',
  FTP: 'watts',
  MAX_HR: 'heartrate',
  THRESHOLD_PACE: 'velocity'
}

/** The samples that can make an effort count, also a first one that needs a second proof. */
const METRIC_EVIDENCE: Record<ThresholdMetric, string[]> = {
  LTHR: ['heartrate', 'watts', 'velocity'],
  FTP: ['watts', 'heartrate'],
  MAX_HR: ['heartrate'],
  THRESHOLD_PACE: ['velocity', 'heartrate']
}

/** The length of the effort that each threshold is read from. A max HR is a single peak. */
const PEAK_DURATION_MINUTES = {
  LTHR: 20,
  FTP: 20,
  MAX_HR: undefined,
  THRESHOLD_PACE: THRESHOLD_PACE_PEAK_DURATION_SEC / 60
}

/**
 * Share of the peak window's samples that must carry a usable reading before the
 * average is treated as evidence. A strap (or a power meter) that dropped out
 * for most of the effort corroborates nothing.
 */
const THRESHOLD_EFFORT_COVERAGE_MIN = 0.8

/**
 * A first-ever detection arrives with no previous value: the field is absent,
 * zero, or non-finite. Framing that as an improvement — "increased from 0" —
 * reads as a bug to the athlete, so every piece of threshold copy branches on
 * this one predicate rather than re-deriving the test (CW-421, CW-420).
 */
function hasPreviousValue(oldValue: number | null | undefined): boolean {
  return typeof oldValue === 'number' && Number.isFinite(oldValue) && oldValue > 0
}

/**
 * Share of age-predicted max HR (`220 - age`) that a session's peak must reach
 * before that peak is treated as evidence of the athlete's *maximum*, on a first
 * nomination only (CW-446).
 *
 * Two error rates trade off here, and they are not symmetric.
 *
 * Too low, and a threshold or endurance session nominates its peak. That number
 * is presented as "your max heart rate", the athlete has no reason to doubt it,
 * and confirming it recomputes every HR zone — and, since CW-383, interval
 * detection's work bar — from a number well under their real maximum.
 *
 * Too high, and athletes whose true maximum sits below what their age predicts
 * never receive a first nomination at all. That failure is invisible rather than
 * wrong, and it is recoverable: they can enter a max HR by hand, after which the
 * improvement path takes over and ratchets normally. It leaves them exactly
 * where they were before this ticket rather than worse off.
 *
 * So the floor sits at the conservative end. A near-maximal effort reaches
 * within a few percent of true max; age prediction carries roughly +/- 11 bpm of
 * population spread, so allowing about one standard deviation of downward
 * prediction error below that lands here. For a 40 year old (predicted 180) the
 * floor is 162 bpm — clear of any endurance or tempo peak, and reachable by any
 * genuinely hard session. The cost is the few percent of athletes whose real
 * maximum is more than 10% under prediction; the benefit is that a confirmed
 * recommendation is worth confirming.
 */
const FIRST_MAX_HR_AGE_PREDICTED_FRACTION = 0.9

/**
 * The lowest session peak that can stand as a first max-HR nomination, or `null`
 * when the athlete's age is unknown or nonsensical — in which case there is no
 * non-circular reference and nothing is nominated.
 *
 * `220 - age` is the standard age-predicted maximum. It is used here for one
 * property only: it is independent of every heart rate value this service is
 * trying to establish, so it cannot vouch for a number with itself.
 */
function agePredictedMaxHrFloor(dob: Date | string | null | undefined): number | null {
  const age = calculateAge(dob ? new Date(dob) : null)
  if (age === null || !Number.isFinite(age) || age <= 0 || age >= 120) return null

  return Math.round((220 - age) * FIRST_MAX_HR_AGE_PREDICTED_FRACTION)
}

/**
 * Mean of `values` over the closed `[startSec, endSec]` window, or `null` when
 * too few of the window's samples carry a usable reading.
 */
function averageOverWindow(
  times: number[],
  values: readonly number[],
  startSec: number,
  endSec: number,
  isUsable: (value: number) => boolean
): number | null {
  let inWindow = 0
  let usable = 0
  let sum = 0

  for (let i = 0; i < times.length; i++) {
    const t = times[i]
    if (t === undefined || t < startSec || t > endSec) continue
    inWindow++
    const value = values[i]
    if (typeof value === 'number' && Number.isFinite(value) && isUsable(value)) {
      usable++
      sum += value
    }
  }

  if (inWindow === 0 || usable / inWindow < THRESHOLD_EFFORT_COVERAGE_MIN) return null

  return sum / usable
}

export interface ThresholdEffortHrEvidence {
  corroborated: boolean
  /** Machine-readable reason, for logs. */
  reason:
    | 'no_hr_stream'
    | 'no_hr_reference'
    | 'hr_artifacts'
    | 'insufficient_hr_coverage'
    | 'below_threshold_band'
    | 'in_threshold_band'
  avgHr?: number
  floorHr?: number
}

/**
 * Does the heart rate recorded over a peak effort's own window show the athlete
 * was actually working at threshold?
 *
 * The bar is the floor of the athlete's Z4 band as `calculateHrZones` already
 * defines it (0.93 x LTHR, or 0.8 x max HR when no LTHR is known) — no new
 * coefficient is invented here. Note this is deliberately *not*
 * `resolveHrWorkThreshold`: that is interval detection's easy/work boundary
 * (0.82 x LTHR / 0.7 x max HR), which a steady easy run clears comfortably.
 *
 * The session's own max HR is likewise not accepted as a reference. On an easy
 * run the session max is itself an easy heart rate, so anything measured
 * relative to it passes — the gate would fail open exactly where it matters.
 *
 * Every "we cannot tell" path returns `corroborated: false`: a missing
 * recommendation is invisible, a wrong one moves the athlete's training zones.
 */
export function corroborateThresholdEffortWithHr(args: {
  times: number[]
  heartrate?: number[] | null
  startSec: number
  endSec: number
  lthr?: number | null
  maxHr?: number | null
}): ThresholdEffortHrEvidence {
  const { times, heartrate, startSec, endSec, lthr, maxHr } = args

  if (!Array.isArray(heartrate) || heartrate.length === 0) {
    return { corroborated: false, reason: 'no_hr_stream' }
  }

  const floorHr = calculateHrZones(lthr || null, maxHr || null).find((zone) =>
    zone.name.startsWith('Z4')
  )?.min

  if (!floorHr || floorHr <= 0) {
    return { corroborated: false, reason: 'no_hr_reference' }
  }

  const time: number[] = []
  const effortHr: number[] = []
  times.forEach((second, index) => {
    if (second >= startSec && second <= endSec) {
      time.push(second)
      effortHr.push(heartrate[index] ?? 0)
    }
  })
  // A zero is a dropped sample, not a resting heart rate, so it is not averaged.
  const avgHr = averageOverWindow(time, effortHr, startSec, endSec, (hr) => hr > 0)

  if (avgHr === null) {
    return { corroborated: false, reason: 'insufficient_hr_coverage', floorHr }
  }

  const stats = getHrStats({ streams: { time, heartrate: effortHr } })
  if (stats.artifactFlag) return { corroborated: false, reason: 'hr_artifacts', floorHr }

  // At coarse recording intervals a complete effort can fall below the 60-reading
  // floor. Require actual time coverage and credit at most a minute per reading.
  if (!stats.usable) {
    const covered = sampleCoverageSeconds(time).reduce(
      (sum, seconds, i) => sum + (effortHr[i]! > 0 ? Math.min(seconds, 60) : 0),
      0
    )
    if (covered < Math.max(60, (endSec - startSec) * THRESHOLD_EFFORT_COVERAGE_MIN))
      return { corroborated: false, reason: 'insufficient_hr_coverage', floorHr }
  }

  return {
    corroborated: avgHr >= floorHr,
    reason: avgHr >= floorHr ? 'in_threshold_band' : 'below_threshold_band',
    avgHr,
    floorHr
  }
}

export interface ThresholdEffortWorkEvidence {
  corroborated: boolean
  /** Machine-readable reason, for logs. */
  reason:
    'no_corroborating_axis' | 'insufficient_coverage' | 'below_threshold_band' | 'in_threshold_band'
  /** Which axis produced the verdict. */
  axis?: 'power' | 'pace'
  avgValue?: number
  floorValue?: number
}

/**
 * Was a peak effort's own window worked at threshold *on a non-heart-rate axis*?
 *
 * This is the LTHR counterpart of `corroborateThresholdEffortWithHr`, and it
 * exists because that function cannot serve here: corroborating a heart-rate
 * derived threshold with heart rate is circular — the same 20 minute window
 * would be both the claim and its own evidence. Power and pace are independent
 * measurements of how hard the athlete was actually working, so they can vouch
 * for the effort without begging the question (CW-420).
 *
 * The bar on each axis is that axis's own Z4 floor as the shared zone models
 * already define it — `calculatePowerZones` (0.9 x FTP) and `calculatePaceZones`
 * (0.95 x threshold speed). No new coefficient is invented here, exactly as in
 * the CW-413 heart-rate precedent.
 *
 * Both references are the athlete's *stored* FTP and threshold pace, never a
 * value detected in this same pass, so there is no cross-metric feedback loop.
 *
 * The axes are an OR: a ride corroborated by power and a run corroborated by
 * pace both count, and the first axis that clears its floor wins. When neither
 * axis is available — no stored FTP and no stored threshold pace, or no matching
 * stream — the answer is `no_corroborating_axis` and the caller must not
 * nominate. Preferring no recommendation over a weak one is the whole reason
 * CW-413 works, and a machine-generated LTHR moves every heart rate zone in the
 * app.
 */
export function corroborateThresholdEffortWithWorkRate(args: {
  times: number[]
  watts?: number[] | null
  velocity?: number[] | null
  startSec: number
  endSec: number
  ftp?: number | null
  /** The athlete's stored threshold pace, in seconds per kilometre. */
  thresholdPaceSecPerKm?: number | null
}): ThresholdEffortWorkEvidence {
  const { times, watts, velocity, startSec, endSec, ftp, thresholdPaceSecPerKm } = args

  const axes: Array<{ axis: 'power' | 'pace'; values: number[]; floor: number }> = []

  if (Array.isArray(watts) && watts.length > 0 && ftp && ftp > 0) {
    const floor = calculatePowerZones(ftp).find((zone) => zone.name.startsWith('Z4'))?.min
    if (floor && floor > 0) axes.push({ axis: 'power', values: watts, floor })
  }

  if (
    Array.isArray(velocity) &&
    velocity.length > 0 &&
    thresholdPaceSecPerKm &&
    thresholdPaceSecPerKm > 0
  ) {
    // Zones are built from threshold *speed* in m/s; the profile stores pace in
    // seconds per kilometre.
    const thresholdSpeed = 1000 / thresholdPaceSecPerKm
    const floor = calculatePaceZones(thresholdSpeed).find((zone) => zone.name.startsWith('Z4'))?.min
    if (floor && floor > 0) axes.push({ axis: 'pace', values: velocity, floor })
  }

  if (axes.length === 0) return { corroborated: false, reason: 'no_corroborating_axis' }

  let rejection: ThresholdEffortWorkEvidence | null = null

  for (const { axis, values, floor } of axes) {
    // Unlike heart rate, a zero here is real: coasting and standing still are
    // part of the effort and drag the average down, which fails safe.
    const avgValue = averageOverWindow(times, values, startSec, endSec, (value) => value >= 0)

    if (avgValue === null) {
      rejection ??= {
        corroborated: false,
        reason: 'insufficient_coverage',
        axis,
        floorValue: floor
      }
      continue
    }

    if (avgValue >= floor) {
      return { corroborated: true, reason: 'in_threshold_band', axis, avgValue, floorValue: floor }
    }

    // A measured rejection is more informative than an unmeasurable one.
    rejection = {
      corroborated: false,
      reason: 'below_threshold_band',
      axis,
      avgValue,
      floorValue: floor
    }
  }

  return rejection ?? { corroborated: false, reason: 'no_corroborating_axis' }
}

function describeMaxHr(newValue: number, oldValue: number) {
  return hasPreviousValue(oldValue)
    ? `We detected a new max heart rate of ${newValue} bpm (previous: ${oldValue} bpm).`
    : `We detected your max heart rate: ${newValue} bpm.`
}

/**
 * What the workouts behind higher waiting maximum heart rates show now, by workout. Read before the
 * transaction, because recordings are large and the athlete's other changes wait for its lock.
 * Streams that are gone or could not be read say nothing against the value, so they are left out.
 */
async function readPendingPeaks(
  userId: string,
  workoutId: string,
  newValue: number,
  client: Prisma.TransactionClient
): Promise<Map<string, number>> {
  const waiting = await client.recommendation.findMany({
    where: { userId, metric: 'MAX_HR', status: 'ACTIVE', sourceType: 'workout' },
    select: { history: true }
  })
  const peaks = new Map<string, number>()
  for (const { history } of waiting) {
    const recorded = history as { newValue?: unknown; workoutId?: unknown } | null
    const sourceId = recorded?.workoutId
    if (typeof sourceId !== 'string' || sourceId === workoutId) continue
    if (!(Number(recorded?.newValue) > newValue)) continue
    const streams = await workoutStreamRepository.findByWorkoutId(sourceId)
    if (!streams) continue
    peaks.set(sourceId, trustedHrPeak(streams) ?? 0)
  }
  return peaks
}

function trustedHrPeak(streams: any): number | null {
  const stats = getHrStats({ streams })
  return stats.usable && !stats.artifactFlag ? getPlausibleHrPeak({ streams }) : null
}

/**
 * Whether a waiting maximum heart rate is higher than `newValue` and its workout still shows it.
 * A new detection from the same workout replaces it, and so does any after the workout was deleted,
 * hidden behind another copy or got other heart rate data.
 */
async function isHigherPeakStillValid(
  userId: string,
  workoutId: string,
  newValue: number,
  pending: { newValue?: unknown; workoutId?: unknown },
  peaks: Map<string, number>,
  client: Prisma.TransactionClient
) {
  const pendingValue = Number(pending.newValue)
  if (!(pendingValue > newValue)) return false
  if (typeof pending.workoutId !== 'string' || pending.workoutId === workoutId) return false

  const workout = await client.workout.findFirst({
    where: { id: pending.workoutId, userId, isDuplicate: false },
    select: { id: true }
  })
  return Boolean(workout) && (peaks.get(pending.workoutId) ?? pendingValue) >= pendingValue
}

async function isRetagged(
  client: Prisma.TransactionClient,
  userId: string,
  metric: string,
  recorded: Record<string, any>,
  type: string | null | undefined
) {
  const target = await findThresholdTarget(userId, metric, recorded, client)
  return isFromOtherSport(userId, metric, recorded, type, target, client)
}

/** A waiting recommendation that can no longer be accepted must not hold back another one. */
async function isSourceRetagged(
  client: Prisma.TransactionClient,
  userId: string,
  metric: string,
  recorded: Record<string, any>
) {
  if (typeof recorded.workoutId !== 'string') return false
  const source = await client.workout.findFirst({
    where: { id: recorded.workoutId, userId },
    select: { type: true }
  })
  return isRetagged(client, userId, metric, recorded, source?.type)
}

/** The title and text of a threshold recommendation. */
function thresholdCopy(
  metric: 'LTHR' | 'FTP' | 'MAX_HR' | 'THRESHOLD_PACE',
  oldValue: number,
  newValue: number,
  sportName: string | null,
  distanceUnits?: string | null
) {
  let title = `New ${metric} Threshold Detected`
  let description = ''

  // See `hasPreviousValue`: the copy branches on whether there is a real
  // previous value to compare against, never on the raw number.
  const hasPrevious = hasPreviousValue(oldValue)

  if (metric === 'LTHR') {
    title = sportName ? `New ${sportName} LTHR Detected` : 'New LTHR Detected'
    if (hasPrevious) {
      description = sportName
        ? `Your ${sportName} LTHR has increased from ${oldValue} to ${newValue} bpm.`
        : `Your LTHR has increased from ${oldValue} to ${newValue} bpm.`
    } else {
      description = sportName
        ? `We detected your ${sportName} LTHR: ${newValue} bpm.`
        : `We detected your LTHR: ${newValue} bpm.`
    }
  } else if (metric === 'FTP') {
    title = sportName ? `New ${sportName} FTP Detected` : 'New FTP Detected'
    if (hasPrevious) {
      description = sportName
        ? `Your ${sportName} FTP has increased from ${oldValue}W to ${newValue}W.`
        : `Your FTP has increased from ${oldValue}W to ${newValue}W.`
    } else {
      description = sportName
        ? `We detected your ${sportName} FTP: ${newValue}W.`
        : `We detected your FTP: ${newValue}W.`
    }
  } else if (metric === 'MAX_HR') {
    title = sportName ? `New Max Heart Rate Detected (${sportName})` : 'New Max Heart Rate Detected'
    description = describeMaxHr(newValue, oldValue)
  } else if (metric === 'THRESHOLD_PACE') {
    title = sportName ? `New Threshold Pace Detected (${sportName})` : 'New Threshold Pace Detected'
    const formattedPace = formatPromptPace(newValue, distanceUnits)
    if (hasPrevious) {
      description = sportName
        ? `Your ${sportName} threshold pace has improved to ${formattedPace}.`
        : `Your threshold pace has improved to ${formattedPace}.`
    } else {
      description = sportName
        ? `We detected your ${sportName} threshold pace: ${formattedPace}.`
        : `We detected your threshold pace: ${formattedPace}.`
    }
  }

  return { title, description }
}

/**
 * Whether a waiting recommendation from a later workout asks for more than this one. Analyzing an
 * old workout again must not take it away.
 */
async function isNewerAndStronger(
  client: any,
  userId: string,
  metric: string,
  recorded: Record<string, any>,
  newValue: number,
  workoutDate: Date
) {
  // A pace gets stronger as it gets lower.
  const isStronger =
    metric === 'THRESHOLD_PACE' ? recorded.newValue < newValue : recorded.newValue > newValue
  if (!isStronger || !recorded.workoutId) return false
  const workout = await client.workout.findFirst({
    where: { id: recorded.workoutId, userId, isDuplicate: false },
    select: { date: true }
  })
  return Boolean(workout) && workout.date > workoutDate
}

/**
 * Lets one analysis at a time write what it detected, and keeps the workout from being merged or
 * retagged until that is saved. Null when it is gone or hidden behind another copy by now.
 */
async function lockDetectedWorkout(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutId: string
) {
  await lockUser(tx, userId)
  await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${workoutId} FOR SHARE`
  return tx.workout.findFirst({
    where: { id: workoutId, userId, isDuplicate: false },
    select: { type: true }
  })
}

/**
 * Makes room for new values of an analysis that runs again. A threshold the athlete has accepted is
 * not detected a second time, so its row must stay, unless the new value is the same.
 */
async function deleteDetectedMetrics(
  tx: Prisma.TransactionClient,
  userId: string,
  workoutId: string,
  types: string[],
  newValue?: number
) {
  const accepted =
    newValue === undefined
      ? []
      : await tx.recommendation.findMany({
          where: {
            userId,
            sourceType: 'workout',
            status: 'COMPLETED',
            metric: { in: types },
            history: { path: ['workoutId'], equals: workoutId }
          },
          select: { metric: true, history: true }
        })
  const kept = (accepted ?? []).flatMap(({ metric, history }) => {
    const value = Number((history as { newValue?: unknown } | null)?.newValue)
    return metric && value && value !== newValue ? [{ type: metric, value }] : []
  })
  await tx.metricHistory.deleteMany({
    where: {
      userId,
      workoutId,
      source: 'AUTOMATIC',
      type: { in: types },
      ...(kept.length > 0 && { NOT: { OR: kept } })
    }
  })
}

type Improvement = { old: number; new: number }
/** `isBelowBand` marks a first value whose effort was too easy to count. */
type FirstEffort = Improvement & { detected: boolean; isBelowBand?: boolean }

/**
 * Whether the recording showed as much before it was saved again: then it was offered, or it was no
 * improvement, and a new reading that differs by a watt or a beat is no news either.
 */
function wasShownBefore(
  metric: ThresholdMetric,
  earlier: (Improvement & { detected?: boolean }) | null | undefined,
  now: Improvement
) {
  if (!earlier || isClearlyStronger(metric, now.new, earlier.new)) return false
  if (earlier.detected) return true
  return earlier.old > 0 && !isClearlyStronger(metric, earlier.new, earlier.old)
}

/**
 * Whether what a corrected recording shows only improves on the athlete's threshold because they
 * lowered it since the activity. They did so on purpose, so a mere correction does not offer the
 * value again.
 */
async function isLoweredSince(
  workout: { id: string; userId: string; date: Date },
  metric: ThresholdMetric,
  { old: current, new: shown }: Improvement
) {
  if (!current) return false
  const accepted = await globalPrisma.recommendation.findMany({
    where: {
      userId: workout.userId,
      sourceType: 'workout',
      status: 'COMPLETED',
      metric,
      history: { path: ['workoutId'], equals: workout.id }
    },
    select: { history: true }
  })
  const isLowered = accepted.some(({ history }) => {
    const value = Number((history as { newValue?: unknown } | null)?.newValue)
    return value > 0 && isClearlyStronger(metric, value, current)
  })
  if (isLowered) return true

  const changes = await globalPrisma.metricHistory.findMany({
    where: {
      userId: workout.userId,
      type: metric,
      source: 'MANUAL',
      date: { gte: workout.date }
    },
    orderBy: { date: 'asc' },
    select: { value: true, oldValue: true }
  })
  // Only the general values are logged, which a sport with a threshold of its own does not follow.
  const last = changes.at(-1)
  if (!last || Math.abs(last.value - current) >= 0.5) return false
  return changes.some(({ oldValue }) => oldValue && !isClearlyStronger(metric, shown, oldValue))
}

const findWorkoutToCheck = (userId: string, workoutId: string) =>
  globalPrisma.workout.findFirst({
    where: { id: workoutId, userId, isDuplicate: false },
    include: {
      user: {
        select: {
          id: true,
          lthr: true,
          ftp: true,
          maxHr: true,
          dob: true,
          distanceUnits: true
        }
      }
    }
  })

export const thresholdDetectionService = {
  /**
   * Detect potential new thresholds (LTHR, FTP) from workout data
   */
  async detectThresholdIncreases(
    workoutOrId: string | any,
    options: {
      dryRun?: boolean
      noNotify?: boolean
      prismaOverride?: any
      /** Thresholds to read without recommending them. */
      skip?: Set<ThresholdMetric>
    } = {}
  ) {
    const { dryRun = false, noNotify = false, prismaOverride = null, skip } = options
    const prisma = prismaOverride || globalPrisma

    logger.log('Starting threshold detection', { dryRun, noNotify })

    let workout: any
    if (typeof workoutOrId === 'string') {
      workout = await prisma.workout.findUnique({
        where: { id: workoutOrId },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              lthr: true,
              ftp: true,
              maxHr: true,
              // The non-circular reference a first max-HR nomination is
              // measured against (CW-446); without it nothing is nominated.
              dob: true,
              distanceUnits: true
            }
          }
        }
      })
      if (workout) {
        workout.streams = await workoutStreamRepository.findByWorkoutId(workoutOrId)
      }
    } else {
      workout = workoutOrId
      // Ensure streams are loaded if passed as object
      if (!workout.streams && workout.id) {
        workout.streams = await workoutStreamRepository.findByWorkoutId(workout.id)
      }
    }

    if (!workout || !workout.streams || (!workout.user && !workout.userId)) {
      logger.log('Threshold detection skipped: missing data or streams', {
        hasWorkout: !!workout,
        hasStreams: !!workout?.streams,
        hasUser: !!workout?.user
      })
      return null
    }

    // The visible copy counts, whoever asked for the analysis.
    if (workout.isDuplicate) {
      logger.log('Threshold detection skipped: hidden duplicate', { workoutId: workout.id })
      return null
    }

    const castWorkout = workout as any
    // The recommendation still waits in the app for what an import of older days brings
    const announces = !dryRun && !noNotify && isRecentForNotices(workout)

    const results = {
      lthr: null as FirstEffort | null,
      ftp: null as FirstEffort | null,
      maxHr: null as { old: number; new: number; detected: boolean } | null,
      thresholdPace: null as FirstEffort | null,
      minDurationMet: false,
      workoutDurationSec: workout.durationSec,
      workoutType: workout.type
    }

    // 1. Fetch Sport Settings for this workout type
    const sportSettings = await sportSettingsRepository.getForActivityType(
      workout.userId,
      workout.type || '',
      prisma,
      { createDefault: !dryRun }
    )

    const family = sportFamily(workout.type)
    const ftpProfile = thresholdProfile(sportSettings, 'ftp')
    const currentLthr = sportSettings?.lthr || workout.user?.lthr
    // Power of other sports says nothing about the general FTP, which is the one for cycling.
    const isGeneralFtp = usesGeneralFtp(workout.type)
    const hasOwnProfile = hasOwnFtp(ftpProfile)
    const currentFtp = isGeneralFtp
      ? sportSettings?.ftp || workout.user?.ftp
      : hasOwnProfile
        ? sportSettings?.ftp
        : null
    const currentMaxHr = sportSettings?.maxHr || (workout.user as any)?.maxHr
    const currentThresholdPace = sportSettings?.thresholdPace // stored as m/s

    // 2. Heart Rate Threshold & Max HR Detection
    if (
      workout.streams.heartrate &&
      Array.isArray(workout.streams.heartrate) &&
      Array.isArray(workout.streams.time)
    ) {
      // MAX HR DETECTION
      //
      // The third instance of the never-fires-for-a-first-time-athlete guard
      // (CW-446), and fixed differently from LTHR and FTP. Those two infer a
      // threshold from a 20 minute peak, so a first nomination needs the effort
      // corroborated on another axis or the coefficient mints a threshold off an
      // easy segment. A max HR infers nothing — it is observed — so it needs no
      // corroborating *axis*. What it does need is the session to be a session
      // in which a maximum could plausibly have been reached, and two separate
      // things have to be true of it.
      //
      // 1. The telemetry has to be trustworthy. An improvement is sanity-checked
      //    by the value it has to beat; a first nomination has nothing, so one
      //    240 bpm sample of strap static would become the athlete's max HR and
      //    skew every HR zone derived from it, including interval detection's
      //    work bar (CW-383). CW-395 already knows what impossible heart rate
      //    looks like, at two levels, and both are used: `getHrStats` decides
      //    whether the workout's heart rate can be trusted at all, and
      //    `getPlausibleHrPeak` picks the highest sample that survives the same
      //    band and rate-of-change rules. No second plausibility check is
      //    written here.
      //
      // 2. The peak has to be near-maximal. "Observed maximum" was the framing
      //    this ticket started from and it is half a sentence short: what the
      //    stream observes is the maximum of *one session*, and only a session
      //    taken near the athlete's limit makes that the same number as their
      //    maximum. Without this gate a recovery spin nominates its 142 bpm
      //    peak, the copy asserts it as "your max heart rate", and an athlete
      //    with no reason to doubt it confirms zones computed from 142.
      //
      // The reference for (2) must not be derived from the athlete's own heart
      // rate: they have no max HR, so there is no zone model to read a floor
      // from, and inventing one from this same session's numbers is the
      // circularity CW-420 already hit for LTHR. Age-predicted max (220 - age)
      // is independent of anything we are trying to establish, which is the
      // property that matters. It is a rough estimate — roughly +/- 11 bpm
      // across a population — so the floor sits below it rather than at it; see
      // `FIRST_MAX_HR_AGE_PREDICTED_FRACTION`. No date of birth means no
      // reference and therefore no nomination: a missing recommendation is
      // invisible and the athlete can still set their max HR by hand, while a
      // wrong one silently rewrites every zone they train by.
      // Both directions of the max HR branch share CW-395's gate (CW-449): the
      // value only ratchets upward, so one accepted artifact is permanent. The
      // peak is read from the stream because the device-reported
      // `workout.maxHr` is itself an unvetted raw maximum.
      const hrStats = getHrStats(workout)
      const hrTrustworthy = hrStats.usable && !hrStats.artifactFlag
      const plausiblePeak = hrTrustworthy ? getPlausibleHrPeak(workout) : null
      let nominatedMaxHr: number | null = null

      if (hasPreviousValue(currentMaxHr)) {
        if (plausiblePeak && plausiblePeak > currentMaxHr) nominatedMaxHr = plausiblePeak
      } else {
        const nearMaximalFloor = agePredictedMaxHrFloor((workout.user as any)?.dob)

        if (plausiblePeak && nearMaximalFloor && plausiblePeak >= nearMaximalFloor) {
          nominatedMaxHr = plausiblePeak
        } else {
          logger.log('First max HR nomination rejected', {
            workoutId: workout.id,
            hrUsable: hrStats.usable,
            hrArtifactFlag: hrStats.artifactFlag,
            implausibleRatio: hrStats.implausibleRatio,
            jumpRatio: hrStats.jumpRatio,
            reason: !plausiblePeak
              ? 'no_trustworthy_hr'
              : !nearMaximalFloor
                ? 'no_age_reference'
                : 'below_near_maximal_floor'
          })
        }
      }

      if (nominatedMaxHr) {
        results.maxHr = { old: currentMaxHr || 0, new: nominatedMaxHr, detected: true }
        if (!dryRun && !noNotify && !skip?.has('MAX_HR')) {
          const owner = thresholdProfile(sportSettings, 'maxHr')
          const sportName = owner?.name?.trim() || null
          const isRecommended = await this.createThresholdRecommendation(
            workout.userId,
            workout.id,
            'MAX_HR',
            currentMaxHr || 0,
            nominatedMaxHr,
            nominatedMaxHr,
            sportName,
            workout.date,
            prisma,
            !announces,
            undefined,
            owner?.id,
            workout.type
          )
          if (announces && isRecommended) {
            const workoutLabel = workout.title || workout.type || 'workout'
            await createUserNotification(workout.userId, {
              title: sportName
                ? `New Max Heart Rate Detected (${sportName})`
                : 'New Max Heart Rate Detected',
              message: hasPreviousValue(currentMaxHr)
                ? sportName
                  ? `We detected a new peak heart rate of ${nominatedMaxHr} bpm for your ${sportName} profile during "${workoutLabel}".`
                  : `We detected a new peak heart rate of ${nominatedMaxHr} bpm during "${workoutLabel}".`
                : sportName
                  ? `We detected your ${sportName} profile max heart rate: ${nominatedMaxHr} bpm, based on "${workoutLabel}".`
                  : `We detected your max heart rate: ${nominatedMaxHr} bpm, based on "${workoutLabel}".`,
              icon: 'i-ph-heart-bold',
              link: `/activities/${workout.id}`
            })
          }
        }
      }

      // LTHR DETECTION
      const hrPeaks = findPeakEfforts(
        workout.streams.time as number[],
        workout.streams.heartrate as number[],
        'heartrate'
      )

      const peak20m = hrPeaks.find((p) => p.duration === 1200)
      const peak20mHR = peak20m?.value

      if (peak20m && peak20mHR) {
        // Industry standard (TrainingPeaks): LTHR is estimated as 95% of peak 20m HR
        // unless it's a specific 30m test protocol. For auto-detection, 95% is more accurate.
        const estimatedLthr = Math.round(peak20mHR * 0.95)

        const isRun = hasRunningPace(workout.type)
        const isBike = normalizeWorkoutSport(workout.type) === 'ride'

        const minDurationSec = isRun ? 40 * 60 : isBike ? 50 * 60 : 30 * 60
        const minMet = workout.durationSec >= minDurationSec

        results.minDurationMet = minMet

        // Two different questions, so two different tests (CW-420).
        //
        // The athlete who already has an LTHR is vouched for by the improvement
        // test: a 20 minute peak that beats their known threshold is itself the
        // evidence, and the value only ever ratchets upward. The window average
        // absorbs a lone spike but not a sustained burst of strap static, so the
        // telemetry has to be trustworthy too (CW-449).
        //
        // The athlete who has none had, until CW-420, no path at all — the
        // branch required `currentLthr` to be truthy, so a first-time athlete
        // never received an LTHR and their heart rate zones stayed unset,
        // silently degrading every zone-based analysis and (since CW-383/CW-384)
        // interval detection too. Enabling it naively would be the CW-413 bug
        // inverted: the 0.95 coefficient cannot tell a maximal 20 minutes from
        // the steady middle of an easy ride, and there is nothing to beat.
        //
        // Decision (product, 2026-08-10): nominate, but only on corroborated
        // effort — and on an axis other than heart rate, because corroborating
        // an HR-derived threshold with HR is circular. Power or pace must show
        // the same window was worked at threshold. If neither is available we do
        // not nominate at all; a missing recommendation is invisible, a wrong one
        // moves every training zone the athlete has. The result is a
        // recommendation the athlete confirms, never a write to their profile.
        let accepted: boolean
        let isBelowBand = false

        if (currentLthr) {
          accepted = estimatedLthr > currentLthr && minMet && hrTrustworthy
        } else {
          const evidence = corroborateThresholdEffortWithWorkRate({
            times: workout.streams.time as number[],
            watts: workout.streams.watts as number[] | null,
            velocity: workout.streams.velocity as number[] | null,
            startSec: peak20m.start_time,
            endSec: peak20m.end_time,
            ftp: currentFtp,
            thresholdPaceSecPerKm: currentThresholdPace ? 1000 / currentThresholdPace : null
          })
          accepted = minMet && evidence.corroborated && hrTrustworthy
          isBelowBand = evidence.reason === 'below_threshold_band'

          if (!accepted) {
            logger.log('LTHR nomination rejected', {
              workoutId: workout.id,
              hrTrustworthy,
              reason: evidence.reason,
              axis: evidence.axis,
              minMet
            })
          }
        }

        if (accepted) {
          results.lthr = { old: currentLthr || 0, new: estimatedLthr, detected: true }

          if (!dryRun && !skip?.has('LTHR')) {
            const owner = thresholdProfile(sportSettings, 'lthr')
            const sportName = owner?.name?.trim() || null
            const isRecommended = await this.createThresholdRecommendation(
              workout.userId,
              workout.id,
              'LTHR',
              currentLthr || 0,
              estimatedLthr,
              peak20mHR,
              sportName,
              workout.date,
              prisma,
              !announces,
              undefined,
              owner?.id,
              workout.type
            )

            if (announces && isRecommended) {
              await createUserNotification(workout.userId, {
                title: sportName
                  ? `New Heart Rate Threshold Detected (${sportName})`
                  : 'New Heart Rate Threshold Detected',
                message: hasPreviousValue(currentLthr)
                  ? sportName
                    ? `Congratulations! Your ${sportName} profile threshold heart rate increased to ${estimatedLthr} bpm (previous: ${currentLthr} bpm) based on "${workout.title}".`
                    : `Congratulations! Your threshold heart rate increased to ${estimatedLthr} bpm (previous: ${currentLthr} bpm) based on "${workout.title}".`
                  : sportName
                    ? `We detected your ${sportName} profile threshold heart rate: ${estimatedLthr} bpm, based on "${workout.title}".`
                    : `We detected your threshold heart rate: ${estimatedLthr} bpm, based on "${workout.title}".`,
                icon: 'i-ph-heartbeat-bold',
                link: `/activities/${workout.id}`
              })
            }
          }
        } else {
          results.lthr = { old: currentLthr || 0, new: estimatedLthr, detected: false, isBelowBand }
        }
      }
    }

    // 3. Power Threshold (FTP) & Power Peaks Detection
    if (
      workout.streams.watts &&
      Array.isArray(workout.streams.watts) &&
      Array.isArray(workout.streams.time)
    ) {
      const powerPeaks = findPeakEfforts(
        workout.streams.time as number[],
        workout.streams.watts as number[],
        'power'
      )

      const peak20m = powerPeaks.find((p) => p.duration === 1200)
      const peak20mPower = peak20m?.value

      // Without a profile of its own, the FTP of a run would be stored as the one for cycling.
      if (peak20m && peak20mPower && canDetectFtp(workout.type, hasOwnProfile)) {
        const estimatedFtp = Math.round(peak20mPower * 0.95)

        // Same two questions as the LTHR branch above, and the same decision
        // (CW-420). The improvement path is untouched: beating a known FTP over
        // 20 minutes is its own evidence.
        //
        // The first nomination has nothing to beat, so the 0.95 coefficient
        // alone would happily mint an FTP off the strongest 20 minutes of an
        // easy ride. FTP is the tractable half of this ticket: heart rate is an
        // independent axis here, so the CW-413 corroboration applies directly —
        // the same window must also sit in the athlete's Z4 heart rate band.
        // `corroborateThresholdEffortWithHr` fails safe on every "we cannot
        // tell" path (no strap, no HR reference, dropouts), so an athlete with
        // no HR data gets no nomination rather than a guessed one.
        let accepted: boolean
        let isBelowBand = false

        if (currentFtp) {
          accepted = estimatedFtp > currentFtp
        } else {
          const evidence = corroborateThresholdEffortWithHr({
            times: workout.streams.time as number[],
            heartrate: workout.streams.heartrate as number[] | null,
            startSec: peak20m.start_time,
            endSec: peak20m.end_time,
            lthr: currentLthr,
            maxHr: currentMaxHr
          })
          accepted = evidence.corroborated
          isBelowBand = evidence.reason === 'below_threshold_band'

          if (!accepted) {
            logger.log('FTP nomination rejected: no threshold-intensity evidence', {
              workoutId: workout.id,
              reason: evidence.reason
            })
          }
        }

        if (accepted) {
          results.ftp = { old: currentFtp || 0, new: estimatedFtp, detected: true }

          if (!dryRun && !skip?.has('FTP')) {
            const owner = ftpProfile
            const sportName = owner?.name?.trim() || null
            const isRecommended = await this.createThresholdRecommendation(
              workout.userId,
              workout.id,
              'FTP',
              currentFtp || 0,
              estimatedFtp,
              peak20mPower,
              sportName,
              workout.date,
              prisma,
              !announces,
              undefined,
              owner?.id,
              workout.type
            )

            if (announces && isRecommended) {
              await createUserNotification(workout.userId, {
                title: sportName ? `New ${sportName} FTP Detected` : 'New FTP Detected',
                message: hasPreviousValue(currentFtp)
                  ? sportName
                    ? `Great job! Your ${sportName} profile FTP increased to ${estimatedFtp}W (previous: ${currentFtp}W) based on "${workout.title || 'your workout'}".`
                    : `Great job! Your FTP increased to ${estimatedFtp}W (previous: ${currentFtp}W) based on "${workout.title || 'your workout'}".`
                  : sportName
                    ? `We detected your ${sportName} profile FTP: ${estimatedFtp}W, based on "${workout.title || 'your workout'}".`
                    : `We detected your FTP: ${estimatedFtp}W, based on "${workout.title || 'your workout'}".`,
                icon: 'i-ph-fire-bold',
                link: `/activities/${workout.id}`
              })
            }
          }
        } else {
          results.ftp = { old: currentFtp || 0, new: estimatedFtp, detected: false, isBelowBand }
        }
      }

      // LOG POWER PEAKS (5s, 1m, 5m)
      const peak5s = powerPeaks.find((p) => p.duration === 5)?.value
      const peak1m = powerPeaks.find((p) => p.duration === 60)?.value
      const peak5m = powerPeaks.find((p) => p.duration === 300)?.value

      if (!dryRun) {
        const peakLogs: Prisma.MetricHistoryCreateManyInput[] = []
        if (peak5s)
          peakLogs.push({
            userId: workout.userId,
            type: 'PEAK_POWER_5S',
            value: peak5s,
            oldValue: null,
            workoutId: workout.id,
            date: workout.date,
            source: 'AUTOMATIC'
          })
        if (peak1m)
          peakLogs.push({
            userId: workout.userId,
            type: 'PEAK_POWER_1M',
            value: peak1m,
            oldValue: null,
            workoutId: workout.id,
            date: workout.date,
            source: 'AUTOMATIC'
          })
        if (peak5m)
          peakLogs.push({
            userId: workout.userId,
            type: 'PEAK_POWER_5M',
            value: peak5m,
            oldValue: null,
            workoutId: workout.id,
            date: workout.date,
            source: 'AUTOMATIC'
          })
        if (peakLogs.length > 0) {
          await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            if (!(await lockDetectedWorkout(tx, workout.userId, workout.id))) return
            await deleteDetectedMetrics(
              tx,
              workout.userId,
              workout.id,
              peakLogs.map((log) => log.type)
            )
            await tx.metricHistory.createMany({ data: peakLogs })
          }, USER_LOCK_TRANSACTION)
        }
      }
    }

    // 4. Threshold Pace Detection (Running)
    if (
      family === 'Run' &&
      workout.streams.velocity &&
      Array.isArray(workout.streams.velocity) &&
      Array.isArray(workout.streams.time)
    ) {
      // Threshold pace is read off a 40 minute effort, which is deliberately not
      // one of the shared DEFAULT_PEAK_DURATIONS buckets: adding it there would
      // mint a POWER_40M personal-best type and a "40m" row in the UI peaks
      // table. Ask for the one bucket this branch consumes instead.
      const pacePeaks = findPeakEfforts(
        workout.streams.time as number[],
        workout.streams.velocity as number[],
        'pace',
        [{ sec: THRESHOLD_PACE_PEAK_DURATION_SEC, label: '40m' }]
      )
      const peak40m = pacePeaks.find((p) => p.duration === THRESHOLD_PACE_PEAK_DURATION_SEC) // 40m
      const peak40mPace = peak40m?.value

      if (peak40m && peak40mPace) {
        const detectedPacePerKm = 1000 / peak40mPace // s/km
        const oldSpeed = currentThresholdPace || castWorkout.thresholdPace // m/s
        const effectiveOldPace = oldSpeed ? 1000 / oldSpeed : null // s/km

        // Two different questions, so two different tests.
        //
        // The athlete who already has a threshold pace is vouched for by the
        // improvement test: 40 minutes held faster than their known threshold is
        // itself the evidence, and the value only ever ratchets upward.
        //
        // The first nomination has nothing to beat, so that test degenerates to
        // "any 40 minute stretch qualifies" — and the longest steady stretch of a
        // long *easy* run qualifies just as readily as a threshold effort. Since
        // CW-384/CW-401 that would also drag interval detection's pace work bar
        // (0.8 x thresholdPace) down with it. Make the first nomination prove the
        // effort was near threshold before it counts (CW-413).
        let accepted: boolean
        let isBelowBand = false

        if (effectiveOldPace) {
          accepted = detectedPacePerKm < effectiveOldPace - 2 // 2s improvement
        } else {
          const evidence = corroborateThresholdEffortWithHr({
            times: workout.streams.time as number[],
            heartrate: workout.streams.heartrate as number[] | null,
            startSec: peak40m.start_time,
            endSec: peak40m.end_time,
            lthr: currentLthr,
            maxHr: currentMaxHr
          })
          accepted = evidence.corroborated
          isBelowBand = evidence.reason === 'below_threshold_band'

          if (!accepted) {
            logger.log('Threshold pace nomination rejected: no threshold-intensity evidence', {
              workoutId: workout.id,
              reason: evidence.reason
            })
          }
        }

        if (accepted) {
          results.thresholdPace = {
            old: effectiveOldPace || 0,
            new: detectedPacePerKm,
            detected: true
          }
          if (!dryRun && !skip?.has('THRESHOLD_PACE')) {
            const owner = thresholdProfile(sportSettings, 'thresholdPace')
            const sportName = owner?.name?.trim() || null
            await this.createThresholdRecommendation(
              workout.userId,
              workout.id,
              'THRESHOLD_PACE',
              effectiveOldPace || 0,
              detectedPacePerKm,
              detectedPacePerKm,
              sportName,
              workout.date,
              prisma,
              !announces,
              workout.user?.distanceUnits,
              owner?.id,
              workout.type
            )
          }
        } else {
          results.thresholdPace = {
            old: effectiveOldPace || 0,
            new: detectedPacePerKm,
            detected: false,
            isBelowBand
          }
        }
      }
    }

    return results
  },

  /**
   * For a workout that just got its first heart rate, power or speed: an analysis that finished
   * before found no thresholds in it. `added` names those channels and has the recording as it was.
   * Never throws.
   */
  async detectFromLateStreams(
    workoutId: string,
    added?: { channels: string[]; before?: Record<string, any> }
  ): Promise<void> {
    try {
      const workout = await globalPrisma.workout.findUnique({
        where: { id: workoutId },
        select: { userId: true, aiAnalysisStatus: true, date: true }
      })
      if (!isCheckedAfterAnalysis(workout)) return
      const skip = added && (await this.findKnownThresholds(workout!.userId, workoutId, added))
      await this.detectThresholdIncreases(workoutId, { ...(skip?.size && { skip }) })
    } catch (error) {
      console.error('[ThresholdDetection] Failed to check a late recording', { workoutId, error })
    }
  },

  /**
   * The thresholds that late samples are no reason to offer: the effort was there before them, or
   * the athlete has lowered the threshold since on purpose.
   */
  async findKnownThresholds(
    userId: string,
    workoutId: string,
    { channels, before }: { channels: string[]; before?: Record<string, any> }
  ) {
    const known = new Set<ThresholdMetric>()
    const workout = await findWorkoutToCheck(userId, workoutId)
    if (!workout) return known
    const streams = await workoutStreamRepository.findByWorkoutId(workoutId)
    const read = (recording: unknown) =>
      this.detectThresholdIncreases({ ...workout, streams: recording }, { dryRun: true })
    const now = await read(streams)
    const then = before ? await read(before) : null
    const keys = [
      ['FTP', 'ftp'],
      ['LTHR', 'lthr'],
      ['MAX_HR', 'maxHr'],
      ['THRESHOLD_PACE', 'thresholdPace']
    ] as const
    for (const [metric, key] of keys) {
      const result = now?.[key]
      if (!result?.detected) continue
      const earlier = then?.[key]
      const wasShown =
        !channels.includes(METRIC_CHANNELS[metric]) && wasShownBefore(metric, earlier, result)
      if (wasShown || (await isLoweredSince(workout, metric, result))) known.add(metric)
    }
    return known
  },

  /**
   * What the recording of a visible workout gives for each threshold, whether or not that improves
   * on the athlete's value. Null without a recording. That and an incomplete one say nothing against
   * a detected value.
   */
  async readShownThresholds(userId: string, workoutId: string) {
    const workout = await findWorkoutToCheck(userId, workoutId)
    if (!workout) return null
    const streams: any = await workoutStreamRepository.findByWorkoutId(workoutId)
    if (!streams?.time?.length) return null
    const recorded = { ...workout, streams }
    const results = await this.detectThresholdIncreases(recorded, { dryRun: true })
    if (!results) return null
    const read = (
      channel: 'heartrate' | 'watts' | 'velocity',
      value: number | null | undefined
    ): number | null =>
      hasCompleteChannel(streams, channel, workout.durationSec) ? (value ?? null) : null
    const shown: ShownThresholds = {
      isCoarse: isCoarseRecording(streams.time),
      values: {
        FTP: read('watts', results.ftp?.new),
        LTHR: read('heartrate', results.lthr?.new),
        // Its result is only there for a new maximum.
        MAX_HR: read('heartrate', trustedHrPeak(streams)),
        THRESHOLD_PACE: read('velocity', results.thresholdPace?.new)
      }
    }
    // A first value also needs the effort to prove itself. A complete heart rate can say it did not.
    const disproved: ThresholdMetric[] = hasCompleteChannel(
      streams,
      'heartrate',
      workout.durationSec
    )
      ? (
          [
            ['FTP', results.ftp],
            ['LTHR', results.lthr],
            ['THRESHOLD_PACE', results.thresholdPace]
          ] as const
        )
          .filter(([, result]) => result?.isBelowBand)
          .map(([metric]) => metric)
      : []
    return { workout: recorded, shown, unqualified: disproved }
  },

  /**
   * After the recording of a workout was saved again with other data: takes back the thresholds
   * detected in it that it no longer shows, and offers what it shows now. `changed` names the
   * samples that differ from the recording `before`: after a finished analysis they can show a
   * threshold for the first time.
   * Sends no messages, because the athlete knows the effort. Never throws.
   */
  async recheckAfterCorrection(
    workoutId: string,
    changed: string[] = [],
    before?: Record<string, any>
  ): Promise<void> {
    try {
      const detected = await globalPrisma.metricHistory.findMany({
        where: { workoutId, source: 'AUTOMATIC', type: { in: THRESHOLD_METRICS } },
        select: { userId: true, type: true, value: true }
      })
      const workout = await globalPrisma.workout.findUnique({
        where: { id: workoutId },
        select: { userId: true, aiAnalysisStatus: true, date: true }
      })
      const unseen = isCheckedAfterAnalysis(workout)
        ? THRESHOLD_METRICS.filter(
            (metric) =>
              !detected.some(({ type }) => type === metric) &&
              (changed.includes('time') ||
                METRIC_EVIDENCE[metric].some((channel) => changed.includes(channel)))
          )
        : []
      const userId = detected[0]?.userId ?? (unseen.length > 0 ? workout?.userId : undefined)
      if (!userId) return
      const read = await this.readShownThresholds(userId, workoutId)
      if (!read) return
      const metricsWhere = (test: (type: ThresholdMetric, value: number) => boolean) =>
        detected
          .filter(({ type, value }) => test(type as ThresholdMetric, value))
          .map(({ type }) => type as ThresholdMetric)
      const shownBefore =
        before && (unseen.length > 0 || read.unqualified.length > 0)
          ? await this.detectThresholdIncreases(
              { ...read.workout, streams: before },
              { dryRun: true }
            )
          : null
      const earlier: Partial<Record<ThresholdMetric, FirstEffort | null>> = {
        FTP: shownBefore?.ftp,
        LTHR: shownBefore?.lthr,
        MAX_HR: shownBefore?.maxHr,
        THRESHOLD_PACE: shownBefore?.thresholdPace
      }
      // Only what this correction took away: the athlete's own values move the bar as well
      const lost = metricsWhere(
        (type, value) =>
          disprovesThreshold(read.shown, type, value) ||
          (read.unqualified.includes(type) && Boolean(earlier[type]?.detected))
      )
      const raised = metricsWhere((type, value) => improvesThreshold(read.shown, type, value))
      if (lost.length > 0) {
        await globalPrisma.$transaction(async (tx) => {
          await lockUser(tx, userId)
          await withdrawDetectedThresholds(tx, userId, [workoutId], lost)
        }, USER_LOCK_TRANSACTION)
      }
      const metrics = new Set([...lost, ...raised, ...unseen])
      if (metrics.size === 0) return
      await this.recommendQuietly(read.workout, metrics, async (metric, result) => {
        // The analysis did not offer it then, so the athlete's threshold changed, not the recording.
        // One that only now counts, such as with a corrected heart rate, was never there to offer.
        if (unseen.includes(metric) && wasShownBefore(metric, earlier[metric], result)) return false
        return !(await isLoweredSince(read.workout, metric, result))
      })
    } catch (error) {
      console.error('[ThresholdDetection] Failed to check a corrected recording', {
        workoutId,
        error
      })
    }
  },

  /** Recommends what the workout shows for these thresholds, without a message. */
  async recommendQuietly(
    workout: any,
    metrics: Set<string>,
    isWanted?: (metric: ThresholdMetric, result: Improvement) => Promise<boolean>
  ) {
    const results = await this.detectThresholdIncreases(workout, { dryRun: true })
    if (!results) return
    const profile = await sportSettingsRepository.getForActivityType(
      workout.userId,
      workout.type || '',
      globalPrisma,
      { createDefault: false }
    )
    const detections = [
      ['FTP', results.ftp],
      ['LTHR', results.lthr],
      ['MAX_HR', results.maxHr],
      ['THRESHOLD_PACE', results.thresholdPace]
    ] as const
    for (const [metric, result] of detections) {
      if (!result?.detected || !metrics.has(metric)) continue
      if (isWanted && !(await isWanted(metric, result))) continue
      const owner = thresholdProfile(profile, THRESHOLD_FIELDS[metric]!)
      await this.createThresholdRecommendation(
        workout.userId,
        workout.id,
        metric,
        result.old,
        result.new,
        result.new,
        owner?.name?.trim() || null,
        workout.date,
        undefined,
        true,
        workout.user?.distanceUnits,
        owner?.id,
        workout.type
      )
    }
  },

  /**
   * After a merge: replaces the waiting recommendations of the hidden copies, which can no longer
   * be accepted, with what the visible workout shows for the same thresholds. Sends no messages,
   * because the athlete knows the effort. Never throws: the merge already happened.
   */
  async replaceHiddenRecommendations(userId: string, visibleId: string): Promise<void> {
    try {
      const waiting = await globalPrisma.recommendation.findMany({
        where: {
          userId,
          status: 'ACTIVE',
          sourceType: 'workout',
          metric: { in: ['FTP', 'LTHR', 'MAX_HR', 'THRESHOLD_PACE'] }
        },
        select: { metric: true, history: true }
      })
      const sourceOf = (recommendation: { history: unknown }) =>
        (recommendation.history as { workoutId?: unknown } | null)?.workoutId
      const sourceIds = waiting.map(sourceOf).filter((id): id is string => typeof id === 'string')
      if (sourceIds.length === 0) return
      const copies = await globalPrisma.workout.findMany({
        where: { id: { in: sourceIds }, userId, isDuplicate: true, duplicateOf: visibleId },
        select: { id: true }
      })
      const copyIds = new Set<unknown>(copies.map((copy) => copy.id))
      const metrics = new Set(
        waiting.filter((rec) => copyIds.has(sourceOf(rec))).map((rec) => rec.metric)
      )
      if (metrics.size === 0) return

      const workout = await findWorkoutToCheck(userId, visibleId)
      if (workout) await this.recommendQuietly(workout, metrics)
    } catch (error) {
      console.error('[ThresholdDetection] Failed to check the recommendations of merged copies', {
        workoutId: visibleId,
        error
      })
    }
  },

  /**
   * Create a recommendation record for a threshold update. Returns false when the same or a stronger
   * value is already waiting for the athlete, which then stays, and when the workout was merged behind
   * another one, deleted or given another sport since it was read. `detectedType` is the sport that
   * the detection went by: it decided which threshold and rules applied.
   */
  async createThresholdRecommendation(
    userId: string,
    workoutId: string,
    metric: 'LTHR' | 'FTP' | 'MAX_HR' | 'THRESHOLD_PACE',
    oldValue: number,
    newValue: number,
    peakValue: number,
    sportName: string | null,
    workoutDate: Date,
    prismaOverride?: any,
    noNotify: boolean = false,
    distanceUnits?: string | null,
    sportProfileId: string | null = null,
    detectedType?: string | null
  ) {
    const prisma = prismaOverride || globalPrisma
    let comparedValue = oldValue
    const unit = metric === 'FTP' ? 'W' : metric === 'THRESHOLD_PACE' ? 's/km' : ' bpm'

    const pendingPeaks =
      metric === 'MAX_HR'
        ? await readPendingPeaks(userId, workoutId, newValue, prisma)
        : new Map<string, number>()

    const target = { workoutId, sportName, sportProfileId }
    /** Of the recommendation that applies the value, for the button of the email. */
    let recommendationId: string | undefined
    const isRecommended: boolean = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const source = await lockDetectedWorkout(tx, userId, workoutId)
        if (!source) return false
        if (detectedType !== undefined && source.type && source.type !== detectedType) return false
        if (await isRetagged(tx, userId, metric, target, source.type)) return false

        // The athlete's value can have changed since the detection read it, so compare again.
        const current = readStoredThreshold(
          metric,
          await findThresholdTarget(userId, metric, target, tx),
          await tx.user.findUnique({
            where: { id: userId },
            select: { ftp: true, lthr: true, maxHr: true }
          })
        )
        if (current !== null) {
          const isImprovement =
            metric === 'THRESHOLD_PACE' ? newValue < current - 2 : newValue > current
          if (!isImprovement) return false
          comparedValue = current
        }
        const { title, description } = thresholdCopy(
          metric,
          comparedValue,
          newValue,
          sportName,
          distanceUnits
        )
        const history = {
          oldValue: comparedValue,
          newValue,
          ...target,
          workoutType: source.type,
          workoutDate
        }

        // Always log to history table for permanent record
        await deleteDetectedMetrics(tx, userId, workoutId, [metric], newValue)
        await tx.metricHistory.create({
          data: {
            userId,
            type: metric,
            value: newValue,
            oldValue: comparedValue,
            workoutId,
            source: 'AUTOMATIC',
            date: workoutDate,
            sportProfileName: sportName || undefined,
            notes: sportName
              ? `Detected for ${sportName} profile.`
              : 'Detected from workout analysis.'
          }
        })

        // The athlete cannot complete or dismiss one between the comparison and the update.
        await tx.$queryRaw`SELECT "id" FROM "Recommendation" WHERE "userId" = ${userId} AND "metric" = ${metric} AND "status" = 'ACTIVE' AND "sourceType" = 'workout' ORDER BY "id" FOR UPDATE`

        // Update the active recommendation for the same metric and target to avoid spamming
        const active = await tx.recommendation.findMany({
          where: {
            userId,
            metric,
            status: 'ACTIVE',
            sourceType: 'workout'
          },
          orderBy: { generatedAt: 'desc' }
        })
        const sameTarget: typeof active = []
        if (active.length > 0) {
          const targetKey = async (recorded: any) => {
            const target = await findThresholdTarget(userId, metric, recorded, tx)
            if (target.isMissing) return null
            // The peak of a ride says nothing about the higher maximum of a run.
            const isPerProfile =
              target.isOwnThreshold ||
              (metric === 'MAX_HR' &&
                target.sportProfile &&
                target.sportProfile.id !== target.defaultProfile?.id)
            return isPerProfile ? target.sportProfile.id : 'general'
          }
          const key = await targetKey(target)
          for (const candidate of active) {
            if (key !== null && (await targetKey(candidate.history)) === key) {
              sameTarget.push(candidate)
            }
          }
        }

        if (metric === 'MAX_HR') {
          for (const pending of sameTarget) {
            const recorded = pending.history as Record<string, any>
            if (await isSourceRetagged(tx, userId, metric, recorded)) continue
            if (
              !(await isHigherPeakStillValid(
                userId,
                workoutId,
                newValue,
                recorded,
                pendingPeaks,
                tx
              ))
            )
              continue
            if (recorded.oldValue !== comparedValue) {
              // Completing it checks the old value, so it has to follow the athlete's setting.
              await tx.recommendation.updateMany({
                where: { id: pending.id },
                data: {
                  description: describeMaxHr(recorded.newValue, comparedValue),
                  generatedAt: new Date(),
                  history: { ...recorded, oldValue: comparedValue }
                }
              })
            }
            return false
          }
        }

        if (metric !== 'MAX_HR') {
          for (const pending of sameTarget) {
            const recorded = pending.history as Record<string, any>
            if (await isSourceRetagged(tx, userId, metric, recorded)) continue
            if (!(await isNewerAndStronger(tx, userId, metric, recorded, newValue, workoutDate))) {
              continue
            }
            if (recorded.oldValue !== comparedValue) {
              await tx.recommendation.updateMany({
                where: { id: pending.id },
                data: {
                  description: thresholdCopy(
                    metric,
                    comparedValue,
                    recorded.newValue,
                    sportName,
                    distanceUnits
                  ).description,
                  generatedAt: new Date(),
                  history: { ...recorded, oldValue: comparedValue }
                }
              })
            }
            return false
          }
        }

        // A later analysis or another channel of the same workout shows the same value again
        const dismissed = await tx.recommendation.findFirst({
          where: {
            userId,
            metric,
            status: 'DISMISSED',
            sourceType: 'workout',
            AND: [
              { history: { path: ['workoutId'], equals: workoutId } },
              { history: { path: ['newValue'], equals: newValue } }
            ]
          },
          select: { id: true }
        })
        if (dismissed) return false

        const existing = sameTarget[0]
        recommendationId = existing?.id
        if (existing) {
          // A rewrite would make the version that the athlete may have open outdated.
          const recorded = existing.history as Record<string, unknown> | null
          const isSame =
            existing.title === title &&
            existing.description === description &&
            Object.entries(JSON.parse(JSON.stringify(history))).every(
              ([key, value]) => recorded?.[key] === value
            )
          if (isSame) return false
          await tx.recommendation.updateMany({
            where: { id: existing.id },
            data: { title, description, generatedAt: new Date(), history }
          })
        } else {
          const created = await tx.recommendation.create({
            data: {
              userId,
              sourceType: 'workout',
              metric,
              period: 0, // Current/Immediate
              title,
              description,
              priority: 'HIGH',
              category: 'Metrics',
              status: 'ACTIVE',
              history
            }
          })
          recommendationId = created.id
        }
        return true
      },
      USER_LOCK_TRANSACTION
    )

    // Queue email notification
    if (!noNotify && isRecommended) {
      try {
        await queueThresholdUpdateEmail({
          userId,
          workoutId,
          recommendationId,
          metric,
          oldValue: comparedValue,
          newValue,
          unit,
          peakValue,
          peakDurationMinutes: PEAK_DURATION_MINUTES[metric],
          sportProfileName: sportName || undefined
        })
      } catch (err) {
        logger.warn('Failed to queue threshold email', { userId, workoutId, metric, error: err })
      }
    }

    return isRecommended
  }
}
