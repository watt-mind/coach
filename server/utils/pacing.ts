import { resolveSplitPacingVerdictApplicability } from './services/workout-analysis-prompt'
import type { WorkoutAnalysisFactsV2 } from './workout-analysis-facts'
import { formatPromptPace } from './ai-prompt-format'
import { splitPaceMeters, splitPaceText } from '../../shared/swim-pace'

const METERS_PER_MILE = 1609.344

/**
 * Plain-language stand-in shown to the athlete when the split-strategy verdict
 * does not apply to this session shape (CW-436). The machine-readable reason from
 * the shared gate travels alongside it as `verdictWithheldReason`.
 */
export const SPLIT_STRATEGY_NOT_GRADED_DESCRIPTION =
  'Splits are cut at fixed distances, not at your efforts, so a first-half vs second-half comparison would not describe how you paced this session.'

export interface PacingStrategyAnalysis {
  strategy: string
  description: string
  /**
   * Evenness grade (0-100). Withheld together with the rest of the verdict when
   * the session shape makes distance-split halves incomparable.
   */
  evenness?: number
  firstHalfPace?: number
  secondHalfPace?: number
  paceDifference?: number
  /** False when the split-strategy verdict is withheld for this session shape. */
  verdictApplicable: boolean
  /** Why the verdict was withheld, or null when it applies. */
  verdictWithheldReason: string | null
}

/** The pace of a split as its sport is read. */
export function formatSplitPace(
  paceSeconds: number,
  distanceUnits?: string | null,
  activityType?: string | null
): string {
  const meters = splitPaceMeters(activityType)
  const split = meters && splitPaceText(paceSeconds, meters)
  return split ?? formatPromptPace(paceSeconds, distanceUnits)
}

/** Strava sends splits per km (`metric`) and per mile (`standard`). */
export function pickProviderSplits(
  raw: { splits_metric?: unknown; splits_standard?: unknown },
  distanceUnits?: string | null
): any {
  const [preferred, alternate] =
    distanceUnits === 'Miles'
      ? [raw.splits_standard, raw.splits_metric]
      : [raw.splits_metric, raw.splits_standard]
  return Array.isArray(preferred) && preferred.length ? preferred : alternate
}

/**
 * The provider's splits as laps, for a workout without a recorded stream. Null when the provider
 * sent none.
 */
export function providerLapSplits(
  rawJson: unknown,
  distanceUnits?: string | null,
  activityType?: string | null
) {
  if (!rawJson || typeof rawJson !== 'object') return null
  // Swimming and rowing are read in metres in either unit, like the splits of a recording
  const splits = pickProviderSplits(
    rawJson as Record<string, unknown>,
    splitPaceMeters(activityType) ? null : distanceUnits
  )
  if (!Array.isArray(splits) || splits.length === 0) return null

  return splits
    .filter((split: any) => split.distance > 0 && (split.moving_time || split.elapsed_time) > 0)
    .map((split: any, index: number) => {
      const time: number = split.moving_time || split.elapsed_time
      const paceSeconds = time / (split.distance / 1000)
      return {
        lap: index + 1,
        distance: split.distance as number,
        time,
        pace: formatSplitPace(paceSeconds, distanceUnits, activityType),
        paceSeconds,
        averageHeartRate: split.average_heartrate,
        averageSpeed: split.average_speed
      }
    })
}

interface SplitStreams {
  lapSplits?: unknown
  time?: unknown
  distance?: unknown
}

/**
 * The times of the streams without pauses, as the stored splits counted them: a split whose end on
 * the streams (`endTime`) is further than its own `time` had a pause, which is taken out of the
 * longest gaps between its samples. The same array when no split had one.
 */
function activeTimesFromSplits(time: number[], lapSplits: any[]): number[] {
  const pausedBefore = new Array<number>(time.length).fill(0)
  let start = time[0] ?? 0
  for (const split of lapSplits) {
    if (!(split?.endTime > start)) continue
    const from = start
    start = split.endTime
    let paused = split.endTime - from - split.time
    // Both are whole seconds
    if (!(paused > 1)) continue
    const gaps = time
      .map((value, index) => ({ index, seconds: index ? value - time[index - 1]! : 0 }))
      .filter(({ index, seconds }) => {
        return seconds > 1 && time[index]! > from && Math.round(time[index]!) <= split.endTime
      })
      .sort((a, b) => b.seconds - a.seconds)
    for (const { index, seconds } of gaps) {
      const taken = Math.min(paused, seconds)
      pausedBefore[index]! += taken
      paused -= taken
      if (paused <= 0) break
    }
  }
  if (!pausedBefore.some(Boolean)) return time
  let total = 0
  return time.map((value, index) => value - (total += pausedBefore[index]!))
}

/**
 * The distance splits of a workout as its athlete reads them: one per mile for miles, with paces
 * per mile, and paces per 100 m for a swim or 500 m for rowing.
 *
 * Splits are stored per km, with `paceSeconds` always in seconds per km. Working them out again
 * when they are read keeps stored data independent of the unit setting: old workouts need no
 * backfill and a changed setting applies at once. Without the distance stream the stored ones stay.
 */
export function lapSplitsForAthlete(
  streams: SplitStreams,
  distanceUnits?: string | null,
  activityType?: string | null
): any {
  const { lapSplits, time, distance } = streams
  if (!Array.isArray(lapSplits)) return lapSplits

  const canCutMiles =
    distanceUnits === 'Miles' &&
    !splitPaceMeters(activityType) &&
    lapSplits.length > 0 &&
    Array.isArray(time) &&
    Array.isArray(distance) &&
    time.length === distance.length
  const miles = canCutMiles
    ? calculateLapSplits(
        time,
        distance,
        METERS_PER_MILE,
        activeTimesFromSplits(time, lapSplits),
        distanceUnits
      )
    : []
  // Their paces are written from the exact seconds: whole ones per km can be a second off per mile.
  if (miles.length > 0) return miles

  return lapSplits.map((split) => {
    if (!(split?.paceSeconds > 0)) return split
    return { ...split, pace: formatSplitPace(split.paceSeconds, distanceUnits, activityType) }
  })
}

/**
 * Calculate lap splits from time and distance streams. The pace text is per km by default; read
 * stored splits through `lapSplitsForAthlete` before showing them.
 * @param timeData - Array of elapsed time in seconds
 * @param distanceData - Array of cumulative distance in meters
 * @param lapDistance - Distance per lap in meters (default: 1000m = 1km)
 * @param activeTimeData - The same times without pauses, which the laps then count
 * @param distanceUnits - Unit of the pace text (default: km)
 * @returns Array of lap split objects
 */
export function calculateLapSplits(
  timeData: number[],
  distanceData: number[],
  lapDistance: number = 1000,
  activeTimeData: number[] = timeData,
  distanceUnits?: string | null
) {
  const splits: Array<{
    lap: number
    distance: number
    time: number
    /** Where the lap ends on the clock of the streams, when that one contains pauses. */
    endTime?: number
    pace: string
    paceSeconds: number
    /** Distance after this lap that is too short for a lap of its own; counted in the halves. */
    unlisted?: { distance: number; paceSeconds: number }
  }> = []
  let currentLap = 1
  let lastLapDistance = 0
  let lastLapTime = 0
  const endOnStreams = (index: number) =>
    activeTimeData === timeData ? {} : { endTime: Math.round(timeData[index]!) }

  for (let i = 0; i < distanceData.length; i++) {
    const distance = distanceData[i]
    const time = activeTimeData[i]

    if (distance !== undefined && time !== undefined) {
      if (distance >= currentLap * lapDistance) {
        const lapTime = time - lastLapTime
        const lapDist = distance - lastLapDistance
        const paceSeconds = (lapTime / lapDist) * 1000 // seconds per 1000m

        splits.push({
          lap: currentLap,
          distance: Math.round(lapDist),
          time: Math.round(lapTime),
          ...endOnStreams(i),
          pace: formatPromptPace(paceSeconds, distanceUnits),
          paceSeconds: Math.round(paceSeconds)
        })

        lastLapDistance = distance
        lastLapTime = time
        // A gap in the recording can pass several marks at once
        currentLap = Math.floor(distance / lapDistance) + 1
      }
    }
  }

  // Add final partial lap if there's remaining distance
  if (distanceData.length > 0) {
    const finalDistance = distanceData[distanceData.length - 1]
    const finalTime = activeTimeData[activeTimeData.length - 1]

    if (finalDistance !== undefined && finalTime !== undefined) {
      const remainingDistance = finalDistance - lastLapDistance

      if (remainingDistance > 100) {
        // Only add if > 100m remaining
        const lapTime = finalTime - lastLapTime
        const paceSeconds = (lapTime / remainingDistance) * 1000

        splits.push({
          lap: currentLap,
          distance: Math.round(remainingDistance),
          time: Math.round(lapTime),
          ...endOnStreams(timeData.length - 1),
          pace: formatPromptPace(paceSeconds, distanceUnits),
          paceSeconds: Math.round(paceSeconds)
        })
      } else if (splits.length > 0 && remainingDistance > 0) {
        const speed = remainingDistance / (finalTime - lastLapTime)
        // Standing at the end with the watch running is no pace
        if (speed > 0.5 && Number.isFinite(speed)) {
          splits[splits.length - 1]!.unlisted = {
            distance: Math.round(remainingDistance),
            paceSeconds: Math.round(1000 / speed)
          }
        }
      }
    }
  }

  return splits
}

/**
 * Calculate pace variability (standard deviation of velocity)
 * @param velocityData - Array of velocity values in m/s
 * @returns Standard deviation of velocity
 */
export function calculatePaceVariability(velocityData: number[]): number {
  if (velocityData.length === 0) return 0

  // Filter out zero or very low velocities (stopped periods)
  const movingVelocities = velocityData.filter((v) => v > 0.5) // > 0.5 m/s

  if (movingVelocities.length === 0) return 0

  const mean = movingVelocities.reduce((sum, v) => sum + v, 0) / movingVelocities.length
  const variance =
    movingVelocities.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / movingVelocities.length

  return Math.sqrt(variance)
}

/**
 * The same dispersion for a recording known only by its splits, whose pace is in seconds per km.
 * Null below two splits, which have nothing to vary between.
 */
export function calculateSplitPaceVariability(
  lapSplits: Array<{ paceSeconds: number }>
): number | null {
  const speeds = lapSplits.filter((lap) => lap.paceSeconds > 0).map((lap) => 1000 / lap.paceSeconds)
  return speeds.length > 1 ? calculatePaceVariability(speeds) : null
}

/**
 * Calculate time spent in different pace zones
 * @param velocityData - Array of velocity values in m/s
 * @param timeData - Array of elapsed time in seconds
 * @param zones - Array of zone definitions with min/max velocity
 * @returns Time in each zone
 */
export function calculateTimeInPaceZones(
  velocityData: number[],
  timeData: number[],
  zones: { min: number; max: number; name: string }[]
) {
  const timeInZones = zones.map((zone) => ({
    zone: zone.name,
    minVelocity: zone.min,
    maxVelocity: zone.max,
    timeInZone: 0,
    percentage: 0
  }))

  let totalMovingTime = 0

  for (let i = 1; i < velocityData.length; i++) {
    const velocity = velocityData[i]
    const currentTime = timeData[i]
    const prevTime = timeData[i - 1]

    if (velocity !== undefined && currentTime !== undefined && prevTime !== undefined) {
      const timeInterval = currentTime - prevTime

      // Only count moving time
      if (velocity > 0.5) {
        totalMovingTime += timeInterval

        for (let j = 0; j < zones.length; j++) {
          const zone = zones[j]
          if (zone && velocity >= zone.min && velocity <= zone.max) {
            const targetZone = timeInZones[j]
            if (targetZone) {
              targetZone.timeInZone += timeInterval
            }
            break
          }
        }
      }
    }
  }

  // Calculate percentages
  timeInZones.forEach((zone) => {
    zone.percentage =
      totalMovingTime > 0 ? Math.round((zone.timeInZone / totalMovingTime) * 100) : 0
  })

  return timeInZones
}

/**
 * Calculate average pace (min/km) from total time and distance
 * @param totalTimeSeconds - Total time in seconds
 * @param totalDistanceMeters - Total distance in meters
 * @returns Average pace in minutes per kilometer
 */
export function calculateAveragePace(
  totalTimeSeconds: number,
  totalDistanceMeters: number
): number {
  if (totalDistanceMeters === 0) return 0
  return totalTimeSeconds / 60 / (totalDistanceMeters / 1000)
}

/**
 * Format pace from min/km to readable string
 * @param paceMinPerKm - Pace in minutes per kilometer
 * @returns Formatted pace string (e.g., "4:30/km")
 */
export function formatPace(paceMinPerKm: number | null): string {
  if (!paceMinPerKm || paceMinPerKm === 0) return 'N/A'
  return formatPromptPace(paceMinPerKm * 60)
}

/**
 * Average pace (seconds per km) of the first and the second half of the distance. The split that
 * holds the halfway point counts towards both halves, each with its share of the distance.
 */
function halfDistancePaces(lapSplits: any[]): [number, number] {
  const segments = lapSplits.flatMap((lap) => (lap.unlisted ? [lap, lap.unlisted] : [lap]))
  // Splits without a distance count as equally long
  const distanceOf = (lap: any) => (lap.distance > 0 ? lap.distance : 1)
  const half = segments.reduce((sum, lap) => sum + distanceOf(lap), 0) / 2
  let covered = 0
  let firstHalfTime = 0
  let secondHalfTime = 0

  for (const lap of segments) {
    const distance = distanceOf(lap)
    const inFirstHalf = Math.min(distance, Math.max(0, half - covered))
    firstHalfTime += lap.paceSeconds * inFirstHalf
    secondHalfTime += lap.paceSeconds * (distance - inFirstHalf)
    covered += distance
  }

  return [firstHalfTime / half, secondHalfTime / half]
}

/**
 * Detect if pacing was even or if there was positive/negative split.
 *
 * These are automatic per-distance splits, not laps and not the workout's work
 * intervals. For an intervalled or stochastic session they cut across warmup,
 * work reps, recoveries and cooldown, so their halves are not comparable and the
 * strategy verdict is withheld (CW-436). The gate is the same one CW-389 applied
 * to the AI prompt -- `resolveSplitPacingVerdictApplicability` -- so the pacing
 * card and the AI analysis agree about whether pacing was gradeable.
 *
 * The per-split rows and the raw dispersion measurement are unaffected; only the
 * grading is withheld.
 *
 * @param lapSplits - Array of distance-split objects
 * @param analysisFacts - v2 analysis facts; when omitted the verdict applies, which
 *   keeps ingestion-time callers (which have no facts) on today's behaviour
 * @returns Analysis of pacing strategy
 */
export function analyzePacingStrategy(
  lapSplits: any[],
  analysisFacts?: WorkoutAnalysisFactsV2
): PacingStrategyAnalysis {
  const splitVerdict = resolveSplitPacingVerdictApplicability(analysisFacts)

  lapSplits = lapSplits.filter(
    (lap) =>
      (lap.distance == null || lap.distance > 0) &&
      Number.isFinite(lap.paceSeconds) &&
      lap.paceSeconds > 0
  )
  if (lapSplits.length < 2) {
    return {
      strategy: 'insufficient_data',
      description: 'Not enough laps to analyze pacing strategy',
      verdictApplicable: splitVerdict.applicable,
      verdictWithheldReason: splitVerdict.reason
    }
  }

  if (!splitVerdict.applicable) {
    return {
      strategy: 'not_graded',
      description: SPLIT_STRATEGY_NOT_GRADED_DESCRIPTION,
      verdictApplicable: false,
      verdictWithheldReason: splitVerdict.reason
    }
  }

  const [firstHalfAvgPace, secondHalfAvgPace] = halfDistancePaces(lapSplits)

  const paceDifference = secondHalfAvgPace - firstHalfAvgPace
  const paceVariation = Math.abs(paceDifference)

  // Calculate coefficient of variation for evenness
  const allPaces = lapSplits.map((lap) => lap.paceSeconds)
  const avgPace = allPaces.reduce((sum, p) => sum + p, 0) / allPaces.length
  const stdDev = Math.sqrt(
    allPaces.reduce((sum, p) => sum + Math.pow(p - avgPace, 2), 0) / allPaces.length
  )
  const coefficientOfVariation = (stdDev / avgPace) * 100
  // Reduced penalty multiplier from 10 to 3 to be more lenient for normal variations
  // CV of 5% = score 85 (Excellent)
  // CV of 10% = score 70 (Good)
  // CV of 20% = score 40 (Fair)
  // CV of 33% = score 0 (Poor)
  const evennessScore = Math.max(0, 100 - coefficientOfVariation * 3) // 0-100 scale

  let strategy: string
  let description: string

  if (paceDifference < -5) {
    strategy = 'negative_split'
    description = 'Started conservative and finished strong (negative split)'
  } else if (paceDifference > 5) {
    strategy = 'positive_split'
    description = 'Started fast and slowed down (positive split)'
  } else {
    strategy = 'even'
    description = 'Excellent even pacing throughout the activity'
  }

  return {
    strategy,
    description,
    evenness: Math.round(evennessScore),
    firstHalfPace: Math.round(firstHalfAvgPace),
    secondHalfPace: Math.round(secondHalfAvgPace),
    paceDifference: Math.round(paceDifference),
    verdictApplicable: true,
    verdictWithheldReason: null
  }
}

/**
 * Detect surges (sudden pace increases) in the activity
 * @param velocityData - Array of velocity values in m/s
 * @param timeData - Array of elapsed time in seconds
 * @param threshold - Velocity increase threshold to count as surge (m/s)
 * @returns Array of surge events
 */
export function detectSurges(
  velocityData: number[],
  timeData: number[],
  threshold: number = 1.0 // 1 m/s increase = ~0:15/km pace increase
) {
  const surges = []

  for (let i = 10; i < velocityData.length - 10; i++) {
    const prevVelocity = velocityData[i - 5]
    const currentVelocity = velocityData[i]
    const currentTime = timeData[i]

    if (prevVelocity !== undefined && currentVelocity !== undefined && currentTime !== undefined) {
      const velocityIncrease = currentVelocity - prevVelocity

      // A rise from 0 is a sensor gap or a standing restart, not a surge
      if (prevVelocity > 0 && velocityIncrease > threshold && currentVelocity > 2.0) {
        // Must be moving
        surges.push({
          time: Math.round(currentTime),
          velocityBefore: Math.round(prevVelocity * 100) / 100,
          velocityAfter: Math.round(currentVelocity * 100) / 100,
          increase: Math.round(velocityIncrease * 100) / 100
        })

        i += 20 // Skip ahead to avoid duplicate detections
      }
    }
  }

  return surges
}

/**
 * Calculate optimal running cadence based on speed (km/h)
 * Formula: Reference Cadence = 124.4 + 3.83 * speed (km/h)
 * Based on research by Cavanagh & Williams (1982) and others.
 * @param speedKmh - Running speed in km/h
 * @param heightCm - Runner's height in cm
 * @param legLengthCm - Runner's leg length in cm (optional, estimated if missing)
 * @param currentCadence - User's current cadence in spm (optional)
 * @param goal - Primary goal: "technique" (efficiency) or "injury_prevention" (+5-10%)
 * @returns Comprehensive cadence analysis
 */
export function calculateOptimalCadence(
  speedKmh: number,
  heightCm?: number,
  legLengthCm?: number,
  currentCadence?: number,
  goal: 'technique' | 'injury_prevention' = 'technique'
) {
  // 1. Base formula from research: 124.4 + 3.83 * speed
  let referenceCadence = 124.4 + 3.83 * speedKmh

  // 2. Anthropometric Adjustment
  // Research shows taller runners/longer legs use slightly lower cadences
  // Estimate leg length (inseam) if missing: roughly 47% of height
  const effectiveHeight = heightCm || 175
  const effectiveLegLength = legLengthCm || effectiveHeight * 0.47
  const legToHeightRatio = effectiveLegLength / effectiveHeight

  // Adjustment heuristic: ±3 spm based on leg-to-height ratio
  // Normal ratio is around 0.47-0.48.
  if (legLengthCm) {
    if (legToHeightRatio > 0.49) {
      referenceCadence -= 3 // Long legs relative to height -> lower cadence
    } else if (legToHeightRatio < 0.45) {
      referenceCadence += 3 // Short legs relative to height -> higher cadence
    }
  } else if (heightCm) {
    // If only height is provided, use height-based thresholds
    if (heightCm > 185) {
      referenceCadence -= 3
    } else if (heightCm < 165) {
      referenceCadence += 3
    }
  }

  // 3. Goal Adjustment (Injury Prevention)
  // Heiderscheit et al. (2011) showed +5-10% reduces joint loading
  if (goal === 'injury_prevention') {
    referenceCadence *= 1.05 // Targeting the lower end of the reduction benefit
  }

  const roundedReference = Math.round(referenceCadence)
  const optimalRange = {
    min: roundedReference - 5,
    max: roundedReference + 5
  }

  // 4. Comparison with current cadence
  let recommendation: string
  let status: 'optimal' | 'low' | 'high'

  if (currentCadence) {
    if (currentCadence < optimalRange.min) {
      status = 'low'
      const diff = Math.round(((roundedReference - currentCadence) / currentCadence) * 100)
      recommendation = `Your cadence is low for this pace. Consider a gradual increase of ~3-5% (${Math.round(currentCadence * 1.05)} spm) to improve efficiency and reduce joint impact.`
    } else if (currentCadence > optimalRange.max) {
      status = 'high'
      recommendation = `Your cadence is higher than typical for this pace. If it feels natural and you are injury-free, no change is needed, but you might be sacrificing some stride power.`
    } else {
      status = 'optimal'
      recommendation = `Your cadence is in the optimal range for this pace. Great job maintaining efficient form!`
    }
  } else {
    status = 'optimal'
    recommendation = `Target a cadence around ${roundedReference} spm for this pace to optimize running economy.`
  }

  return {
    referenceCadence: roundedReference,
    optimalRange,
    currentCadence,
    status,
    recommendation,
    metrics: {
      speedKmh,
      legToHeightRatio: legToHeightRatio.toFixed(2),
      adjustmentApplied: goal === 'injury_prevention' ? '+5% (Injury Prevention)' : 'None'
    }
  }
}
