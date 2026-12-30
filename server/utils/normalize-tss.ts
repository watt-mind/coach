/**
 * TSS Normalization Utility
 *
 * Systematically finds, calculates, or estimates TSS for workouts from any source.
 * Priority order:
 * 1. Pre-calculated TSS from source (Intervals.icu, TrainingPeaks, etc.)
 * 2. Strava Suffer Score (proprietary but good proxy)
 * 3. Calculate from power stream data (most accurate for power-based activities)
 * 4. Calculate from heart rate stream data (HRSS), or use the heart rate load of the source
 * 5. Use TRIMP if already calculated
 * 6. Estimate from duration/intensity if HR data available
 */

import type { Prisma, Workout } from '@prisma/client'
import { sportFamily } from '../../shared/sport-family'
import { strengthSessionTss } from '../../shared/strength-load'
import { prisma } from './db'
import { hasSameLoadInputs, saveCalculatedLoad } from './calculated-load'
import {
  attachStreamToWorkout,
  type NormalizedStream
} from './repositories/workoutStreamRepository'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { readIntervalsLoad } from './intervals-loads'
import { isPlausibleHeartRate } from './stream-plausibility'
import { averageOverTime } from './time-weighting'
import {
  calculateNormalizedPower,
  isImplausibleEffortScore,
  isImplausibleLoad,
  MAX_LOAD_HOURS,
  powerPerSecond
} from './power-metrics'
import { calculatePowerLoad } from './power-load'
import { hasEditedTss, isEstimatedTSS, PENDING_LOAD } from './workout-edits'

export interface TSSNormalizationResult {
  tss: number | null
  source:
    | 'intervals'
    | 'strava_suffer'
    | 'calculated_power'
    | 'calculated_hr'
    | 'hr_load'
    | 'trimp'
    | 'estimated'
    | 'manual'
    | 'none'
  confidence: 'high' | 'medium' | 'low'
  method?: string
}

/**
 * Calculate HRSS from heart rate stream data
 * Uses simplified formula without LTHR (estimates LTHR as 90% of maxHR)
 */
async function calculateHRSSFromHRStream(
  hrArray: number[],
  time: number[] | null,
  durationSeconds: number,
  maxHR: number,
  restingHR: number,
  lthr?: number
): Promise<number> {
  // Calculate average HR without gaps and sensor errors
  const avgHR = averageOverTime(hrArray, time, isPlausibleHeartRate)
  if (avgHR === null || maxHR <= restingHR) return 0

  // Use LTHR if provided, otherwise estimate as 90% of maxHR
  const thresholdHR = lthr || Math.round(maxHR * 0.9)

  // Calculate Heart Rate Reserve
  const hrr = Math.max(0, (avgHR - restingHR) / (maxHR - restingHR))

  // Calculate HRSS
  const hrss = ((durationSeconds * avgHR * hrr) / (thresholdHR * 3600)) * 100
  return Math.round(hrss)
}

/** Closer than to ignore the heart rate of an athlete whose maximum is unknown. */
const TYPICAL_MAX_HR = 190

/** Peaks above this are more likely a sensor that counted wrong. */
const HIGHEST_CREDIBLE_HR = 210
const MIN_WORKOUTS_WITH_PEAK = 20

/**
 * The maximum heart rate of an athlete who entered none: what their recent workouts reach
 * repeatedly, or else the typical one. The two highest peaks never count, as they can be errors.
 */
async function assumedMaxHr(userId: string, before: Date): Promise<number> {
  const since = new Date(before)
  since.setUTCFullYear(since.getUTCFullYear() - 2)
  const where: Prisma.WorkoutWhereInput = {
    userId,
    isDuplicate: false,
    date: { gte: since, lte: before },
    maxHr: { gte: 100, lte: HIGHEST_CREDIBLE_HR }
  }
  const count = await prisma.workout.count({ where })
  if (count < MIN_WORKOUTS_WITH_PEAK) return TYPICAL_MAX_HR
  const repeated = await prisma.workout.findFirst({
    where,
    orderBy: { maxHr: 'desc' },
    skip: Math.max(2, Math.floor(count * 0.02)),
    select: { maxHr: true }
  })
  return Math.max(TYPICAL_MAX_HR, repeated?.maxHr ?? 0)
}

/**
 * Estimate TSS from duration and average heart rate
 * Less accurate but better than nothing
 */
function estimateTSSFromDuration(
  durationSeconds: number,
  avgHR: number | null,
  maxHR: number,
  type: string | null
): number {
  const durationHours = durationSeconds / 3600

  // If we have HR data, use a squared intensity model (TSS ~ IF^2)
  if (avgHR) {
    const intensity = avgHR / maxHR

    let estimatedIF = intensity

    // For very low intensity (e.g., walking, active recovery < 55% Max HR),
    // physiological stress is disproportionately low. Apply a dampener.
    if (intensity < 0.55) {
      estimatedIF = intensity * 0.75
    }

    // Formula: TSS = Duration(hrs) * 100 * IF^2
    // We use HR Intensity as a proxy for IF
    return Math.round(durationHours * 100 * (estimatedIF * estimatedIF))
  }

  const family = sportFamily(type)
  if (family === 'Strength') return strengthSessionTss(durationSeconds)

  // Fallback if no HR data: Assume moderate activity (IF ~0.6)
  // 0.6^2 = 0.36 -> 36 TSS/hr. Walks and hikes are easier, at about 0.4.
  return Math.round(durationHours * (family === 'Walk' || family === 'Hike' ? 16 : 36))
}

/**
 * Parse stream data safely (handles both JSON strings and arrays)
 */
function parseStreamData(data: any): number[] | null {
  if (!data) return null
  if (Array.isArray(data)) return data
  try {
    const parsed = JSON.parse(data as string)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** How often a load is worked out again because the workout changed meanwhile. */
const MAX_ATTEMPTS = 3

/**
 * Main TSS normalization function
 * Call this when ingesting a workout from any source
 */
export async function normalizeTSS(
  workoutId: string,
  userId: string,
  force: boolean = false
): Promise<TSSNormalizationResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const result = await tryNormalizeTSS(workoutId, userId, force)
    if (result) return result
  }
  throw new Error(`Workout ${workoutId} kept changing while its load was calculated`)
}

/** Null when the workout changed meanwhile, so that nothing was saved. */
async function tryNormalizeTSS(
  workoutId: string,
  userId: string,
  force: boolean
): Promise<TSSNormalizationResult | null> {
  const workoutRecord = await prisma.workout.findUnique({
    where: { id: workoutId }
  })

  if (!workoutRecord) {
    throw new Error(`Workout ${workoutId} not found`)
  }

  // Forced or not, and also when it is 0
  if (hasEditedTss(workoutRecord)) {
    return {
      tss: workoutRecord.tss,
      source: 'manual',
      confidence: 'high',
      method: 'Entered by the athlete'
    }
  }

  // An estimate made before the streams arrived gives way to any better source
  const isEstimate = isEstimatedTSS(workoutRecord)

  // 1. Check if TSS is already set from source
  // If force is true, we ignore existing TSS UNLESS it's from intervals (source of truth)
  if (!force && !isEstimate && workoutRecord.tss !== null && workoutRecord.tss > 0) {
    return {
      tss: workoutRecord.tss,
      source: workoutRecord.source === 'intervals' ? 'intervals' : 'calculated_power',
      confidence: 'high',
      method: 'Pre-calculated by source'
    }
  }

  // 1b. Check if trainingLoad is available (common for Intervals.icu when TSS field is null)
  // Intervals.icu 'Load' is equivalent to TSS
  if (!force && workoutRecord.trainingLoad !== null && workoutRecord.trainingLoad > 0) {
    // Save this as the TSS so we don't recalculate next time
    if (!(await saveCalculatedLoad(workoutRecord, { tss: workoutRecord.trainingLoad }))) return null

    return {
      tss: workoutRecord.trainingLoad,
      source: 'intervals',
      confidence: 'high',
      method: 'Mapped from Training Load (Intervals.icu)'
    }
  }

  // If force is true and source is intervals, we still keep it
  if (force && !isEstimate && workoutRecord.source === 'intervals' && workoutRecord.tss !== null) {
    return {
      tss: workoutRecord.tss,
      source: 'intervals',
      confidence: 'high',
      method: 'Pre-calculated by source (Intervals.icu)'
    }
  }

  const workout = await attachStreamToWorkout(workoutRecord)
  const { result, data } = await deriveTSS(workout, userId, force)
  if (!force && isEstimate && (result.source === 'estimated' || result.tss === null)) {
    // Nothing better: a later change of the profile must not move the stored estimate.
    delete data.tss
    delete data.tssEstimate
    result.tss = workout.tss
  }
  if (Object.keys(data).length > 0 && !(await saveCalculatedLoad(workoutRecord, data))) return null
  return result
}

/**
 * Whether we worked out the stored TSS, from the streams or as an estimate. Only a load that is
 * marked as such, or that the same calculation gives again, counts; in doubt it is the provider's.
 */
export async function isDerivedTSS(workoutRecord: Workout): Promise<boolean> {
  const { tss, hrLoad, source, trainingLoad } = workoutRecord
  if (!tss || hasEditedTss(workoutRecord)) return false
  if (isEstimatedTSS(workoutRecord)) return true
  const raw = (workoutRecord.rawJson ?? {}) as Record<string, unknown>
  if (trainingLoad || (source === 'intervals' && readIntervalsLoad(raw, 'tss'))) return false

  const workout = await attachStreamToWorkout(workoutRecord)
  const { result } = await deriveTSS(workout, workout.userId, false)
  if (result.source === 'calculated_hr') {
    return tss === result.tss || (tss === hrLoad && !readIntervalsLoad(raw, 'icu_hrss'))
  }
  // A workout has an FTP where Intervals.icu sent it or we calculated with it, but only for cycling.
  // Other providers can send a load that fits the power as well, except Strava, which has none, and
  // a file that is stored without one.
  if (
    result.source !== 'calculated_power' ||
    (!workout.ftp && source !== 'strava' && !hasFileWithoutLoad(workout))
  ) {
    return false
  }
  const np = workout.normalizedPower || calculateNormalizedPower(streamPower(workout.streams)!)
  const ownValues = [result.tss!]
  if (workout.normalizedPower) {
    // Calculated before the normalized power of the device was used
    const fromStream = await calculatePowerLoad(
      workout.userId,
      { ...workout, normalizedPower: null },
      withParsedPower(workout.streams)
    )
    if (fromStream) ownValues.push(fromStream.tss)
  }
  if (workout.ftp) {
    ownValues.push(((workout.durationSec * (np / workout.ftp) ** 2) / 3600) * 100)
  }
  // The stored normalized power is rounded.
  return ownValues.some((value) => Math.abs(value - tss) <= Math.max(0.5, value / 100))
}

/**
 * Whether the recording is from a file whose own summary has no TSS. Only for sources that send no
 * load beside the file.
 */
function hasFileWithoutLoad(
  workout: Pick<Workout, 'source'> & { streams: NormalizedStream | null }
) {
  if (workout.source !== 'fit_file' && workout.source !== 'garmin') return false
  const summary = (
    workout.streams?.extrasMeta as {
      sessionSummary?: { trainingStressScore?: number | null } | null
    } | null
  )?.sessionSummary
  return summary?.trainingStressScore !== undefined && !(Number(summary.trainingStressScore) > 0)
}

/**
 * Works out a TSS of our own again after its inputs changed. Only when `isDerivedTSS` held before
 * the change, and after marking the old load as an estimate. A load that was entered, cleared or
 * imported since then stays.
 */
export async function recalculateDerivedTSS(
  workoutId: string,
  userId: string
): Promise<TSSNormalizationResult> {
  let previous: Workout | null = null
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const workout: Workout | null = await prisma.workout.findUnique({ where: { id: workoutId } })
    if (!workout) throw new Error(`Workout ${workoutId} not found`)
    if (hasEditedTss(workout)) {
      return {
        tss: workout.tss,
        source: 'manual',
        confidence: 'high',
        method: 'Entered by the athlete'
      }
    }
    // Callers mark the old load as an estimate, so any other one was sent by a provider since. Or
    // another request has worked it out from the same values.
    const isSettled =
      !isEstimatedTSS(workout) ||
      (previous !== null && previous.tss !== workout.tss && hasSameLoadInputs(previous, workout))
    if (workout.tss === null || isSettled) {
      return {
        tss: workout.tss,
        source: 'none',
        confidence: 'low',
        method: 'Changed by another request'
      }
    }

    // The heart rate load of Intervals.icu stays
    const raw = (workout.rawJson ?? {}) as Record<string, unknown>
    // The workout had a load, so a long one is no device left running: it keeps one of any size.
    const { result, data } = await deriveTSS(
      await attachStreamToWorkout(workout),
      userId,
      !readIntervalsLoad(raw, 'icu_hrss'),
      Infinity
    )
    const values: Prisma.WorkoutUpdateInput = { tss: null, tssEstimate: null, ...data }
    if (workout.manuallyEditedFields?.includes(PENDING_LOAD)) {
      values.manuallyEditedFields = workout.manuallyEditedFields.filter((f) => f !== PENDING_LOAD)
    }
    if (await saveCalculatedLoad(workout, values)) return result
    previous = workout
  }
  throw new Error(`Workout ${workoutId} kept changing while its load was calculated`)
}

/** Whether a load, and with it an FTP and intensity, can be worked out from the recorded power. */
export async function hasPowerLoad(record: Workout): Promise<boolean> {
  const workout = await attachStreamToWorkout(record)
  return Boolean(await calculatePowerLoad(record.userId, workout, withParsedPower(workout.streams)))
}

/** Works out the FTP and intensity that a workout with power lacks, and leaves its load alone. */
export async function fillPowerValues(workoutId: string, userId: string): Promise<void> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const record = await prisma.workout.findUnique({ where: { id: workoutId } })
    if (!record) throw new Error(`Workout ${workoutId} not found`)
    const workout = await attachStreamToWorkout(record)
    const power = await calculatePowerLoad(userId, workout, withParsedPower(workout.streams))
    if (!power || (await saveCalculatedLoad(record, power.values))) return
  }
  throw new Error(`Workout ${workoutId} kept changing while its FTP was looked up`)
}

function withParsedPower(streams: NormalizedStream | null) {
  return (
    streams && {
      ...streams,
      watts: parseStreamData(streams.watts),
      time: parseStreamData(streams.time)
    }
  )
}

function streamPower(streams: NormalizedStream | null): number[] | null {
  const watts = parseStreamData(streams?.watts)
  return watts && powerPerSecond(watts, parseStreamData(streams?.time))
}

/** Works out the TSS from what the workout holds, without saving the values in `data`. */
async function deriveTSS(
  workout: Workout & { streams: NormalizedStream | null },
  userId: string,
  force: boolean,
  estimateLimit = 500
): Promise<{ result: TSSNormalizationResult; data: Prisma.WorkoutUpdateInput }> {
  const data: Prisma.WorkoutUpdateInput = {}
  const derived = (
    result: TSSNormalizationResult,
    values: Prisma.WorkoutUpdateInput = {}
  ): { result: TSSNormalizationResult; data: Prisma.WorkoutUpdateInput } => ({
    result,
    data: { ...data, ...(result.tss !== null && { tss: result.tss }), ...values }
  })

  // 2. Check for Strava Suffer Score
  if (workout.source === 'strava' && workout.rawJson) {
    const raw = workout.rawJson as any
    if (raw.suffer_score > 0 && !isImplausibleEffortScore(raw.suffer_score, workout.durationSec)) {
      // Strava's suffer score is a good TSS proxy
      return derived({
        tss: raw.suffer_score,
        source: 'strava_suffer',
        confidence: 'high',
        method: 'Strava Suffer Score'
      })
    }
  }

  // The heart rate thresholds of the sport, or else the general ones
  const [user, profile] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { maxHr: true, restingHr: true, lthr: true }
    }),
    workout.type
      ? sportSettingsRepository.getForActivityType(userId, workout.type)
      : sportSettingsRepository.getDefault(userId)
  ])
  const maxHr: number | null = profile?.maxHr || user?.maxHr || null
  const lthr: number | undefined = profile?.lthr || user?.lthr || undefined
  const ownRestingHr = profile?.isDefault ? null : profile?.restingHr
  const restingHr: number | null = ownRestingHr || user?.restingHr || profile?.restingHr || null
  const hrData = parseStreamData(workout.streams?.heartrate)
  const hrss =
    hrData?.length && maxHr && restingHr
      ? await calculateHRSSFromHRStream(
          hrData,
          parseStreamData(workout.streams?.time),
          workout.durationSec,
          maxHr,
          restingHr,
          lthr
        )
      : null

  let hrLoad = workout.hrLoad

  // DUAL RECORDING: Always try to calculate HR Load (HRSS) if HR data exists
  // This allows us to have both Power TSS and HR Load for comparison/fallback
  // A value of the source stays, unless we are forcing recalculation.
  if (
    hrss !== null &&
    (!workout.hrLoad || force) &&
    !isImplausibleLoad(hrss, workout.durationSec)
  ) {
    data.hrLoad = hrss
    hrLoad = hrss
  }

  // 3. Try to calculate from power stream
  const power = await calculatePowerLoad(userId, workout, withParsedPower(workout.streams))
  if (power) {
    return derived(
      {
        tss: power.tss,
        source: 'calculated_power',
        confidence: 'high',
        method: `Calculated from power stream (NP/IF) using FTP ${power.effectiveFtp}W`
      },
      power.values
    )
  }

  // 4. Try to calculate from heart rate stream
  if (hrss !== null && hrss > 0 && !isImplausibleLoad(hrss, workout.durationSec)) {
    return derived({
      tss: hrss,
      source: 'calculated_hr',
      confidence: 'medium',
      method: 'Calculated from HR stream (HRSS)'
    })
  }

  // 4b. Use the heart rate load of the source, e.g. when the streams are not there yet
  if (hrLoad !== null && hrLoad > 0 && !isImplausibleLoad(hrLoad, workout.durationSec)) {
    return derived({
      tss: hrLoad,
      source: 'hr_load',
      confidence: 'medium',
      method: 'Heart rate load of the source (HRSS)'
    })
  }

  // 5. Use TRIMP if available
  if (
    workout.trimp !== null &&
    workout.trimp > 0 &&
    // For Strava it is the effort score of step 2
    !(workout.source === 'strava' ? isImplausibleEffortScore : isImplausibleLoad)(
      workout.trimp,
      workout.durationSec
    )
  ) {
    // TRIMP can be used as TSS proxy
    return derived({
      tss: workout.trimp,
      source: 'trimp',
      confidence: 'medium',
      method: 'TRIMP (HR-based training load)'
    })
  }

  // 6. Estimate from duration and average HR
  if (workout.durationSec > 0) {
    const averageHr =
      workout.averageHr ||
      (hrData?.length
        ? averageOverTime(hrData, parseStreamData(workout.streams?.time), isPlausibleHeartRate)
        : null)
    const estimatedTSS = estimateTSSFromDuration(
      workout.durationSec,
      averageHr,
      maxHr ?? (averageHr ? await assumedMaxHr(userId, workout.date) : TYPICAL_MAX_HR),
      workout.type
    )

    // Only save if it's a reasonable value (don't save obviously bad estimates). More than 500 takes
    // a very long day: without a heart rate it is rather a device that was left running.
    const isLongDay = Boolean(averageHr) && workout.durationSec <= MAX_LOAD_HOURS * 3600
    if (
      estimatedTSS > 0 &&
      (estimatedTSS < estimateLimit || isLongDay) &&
      !isImplausibleLoad(estimatedTSS, workout.durationSec)
    ) {
      return derived(
        {
          tss: estimatedTSS,
          source: 'estimated',
          confidence: 'low',
          method: 'Estimated from duration and intensity'
        },
        { tssEstimate: estimatedTSS }
      )
    }
  }

  // No TSS available
  return derived({
    tss: null,
    source: 'none',
    confidence: 'low',
    method: 'Unable to calculate or estimate TSS'
  })
}

/**
 * Backfill TSS for existing workouts
 * Call this to normalize TSS for workouts that don't have it
 */
export async function backfillTSSForWorkouts(
  userId: string,
  limit?: number
): Promise<{ processed: number; normalized: number; failed: number }> {
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      tss: null,
      isDuplicate: false
    },
    orderBy: { date: 'asc' },
    take: limit,
    select: { id: true, title: true }
  })

  let processed = 0
  let normalized = 0
  let failed = 0

  for (const workout of workouts) {
    try {
      const result = await normalizeTSS(workout.id, userId)
      processed++
      if (result.tss !== null) {
        normalized++
        console.log(`✓ ${workout.id}: TSS=${result.tss} (${result.source})`)
      } else {
        failed++
        console.log(`✗ ${workout.id}: No TSS available`)
      }
    } catch (error) {
      failed++
      console.error(`✗ ${workout.id}: ${error}`)
    }
  }

  return { processed, normalized, failed }
}
