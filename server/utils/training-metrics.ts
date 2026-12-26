import { getStressScore, isOutOfTraining } from '../../shared/training-load'
import { measuredPower } from '../../shared/power-gaps'
import { prisma } from './db'
import { formatUserDate, formatDateUTC } from './date'
import { correctWorkoutLoads, getCurrentFitnessSummary } from './training-stress'
import { sampleCoverageSeconds } from './interval-detection'
import { resolveDisplayZones } from './analytics/display-zones'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'

/**
 * Training Metrics Utility
 *
 * Provides comprehensive training statistics for LLM prompt contexts:
 * - Zone distribution (HR/Power zones)
 * - Load management (TSB/CTL/ATL trends)
 * - Activity type breakdowns
 * - Training volume and intensity patterns
 */

/**
 * Calculate TSB (Training Stress Balance) - "Form"
 * TSB = CTL - ATL
 * Returns null if either value is null
 */
function calculateTSB(ctl: number | null, atl: number | null): number | null {
  if (ctl === null || atl === null) return null
  return ctl - atl
}

// Default zone definitions matching frontend
export const DEFAULT_HR_ZONES = [
  { name: 'Z1', min: 60, max: 120 },
  { name: 'Z2', min: 121, max: 145 },
  { name: 'Z3', min: 146, max: 160 },
  { name: 'Z4', min: 161, max: 175 },
  { name: 'Z5', min: 176, max: 220 }
]

export const DEFAULT_POWER_ZONES = [
  { name: 'Z1', min: 0, max: 137 },
  { name: 'Z2', min: 138, max: 187 },
  { name: 'Z3', min: 188, max: 225 },
  { name: 'Z4', min: 226, max: 262 },
  { name: 'Z5', min: 263, max: 999 }
]

interface Zone {
  name: string
  min: number
  max: number
}

function isValidHeartRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

interface ZoneDistribution {
  type: 'hr' | 'power'
  zones: {
    name: string
    timeSeconds: number
    percentage: number
  }[]
  totalTime: number
}

interface LoadTrend {
  date: Date
  ctl: number | null
  atl: number | null
  tsb: number | null
}

interface ActivityBreakdown {
  type: string
  count: number
  totalDuration: number
  totalDistance: number
  totalTSS: number
  avgTSS: number
}

interface TrainingContext {
  period: string
  summary: {
    totalWorkouts: number
    totalDuration: number
    totalDistance: number
    totalTSS: number
    avgTSS: number
  }
  loadTrend: {
    currentCTL: number | null
    currentATL: number | null
    currentTSB: number | null
    trend: 'increasing' | 'stable' | 'decreasing' | 'unknown'
    weeklyTSSAvg: number
  }
  activityBreakdown: ActivityBreakdown[]
  hrZoneDistribution?: ZoneDistribution
  powerZoneDistribution?: ZoneDistribution
  intensityDistribution: {
    recovery: number // < 0.70 IF
    endurance: number // 0.70-0.85 IF
    tempo: number // 0.85-0.95 IF
    threshold: number // 0.95-1.05 IF
    vo2max: number // > 1.05 IF
  }
}

/**
 * Calculate Training Stress Score using the same fallback logic as the frontend
 */
export function calculateTSS(workout: any): number {
  return workout.tss ?? (getStressScore(workout) || (workout.plannedTss ?? 0))
}

/**
 * Get zone index for a value given zone definitions
 */
export function getZoneIndex(value: number, zones: Zone[]): number {
  for (let i = 0; i < zones.length; i++) {
    if (value >= zones[i]!.min && value <= zones[i]!.max) {
      return i
    }
  }

  // If value is above all zones, put it in the highest zone
  if (zones.length > 0 && value > zones[zones.length - 1]!.max) {
    return zones.length - 1
  }

  return -1
}

/**
 * Seconds spent in each zone: each reading counts the time it covers, and recording pauses count
 * nothing. Without a matching time stream each reading is one second.
 */
export function calculateZoneSeconds(
  times: unknown,
  values: (number | null | undefined)[],
  zones: Zone[],
  isReading: (value: number) => boolean = () => true
): number[] {
  const seconds = new Array<number>(zones.length).fill(0)
  const covered =
    Array.isArray(times) && times.length === values.length
      ? sampleCoverageSeconds(times as number[])
      : null

  values.forEach((value, index) => {
    if (value === null || value === undefined || !isReading(value)) return
    const zoneIndex = getZoneIndex(value, zones)
    if (zoneIndex < 0) return
    seconds[zoneIndex]! += covered ? covered[index]! : 1
  })

  return seconds
}

/**
 * A workout's times in zones by the athlete's current boundaries. The stored times were counted
 * against older ones, so they only stand in for a channel without readings or without zones.
 */
export function currentZoneTimes(
  stream: {
    time?: unknown
    heartrate?: unknown
    watts?: unknown
    hrZoneTimes?: unknown
    powerZoneTimes?: unknown
    extrasMeta?: unknown
  },
  settings: { hrZones?: unknown; powerZones?: unknown } | null | undefined
) {
  const count = (
    readings: unknown,
    zones: unknown,
    stored: unknown,
    isReading?: (value: number) => boolean
  ) =>
    Array.isArray(readings) && readings.length > 0 && Array.isArray(zones) && zones.length > 0
      ? calculateZoneSeconds(stream.time, readings, zones, isReading)
      : stored

  return {
    hrZoneTimes: count(stream.heartrate, settings?.hrZones, stream.hrZoneTimes, isValidHeartRate),
    powerZoneTimes: count(measuredPower(stream), settings?.powerZones, stream.powerZoneTimes)
  }
}

/**
 * Calculate zone distribution from workout streams
 */
export async function calculateZoneDistribution(
  workoutIds: string[],
  userId: string,
  prismaClient: typeof prisma = prisma
): Promise<{ hr?: ZoneDistribution; power?: ZoneDistribution }> {
  if (workoutIds.length === 0) return {}

  const defaultProfile = await sportSettingsRepository.getDefault(userId)
  let zoneProfile = defaultProfile

  const workouts = await prismaClient.workout.findMany({
    where: { id: { in: workoutIds } },
    select: {
      id: true,
      type: true
    }
  })

  const uniqueTypes = Array.from(
    new Set(
      workouts
        .map((workout) => workout.type)
        .filter((type): type is string => typeof type === 'string' && type.length > 0)
    )
  )

  // Use sport-specific zones only when the whole selection is clearly one activity type.
  if (uniqueTypes.length === 1) {
    zoneProfile = await sportSettingsRepository.getForActivityType(userId, uniqueTypes[0]!)
  }

  let hrZones: Zone[] = []
  let powerZones: Zone[] = []

  if (zoneProfile) {
    hrZones = (zoneProfile.hrZones as unknown as Zone[]) || []
    powerZones = (zoneProfile.powerZones as unknown as Zone[]) || []
  }

  // Without zones in the profile: the legacy ones of the user, else those of the thresholds, as in
  // the charts, else general ones
  if (hrZones.length === 0 || powerZones.length === 0) {
    const user = await prismaClient.user.findUnique({
      where: { id: userId },
      select: { hrZones: true, powerZones: true, ftp: true, lthr: true, maxHr: true }
    })
    const fromThresholds = resolveDisplayZones(
      { ...zoneProfile, hrZones: [], powerZones: [] },
      user
    )
    const firstFilled = (...options: unknown[]) =>
      options.find((zones) => Array.isArray(zones) && zones.length > 0) as Zone[]

    if (hrZones.length === 0)
      hrZones = firstFilled(user?.hrZones, fromThresholds.hr, DEFAULT_HR_ZONES)
    if (powerZones.length === 0)
      powerZones = firstFilled(user?.powerZones, fromThresholds.power, DEFAULT_POWER_ZONES)
  }

  // Stored zone times were counted against the boundaries of their day, so they only stand in for
  // a channel without readings.
  const [cachedZoneMap, streams] = await Promise.all([
    workoutStreamRepository.findZoneTimesByWorkoutIds(workoutIds),
    workoutStreamRepository.findZoneFallbackSeriesByWorkoutIds(workoutIds, {
      heartrate: true,
      watts: true
    })
  ])

  const hrZoneTimes = new Array(hrZones.length).fill(0)
  const powerZoneTimes = new Array(powerZones.length).fill(0)
  let hasHrData = false
  let hasPowerData = false

  // Adds one workout's seconds to the totals and says whether it had anything to add
  const addZoneTimes = (
    totals: number[],
    zones: Zone[],
    time: unknown,
    readings: (number | null)[] | null | undefined,
    cached: unknown,
    isReading?: (value: number) => boolean
  ) => {
    let seconds: number[] | null = null
    if (Array.isArray(readings) && readings.length > 0) {
      seconds = calculateZoneSeconds(time, readings, zones, isReading)
    } else if (Array.isArray(cached) && cached.length >= 5) {
      seconds = cached as number[]
    }
    if (!seconds) return false

    for (let i = 0; i < totals.length; i++) totals[i]! += seconds[i] || 0
    return true
  }

  for (const workoutId of workoutIds) {
    const stream = streams.get(workoutId)
    const cached = cachedZoneMap.get(workoutId)

    if (
      addZoneTimes(
        hrZoneTimes,
        hrZones,
        stream?.time,
        stream?.heartrate,
        cached?.hrZoneTimes,
        isValidHeartRate
      )
    ) {
      hasHrData = true
    }

    if (
      addZoneTimes(
        powerZoneTimes,
        powerZones,
        stream?.time,
        stream && measuredPower(stream),
        cached?.powerZoneTimes
      )
    ) {
      hasPowerData = true
    }
  }

  const result: { hr?: ZoneDistribution; power?: ZoneDistribution } = {}

  if (hasHrData) {
    const totalTime = hrZoneTimes.reduce((sum, time) => sum + time, 0)
    if (totalTime > 0) {
      result.hr = {
        type: 'hr',
        zones: hrZones.map((zone, index) => ({
          name: zone.name,
          timeSeconds: hrZoneTimes[index],
          percentage: (hrZoneTimes[index] / totalTime) * 100
        })),
        totalTime
      }
    }
  }

  if (hasPowerData) {
    const totalTime = powerZoneTimes.reduce((sum, time) => sum + time, 0)
    if (totalTime > 0) {
      result.power = {
        type: 'power',
        zones: powerZones.map((zone, index) => ({
          name: zone.name,
          timeSeconds: powerZoneTimes[index],
          percentage: (powerZoneTimes[index] / totalTime) * 100
        })),
        totalTime
      }
    }
  }

  return result
}

/**
 * Calculate load trends from workouts and wellness data
 */
export async function calculateLoadTrends(
  userId: string,
  startDate: Date,
  endDate: Date,
  timezone: string = 'UTC'
): Promise<LoadTrend[]> {
  // Fetch workouts with CTL/ATL data
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      date: { gte: startDate, lte: endDate },
      isDuplicate: false
    },
    select: {
      date: true,
      ctl: true,
      atl: true
    },
    orderBy: { date: 'asc' }
  })

  // Also fetch wellness data which may have CTL/ATL
  const wellness = await prisma.wellness.findMany({
    where: {
      userId,
      date: { gte: startDate, lte: endDate }
    },
    select: {
      date: true,
      ctl: true,
      atl: true
    },
    orderBy: { date: 'asc' }
  })

  // Merge and deduplicate by date, preferring workout data
  const trendMap = new Map<string, LoadTrend>()

  for (const w of wellness) {
    // Wellness dates are already day-aligned (stored as UTC midnight),
    // so we use formatDateUTC to avoid shifting them.
    const dateKey = formatDateUTC(w.date)
    trendMap.set(dateKey, {
      date: w.date,
      ctl: w.ctl,
      atl: w.atl,
      tsb: calculateTSB(w.ctl, w.atl)
    })
  }

  for (const w of workouts) {
    // Workouts are timestamps, so we use formatUserDate to align them
    // to the user's local day.
    const dateKey = formatUserDate(w.date, timezone)
    trendMap.set(dateKey, {
      date: w.date,
      ctl: w.ctl,
      atl: w.atl,
      tsb: calculateTSB(w.ctl, w.atl)
    })
  }

  return Array.from(trendMap.values()).sort((a, b) => a.date.getTime() - b.date.getTime())
}

function computeActivityBreakdownFromWorkouts(
  workouts: Array<{
    type: string | null
    durationSec: number
    distanceMeters: number | null
    tss?: number | null
    trainingLoad?: number | null
    hrLoad?: number | null
    trimp?: number | null
  }>
): ActivityBreakdown[] {
  const breakdown = new Map<string, ActivityBreakdown>()

  for (const workout of workouts) {
    const type = workout.type || 'Unknown'
    const tss = calculateTSS(workout)

    if (!breakdown.has(type)) {
      breakdown.set(type, {
        type,
        count: 0,
        totalDuration: 0,
        totalDistance: 0,
        totalTSS: 0,
        avgTSS: 0
      })
    }

    const current = breakdown.get(type)!
    current.count++
    current.totalDuration += workout.durationSec
    current.totalDistance += workout.distanceMeters || 0
    current.totalTSS += tss
  }

  // Calculate averages
  for (const b of Array.from(breakdown.values())) {
    b.avgTSS = b.count > 0 ? b.totalTSS / b.count : 0
  }

  return Array.from(breakdown.values()).sort((a, b) => b.totalTSS - a.totalTSS)
}

/**
 * Calculate activity type breakdown
 */
export async function calculateActivityBreakdown(
  userId: string,
  startDate: Date,
  endDate: Date,
  prismaClient: typeof prisma = prisma
): Promise<ActivityBreakdown[]> {
  const workouts = await prismaClient.workout.findMany({
    where: {
      userId,
      date: { gte: startDate, lte: endDate },
      isDuplicate: false
    },
    select: {
      type: true,
      durationSec: true,
      distanceMeters: true,
      tss: true,
      trainingLoad: true,
      hrLoad: true,
      trimp: true
    }
  })

  return computeActivityBreakdownFromWorkouts(workouts)
}

function computeIntensityDistributionFromWorkouts(
  workouts: Array<{
    intensity: number | null
    tss: number | null
    durationSec: number
  }>
): TrainingContext['intensityDistribution'] {
  const distribution = {
    recovery: 0,
    endurance: 0,
    tempo: 0,
    threshold: 0,
    vo2max: 0
  }

  let totalTime = 0

  for (const workout of workouts) {
    let intensity = workout.intensity
    const duration = workout.durationSec

    // Fallback: Calculate IF from TSS if missing
    // IF = sqrt( (TSS * 3600) / (Duration * 100) )
    if ((intensity === null || intensity === undefined) && workout.tss && duration > 0) {
      intensity = Math.sqrt((workout.tss * 3600) / (duration * 100))
    }

    if (intensity === null || intensity === undefined) {
      // Still no intensity, skip
      continue
    }

    // Normalize intensity
    if (intensity > 2.0) {
      if (intensity <= 10) {
        intensity = intensity / 100
      } else if (intensity <= 200) {
        intensity = intensity / 100
      } else {
        continue
      }
    }

    totalTime += duration

    if (intensity < 0.7) {
      distribution.recovery += duration
    } else if (intensity < 0.85) {
      distribution.endurance += duration
    } else if (intensity < 0.95) {
      distribution.tempo += duration
    } else if (intensity <= 1.05) {
      distribution.threshold += duration
    } else {
      distribution.vo2max += duration
    }
  }

  // Convert to percentages
  if (totalTime > 0) {
    distribution.recovery = (distribution.recovery / totalTime) * 100
    distribution.endurance = (distribution.endurance / totalTime) * 100
    distribution.tempo = (distribution.tempo / totalTime) * 100
    distribution.threshold = (distribution.threshold / totalTime) * 100
    distribution.vo2max = (distribution.vo2max / totalTime) * 100
  }

  return distribution
}

/**
 * Calculate intensity distribution based on Intensity Factor (IF)
 */
export async function calculateIntensityDistribution(
  userId: string,
  startDate: Date,
  endDate: Date,
  prismaClient: typeof prisma = prisma
): Promise<TrainingContext['intensityDistribution']> {
  const workouts = await prismaClient.workout.findMany({
    where: {
      userId,
      date: { gte: startDate, lte: endDate },
      durationSec: { gt: 0 },
      isDuplicate: false
    },
    select: {
      id: true,
      type: true,
      intensity: true,
      tss: true,
      durationSec: true,
      date: true
    }
  })

  return computeIntensityDistributionFromWorkouts(workouts)
}

/**
 * Generate comprehensive training context for LLM prompts
 */
export async function generateTrainingContext(
  userId: string,
  startDate: Date,
  endDate: Date,
  options: {
    includeZones?: boolean
    period?: string
    timezone?: string
    adjustForTodayUncompletedPlannedTSS?: boolean
    prismaClient?: typeof prisma
  } = {}
): Promise<TrainingContext> {
  const {
    includeZones = false,
    period = 'Recent Period',
    timezone = 'UTC',
    adjustForTodayUncompletedPlannedTSS = false,
    prismaClient = prisma
  } = options

  // Fetch workouts and current fitness summary in parallel; reuse workouts for
  // activity breakdown and intensity distribution instead of querying Workout three times.
  const [workouts, fitness] = await Promise.all([
    prismaClient.workout.findMany({
      where: {
        userId,
        date: { gte: startDate, lte: endDate },
        isDuplicate: false
      },
      select: {
        id: true,
        date: true,
        durationSec: true,
        distanceMeters: true,
        tss: true,
        trainingLoad: true,
        hrLoad: true,
        trimp: true,
        ctl: true,
        atl: true,
        intensity: true,
        type: true
      },
      orderBy: { date: 'desc' }
    }),
    getCurrentFitnessSummary(userId, prismaClient, {
      adjustForTodayUncompletedPlannedTSS,
      timezone
    })
  ])

  // Calculate summary stats
  const summary = {
    totalWorkouts: workouts.length,
    totalDuration: workouts.reduce((sum, w) => sum + w.durationSec, 0),
    totalDistance: workouts.reduce((sum, w) => sum + (w.distanceMeters || 0), 0),
    totalTSS: workouts.reduce((sum, w) => sum + calculateTSS(w), 0),
    avgTSS: 0
  }
  summary.avgTSS = summary.totalWorkouts > 0 ? summary.totalTSS / summary.totalWorkouts : 0

  // The same values as the dashboard summary; without any stored loads they are unknown, not zero.
  const currentCTL = fitness.day ? fitness.ctl : null
  const currentATL = fitness.day ? fitness.atl : null
  const currentTSB = calculateTSB(currentCTL, currentATL)

  // Calculate weekly TSS average
  const daysDiff = Math.max(1, (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))
  const weeklyTSSAvg = (summary.totalTSS / daysDiff) * 7

  // Determine trend
  let trend: 'increasing' | 'stable' | 'decreasing' | 'unknown' = 'unknown'
  if (workouts.length >= 2) {
    const [oldest] = await correctWorkoutLoads(userId, workouts.slice(-1))
    const oldCTL = oldest!.ctl
    if (currentCTL !== null && oldCTL !== null) {
      const diff = currentCTL - oldCTL
      if (diff > 5) trend = 'increasing'
      else if (diff < -5) trend = 'decreasing'
      else trend = 'stable'
    }
  }

  // Compute activity breakdown and intensity distribution from the already-fetched workouts.
  const activityBreakdown = computeActivityBreakdownFromWorkouts(workouts)
  const intensityDistribution = computeIntensityDistributionFromWorkouts(workouts)

  // Optionally get zone distribution (expensive operation)
  let hrZoneDistribution: ZoneDistribution | undefined
  let powerZoneDistribution: ZoneDistribution | undefined
  if (includeZones) {
    const workoutIds = workouts.map((w) => w.id)
    const zones = await calculateZoneDistribution(workoutIds, userId, prismaClient)
    hrZoneDistribution = zones.hr
    powerZoneDistribution = zones.power
  }

  return {
    period,
    summary,
    loadTrend: {
      currentCTL,
      currentATL,
      currentTSB,
      trend,
      weeklyTSSAvg
    },
    activityBreakdown,
    hrZoneDistribution,
    powerZoneDistribution,
    intensityDistribution
  }
}

/**
 * Format training context as a human-readable string for LLM prompts
 */
export function formatTrainingContextForPrompt(context: TrainingContext): string {
  const lines: string[] = []

  lines.push(`## Training Context: ${context.period}`)
  lines.push('')

  // Summary
  lines.push('### Overview')
  lines.push(`- Total Workouts: ${context.summary.totalWorkouts}`)
  lines.push(`- Total Duration: ${(context.summary.totalDuration / 3600).toFixed(1)} hours`)
  if (context.summary.totalDistance > 0) {
    lines.push(`- Total Distance: ${(context.summary.totalDistance / 1000).toFixed(0)} km`)
  }
  lines.push(`- Total TSS: ${Math.round(context.summary.totalTSS)}`)
  lines.push(`- Average TSS per workout: ${Math.round(context.summary.avgTSS)}`)
  lines.push('')

  // Load Management
  lines.push('### Training Load & Form')
  if (context.loadTrend.currentCTL !== null) {
    lines.push('- These are the current values. Different ones elsewhere can be outdated.')
    lines.push(`- Chronic Training Load (CTL/Fitness): ${context.loadTrend.currentCTL.toFixed(1)}`)
  }
  if (context.loadTrend.currentATL !== null) {
    lines.push(`- Acute Training Load (ATL/Fatigue): ${context.loadTrend.currentATL.toFixed(1)}`)
  }
  if (context.loadTrend.currentTSB !== null) {
    const tsb = context.loadTrend.currentTSB
    const { currentCTL: ctl, currentATL: atl } = context.loadTrend
    const formStatus =
      tsb > 25 || (ctl !== null && atl !== null && isOutOfTraining(ctl, atl))
        ? 'Detraining'
        : tsb > 5
          ? 'Peak Form'
          : tsb > -10
            ? 'Maintenance'
            : tsb > -25
              ? 'Building Fitness'
              : tsb > -40
                ? 'High Fatigue'
                : 'Overreaching'
    lines.push(
      `- Training Stress Balance (TSB/Form): ${tsb > 0 ? '+' : ''}${tsb.toFixed(0)} (${formStatus})`
    )
  }
  lines.push(`- Weekly TSS Average: ${Math.round(context.loadTrend.weeklyTSSAvg)}`)
  lines.push(`- Fitness Trend: ${context.loadTrend.trend}`)
  lines.push('')

  // Activity Breakdown
  if (context.activityBreakdown.length > 0) {
    lines.push('### Activity Type Breakdown')
    for (const activity of context.activityBreakdown) {
      const hours = (activity.totalDuration / 3600).toFixed(1)
      const distance =
        activity.totalDistance > 0 ? `, ${(activity.totalDistance / 1000).toFixed(0)}km` : ''
      lines.push(
        `- **${activity.type}**: ${activity.count} workouts, ${hours}h${distance}, ${Math.round(activity.totalTSS)} TSS`
      )
    }
    lines.push('')
  }

  // Intensity Distribution
  lines.push('### Intensity Distribution (by time)')
  if (context.intensityDistribution) {
    lines.push(`- Recovery (<70% IF): ${context.intensityDistribution.recovery.toFixed(1)}%`)
    lines.push(`- Endurance (70-85% IF): ${context.intensityDistribution.endurance.toFixed(1)}%`)
    lines.push(`- Tempo (85-95% IF): ${context.intensityDistribution.tempo.toFixed(1)}%`)
    lines.push(`- Threshold (95-105% IF): ${context.intensityDistribution.threshold.toFixed(1)}%`)
    lines.push(`- VO2 Max (>105% IF): ${context.intensityDistribution.vo2max.toFixed(1)}%`)
  }
  lines.push('')

  // Power Zone Distribution
  if (context.powerZoneDistribution) {
    lines.push(`### Power Zone Distribution`)
    for (const zone of context.powerZoneDistribution.zones) {
      if (zone.percentage > 0) {
        const hours = Math.floor(zone.timeSeconds / 3600)
        const minutes = Math.floor((zone.timeSeconds % 3600) / 60)
        const timeStr = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
        lines.push(`- ${zone.name}: ${timeStr} (${zone.percentage.toFixed(1)}%)`)
      }
    }
    lines.push('')
  }

  // HR Zone Distribution
  if (context.hrZoneDistribution) {
    lines.push(`### Heart Rate Zone Distribution`)
    const defaultLabels: Record<string, string> = {
      Z1: 'Recovery',
      Z2: 'Endurance',
      Z3: 'Tempo',
      Z4: 'Threshold',
      Z5: 'VO2 Max'
    }
    for (const zone of context.hrZoneDistribution.zones) {
      if (zone.percentage > 0) {
        const hours = Math.floor(zone.timeSeconds / 3600)
        const minutes = Math.floor((zone.timeSeconds % 3600) / 60)
        const timeStr = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
        const semanticLabel = defaultLabels[zone.name] ? ` (${defaultLabels[zone.name]})` : ''
        lines.push(`- ${zone.name}${semanticLabel}: ${timeStr} (${zone.percentage.toFixed(1)}%)`)
      }
    }
    lines.push('')
  }

  return lines.join('\n')
}
