import {
  averagedDays,
  describeTss,
  WORKOUT_LOAD_SELECT,
  getEffectiveTss,
  getStressScore,
  getStressScoreUnit,
  getTssLoad,
  isOutOfTraining,
  summarizeTss
} from '../../shared/training-load'
import { usesGeneralFtp } from '../../shared/workout-support-matrix'
import { hasOwnFtp } from './workout-ftp'
import { measuredPower } from '../../shared/power-gaps'
import {
  calculateZoneSeconds,
  hasReadings,
  currentZoneTimes,
  getZoneIndex,
  isValidHeartRate,
  storedPowerZoneTimes,
  type Zone
} from '../../shared/zone-times'
import { prisma } from './db'
import { formatUserDate, formatDateUTC, getUserLocalDate } from './date'
import { getCurrentFitnessSummary } from './training-stress'
import { getPeriodOpeningLoads } from './period-loads'
import { resolveDisplayZones } from './analytics/display-zones'
import { formatPromptDistance } from './ai-prompt-format'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'

export { calculateZoneSeconds, currentZoneTimes, getZoneIndex }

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
  totalTrimp?: number
  avgTSS: number
  measuredTss?: number
  unmeasured?: number
}

interface TrainingContext {
  period: string
  summary: {
    totalWorkouts: number
    totalDuration: number
    totalDistance: number
    totalTSS: number
    /** The load of workouts with TRIMP alone, which is in no value called TSS. */
    totalTrimp?: number
    /** Over the workouts with a TSS. */
    avgTSS: number
    /** How many workouts have a TSS, and how many no load at all. */
    measuredTss?: number
    unmeasured?: number
  }
  loadTrend: {
    currentCTL: number | null
    currentATL: number | null
    currentTSB: number | null
    trend: 'increasing' | 'stable' | 'decreasing' | 'unknown'
    /** Every load, TRIMP included: the volume that the next plan builds on. */
    weeklyTSSAvg: number
    /** The part of it that is TRIMP. */
    weeklyTrimpAvg?: number
  }
  activityBreakdown: ActivityBreakdown[]
  hrZoneDistribution?: ZoneDistribution
  powerZoneDistribution?: ZoneDistribution
  /** Workouts without a measured intensity, which the distribution leaves out. */
  unknownIntensity?: { duration: number; reportedRpe: number[] }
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
  return getEffectiveTss(workout) ?? workout.plannedTss ?? 0
}

/**
 * The zones a workout is read against. Without zones in the profile: the legacy ones of the user,
 * else those of the thresholds, as in the charts. Without any of these they are unknown.
 */
export function resolveWorkoutZones(
  profile: any,
  user: any,
  defaultProfile: any,
  type?: string | null
): { hr: Zone[]; power: Zone[] } {
  const firstFilled = (...options: unknown[]) =>
    (options.find((zones) => Array.isArray(zones) && zones.length > 0) as Zone[] | undefined) ?? []
  const generalPower = usesGeneralFtp(type)
  const fromThresholds = resolveDisplayZones(
    { ...profile, hrZones: [], powerZones: [] },
    generalPower ? user : { ...user, ftp: null }
  )
  return {
    hr: firstFilled(profile?.hrZones, user?.hrZones, fromThresholds.hr, defaultProfile?.hrZones),
    power: generalPower
      ? firstFilled(
          profile?.powerZones,
          user?.powerZones,
          fromThresholds.power,
          defaultProfile?.powerZones
        )
      : hasOwnFtp(profile)
        ? firstFilled(profile.powerZones, fromThresholds.power)
        : []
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

  const workouts = await prismaClient.workout.findMany({
    where: { id: { in: workoutIds } },
    select: {
      id: true,
      type: true
    }
  })

  return zonesForWorkouts(workoutIds, workouts, userId, prismaClient)
}

async function zonesForWorkouts(
  workoutIds: string[],
  workouts: { id: string; type: string | null }[],
  userId: string,
  prismaClient: typeof prisma
) {
  const defaultProfile = await sportSettingsRepository.getDefault(userId)

  // Each workout is read against the zones of its own sport
  const profiles = new Map<string, any>()
  for (const type of new Set(workouts.map((workout) => workout.type))) {
    if (type) profiles.set(type, await sportSettingsRepository.getForActivityType(userId, type))
  }

  const user = await prismaClient.user.findUnique({
    where: { id: userId },
    select: { hrZones: true, powerZones: true, ftp: true, lthr: true, maxHr: true }
  })
  const zonesOf = (profile: any, type?: string) =>
    resolveWorkoutZones(profile, user, defaultProfile, type)
  const sportZones = new Map(
    Array.from(profiles, ([type, profile]) => [type, zonesOf(profile || defaultProfile, type)])
  )
  const defaultZones = zonesOf(defaultProfile)
  const typeById = new Map(workouts.map((workout) => [workout.id, workout.type]))
  const zonesFor = (workoutId: string) =>
    sportZones.get(typeById.get(workoutId) ?? '') ?? defaultZones

  // Stored zone times were counted against the boundaries of their day, so they only stand in for
  // a channel without readings.
  const [cachedZoneMap, streams] = await Promise.all([
    workoutStreamRepository.findZoneTimesByWorkoutIds(workoutIds),
    workoutStreamRepository.findZoneFallbackSeriesByWorkoutIds(workoutIds, {
      heartrate: true,
      watts: true
    })
  ])

  // Kept apart by the number of zones: zone 5 of 5 is another effort than zone 5 of 7
  type ZoneTotals = Map<number, { name: string; seconds: number }[]>
  const hr: ZoneTotals = new Map()
  const power: ZoneTotals = new Map()

  // Adds one workout's seconds to the totals, zone by zone
  const addZoneTimes = (
    totals: ZoneTotals,
    zones: Zone[],
    time: unknown,
    readings: (number | null)[] | null | undefined,
    cached: unknown,
    isReading?: (value: number) => boolean
  ) => {
    if (zones.length === 0) return
    let seconds: number[] | null = null
    if (hasReadings(readings)) {
      seconds = calculateZoneSeconds(time, readings, zones, isReading)
    } else if (Array.isArray(cached) && (cached.length === zones.length || cached.length >= 5)) {
      seconds = cached as number[]
    }
    if (!seconds) return

    // Stored times can come from another number of zones than the athlete has now. They fit the
    // current ones when there is nothing beyond those.
    const fits =
      seconds.length === zones.length ||
      (seconds.length > zones.length && seconds.slice(zones.length).every((value) => !value))
    const count = fits ? zones.length : seconds.length
    const names = fits ? zones.map(({ name }) => name) : seconds.map((_, i) => `Z${i + 1}`)
    const total = totals.get(count) ?? names.map((name) => ({ name, seconds: 0 }))
    totals.set(count, total)
    total.forEach((zone, i) => (zone.seconds += seconds[i] || 0))
  }

  for (const workoutId of workoutIds) {
    const stream = streams.get(workoutId)
    const cached = cachedZoneMap.get(workoutId)
    const zones = zonesFor(workoutId)

    addZoneTimes(
      hr,
      zones.hr,
      stream?.time,
      stream?.heartrate,
      cached?.hrZoneTimes,
      isValidHeartRate
    )
    const watts = stream && measuredPower(stream)
    addZoneTimes(
      power,
      zones.power,
      stream?.time,
      watts,
      storedPowerZoneTimes(watts, cached?.powerZoneTimes)
    )
  }

  const result: { hr?: ZoneDistribution; power?: ZoneDistribution } = {}

  for (const [type, totals] of [
    ['hr', hr],
    ['power', power]
  ] as const) {
    const used = [...totals].filter(([, zones]) => zones.some((zone) => zone.seconds > 0))
    const zones = used.flatMap(([count, total]) =>
      total.map(({ name, seconds }) => ({
        name: used.length > 1 ? `${name} (of ${count} zones)` : name,
        seconds
      }))
    )
    const totalTime = zones.reduce((sum, zone) => sum + zone.seconds, 0)
    if (totalTime <= 0) continue
    result[type] = {
      type,
      zones: zones.map(({ name, seconds }) => ({
        name,
        timeSeconds: seconds,
        percentage: (seconds / totalTime) * 100
      })),
      totalTime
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
    const tss = getTssLoad(workout)

    if (!breakdown.has(type)) {
      breakdown.set(type, {
        type,
        count: 0,
        totalDuration: 0,
        totalDistance: 0,
        totalTSS: 0,
        totalTrimp: 0,
        avgTSS: 0,
        measuredTss: 0,
        unmeasured: 0
      })
    }

    const current = breakdown.get(type)!
    current.count++
    current.totalDuration += workout.durationSec
    current.totalDistance += workout.distanceMeters || 0
    current.totalTSS += tss
    current.totalTrimp = (current.totalTrimp ?? 0) + getStressScore(workout) - tss
    if (getEffectiveTss(workout) === null) current.unmeasured!++
    else if (getStressScoreUnit(workout) === 'TSS') current.measuredTss!++
  }

  // Calculate averages
  for (const b of Array.from(breakdown.values())) {
    b.avgTSS = b.measuredTss ? b.totalTSS / b.measuredTss : 0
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
      ...WORKOUT_LOAD_SELECT
    }
  })

  return computeActivityBreakdownFromWorkouts(workouts)
}

type IntensityWorkout = {
  intensity: number | null
  tss: number | null
  durationSec: number
  tssEstimate?: number | null
  averageHr?: number | null
  rpe?: number | null
}

/** Null when nothing about the effort was measured or entered. */
function measuredIntensity(workout: IntensityWorkout): number | null {
  const { intensity, tss, durationSec } = workout

  // Some sources store a percentage
  if (intensity !== null && intensity !== undefined) {
    if (intensity <= 2.0) return intensity
    return intensity > 200 ? null : intensity / 100
  }

  // An estimate from the duration alone assumes an intensity, so none can be read back from it
  const isAssumed = tss === workout.tssEstimate && !workout.averageHr
  if (!tss || durationSec <= 0 || isAssumed) return null

  // IF = sqrt( (TSS * 3600) / (Duration * 100) )
  return Math.sqrt((tss * 3600) / (durationSec * 100))
}

function computeUnknownIntensity(workouts: IntensityWorkout[]) {
  const unknown = workouts.filter((w) => w.durationSec > 0 && measuredIntensity(w) === null)
  if (unknown.length === 0) return undefined
  return {
    duration: unknown.reduce((sum, w) => sum + w.durationSec, 0),
    reportedRpe: unknown.flatMap((w) => (w.rpe ? [w.rpe] : []))
  }
}

function computeIntensityDistributionFromWorkouts(
  workouts: IntensityWorkout[]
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
    const intensity = measuredIntensity(workout)
    const duration = workout.durationSec
    if (intensity === null) continue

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
      tssEstimate: true,
      averageHr: true,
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
    /** Fitness as Intervals.icu has it, for an athlete who saved that display mode. */
    exactProviderLoads?: boolean
    prismaClient?: typeof prisma
  } = {}
): Promise<TrainingContext> {
  const {
    includeZones = false,
    period = 'Recent Period',
    timezone = 'UTC',
    adjustForTodayUncompletedPlannedTSS = false,
    exactProviderLoads = false,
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
        ...WORKOUT_LOAD_SELECT,
        ctl: true,
        atl: true,
        intensity: true,
        type: true,
        tssEstimate: true,
        averageHr: true,
        rpe: true
      },
      orderBy: { date: 'desc' }
    }),
    getCurrentFitnessSummary(userId, prismaClient, {
      adjustForTodayUncompletedPlannedTSS:
        adjustForTodayUncompletedPlannedTSS && !exactProviderLoads,
      timezone,
      exactProviderLoads
    })
  ])

  const trimpWorkouts = workouts.filter((w) => getStressScoreUnit(w) === 'TRIMP')
  const tss = summarizeTss(workouts)

  // Calculate summary stats
  const summary = {
    totalWorkouts: workouts.length,
    totalDuration: workouts.reduce((sum, w) => sum + w.durationSec, 0),
    totalDistance: workouts.reduce((sum, w) => sum + (w.distanceMeters || 0), 0),
    totalTSS: tss.total,
    totalTrimp: trimpWorkouts.reduce((sum, w) => sum + getStressScore(w), 0),
    avgTSS: tss.measured > 0 ? tss.total / tss.measured : 0,
    measuredTss: tss.measured,
    unmeasured: tss.unmeasured
  }

  // The same values as the dashboard summary; without any stored loads they are unknown, not zero.
  const currentCTL = fitness.day ? fitness.ctl : null
  const currentATL = fitness.day ? fitness.atl : null
  const currentTSB = calculateTSB(currentCTL, currentATL)

  // Calculate weekly TSS average
  const first = workouts.length
    ? await prismaClient.workout.findFirst({
        where: { userId, isDuplicate: false },
        orderBy: { date: 'asc' },
        select: { date: true }
      })
    : null
  // Whole days: a period with a clock change is an hour short or long of them.
  const periodDays = Math.max(
    1,
    Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))
  )
  const daysDiff = averagedDays(first?.date, endDate, periodDays)
  const totalLoad = workouts.reduce((sum, w) => sum + calculateTSS(w), 0)
  const weeklyTSSAvg = (totalLoad / daysDiff) * 7

  // Determine trend
  let trend: 'increasing' | 'stable' | 'decreasing' | 'unknown' = 'unknown'
  if (currentCTL !== null) {
    // Over the whole period, rest before the first workout included
    const opening = await getPeriodOpeningLoads(
      userId,
      getUserLocalDate(timezone, startDate),
      getUserLocalDate(timezone),
      { timezone, exactProviderLoads },
      prismaClient
    )
    const diff = currentCTL - opening.ctl
    if (diff > 5) trend = 'increasing'
    else if (diff < -5) trend = 'decreasing'
    else trend = 'stable'
  }

  // Compute activity breakdown and intensity distribution from the already-fetched workouts.
  const activityBreakdown = computeActivityBreakdownFromWorkouts(workouts)
  const intensityDistribution = computeIntensityDistributionFromWorkouts(workouts)

  // Optionally get zone distribution (expensive operation)
  let hrZoneDistribution: ZoneDistribution | undefined
  let powerZoneDistribution: ZoneDistribution | undefined
  if (includeZones) {
    const workoutIds = workouts.map((w) => w.id)
    const zones = workouts.length
      ? await zonesForWorkouts(workoutIds, workouts, userId, prismaClient)
      : {}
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
      weeklyTSSAvg,
      weeklyTrimpAvg: (summary.totalTrimp / daysDiff) * 7
    },
    activityBreakdown,
    hrZoneDistribution,
    powerZoneDistribution,
    intensityDistribution,
    unknownIntensity: computeUnknownIntensity(workouts)
  }
}

/**
 * Format training context as a human-readable string for LLM prompts
 */
export function formatTrainingContextForPrompt(
  context: TrainingContext,
  distanceUnits?: string | null
): string {
  const lines: string[] = []

  lines.push(`## Training Context: ${context.period}`)
  lines.push('')

  // Summary
  lines.push('### Overview')
  lines.push(`- Total Workouts: ${context.summary.totalWorkouts}`)
  lines.push(`- Total Duration: ${(context.summary.totalDuration / 3600).toFixed(1)} hours`)
  if (context.summary.totalDistance > 0) {
    lines.push(
      `- Total Distance: ${formatPromptDistance(context.summary.totalDistance, distanceUnits)}`
    )
  }
  const { totalTSS, totalTrimp, totalWorkouts } = context.summary
  const { measuredTss = totalWorkouts, unmeasured = 0 } = context.summary
  lines.push(`- Total TSS: ${describeTss({ total: totalTSS, measured: measuredTss, unmeasured })}`)
  if (totalTrimp) {
    lines.push(`- Load known only as TRIMP, not in the TSS: ${Math.round(totalTrimp)}`)
  }
  lines.push(
    measuredTss > 0
      ? `- Average TSS per workout${unmeasured ? ' with a known load' : ''}: ${Math.round(context.summary.avgTSS)}`
      : '- Average TSS per workout: N/A'
  )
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
  // Without any measured load the average is unknown, not zero.
  const hasLoad = measuredTss > 0 || Boolean(totalTrimp) || unmeasured === 0
  const weeklyLoad = hasLoad
    ? `${Math.round(context.loadTrend.weeklyTSSAvg)}${unmeasured ? ' (without the workouts that have no load on record)' : ''}`
    : 'unknown'
  lines.push(`- Weekly ${totalTrimp ? 'Load (TSS and TRIMP)' : 'TSS'} Average: ${weeklyLoad}`)
  lines.push(`- Fitness Trend: ${context.loadTrend.trend}`)
  lines.push('')

  // Activity Breakdown
  if (context.activityBreakdown.length > 0) {
    lines.push('### Activity Type Breakdown')
    for (const activity of context.activityBreakdown) {
      const hours = (activity.totalDuration / 3600).toFixed(1)
      const distance =
        activity.totalDistance > 0
          ? `, ${formatPromptDistance(activity.totalDistance, distanceUnits)}`
          : ''
      const tss = describeTss(
        {
          total: activity.totalTSS,
          measured: activity.measuredTss ?? activity.count,
          unmeasured: activity.unmeasured ?? 0
        },
        ' TSS'
      )
      lines.push(
        `- **${activity.type}**: ${activity.count} workouts, ${hours}h${distance}, ${tss}${activity.totalTrimp ? `, ${Math.round(activity.totalTrimp)} TRIMP` : ''}`
      )
    }
    lines.push('')
  }

  // Intensity Distribution
  lines.push('### Intensity Distribution (by time)')
  const { intensityDistribution: distribution, unknownIntensity } = context
  // All zero with unknown workouts means that there is nothing to distribute
  if (distribution && (!unknownIntensity || Object.values(distribution).some(Boolean))) {
    lines.push(`- Recovery (<70% IF): ${distribution.recovery.toFixed(1)}%`)
    lines.push(`- Endurance (70-85% IF): ${distribution.endurance.toFixed(1)}%`)
    lines.push(`- Tempo (85-95% IF): ${distribution.tempo.toFixed(1)}%`)
    lines.push(`- Threshold (95-105% IF): ${distribution.threshold.toFixed(1)}%`)
    lines.push(`- VO2 Max (>105% IF): ${distribution.vo2max.toFixed(1)}%`)
  }
  if (unknownIntensity) {
    const { duration, reportedRpe } = unknownIntensity
    const effort = reportedRpe.length
      ? ` Effort reported by the athlete (RPE out of 10): ${reportedRpe.join(', ')}.`
      : ''
    lines.push(
      `- Intensity unknown, not in any percentage: ${(duration / 3600).toFixed(1)} hours.${effort}`
    )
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
