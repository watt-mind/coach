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

  // Fetch workouts for TSS calculation
  const workouts = await prisma.workout.findMany({
    where: {
      userId,
      date: {
        gte: startOfLoadDay(firstDay, timezone),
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
      atl: true
    }
  })

  // Fetch wellness data for "Source of Truth" CTL/ATL
  const wellness = await prisma.wellness.findMany({
    where: {
      userId,
      date: { gte: firstDay, lte: endDateTime }
    },
    select: {
      date: true,
      ctl: true,
      atl: true
    }
  })

  let ctl = initialCTL
  let atl = initialATL
  const results: PMCMetrics[] = []

  const dailyTSS = new Map<string, number>()
  const dailyWorkouts = new Map<string, number>()
  // "Known" CTL/ATL: wellness is the source of truth, the day's last workout the fallback
  const knownMetrics = new Map<string, { ctl: number; atl: number }>()

  for (const workout of workouts) {
    const dateKey = formatDateUTC(getUserLocalDate(timezone, workout.date))
    const load = getStressScore(workout)
    dailyTSS.set(dateKey, (dailyTSS.get(dateKey) || 0) + load)
    if (load > 0) dailyWorkouts.set(dateKey, (dailyWorkouts.get(dateKey) || 0) + 1)
    if (workout.ctl !== null && workout.atl !== null) {
      knownMetrics.set(dateKey, { ctl: workout.ctl, atl: workout.atl })
    }
  }
  for (const w of wellness) {
    if (w.ctl !== null && w.atl !== null) {
      knownMetrics.set(formatDateUTC(w.date), { ctl: w.ctl, atl: w.atl })
    }
  }
  if (options.recalculateDay) knownMetrics.delete(formatDateUTC(options.recalculateDay))

  for (let day = firstDay; day <= endDateTime; day = addDays(day, 1)) {
    const dateKey = formatDateUTC(day)
    const tss = dailyTSS.get(dateKey) || 0

    // Check if we have a known "Truth" value for this day
    const known = knownMetrics.get(dateKey)

    if (known) {
      // Resync our running calculation to the stored truth
      ctl = known.ctl
      atl = known.atl
    } else {
      // Calculate based on previous day
      ctl = calculateCTL(ctl, tss)
      atl = calculateATL(atl, tss)
    }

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
 * Get the CTL/ATL at the end of the day before a date range, from the last stored values
 */
export async function getInitialPMCValues(
  userId: string,
  beforeDate: Date,
  prismaClient?: any
): Promise<{ ctl: number; atl: number }> {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma)
  const firstDay = new Date(beforeDate)
  firstDay.setUTCHours(0, 0, 0, 0)

  const latest = await findLatestLoads(userId, prisma, timezone, firstDay)
  if (!latest) return { ctl: 0, atl: 0 }

  let { ctl, atl } = latest
  // Rest days between that record and the first day of the range
  for (let day = addDays(latest.day, 1); day < firstDay; day = addDays(day, 1)) {
    ctl = calculateCTL(ctl, 0)
    atl = calculateATL(atl, 0)
  }
  return { ctl, atl }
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

  let source = await findLatestLoads(userId, prisma, timezone)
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
  let recalculateDay: Date | undefined
  if (options.adjustForTodayUncompletedPlannedTSS && source.day.getTime() === today.getTime()) {
    const previous = await findLatestLoads(userId, prisma, timezone, today)
    if (previous) {
      source = previous
      recalculateDay = today
    }
  }

  let { ctl, atl, day } = source
  if (day < today) {
    const days = await calculatePMCForDateRange(addDays(day, 1), today, userId, ctl, atl, prisma, {
      timezone,
      recalculateDay
    })
    ;({ ctl, atl, date: day } = days.at(-1)!)
  }

  const tsb = calculateTSB(ctl, atl)!

  return {
    ctl,
    atl,
    tsb,
    formStatus: getFormStatus(tsb),
    /** When the stored loads that the values start from were recorded. */
    lastUpdated: source.recordedAt,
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
