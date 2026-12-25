/**
 * Training Stress Metrics Calculation Service
 *
 * Implements the Performance Management Chart (PMC) methodology for tracking:
 * - CTL (Chronic Training Load) - 42-day weighted average representing "Fitness"
 * - ATL (Acute Training Load) - 7-day weighted average representing "Fatigue"
 * - TSB (Training Stress Balance) - CTL - ATL representing "Form"
 */
import { getStressScore } from '../../shared/training-load'
import { formatDateUTC, getStartOfLocalDateUTC, getUserLocalDate } from './date'
import { ATHLETE_EDITED_WHERE, athleteEditedFields } from './wellness-edits'

export interface PMCMetrics {
  date: Date
  ctl: number
  atl: number
  tsb: number
  tss: number
  /** Completed workouts with a load on this day; only set for recorded days. */
  workoutCount?: number
}

export interface FormStatus {
  status: string
  color: string
  description: string
}

/**
 * Calculate CTL (Chronic Training Load) - "Fitness"
 * Uses 42-day exponentially weighted moving average
 */
export function calculateCTL(previousCTL: number, todayTSS: number): number {
  const timeConstant = 42
  return previousCTL + (todayTSS - previousCTL) / timeConstant
}

/**
 * Calculate ATL (Acute Training Load) - "Fatigue"
 * Uses 7-day exponentially weighted moving average
 */
export function calculateATL(previousATL: number, todayTSS: number): number {
  const timeConstant = 7
  return previousATL + (todayTSS - previousATL) / timeConstant
}

/**
 * Calculate TSB (Training Stress Balance) - "Form"
 * TSB = CTL - ATL
 * Returns null if either value is null
 */
export function calculateTSB(ctl: number | null, atl: number | null): number | null {
  if (ctl === null || atl === null) return null
  return ctl - atl
}

/**
 * Get form status based on TSB value
 */
export function getFormStatus(tsb: number): FormStatus {
  if (tsb > 25) {
    return {
      status: 'No Fitness',
      color: 'gray',
      description: 'Resting too long; fitness declining'
    }
  }
  if (tsb > 5) {
    return {
      status: 'Performance',
      color: 'green',
      description: 'Fresh and ready to race; peak form'
    }
  }
  if (tsb > -10) {
    return {
      status: 'Maintenance',
      color: 'yellow',
      description: 'Neutral zone; maintaining fitness'
    }
  }
  if (tsb > -25) {
    return {
      status: 'Productive',
      color: 'blue',
      description: 'Optimal training zone; building fitness'
    }
  }
  if (tsb > -40) {
    return {
      status: 'Cautionary',
      color: 'orange',
      description: 'High fatigue; injury risk increasing'
    }
  }
  return {
    status: 'Overreaching',
    color: 'red',
    description: 'Severe fatigue; rest needed immediately'
  }
}

/**
 * Get TSB color class for UI
 */
export function getTSBColorClass(tsb: number | null): string {
  if (tsb === null) return 'text-gray-400'
  if (tsb >= 5) return 'text-green-600 dark:text-green-400'
  if (tsb >= -10) return 'text-yellow-600 dark:text-yellow-400'
  if (tsb >= -25) return 'text-blue-600 dark:text-blue-400'
  return 'text-red-600 dark:text-red-400'
}

/**
 * The timezone whose calendar days the loads advance by: the athlete's, as in their wellness
 * records. An unknown zone counts as UTC.
 */
export async function getLoadTimezone(
  userId: string,
  prisma: any,
  timezone?: string
): Promise<string> {
  const zone =
    timezone ||
    (await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }))?.timezone
  return zone && !Number.isNaN(getStartOfLocalDateUTC(zone, '2000-01-01').getTime()) ? zone : 'UTC'
}

/** The instant at which a calendar day, given as its UTC midnight, starts for the athlete. */
export function startOfLoadDay(day: Date, timezone: string): Date {
  const start = getStartOfLocalDateUTC(timezone, formatDateUTC(day))
  // Where the clock change skips midnight, the conversion lands an hour before the day begins.
  return getUserLocalDate(timezone, start) < day
    ? new Date(start.getTime() + 60 * 60 * 1000)
    : start
}

export function addDays(day: Date, days: number): Date {
  const result = new Date(day)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

export interface Loads {
  ctl: number
  atl: number
}

export function advanceLoads(loads: Loads, tss: number): Loads {
  return { ctl: calculateCTL(loads.ctl, tss), atl: calculateATL(loads.atl, tss) }
}

/** Days after which a load no longer matters: (41/42)^180 leaves 1.3% of it in the CTL. */
export const LOAD_HISTORY_DAYS = 180

/** Below this share a lower CTL means missing workouts; above it, a TSS from another threshold. */
const MIN_SHARE_OF_OWN_CTL = 0.75

/**
 * A provider's loads replace ours, unless it knows fewer workouts than we do. The CTL of the
 * workouts we hold, counted from zero (`own`), is a lower bound: more workouts only add to it.
 */
export function applyKnownLoads(calculated: Loads, own: Loads, known: Loads): Loads {
  if (known.ctl >= own.ctl * MIN_SHARE_OF_OWN_CTL) return known
  return calculated.ctl >= own.ctl ? calculated : own
}

/**
 * Calculate PMC metrics for a range of calendar days, each given as its UTC midnight
 * Returns array of daily metrics with CTL/ATL/TSB
 */
export async function calculatePMCForDateRange(
  startDate: Date,
  endDate: Date,
  userId: string,
  initialCTL: number = 0,
  initialATL: number = 0,
  prismaClient?: any,
  options: {
    timezone?: string
    /** Calculate this day from its completed workouts, even if loads are stored for it. */
    recalculateDay?: Date
  } = {}
): Promise<PMCMetrics[]> {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma, options.timezone)

  const firstDay = new Date(startDate)
  firstDay.setUTCHours(0, 0, 0, 0)
  const endDateTime = new Date(endDate)
  endDateTime.setUTCHours(23, 59, 59, 999)
  // The days before the range only tell how much load our own workouts account for.
  const historyStart = addDays(firstDay, -LOAD_HISTORY_DAYS)
  const wellnessDays = { userId, date: { gte: historyStart, lte: endDateTime } }

  const [workouts, wellness, athleteEdits] = await Promise.all([
    prisma.workout.findMany({
      where: {
        userId,
        date: {
          gte: startOfLoadDay(historyStart, timezone),
          lt: startOfLoadDay(addDays(endDateTime, 1), timezone)
        },
        isDuplicate: false
      },
      orderBy: { date: 'asc' },
      select: {
        date: true,
        tss: true,
        trainingLoad: true,
        hrLoad: true,
        trimp: true,
        ctl: true,
        atl: true,
        source: true
      }
    }),
    // Fetch wellness data for "Source of Truth" CTL/ATL
    prisma.wellness.findMany({
      where: wellnessDays,
      select: { date: true, ctl: true, atl: true }
    }),
    prisma.wellness.findMany({
      where: { ...wellnessDays, ctl: { not: null }, ...ATHLETE_EDITED_WHERE },
      select: { date: true, history: true }
    })
  ])

  const dailyTSS = new Map<string, number>()
  const dailyWorkouts = new Map<string, number>()
  // The day's last workout with loads; `ours` are those we calculated, without any wellness
  const workoutLoads = new Map<string, Loads & { ours: boolean }>()
  const wellnessLoads = new Map<string, Loads>()
  const enteredDays = new Set<string>()

  for (const workout of workouts) {
    const dateKey = formatDateUTC(getUserLocalDate(timezone, workout.date))
    const load = getStressScore(workout)
    dailyTSS.set(dateKey, (dailyTSS.get(dateKey) || 0) + load)
    if (load > 0) dailyWorkouts.set(dateKey, (dailyWorkouts.get(dateKey) || 0) + 1)
    if (workout.ctl !== null && workout.atl !== null) {
      const ours = workout.source !== 'intervals'
      workoutLoads.set(dateKey, { ctl: workout.ctl, atl: workout.atl, ours })
    }
  }
  for (const w of wellness) {
    if (w.ctl !== null && w.atl !== null) {
      wellnessLoads.set(formatDateUTC(w.date), { ctl: w.ctl, atl: w.atl })
    }
  }
  for (const { date, history } of athleteEdits) {
    if (athleteEditedFields(history).has('ctl')) enteredDays.add(formatDateUTC(date))
  }
  if (options.recalculateDay) {
    const dateKey = formatDateUTC(options.recalculateDay)
    workoutLoads.delete(dateKey)
    wellnessLoads.delete(dateKey)
  }

  let loads: Loads = { ctl: initialCTL, atl: initialATL }
  let own: Loads = { ctl: 0, atl: 0 }
  let hasWellness = false
  const results: PMCMetrics[] = []

  for (let day = historyStart; day <= endDateTime; day = addDays(day, 1)) {
    const dateKey = formatDateUTC(day)
    const tss = dailyTSS.get(dateKey) || 0
    const inRange = day >= firstDay

    own = advanceLoads(own, tss)
    if (inRange) loads = advanceLoads(loads, tss)

    const wellnessLoad = wellnessLoads.get(dateKey)
    const workoutLoad = workoutLoads.get(dateKey)

    if (wellnessLoad) {
      // What the athlete entered counts as it is, also for the days after it.
      if (enteredDays.has(dateKey)) own = wellnessLoad
      const applied = applyKnownLoads(loads, own, wellnessLoad)
      if (applied === wellnessLoad) hasWellness = true
      if (inRange) loads = applied
    } else if (workoutLoad && inRange && !(workoutLoad.ours && hasWellness)) {
      const { ctl, atl } = workoutLoad
      // An Intervals.icu workout without loads of its own carries ours, so compare with both.
      const lowerBound = hasWellness && loads.ctl > own.ctl ? loads : own
      loads = applyKnownLoads(loads, lowerBound, { ctl, atl })
    }

    if (!inRange) continue
    const { ctl, atl } = loads
    const workoutCount = dailyWorkouts.get(dateKey) || 0
    results.push({ date: day, ctl, atl, tsb: calculateTSB(ctl, atl)!, tss, workoutCount })
  }

  return results
}

/** The most recent stored loads, optionally only from the days before a calendar day. */
async function findLatestLoads(
  userId: string,
  prisma: any,
  timezone: string,
  beforeDay?: Date
): Promise<{ ctl: number; atl: number; day: Date; recordedAt: Date } | null> {
  const find = (model: any, before?: Date) =>
    model.findFirst({
      where: {
        userId,
        ...(model === prisma.workout && { isDuplicate: false }),
        ...(before && { date: { lt: before } }),
        ctl: { not: null },
        atl: { not: null }
      },
      orderBy: { date: 'desc' },
      select: { date: true, ctl: true, atl: true }
    })
  const [workout, wellness] = await Promise.all([
    find(prisma.workout, beforeDay && startOfLoadDay(beforeDay, timezone)),
    find(prisma.wellness, beforeDay)
  ])

  const workoutDay = workout && getUserLocalDate(timezone, workout.date)
  const wellnessDay = wellness && getUserLocalDate('UTC', wellness.date)

  // Prefer wellness on the same day (it is usually the end-of-day summary)
  if (wellness && (!workout || wellnessDay >= workoutDay)) {
    return { ctl: wellness.ctl, atl: wellness.atl, day: wellnessDay, recordedAt: wellness.date }
  }
  return workout
    ? { ctl: workout.ctl, atl: workout.atl, day: workoutDay, recordedAt: workout.date }
    : null
}

/**
 * The loads at the end of a calendar day. The last stored values may come from a provider that
 * knows only a few workouts, so this follows the days up to it instead of starting there.
 */
async function getLoadsAt(
  userId: string,
  prisma: any,
  timezone: string,
  day: Date,
  recalculateDay?: Date
): Promise<Loads> {
  const historyStart = addDays(day, -LOAD_HISTORY_DAYS)
  const seed = await findLatestLoads(userId, prisma, timezone, historyStart)
  const days = await calculatePMCForDateRange(
    seed ? addDays(seed.day, 1) : historyStart,
    day,
    userId,
    seed?.ctl,
    seed?.atl,
    prisma,
    { timezone, recalculateDay }
  )
  const { ctl, atl } = days.at(-1)!
  return { ctl, atl }
}

/**
 * Get the CTL/ATL at the end of the day before a date range, from the last stored values
 */
export async function getInitialPMCValues(
  userId: string,
  beforeDate: Date,
  prismaClient?: any
): Promise<Loads> {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma)
  const firstDay = new Date(beforeDate)
  firstDay.setUTCHours(0, 0, 0, 0)

  const latest = await findLatestLoads(userId, prisma, timezone, firstDay)
  if (!latest) return { ctl: 0, atl: 0 }
  return getLoadsAt(userId, prisma, timezone, addDays(firstDay, -1))
}

/**
 * Calculate and update CTL/ATL for all workouts for a user
 * Used for backfilling historical data
 */
export async function backfillPMCMetrics(userId: string): Promise<number> {
  const { recalculateStressAfterDate } = await import('./calculate-workout-stress')
  return recalculateStressAfterDate(userId, new Date(0))
}

/**
 * Get the fitness summary of the athlete's current day: the last stored loads, advanced to today
 * in the same way as the chart.
 */
export async function getCurrentFitnessSummary(
  userId: string,
  prismaClient?: any,
  options: {
    adjustForTodayUncompletedPlannedTSS?: boolean
    timezone?: string
  } = {}
) {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma, options.timezone)
  const today = getUserLocalDate(timezone)

  const source = await findLatestLoads(userId, prisma, timezone)
  if (!source) {
    return {
      ctl: 0,
      atl: 0,
      tsb: 0,
      formStatus: getFormStatus(0),
      lastUpdated: null,
      day: null
    }
  }

  // Optional readiness-mode correction:
  // Intervals.icu wellness can include today's planned TSS in ATL.
  // For pre-workout readiness checks, count only today's completed workouts.
  let previous: Awaited<ReturnType<typeof findLatestLoads>> = null
  if (options.adjustForTodayUncompletedPlannedTSS && source.day.getTime() === today.getTime()) {
    previous = await findLatestLoads(userId, prisma, timezone, today)
  }

  const day = source.day > today ? source.day : today
  const { ctl, atl } = await getLoadsAt(userId, prisma, timezone, day, previous ? today : undefined)

  const tsb = calculateTSB(ctl, atl)!

  return {
    ctl,
    atl,
    tsb,
    formStatus: getFormStatus(tsb),
    /** When the stored loads that the values start from were recorded. */
    lastUpdated: (previous ?? source).recordedAt,
    /** The calendar day of the values, as its UTC midnight. */
    day
  }
}

/** The loads at the end of today, if the planned workouts still open today get done. */
export function addOpenLoad(
  loads: { ctl: number; atl: number },
  openWorkouts: { tss: number | null }[]
) {
  const tss = openWorkouts.reduce((sum, workout) => sum + (workout.tss || 0), 0)
  // The averages are linear, so more load on the same day adds its own share.
  return { ctl: loads.ctl + calculateCTL(0, tss), atl: loads.atl + calculateATL(0, tss) }
}

/**
 * Calculate Projected PMC metrics for a future date range based on Planned Workouts
 * Returns array of daily metrics with projected CTL/ATL/TSB
 */
export function calculateProjectedPMC(
  startDate: Date,
  endDate: Date,
  initialCTL: number,
  initialATL: number,
  plannedWorkouts: { date: Date; tss: number | null }[]
): PMCMetrics[] {
  let ctl = initialCTL
  let atl = initialATL
  const results: PMCMetrics[] = []

  // Map date string (YYYY-MM-DD) to daily TSS sum
  const dailyTSS = new Map<string, number>()
  for (const workout of plannedWorkouts) {
    if (workout.tss) {
      const dateKey = workout.date.toISOString().split('T')[0] ?? ''
      dailyTSS.set(dateKey, (dailyTSS.get(dateKey) || 0) + workout.tss)
    }
  }

  // Iterate through each day in the range
  const currentDate = new Date(startDate)
  // Reset time to midnight UTC to avoid timezone issues
  currentDate.setUTCHours(0, 0, 0, 0)

  const endDateTime = new Date(endDate)
  endDateTime.setUTCHours(23, 59, 59, 999)

  while (currentDate <= endDateTime) {
    const dateKey = currentDate.toISOString().split('T')[0] ?? ''
    const tss = dailyTSS.get(dateKey) || 0

    // Calculate based on previous day
    ctl = calculateCTL(ctl, tss)
    atl = calculateATL(atl, tss)

    // TSB = CTL (Yesterday) - ATL (Yesterday) usually, or Today?
    // In strict PMC, TSB for "Today" is usually calculated using "Yesterday's" CTL/ATL.
    // However, calculateTSB(ctl, atl) uses current values.
    // If we want "Form" for the *start* of the day, we should use values *before* the workout.
    // If we want "Form" resulting *after* the workout, we use current values.
    // Standard TSB is often Yesterday's Fitness - Yesterday's Fatigue.
    // Let's stick to the simple formula: TSB = CTL - ATL.
    // If ctl/atl are updated *with* today's stress, then TSB is the state *after* training.

    // BUT: The existing calculatePMCForDateRange does:
    // ctl = calculateCTL(ctl, tss)
    // atl = calculateATL(atl, tss)
    // tsb = calculateTSB(ctl, atl)
    // This implies TSB is post-activity.
    // Let's match that consistency.

    const tsb = calculateTSB(ctl, atl)!

    results.push({
      date: new Date(currentDate),
      ctl,
      atl,
      tsb,
      tss
    })

    // Move to next day
    currentDate.setUTCDate(currentDate.getUTCDate() + 1)
  }

  return results
}
