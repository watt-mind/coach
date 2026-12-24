import { prisma } from './db'
import { formatUserDate, formatDateUTC, getUserLocalDate } from './date'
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
  return workout.tss ?? workout.trimp ?? workout.plannedTss ?? 0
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
  if (value > zones[zones.length - 1]!.max) {
    return zones.length - 1
  }

  return -1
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

  // Fallback to legacy User zones if default profile zones are empty
  if (hrZones.length === 0 || powerZones.length === 0) {
    const user = await prismaClient.user.findUnique({
      where: { id: userId },
      select: { hrZones: true, powerZones: true }
    })
    if (hrZones.length === 0) hrZones = (user?.hrZones as unknown as Zone[]) || DEFAULT_HR_ZONES
    if (powerZones.length === 0)
      powerZones = (user?.powerZones as unknown as Zone[]) || DEFAULT_POWER_ZONES
  }

  // Reads WorkoutStreamV2 with V1 fallback; new syncs only write V2.
  const streamMap = await workoutStreamRepository.findManyByWorkoutIds(workoutIds, {
    baselineOnly: true
  })
  const streams = Array.from(streamMap.values())

  if (streams.length === 0) return {}

  // Aggregate zone times
  const hrZoneTimes = new Array(hrZones.length).fill(0)
  const powerZoneTimes = new Array(powerZones.length).fill(0)
  let hasHrData = false
  let hasPowerData = false

  for (const stream of streams) {
    const s = stream as any
    // Check for cached zone times first
    if (s.hrZoneTimes && Array.isArray(s.hrZoneTimes) && (s.hrZoneTimes as number[]).length >= 5) {
      hasHrData = true
      const cached = s.hrZoneTimes as number[]
      // Use cached data up to the available buckets, matching current zone config length if possible
      const limit = Math.min(cached.length, hrZones.length)
      for (let i = 0; i < limit; i++) {
        if (cached[i]) hrZoneTimes[i] += cached[i]
      }
    } else if (stream.heartrate && Array.isArray(stream.heartrate)) {
      // Process HR zones from raw stream
      hasHrData = true
      for (const hr of (stream.heartrate as number[]) || []) {
        if (!isValidHeartRate(hr)) continue
        const zoneIndex = getZoneIndex(hr, hrZones)
        if (zoneIndex >= 0) hrZoneTimes[zoneIndex]++
      }
    }

    // Process Power zones
    if (
      s.powerZoneTimes &&
      Array.isArray(s.powerZoneTimes) &&
      (s.powerZoneTimes as number[]).length >= 5
    ) {
      hasPowerData = true
      const cached = s.powerZoneTimes as number[]
      const limit = Math.min(cached.length, powerZones.length)
      for (let i = 0; i < limit; i++) {
        if (cached[i]) powerZoneTimes[i] += cached[i]
      }
    } else if (stream.watts && Array.isArray(stream.watts)) {
      hasPowerData = true
      for (const watts of (stream.watts as number[]) || []) {
        if (watts === null || watts === undefined) continue
        const zoneIndex = getZoneIndex(watts, powerZones)
        if (zoneIndex >= 0) powerZoneTimes[zoneIndex]++
      }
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
      durationSec: { gt: 0 },
      isDuplicate: false
    },
    select: {
      type: true,
      durationSec: true,
      distanceMeters: true,
      tss: true,
      trimp: true
    }
  })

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

  // Fetch workouts
  const workouts = await prismaClient.workout.findMany({
    where: {
      userId,
      date: { gte: startDate, lte: endDate },
      durationSec: { gt: 0 },
      isDuplicate: false
    },
    select: {
      id: true,
      date: true,
      durationSec: true,
      distanceMeters: true,
      tss: true,
      trimp: true,
      ctl: true,
      atl: true,
      intensity: true,
      type: true
    },
    orderBy: { date: 'desc' }
  })

  // Calculate summary stats
  const summary = {
    totalWorkouts: workouts.length,
    totalDuration: workouts.reduce((sum, w) => sum + w.durationSec, 0),
    totalDistance: workouts.reduce((sum, w) => sum + (w.distanceMeters || 0), 0),
    totalTSS: workouts.reduce((sum, w) => sum + calculateTSS(w), 0),
    avgTSS: 0
  }
  summary.avgTSS = summary.totalWorkouts > 0 ? summary.totalTSS / summary.totalWorkouts : 0

  // Fetch latest wellness for current load metrics (often more up to date than workouts)
  const latestWellness = await prismaClient.wellness.findFirst({
    where: {
      userId,
      ctl: { not: null },
      atl: { not: null }
    },
    orderBy: { date: 'desc' },
    select: {
      date: true,
      ctl: true,
      atl: true
    }
  })

  // Get latest load values (comparing workout and wellness)
  const latestWorkout = workouts.find((w) => w.ctl !== null && w.atl !== null) || null

  let currentCTL: number | null = null
  let currentATL: number | null = null
  let currentLoadSource: 'workout' | 'wellness' | null = null
  let currentLoadDate: Date | null = null

  // Keep selection logic consistent with dashboard summary:
  // Prefer wellness if it's from the same day or newer.
  const toDay = (d: Date | null | undefined) => {
    if (!d) return ''
    const parts = new Date(d).toISOString().split('T')
    return parts[0] || ''
  }

  const workoutDay = toDay(latestWorkout?.date)
  const wellnessDay = toDay(latestWellness?.date)

  if (latestWellness && (wellnessDay >= workoutDay || !latestWorkout)) {
    currentCTL = latestWellness.ctl
    currentATL = latestWellness.atl
    currentLoadSource = 'wellness'
    currentLoadDate = latestWellness.date
  } else if (latestWorkout) {
    currentCTL = latestWorkout.ctl
    currentATL = latestWorkout.atl
    currentLoadSource = 'workout'
    currentLoadDate = latestWorkout.date
  }

  if (
    adjustForTodayUncompletedPlannedTSS &&
    currentCTL !== null &&
    currentATL !== null &&
    currentLoadSource &&
    currentLoadDate
  ) {
    const todayDate = getUserLocalDate(timezone)
    const todayKey = formatDateUTC(todayDate)
    const sourceDayKey =
      currentLoadSource === 'wellness'
        ? formatDateUTC(currentLoadDate)
        : formatUserDate(currentLoadDate, timezone)

    if (sourceDayKey === todayKey) {
      const [previousWorkout, previousWellness, completedTodayWorkouts] = await Promise.all([
        prismaClient.workout.findFirst({
          where: {
            userId,
            isDuplicate: false,
            ctl: { not: null },
            atl: { not: null },
            date: { lt: todayDate }
          },
          orderBy: { date: 'desc' },
          select: {
            date: true,
            ctl: true,
            atl: true
          }
        }),
        prismaClient.wellness.findFirst({
          where: {
            userId,
            ctl: { not: null },
            atl: { not: null },
            date: { lt: todayDate }
          },
          orderBy: { date: 'desc' },
          select: {
            date: true,
            ctl: true,
            atl: true
          }
        }),
        prismaClient.workout.findMany({
          where: {
            userId,
            isDuplicate: false,
            date: {
              gte: todayDate,
              lt: new Date(todayDate.getTime() + 24 * 60 * 60 * 1000)
            }
          },
          select: {
            tss: true,
            trimp: true
          }
        })
      ])

      const previousWorkoutDay = previousWorkout?.date
        ? formatUserDate(previousWorkout.date, timezone)
        : ''
      const previousWellnessDay = previousWellness?.date ? formatDateUTC(previousWellness.date) : ''

      const baseline =
        previousWellness &&
        previousWellness.ctl !== null &&
        previousWellness.atl !== null &&
        (previousWellnessDay >= previousWorkoutDay || !previousWorkout)
          ? { ctl: previousWellness.ctl, atl: previousWellness.atl }
          : previousWorkout && previousWorkout.ctl !== null && previousWorkout.atl !== null
            ? { ctl: previousWorkout.ctl, atl: previousWorkout.atl }
            : null

      if (baseline) {
        const completedTodayTSS = completedTodayWorkouts.reduce(
          (sum, workout) => sum + calculateTSS(workout),
          0
        )

        currentCTL = baseline.ctl + (completedTodayTSS - baseline.ctl) / 42
        currentATL = baseline.atl + (completedTodayTSS - baseline.atl) / 7
      }
    }
  }

  const currentTSB = calculateTSB(currentCTL, currentATL)

  // Calculate weekly TSS average
  const daysDiff = Math.max(1, (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24))
  const weeklyTSSAvg = (summary.totalTSS / daysDiff) * 7

  // Determine trend
  let trend: 'increasing' | 'stable' | 'decreasing' | 'unknown' = 'unknown'
  if (workouts.length >= 2) {
    const oldCTL = workouts[workouts.length - 1]!.ctl
    if (currentCTL !== null && oldCTL !== null) {
      const diff = currentCTL - oldCTL
      if (diff > 5) trend = 'increasing'
      else if (diff < -5) trend = 'decreasing'
      else trend = 'stable'
    }
  }

  // Get activity breakdown
  const activityBreakdown = await calculateActivityBreakdown(
    userId,
    startDate,
    endDate,
    prismaClient
  )

  // Get intensity distribution
  const intensityDistribution = await calculateIntensityDistribution(
    userId,
    startDate,
    endDate,
    prismaClient
  )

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
    lines.push(`- Chronic Training Load (CTL/Fitness): ${context.loadTrend.currentCTL.toFixed(1)}`)
  }
  if (context.loadTrend.currentATL !== null) {
    lines.push(`- Acute Training Load (ATL/Fatigue): ${context.loadTrend.currentATL.toFixed(1)}`)
  }
  if (context.loadTrend.currentTSB !== null) {
    const tsb = context.loadTrend.currentTSB
    const formStatus =
      tsb > 25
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
