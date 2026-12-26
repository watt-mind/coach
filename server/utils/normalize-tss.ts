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

import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { attachStreamToWorkout } from './repositories/workoutStreamRepository'
import { userRepository } from './repositories/userRepository'
import {
  calculateNormalizedPower,
  coversWorkoutWithPower,
  isImplausibleEffortScore,
  isImplausibleLoad,
  MAX_LOAD_HOURS,
  resampleToSeconds
} from './power-metrics'
import { hasEditedTss } from './workout-edits'
import { findWorkoutFtp } from './workout-ftp'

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
 * Calculate TSS from power stream data
 */
async function calculateTSSFromPowerStream(
  wattsArray: number[],
  durationSeconds: number,
  userFTP: number
): Promise<number> {
  const np = calculateNormalizedPower(wattsArray)
  const intensityFactor = np / userFTP
  const tss = ((durationSeconds * np * intensityFactor) / (userFTP * 3600)) * 100
  return Math.round(tss)
}

/**
 * Calculate HRSS from heart rate stream data
 * Uses simplified formula without LTHR (estimates LTHR as 90% of maxHR)
 */
async function calculateHRSSFromHRStream(
  hrArray: number[],
  durationSeconds: number,
  maxHR: number,
  restingHR: number,
  lthr?: number
): Promise<number> {
  // Calculate average HR; 0 means the sensor sent no reading
  const readings = hrArray.filter((hr) => hr > 0)
  if (readings.length === 0 || maxHR <= restingHR) return 0
  const avgHR = readings.reduce((a, b) => a + b, 0) / readings.length

  // Use LTHR if provided, otherwise estimate as 90% of maxHR
  const thresholdHR = lthr || Math.round(maxHR * 0.9)

  // Calculate Heart Rate Reserve
  const hrr = Math.max(0, (avgHR - restingHR) / (maxHR - restingHR))

  // Calculate HRSS
  const hrss = ((durationSeconds * avgHR * hrr) / (thresholdHR * 3600)) * 100
  return Math.round(hrss)
}

/**
 * Whether the TSS is only the rough estimate from duration and heart rate, which any other value
 * beats. A TSS from elsewhere differs from the estimate, so writers don't have to reset anything.
 */
export function isEstimatedTSS(workout: {
  tss?: number | null
  tssEstimate?: number | null
}): boolean {
  return Boolean(workout.tss) && workout.tss === workout.tssEstimate
}

/** Closer than to ignore the heart rate of an athlete whose maximum is unknown. */
const TYPICAL_MAX_HR = 190

/**
 * Estimate TSS from duration and average heart rate
 * Less accurate but better than nothing
 */
function estimateTSSFromDuration(
  durationSeconds: number,
  avgHR: number | null,
  maxHR: number | null,
  type: string | null
): number {
  const durationHours = durationSeconds / 3600

  // If we have HR data, use a squared intensity model (TSS ~ IF^2)
  if (avgHR) {
    const intensity = avgHR / (maxHR || TYPICAL_MAX_HR)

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

  // Fallback if no HR data: Assume moderate activity (IF ~0.6)
  // 0.6^2 = 0.36 -> 36 TSS/hr. Walks and hikes are easier, at about 0.4.
  return Math.round(durationHours * (/walk|\bhik/i.test(type ?? '') ? 16 : 36))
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

/**
 * Main TSS normalization function
 * Call this when ingesting a workout from any source
 */
export async function normalizeTSS(
  workoutId: string,
  userId: string,
  force: boolean = false
): Promise<TSSNormalizationResult> {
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

  const workout = await attachStreamToWorkout(workoutRecord)

  // 1. Check if TSS is already set from source
  // If force is true, we ignore existing TSS UNLESS it's from intervals (source of truth)
  if (!force && workout.tss !== null && workout.tss > 0) {
    return {
      tss: workout.tss,
      source: workout.source === 'intervals' ? 'intervals' : 'calculated_power',
      confidence: 'high',
      method: 'Pre-calculated by source'
    }
  }

  // 1b. Check if trainingLoad is available (common for Intervals.icu when TSS field is null)
  // Intervals.icu 'Load' is equivalent to TSS
  if (!force && workout.trainingLoad !== null && workout.trainingLoad > 0) {
    // Save this as the TSS so we don't recalculate next time
    await prisma.workout.update({
      where: { id: workoutId },
      data: { tss: workout.trainingLoad }
    })

    return {
      tss: workout.trainingLoad,
      source: 'intervals',
      confidence: 'high',
      method: 'Mapped from Training Load (Intervals.icu)'
    }
  }

  // If force is true and source is intervals, we still keep it
  if (force && workout.source === 'intervals' && workout.tss !== null) {
    return {
      tss: workout.tss,
      source: 'intervals',
      confidence: 'high',
      method: 'Pre-calculated by source (Intervals.icu)'
    }
  }

  // 2. Check for Strava Suffer Score
  if (workout.source === 'strava' && workout.rawJson) {
    const raw = workout.rawJson as any
    if (raw.suffer_score > 0 && !isImplausibleEffortScore(raw.suffer_score, workout.durationSec)) {
      // Strava's suffer score is a good TSS proxy
      await prisma.workout.update({
        where: { id: workoutId },
        data: { tss: raw.suffer_score }
      })
      return {
        tss: raw.suffer_score,
        source: 'strava_suffer',
        confidence: 'high',
        method: 'Strava Suffer Score'
      }
    }
  }

  // Get user profile for calculations
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { ftp: true, maxHr: true, restingHr: true, lthr: true }
  })

  let hrLoad = workout.hrLoad

  // DUAL RECORDING: Always try to calculate HR Load (HRSS) if HR data exists
  // This allows us to have both Power TSS and HR Load for comparison/fallback
  if (workout.streams && user?.maxHr && user?.restingHr) {
    const hrData = parseStreamData((workout.streams as any).heartrate)
    if (hrData && hrData.length > 0) {
      const calculatedHrLoad = await calculateHRSSFromHRStream(
        hrData,
        workout.durationSec,
        user.maxHr,
        user.restingHr,
        user.lthr ?? undefined
      )

      // Only update hrLoad if it's missing or we want to ensure we have the calculated value
      // If the source provided a value (e.g. Intervals icu_hrss), we might prefer that?
      // For now, let's backfill it if missing, or if we are forcing recalculation.
      // But if we have intervals data, we likely already mapped icu_hrss to hrLoad in normalization.
      // So check if hrLoad is null or 0.
      if (
        (workout.hrLoad === null || workout.hrLoad === 0 || force) &&
        !isImplausibleLoad(calculatedHrLoad, workout.durationSec)
      ) {
        await prisma.workout.update({
          where: { id: workoutId },
          data: { hrLoad: calculatedHrLoad }
        })
        hrLoad = calculatedHrLoad
        console.log(`[normalizeTSS] Calculated and saved HR Load: ${calculatedHrLoad}`)
      }
    }
  }

  // 3. Try to calculate from power stream
  // The FTP of the workout's own day and sport, so that the result does not depend on when it is imported.
  const wattsData = workout.streams ? parseStreamData((workout.streams as any).watts) : null
  const wattsTime = workout.streams ? parseStreamData((workout.streams as any).time) : null
  if (
    wattsData &&
    coversWorkoutWithPower(
      { ...workout.streams, watts: wattsData, time: wattsTime },
      workout.durationSec
    )
  ) {
    const ftp = await findWorkoutFtp(userId, workout)

    if (ftp) {
      // Calculate Normalized Power with Altitude Adjustment
      // Altitude adjustment: Above 1500m, power output drops.
      // FTP effectively drops, so we should calculate Stress against a LOWER FTP for the same watts.
      // Rule of thumb: FTP drops ~1% per 100m above 1500m (simplified Bassett/Bassett model)

      let effectiveFtp = ftp

      // Get home altitude from user profile
      // TODO: Get altitude for workout location if available, otherwise use home altitude
      const altitude = await userRepository.getAltitudeForDate(userId, workout.date)

      if (altitude > 1500) {
        // Adjust FTP down for high altitude to reflect higher physiological stress
        const altitudeFactor = 1 - (altitude - 1500) / 10000 // 1% per 100m is 10% per 1000m -> 0.1/1000 = 0.0001 per m?
        // Bassett et al (1999):
        // 0m: 100%
        // 1000m: 98%
        // 2000m: 92%
        // 3000m: 85%
        // Linear approx for >1500m: 1% drop per 100m elevation gain
        const dropPercent = Math.max(0, (altitude - 1500) / 100)
        effectiveFtp = Math.round(ftp * (1 - dropPercent / 100))

        console.log(`[normalizeTSS] Altitude ${altitude}m: Adjusted FTP for altitude`)
      }

      const tss = await calculateTSSFromPowerStream(
        resampleToSeconds(wattsData, wattsTime),
        workout.durationSec,
        effectiveFtp
      )
      // Only zeros mean that the sensor sent nothing.
      if (tss > 0 && !isImplausibleLoad(tss, workout.durationSec)) {
        await prisma.workout.update({
          where: { id: workoutId },
          data: { tss }
        })
        return {
          tss,
          source: 'calculated_power',
          confidence: 'high',
          method: `Calculated from power stream (NP/IF) using FTP ${effectiveFtp}W`
        }
      }
    }
  }

  // 4. Try to calculate from heart rate stream
  if (workout.streams && user?.maxHr && user?.restingHr) {
    const hrData = parseStreamData((workout.streams as any).heartrate)
    if (hrData && hrData.length > 0) {
      const hrss = await calculateHRSSFromHRStream(
        hrData,
        workout.durationSec,
        user.maxHr,
        user.restingHr,
        user.lthr ?? undefined
      )
      if (hrss > 0 && !isImplausibleLoad(hrss, workout.durationSec)) {
        await prisma.workout.update({
          where: { id: workoutId },
          data: { tss: hrss }
        })
        return {
          tss: hrss,
          source: 'calculated_hr',
          confidence: 'medium',
          method: 'Calculated from HR stream (HRSS)'
        }
      }
    }
  }

  // 4b. Use the heart rate load of the source, e.g. when the streams are not there yet
  if (hrLoad !== null && hrLoad > 0 && !isImplausibleLoad(hrLoad, workout.durationSec)) {
    await prisma.workout.update({
      where: { id: workoutId },
      data: { tss: hrLoad }
    })
    return {
      tss: hrLoad,
      source: 'hr_load',
      confidence: 'medium',
      method: 'Heart rate load of the source (HRSS)'
    }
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
    await prisma.workout.update({
      where: { id: workoutId },
      data: { tss: workout.trimp }
    })
    return {
      tss: workout.trimp,
      source: 'trimp',
      confidence: 'medium',
      method: 'TRIMP (HR-based training load)'
    }
  }

  // 6. Estimate from duration and average HR
  if (workout.durationSec > 0) {
    const estimatedTSS = estimateTSSFromDuration(
      workout.durationSec,
      workout.averageHr,
      user?.maxHr || null,
      workout.type
    )

    // Only save if it's a reasonable value (don't save obviously bad estimates). More than 500 takes
    // a very long day: without a heart rate it is rather a device that was left running.
    const isLongDay = Boolean(workout.averageHr) && workout.durationSec <= MAX_LOAD_HOURS * 3600
    if (
      estimatedTSS > 0 &&
      (estimatedTSS < 500 || isLongDay) &&
      !isImplausibleLoad(estimatedTSS, workout.durationSec)
    ) {
      await prisma.workout.update({
        where: { id: workoutId },
        data: { tss: estimatedTSS, tssEstimate: estimatedTSS }
      })
      return {
        tss: estimatedTSS,
        source: 'estimated',
        confidence: 'low',
        method: 'Estimated from duration and intensity'
      }
    }
  }

  // No TSS available
  return {
    tss: null,
    source: 'none',
    confidence: 'low',
    method: 'Unable to calculate or estimate TSS'
  }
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
