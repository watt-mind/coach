/**
 * Training Stress Metrics Calculation Service
 *
 * Implements the Performance Management Chart (PMC) methodology for tracking:
 * - CTL (Chronic Training Load) - 42-day weighted average representing "Fitness"
 * - ATL (Acute Training Load) - 7-day weighted average representing "Fatigue"
 * - TSB (Training Stress Balance) - CTL - ATL representing "Form"
 */
import type { Prisma } from '@prisma/client'
import {
  getEffectiveTss,
  getStressScore,
  getStressScoreUnit,
  isOutOfTraining,
  WORKOUT_LOAD_SELECT
} from '../../shared/training-load'
import { formatDateUTC, getStartOfLocalDateUTC, getUserLocalDate } from './date'
import { MAX_FITNESS, readIntervalsFitness } from './intervals-loads'
import { ATHLETE_EDITED_WHERE, athleteEditedFields } from './wellness-edits'

export interface PMCMetrics {
  date: Date
  ctl: number
  atl: number
  tsb: number
  /** The load that CTL and ATL follow, with TRIMP where a workout has nothing else. */
  tss: number
  /** Completed workouts with a load on this day; only set for recorded days. */
  workoutCount?: number
  /** The part of `tss` from workouts with TRIMP alone, and how many of them there are. */
  trimpLoad?: number
  trimpWorkoutCount?: number
  /** Workouts without any load: in `workoutCount`, but their TSS is unknown, not zero. */
  unmeasuredWorkoutCount?: number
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
 * Get form status based on TSB value, and on the loads behind it where they are known
 */
export function getFormStatus(tsb: number, loads?: { ctl: number; atl: number }): FormStatus {
  if (tsb > 25 || (loads && isOutOfTraining(loads.ctl, loads.atl))) {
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

const DAY_MS = 24 * 60 * 60 * 1000

/** Days of workouts that count towards our own loads: (41/42)^180 leaves 1.3% of an older one. */
export const LOAD_HISTORY_DAYS = 180

/**
 * The share of our own loads up to which a provider knows too little to count, and the one from
 * which it counts in full. In between both are mixed, so that a share that moves with the training
 * week cannot make the chart jump. Results are stored and corrected again when read, which changes
 * nothing as long as NO >= 2 * FULL - 1.
 */
const NO_TRUST_SHARE = 0.3
const FULL_TRUST_SHARE = 0.6

function mixByShare(stored: Loads, own: Loads, share: number): Loads {
  if (share >= FULL_TRUST_SHARE) return stored
  const trust = Math.max(0, (share - NO_TRUST_SHARE) / (FULL_TRUST_SHARE - NO_TRUST_SHARE))
  return {
    ctl: own.ctl + trust * (stored.ctl - own.ctl),
    atl: own.atl + trust * (stored.atl - own.atl)
  }
}

/** Loads that a provider reported, corrected by what the workouts we hold (`own`) account for. */
export function correctLoads(stored: Loads, own: Loads): Loads {
  if (own.ctl <= 0) return stored
  const loads = mixByShare(stored, own, stored.ctl / own.ctl)

  // When a provider no longer receives the workouts, its ATL collapses weeks before its CTL and
  // the form would look fresh. So the ATL has to match ours, scaled to the level of the CTL.
  const ownAtLevel = { ctl: loads.ctl, atl: own.atl * Math.min(1, loads.ctl / own.ctl) }
  return ownAtLevel.atl > 0 ? mixByShare(loads, ownAtLevel, loads.atl / ownAtLevel.atl) : loads
}

/** The loads of the workouts up to a day, counted from zero. Entered lower values replace them. */
function countOwnLoads(
  day: number,
  dailyTSS: Map<number, number>,
  entered?: Map<number, Partial<Loads>>
) {
  let own: Loads = { ctl: 0, atl: 0 }
  for (let d = day - (LOAD_HISTORY_DAYS - 1) * DAY_MS; d <= day; d += DAY_MS) {
    const tss = dailyTSS.get(d) || 0
    const { ctl = Infinity, atl = Infinity } = entered?.get(d) ?? {}
    own = {
      ctl: Math.min(ctl, calculateCTL(own.ctl, tss)),
      atl: Math.min(atl, calculateATL(own.atl, tss))
    }
  }
  return own
}

/** Wellness records with a load that the athlete may have entered; one value is enough. */
const ENTERED_LOAD_WHERE = {
  AND: [{ OR: [{ ctl: { not: null } }, { atl: { not: null } }] }, ATHLETE_EDITED_WHERE]
}

type EnteredLoads = Map<number, Partial<Loads>>

const ENTERED_LOAD_SELECT = { date: true, ctl: true, atl: true, history: true } as const

/** What the athlete entered, each field on its own, by day. */
function toEnteredLoads(
  edits: { date: Date; ctl: number | null; atl: number | null; history: unknown }[]
): EnteredLoads {
  return new Map(
    edits.map(({ date, ctl, atl, history }) => {
      const fields = athleteEditedFields(history, { ctl, atl })
      return [
        getUserLocalDate('UTC', date).getTime(),
        {
          ...(fields.has('ctl') && ctl !== null && { ctl }),
          ...(fields.has('atl') && atl !== null && { atl })
        }
      ]
    })
  )
}

/** What the athlete entered on the days from `first` to `last`, each field on its own. */
export async function readEnteredLoads(
  userId: string,
  prisma: any,
  first?: Date,
  last?: Date
): Promise<EnteredLoads> {
  return toEnteredLoads(
    await prisma.wellness.findMany({
      where: {
        userId,
        date: { ...(first && { gte: first }), ...(last && { lte: last }) },
        ...ENTERED_LOAD_WHERE
      },
      select: ENTERED_LOAD_SELECT
    })
  )
}

/**
 * Correct stored loads that come from a provider with few of the athlete's workouts. Each result
 * depends only on the LOAD_HISTORY_DAYS up to its day, never on the range that was asked for.
 * What the athlete entered stays, each field on its own.
 * Days are UTC midnights; `dailyTSS` must cover that history.
 */
export async function correctStoredLoads(
  userId: string,
  prisma: any,
  storedLoads: Map<number, Loads>,
  dailyTSS: Map<number, number>,
  enteredOverride?: EnteredLoads
): Promise<Map<number, Loads>> {
  const tooLow = [...storedLoads.keys()].filter((day) => {
    const stored = storedLoads.get(day)!
    return correctLoads(stored, countOwnLoads(day, dailyTSS)) !== stored
  })
  if (tooLow.length === 0) return storedLoads

  const entered =
    enteredOverride ??
    (await readEnteredLoads(
      userId,
      prisma,
      addDays(new Date(Math.min(...tooLow)), 1 - LOAD_HISTORY_DAYS),
      new Date(Math.max(...tooLow))
    ))

  const corrected = new Map(storedLoads)
  for (const day of tooLow) {
    const own = countOwnLoads(day, dailyTSS, entered)
    corrected.set(day, { ...correctLoads(storedLoads.get(day)!, own), ...entered.get(day) })
  }
  return corrected
}

/** Stored loads that count. Providers sent impossible ones, and older imports stored them. */
export const REAL_LOADS_WHERE = {
  ctl: { gte: 0, lte: MAX_FITNESS },
  atl: { gte: 0, lte: MAX_FITNESS }
}

/** The same for rows that are read already. */
function hasRealLoads<T extends { [K in keyof Loads]: number | null }>(row: T): row is T & Loads {
  return [row.ctl, row.atl].every((load) => readIntervalsFitness(load) !== null)
}

/** The loads as Intervals.icu sent them with its workouts; the columns hold corrected ones. */
export async function readIntervalsLoads(
  prisma: any,
  workouts: { id: string; source: string }[]
): Promise<Map<string, Loads>> {
  const ids = workouts.filter(({ source }) => source === 'intervals').map(({ id }) => id)
  if (ids.length === 0) return new Map()
  // Only the two loads: the full payloads of a long history are large.
  const rows: ({ id: string } & Loads)[] = await prisma.$queryRaw`
    SELECT "id",
      ("rawJson"->>'icu_ctl')::float8 AS "ctl",
      ("rawJson"->>'icu_atl')::float8 AS "atl"
    FROM "Workout"
    WHERE "id" = ANY(${ids})
      AND jsonb_typeof("rawJson"->'icu_ctl') = 'number'
      AND jsonb_typeof("rawJson"->'icu_atl') = 'number'
  `
  return new Map(rows.filter(hasRealLoads).map(({ id, ctl, atl }) => [id, { ctl, atl }]))
}

const LOAD_ROW_SELECT = {
  id: true,
  date: true,
  ...WORKOUT_LOAD_SELECT,
  ctl: true,
  atl: true
} as const

type LoadWorkoutRow = Prisma.WorkoutGetPayload<{ select: typeof LOAD_ROW_SELECT }>

/** One athlete's workouts and wellness records from a calendar day on, both sorted by date. */
export interface LoadRows {
  /** Nothing is missing on this day (a UTC midnight) and after it. */
  completeFrom: Date
  entireHistory?: boolean
  workouts: LoadWorkoutRow[]
  wellness: ({ date: Date } & { [K in keyof Loads]: number | null })[]
  /** What the athlete entered by hand, by day. */
  entered: EnteredLoads
}

/** The history that stored loads are checked against, for the last 30 days and some rest days. */
const LOAD_ROWS_DAYS = LOAD_HISTORY_DAYS + 60

export async function loadRowsForRange(
  userId: string,
  completeFrom: Date,
  prismaClient?: any
): Promise<LoadRows> {
  const prisma = prismaClient || (await import('./db')).prisma
  const where = { userId, date: { gte: addDays(completeFrom, -1) } }
  const [workouts, wellness, edits] = await Promise.all([
    prisma.workout.findMany({
      where: { ...where, isDuplicate: false },
      orderBy: { date: 'asc' },
      select: LOAD_ROW_SELECT
    }),
    prisma.wellness.findMany({
      where,
      orderBy: { date: 'asc' },
      select: { date: true, ctl: true, atl: true }
    }),
    prisma.wellness.findMany({
      where: { ...where, ...ENTERED_LOAD_WHERE },
      select: ENTERED_LOAD_SELECT
    })
  ])

  return {
    completeFrom,
    workouts,
    wellness,
    entered: toEnteredLoads(edits)
  }
}

/** Read what the calculations below need for many athletes at once, instead of one by one. */
export async function loadRowsForUsers(
  userIds: string[],
  prismaClient?: any,
  completeFromOverride?: Date
): Promise<Map<string, LoadRows>> {
  const prisma = prismaClient || (await import('./db')).prisma
  const completeFrom = completeFromOverride ?? addDays(getUserLocalDate('UTC'), -LOAD_ROWS_DAYS)
  const rows = new Map<string, LoadRows>(
    userIds.map((userId) => [
      userId,
      { completeFrom, workouts: [], wellness: [], entered: new Map() }
    ])
  )
  if (userIds.length === 0) return rows

  // A day earlier, because a local day can start before the UTC day of the same date.
  const where = { userId: { in: userIds }, date: { gte: addDays(completeFrom, -1) } }
  const [workouts, wellness, edits] = await Promise.all([
    prisma.workout.findMany({
      where: { ...where, isDuplicate: false },
      orderBy: { date: 'asc' },
      select: { userId: true, ...LOAD_ROW_SELECT }
    }),
    prisma.wellness.findMany({
      where,
      orderBy: { date: 'asc' },
      select: { userId: true, date: true, ctl: true, atl: true }
    }),
    prisma.wellness.findMany({
      where: { ...where, ...ENTERED_LOAD_WHERE },
      select: { userId: true, ...ENTERED_LOAD_SELECT }
    })
  ])
  for (const { userId, ...workout } of workouts) rows.get(userId)?.workouts.push(workout)
  for (const { userId, ...entry } of wellness) rows.get(userId)?.wellness.push(entry)
  for (const { userId, ...edit } of edits) {
    for (const [day, loads] of toEnteredLoads([edit])) rows.get(userId)?.entered.set(day, loads)
  }

  // Without stored loads, each summary would look for an older baseline and read the
  // history again from day one. Check together which histories are already complete.
  const withoutLoads = userIds.filter((id) => {
    const history = rows.get(id)!
    return !history.workouts.some(hasRealLoads) && !history.wellness.some(hasRealLoads)
  })
  if (withoutLoads.length) {
    const earlier = { date: { lt: where.date.gte } }
    const complete = await prisma.user.findMany({
      where: {
        id: { in: withoutLoads },
        workouts: { none: { ...earlier, isDuplicate: false } },
        wellness: { none: earlier }
      },
      select: { id: true }
    })
    for (const { id } of complete) rows.get(id)!.entireHistory = true
  }
  return rows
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
    /**
     * Calculate this day from its completed workouts, even if a provider's loads are stored for it.
     * What the athlete entered stays.
     */
    recalculateDay?: Date
    /** Show the provider's loads as they are, even if it knows few of the workouts. */
    exactProviderLoads?: boolean
    /** The stored loads of the first day, where the caller has read them. */
    firstDayLoads?: Loads
    /** Rows read before, used where they reach back far enough. */
    rows?: LoadRows
  } = {}
): Promise<PMCMetrics[]> {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma, options.timezone)

  const firstDay = new Date(startDate)
  firstDay.setUTCHours(0, 0, 0, 0)
  const endDateTime = new Date(endDate)
  endDateTime.setUTCHours(23, 59, 59, 999)

  // Fetch workouts for TSS calculation, with the history that stored loads are checked against
  const historyStart = options.exactProviderLoads ? firstDay : addDays(firstDay, -LOAD_HISTORY_DAYS)
  const workoutDates = {
    gte: startOfLoadDay(historyStart, timezone),
    lt: startOfLoadDay(addDays(endDateTime, 1), timezone)
  }
  const rows =
    options.rows && (options.rows.entireHistory || historyStart >= options.rows.completeFrom)
      ? options.rows
      : undefined
  const [workouts, wellness]: [LoadWorkoutRow[], LoadRows['wellness']] = rows
    ? [
        rows.workouts.filter(({ date }) => date >= workoutDates.gte && date < workoutDates.lt),
        rows.wellness.filter(({ date }) => date >= firstDay && date <= endDateTime)
      ]
    : await Promise.all([
        prisma.workout.findMany({
          where: { userId, date: workoutDates, isDuplicate: false },
          orderBy: { date: 'asc' },
          select: LOAD_ROW_SELECT
        }),
        prisma.wellness.findMany({
          where: { userId, date: { gte: firstDay, lte: endDateTime } },
          select: { date: true, ctl: true, atl: true }
        })
      ])

  let ctl = initialCTL
  let atl = initialATL
  const results: PMCMetrics[] = []

  const exactLoads = options.exactProviderLoads && (await readIntervalsLoads(prisma, workouts))
  const dailyTSS = new Map<number, number>()
  const dailyWorkouts = new Map<number, number>()
  const dailyTrimp = new Map<number, { load: number; count: number }>()
  const dailyUnmeasured = new Map<number, number>()
  // Stored CTL/ATL: wellness is the source of truth, the day's last workout the fallback
  const storedLoads = new Map<number, Loads>()

  for (const workout of workouts) {
    const day = getUserLocalDate(timezone, workout.date).getTime()
    const load = getStressScore(workout)
    dailyTSS.set(day, (dailyTSS.get(day) || 0) + load)
    if (getEffectiveTss(workout) === null) {
      dailyUnmeasured.set(day, (dailyUnmeasured.get(day) || 0) + 1)
    }
    dailyWorkouts.set(day, (dailyWorkouts.get(day) || 0) + 1)
    if (getStressScoreUnit(workout) === 'TRIMP') {
      const trimp = dailyTrimp.get(day)
      dailyTrimp.set(day, { load: (trimp?.load || 0) + load, count: (trimp?.count || 0) + 1 })
    }
    const loads = exactLoads ? exactLoads.get(workout.id) : workout
    if (day >= firstDay.getTime() && loads && hasRealLoads(loads)) {
      storedLoads.set(day, { ctl: loads.ctl, atl: loads.atl })
    }
  }
  for (const w of wellness) {
    if (hasRealLoads(w)) {
      storedLoads.set(getUserLocalDate('UTC', w.date).getTime(), { ctl: w.ctl, atl: w.atl })
    }
  }
  if (options.firstDayLoads) storedLoads.set(firstDay.getTime(), options.firstDayLoads)
  if (options.recalculateDay) storedLoads.delete(options.recalculateDay.getTime())

  const [knownLoads, enteredLoads] = rows
    ? [
        options.exactProviderLoads
          ? storedLoads
          : await correctStoredLoads(userId, prisma, storedLoads, dailyTSS, rows.entered),
        rows.entered
      ]
    : await Promise.all([
        options.exactProviderLoads
          ? Promise.resolve(storedLoads)
          : correctStoredLoads(userId, prisma, storedLoads, dailyTSS),
        // Also the days with only one value entered, which have no stored loads
        readEnteredLoads(userId, prisma, firstDay, endDateTime)
      ])

  for (let day = firstDay; day <= endDateTime; day = addDays(day, 1)) {
    const dayKey = day.getTime()
    const tss = dailyTSS.get(dayKey) || 0

    const known = knownLoads.get(dayKey)

    if (known) {
      // Resync our running calculation to the stored truth
      ctl = known.ctl
      atl = known.atl
    } else {
      // Calculate based on previous day
      ctl = calculateCTL(ctl, tss)
      atl = calculateATL(atl, tss)
    }
    ;({ ctl, atl } = { ctl, atl, ...enteredLoads.get(dayKey) })

    const workoutCount = dailyWorkouts.get(dayKey) || 0
    const trimp = dailyTrimp.get(dayKey)
    results.push({
      date: day,
      ctl,
      atl,
      tsb: calculateTSB(ctl, atl)!,
      tss,
      workoutCount,
      ...(trimp && { trimpLoad: trimp.load, trimpWorkoutCount: trimp.count }),
      ...(dailyUnmeasured.has(dayKey) && { unmeasuredWorkoutCount: dailyUnmeasured.get(dayKey) })
    })
  }

  return results
}

/**
 * Replace the loads of wellness records by the values that the fitness chart shows for their days.
 */
export async function correctWellnessLoads<
  T extends { date: Date; ctl: number | null; atl: number | null }
>(
  userId: string,
  wellness: T[],
  options: { timezone?: string; rows?: LoadRows } = {}
): Promise<T[]> {
  const isStored = ({ ctl, atl }: T) => ctl != null && atl != null
  const stored = wellness.filter(isStored)
  if (stored.length === 0) return wellness
  // The calculation starts from a stored value, so it says nothing about the days before one.
  const start = Math.min(...stored.filter(hasRealLoads).map(({ date }) => date.getTime()))
  const times = stored.map(({ date }) => date.getTime()).filter((time) => time >= start)
  const withoutLoads = (entry: T) => (isStored(entry) ? { ...entry, ctl: null, atl: null } : entry)
  if (times.length === 0) return wellness.map(withoutLoads)

  const [first, last] = [new Date(Math.min(...times)), new Date(Math.max(...times))]
  const metrics = await calculatePMCForDateRange(first, last, userId, 0, 0, undefined, options)
  const byDay = new Map(metrics.map(({ date, ctl, atl }) => [date.getTime(), { ctl, atl }]))
  return wellness.map((entry) =>
    isStored(entry) && entry.date.getTime() >= start
      ? { ...entry, ...byDay.get(getUserLocalDate('UTC', entry.date).getTime()) }
      : withoutLoads(entry)
  )
}

/** The same for workouts, whose dates are instants of the athlete's local days. */
export async function correctWorkoutLoads<
  T extends { date: Date; ctl: number | null; atl: number | null }
>(userId: string, workouts: T[], prismaClient?: any): Promise<T[]> {
  if (!workouts.some(({ ctl, atl }) => ctl != null && atl != null)) return workouts

  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma)
  const corrected = await correctWellnessLoads(
    userId,
    workouts.map(({ date, ctl, atl }) => ({ date: getUserLocalDate(timezone, date), ctl, atl }))
  )
  return workouts.map((workout, index) => {
    const { ctl, atl } = corrected[index]!
    return { ...workout, ctl, atl }
  })
}

/** Show the summary's values on its day, also where it left out what is still planned for today. */
export function applySummaryDay<T extends { date: Date; ctl: number | null; atl: number | null }>(
  wellness: T[],
  { ctl, atl, day }: Loads & { day: Date | null }
): T[] {
  return wellness.map((entry) =>
    entry.ctl !== null &&
    entry.atl !== null &&
    getUserLocalDate('UTC', entry.date).getTime() === day?.getTime()
      ? { ...entry, ctl, atl }
      : entry
  )
}

interface LoadSource {
  loads: Loads
  day: Date
  recordedAt: Date | null
}

/** Where the calculation starts when nothing is stored: at zero, the day before the first workout. */
async function findTrainingStart(
  userId: string,
  prisma: any,
  timezone: string,
  beforeDay: Date,
  rows?: LoadRows
): Promise<LoadSource | null> {
  const before = startOfLoadDay(beforeDay, timezone)
  const [workout, entry] = rows?.entireHistory
    ? [
        rows.workouts.find(({ date }) => date < before),
        rows.wellness.find(({ date }) => date < beforeDay && rows.entered.has(date.getTime()))
      ]
    : await Promise.all([
        prisma.workout.findFirst({
          where: { userId, isDuplicate: false, date: { lt: before } },
          orderBy: { date: 'asc' },
          select: { date: true }
        }),
        // One value entered by hand also starts the calculation.
        prisma.wellness.findFirst({
          where: { userId, date: { lt: beforeDay }, ...ENTERED_LOAD_WHERE },
          orderBy: { date: 'asc' },
          select: { date: true }
        })
      ])
  const days = [
    workout && getUserLocalDate(timezone, workout.date),
    entry && getUserLocalDate('UTC', entry.date)
  ].filter(Boolean) as Date[]
  if (days.length === 0) return null

  const firstDay = new Date(Math.min(...days.map((day) => day.getTime())))
  return { loads: { ctl: 0, atl: 0 }, day: addDays(firstDay, -1), recordedAt: null }
}

/**
 * The most recent stored loads as they are, optionally only from the days before a calendar day.
 * `exact` prefers what the provider sent over the loads stored with the workouts.
 */
export async function findLatestLoads(
  userId: string,
  prisma: any,
  timezone: string,
  { beforeDay, exact, rows }: { beforeDay?: Date; exact?: boolean; rows?: LoadRows }
): Promise<LoadSource | null> {
  const sentByIntervals = {
    source: 'intervals',
    AND: ['icu_ctl', 'icu_atl'].map((key) => ({
      rawJson: { path: [key], gte: 0, lte: MAX_FITNESS }
    }))
  }
  const find = (model: 'workout' | 'wellness', before?: Date) =>
    prisma[model].findFirst({
      where: {
        userId,
        ...(model === 'workout' && { isDuplicate: false }),
        ...(before && { date: { lt: before } }),
        ...(exact && model === 'workout' ? sentByIntervals : REAL_LOADS_WHERE)
      },
      orderBy: { date: 'desc' },
      select: {
        date: true,
        ctl: true,
        atl: true,
        ...(model === 'workout' && { id: true, source: true })
      }
    })
  const beforeInstant = beforeDay && startOfLoadDay(beforeDay, timezone)
  const dayOfWorkout = (workout: any) => workout && getUserLocalDate(timezone, workout.date)
  const dayOfWellness = (wellness: any) => wellness && getUserLocalDate('UTC', wellness.date)

  let workout: any
  let wellness: any
  if (rows && !exact) {
    const isLatest =
      (before?: Date) => (row: { date: Date } & { [K in keyof Loads]: number | null }) =>
        hasRealLoads(row) && (!before || row.date < before)
    workout = rows.workouts.findLast(isLatest(beforeInstant))
    wellness = rows.wellness.findLast(isLatest(beforeDay))
  }
  // Whatever the rows don't contain is older than their first complete day.
  const isComplete = [dayOfWorkout(workout), dayOfWellness(wellness)].some(
    (day) => day && day >= rows!.completeFrom
  )
  if (!isComplete && (exact || !rows?.entireHistory)) {
    ;[workout, wellness] = await Promise.all([
      find('workout', beforeInstant),
      find('wellness', beforeDay)
    ])
  }

  const workoutDay = dayOfWorkout(workout)
  const wellnessDay = dayOfWellness(wellness)

  // Prefer wellness on the same day (it is usually the end-of-day summary)
  if (wellness && (!workout || wellnessDay >= workoutDay)) {
    const { ctl, atl, date } = wellness
    return { loads: { ctl, atl }, day: wellnessDay, recordedAt: date }
  }
  // Without anything from the provider, ours are all there is.
  if (!workout) return exact ? findLatestLoads(userId, prisma, timezone, { beforeDay }) : null
  const { ctl, atl } = exact
    ? (await readIntervalsLoads(prisma, [workout])).get(workout.id)!
    : workout
  return { loads: { ctl, atl }, day: workoutDay, recordedAt: workout.date }
}

/**
 * Get the CTL/ATL at the end of the day before a date range, from the last stored values
 */
export async function getInitialPMCValues(
  userId: string,
  beforeDate: Date,
  prismaClient?: any,
  options: { exactProviderLoads?: boolean; timezone?: string; rows?: LoadRows } = {}
): Promise<Loads> {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma, options.timezone)
  const firstDay = new Date(beforeDate)
  firstDay.setUTCHours(0, 0, 0, 0)

  const latest =
    (await findLatestLoads(userId, prisma, timezone, {
      beforeDay: firstDay,
      exact: options.exactProviderLoads,
      rows: options.rows
    })) ?? (await findTrainingStart(userId, prisma, timezone, firstDay))
  if (!latest) return { ctl: 0, atl: 0 }

  // That day, and the rest days between it and the first day of the range
  const lastDay = addDays(firstDay, -1)
  const days = await calculatePMCForDateRange(latest.day, lastDay, userId, 0, 0, prisma, {
    ...options,
    timezone,
    firstDayLoads: latest.loads
  })
  const { ctl, atl } = days.at(-1)!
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
 * ATL over CTL on the first day of training: 6 by our formula, 5.7 by the one of Intervals.icu. One
 * day later it is 5.3 at most, so this much means that there was no load before the day.
 */
export const FIRST_DAY_LOAD_RATIO = 5.5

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
    exactProviderLoads?: boolean
    /** Rows read before, used where they reach back far enough. */
    rows?: LoadRows
  } = {}
) {
  const prisma = prismaClient || (await import('./db')).prisma
  const timezone = await getLoadTimezone(userId, prisma, options.timezone)
  const today = getUserLocalDate(timezone)

  const { exactProviderLoads: exact, rows } = options
  // Entries of later days, such as wellness filled in ahead, say nothing about today.
  const beforeDay = addDays(today, 1)
  let source =
    (await findLatestLoads(userId, prisma, timezone, { beforeDay, exact, rows })) ??
    (await findTrainingStart(userId, prisma, timezone, beforeDay, rows))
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
    const previous = await findLatestLoads(userId, prisma, timezone, {
      beforeDay: today,
      exact,
      rows
    })
    if (previous) {
      source = previous
      recalculateDay = today
    } else if (source.loads.atl >= FIRST_DAY_LOAD_RATIO * source.loads.ctl) {
      // Everything in the stored loads comes from today, so the days before count as zero.
      const start = await findTrainingStart(userId, prisma, timezone, today)
      source = {
        loads: { ctl: 0, atl: 0 },
        day: start?.day ?? addDays(today, -1),
        recordedAt: source.recordedAt
      }
      recalculateDay = today
    }
  }

  // From the stored day itself, so that its loads are corrected as in the chart.
  const days = await calculatePMCForDateRange(source.day, today, userId, 0, 0, prisma, {
    timezone,
    recalculateDay,
    firstDayLoads: source.loads,
    exactProviderLoads: exact,
    rows
  })
  const { ctl, atl, date: day } = days.at(-1)!

  const tsb = calculateTSB(ctl, atl)!

  return {
    ctl,
    atl,
    tsb,
    formStatus: getFormStatus(tsb, { ctl, atl }),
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
