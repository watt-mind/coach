/**
 * Helper to calculate and update CTL/ATL for new workouts
 * This ensures training stress metrics are always up-to-date
 */

import { getStressScore } from '../../shared/training-load'
import { prisma } from './db'
import {
  calculateCTL,
  calculateATL,
  correctLoads,
  correctStoredLoads,
  readEnteredLoads,
  findLatestLoads,
  getLoadTimezone,
  LOAD_HISTORY_DAYS,
  readIntervalsLoads,
  REAL_LOADS_WHERE,
  startOfLoadDay
} from './training-stress'
import { getUserLocalDate } from './date'
import { normalizeTSS } from './normalize-tss'
import { saveCalculatedLoad } from './calculated-load'
import { readIntervalsFitness } from './intervals-loads'
import { hasEditedTss, isEstimatedTSS } from './workout-edits'
import { calculatePowerLoad } from './power-load'
import { isImplausibleLoad, refusedEffortFields } from './power-metrics'
import { dispatchTask } from './task-dispatcher'
import {
  loadRecalculationRequest,
  readLoadChanges,
  recordLoadChange
} from './training-load-changes'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'

const verboseWorkoutStressLogs = process.env.CW_VERBOSE_WORKOUT_STRESS_LOGS === '1'

function getIntervalsSourceLoad(workout: {
  source?: string | null
  rawJson?: any
}): { ctl: number; atl: number } | null {
  if (workout.source !== 'intervals') return null

  const ctl = readIntervalsFitness(workout.rawJson?.icu_ctl)
  const atl = readIntervalsFitness(workout.rawJson?.icu_atl)

  if (ctl === null || atl === null) return null

  return { ctl, atl }
}

export type LoadChange = {
  id: string
  ctl: number
  atl: number
  old: { ctl: number | null; atl: number | null }
}
/** Sees the changes before they are written, in the same transaction. False leaves all as it is. */
type BeforeWrite = (changed: LoadChange[], unchanged: { ctl: number; atl: number }[]) => boolean

const DAY_MS = 24 * 60 * 60 * 1000

/** UTC midnight of the athlete's calendar day: the same day key as calculatePMCForDateRange. */
function loadDay(date: Date, timezone: string): number {
  return getUserLocalDate(timezone, date).getTime()
}

/**
 * Recompute the loads of every day from `from` on (or up to and including `through`)
 * and store each day's values on all of its non-duplicate workouts.
 *
 * Loads advance once per calendar day of the athlete from the summed TSS; days without workouts decay.
 * Stored wellness loads, or else raw Intervals loads, replace the calculated values of their day,
 * corrected as in the chart.
 */
async function updateDailyLoads(
  userId: string,
  from: Date,
  through?: Date,
  dryRun = false,
  beforeWrite?: BeforeWrite
): Promise<{ ctl: number; atl: number; workoutCount: number; changedCount: number }> {
  const timezone = await getLoadTimezone(userId, prisma)
  const startOf = (day: number) => startOfLoadDay(new Date(day), timezone)
  const firstDay = loadDay(from, timezone)
  const lastDay = through && loadDay(through, timezone)

  return prisma.$transaction(
    async (tx) => {
      // Serialize per athlete, so an older recalculation cannot overwrite a newer one.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`training-load:${userId}`}))`

      const baseline = await findLatestLoads(userId, tx, timezone, {
        beforeDay: new Date(firstDay)
      })
      const baselineDay = baseline && baseline.day.getTime()

      // Start at the baseline day: workouts after it that have no loads yet still count.
      // The days before it are the history that stored loads are checked against.
      const workouts = await tx.workout.findMany({
        where: {
          userId,
          isDuplicate: false,
          date: {
            ...(baselineDay !== null && { gte: startOf(baselineDay - LOAD_HISTORY_DAYS * DAY_MS) }),
            ...(lastDay !== undefined && { lt: startOf(lastDay + DAY_MS) })
          }
        },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          date: true,
          tss: true,
          trainingLoad: true,
          hrLoad: true,
          trimp: true,
          ctl: true,
          atl: true,
          source: true
        }
      })

      const intervalsLoads = await readIntervalsLoads(
        tx,
        workouts.filter((w) => baselineDay === null || loadDay(w.date, timezone) >= baselineDay)
      )

      const wellness = await tx.wellness.findMany({
        where: {
          userId,
          date: {
            ...(baselineDay !== null && { gte: new Date(baselineDay) }),
            ...(lastDay !== undefined && { lte: new Date(lastDay) })
          },
          ...REAL_LOADS_WHERE
        },
        orderBy: { date: 'asc' },
        select: { date: true, ctl: true, atl: true }
      })

      const workoutsByDay = new Map<number, typeof workouts>()
      for (const workout of workouts) {
        const day = loadDay(workout.date, timezone)
        const sameDay = workoutsByDay.get(day)
        if (sameDay) sameDay.push(workout)
        else workoutsByDay.set(day, [workout])
      }

      const dailyTSS = new Map<number, number>()
      const storedLoads = new Map<number, { ctl: number; atl: number }>()
      if (baseline) storedLoads.set(baseline.day.getTime(), baseline.loads)
      for (const [day, dayWorkouts] of workoutsByDay) {
        dailyTSS.set(
          day,
          dayWorkouts.reduce((sum, workout) => sum + getStressScore(workout), 0)
        )
        const intervalsLoad = dayWorkouts
          .map((workout) => intervalsLoads.get(workout.id))
          .findLast((load) => load)
        if (intervalsLoad) storedLoads.set(day, intervalsLoad)
      }
      for (const { date, ctl, atl } of wellness) {
        storedLoads.set(loadDay(date, 'UTC'), { ctl: ctl!, atl: atl! })
      }
      const knownLoads = await correctStoredLoads(userId, tx, storedLoads, dailyTSS)
      const enteredLoads = await readEnteredLoads(
        userId,
        tx,
        baselineDay === null ? undefined : new Date(baselineDay),
        lastDay === undefined ? undefined : new Date(lastDay)
      )

      let ctl = 0
      let atl = 0
      let previousDay: number | null = null
      const advanceTo = (day: number, tss: number) => {
        if (previousDay !== null) {
          for (let rest = previousDay + DAY_MS; rest < day; rest += DAY_MS) {
            ctl = calculateCTL(ctl, 0)
            atl = calculateATL(atl, 0)
          }
        }
        ctl = calculateCTL(ctl, tss)
        atl = calculateATL(atl, tss)
        previousDay = day
      }

      const changed: LoadChange[] = []
      const unchanged: { ctl: number; atl: number }[] = []
      let workoutCount = 0

      const days = [
        ...new Set([...workoutsByDay.keys(), ...storedLoads.keys(), ...enteredLoads.keys()])
      ]
      for (const day of days.sort((a, b) => a - b)) {
        if (baselineDay !== null && day < baselineDay) continue

        advanceTo(day, dailyTSS.get(day) ?? 0)
        const known = knownLoads.get(day)
        if (known) ({ ctl, atl } = known)
        ;({ ctl, atl } = { ctl, atl, ...enteredLoads.get(day) })

        if (day < firstDay) continue

        const dayWorkouts = workoutsByDay.get(day) ?? []
        workoutCount += dayWorkouts.length
        for (const workout of dayWorkouts) {
          if (workout.ctl === ctl && workout.atl === atl) unchanged.push({ ctl, atl })
          else
            changed.push({ id: workout.id, ctl, atl, old: { ctl: workout.ctl, atl: workout.atl } })
        }
      }

      if (lastDay !== undefined && previousDay !== lastDay) advanceTo(lastDay, 0)

      const isAccepted = beforeWrite?.(changed, unchanged) ?? true
      if (changed.length > 0 && !dryRun && isAccepted) {
        // One statement, because a recalculation can cover thousands of workouts.
        await tx.$executeRaw`
          UPDATE "Workout" AS w
          SET "ctl" = v."ctl", "atl" = v."atl", "updatedAt" = NOW()
          FROM jsonb_to_recordset(${JSON.stringify(changed.map(({ id, ctl, atl }) => ({ id, ctl, atl })))}::jsonb)
            AS v("id" text, "ctl" float8, "atl" float8)
          WHERE w."id" = v."id"
        `
      }

      return { ctl, atl, workoutCount, changedCount: changed.length }
    },
    { maxWait: 10_000, timeout: 60_000 }
  )
}

/**
 * Calculate and update CTL/ATL for a new or updated workout
 * Should be called after a workout is created/updated
 *
 * Only the workout's own day is updated here. The days after it follow in one
 * recalculation per athlete, once no further workout has arrived for a while.
 */
export async function calculateWorkoutStress(
  workoutId: string,
  userId: string,
  /** Throws when the load could not be worked out, instead of leaving the workout without one. */
  options: { requireLoad?: boolean } = {}
): Promise<{ ctl: number; atl: number }> {
  // Get the workout
  const workout = await prisma.workout.findUnique({
    where: { id: workoutId },
    select: {
      id: true,
      date: true,
      tss: true,
      trainingLoad: true,
      trimp: true,
      ctl: true,
      atl: true,
      type: true,
      ftp: true,
      source: true,
      rawJson: true,
      isDuplicate: true,
      durationSec: true,
      tssEstimate: true,
      intensity: true,
      normalizedPower: true,
      manuallyEditedFields: true
    }
  })

  if (!workout) {
    throw new Error(`Workout ${workoutId} not found`)
  }

  const intervalsLoad = getIntervalsSourceLoad(workout)

  // Intervals raw loads do not depend on the workout's TSS.
  if (!intervalsLoad) await ensureStressScore(workout, userId, options.requireLoad)

  const { ctl, atl } = await updateOrRetryLoads(userId, workout.date, workout.date)
  if (!workout.isDuplicate) {
    await scheduleLaterLoads(userId, workout.date)
    return { ctl, atl }
  }

  // Duplicates do not count towards the day, but still show its loads.
  const loads = intervalsLoad ? correctLoads(intervalsLoad, { ctl, atl }) : { ctl, atl }
  await prisma.workout.update({ where: { id: workoutId }, data: loads })
  return loads
}

/**
 * Derive and store a TSS for a workout that has no stress score yet
 */
async function ensureStressScore(
  workout: {
    id: string
    date: Date
    tss: number | null
    trainingLoad: number | null
    trimp: number | null
    type: string | null
    ftp: number | null
    source: string
    durationSec: number
    normalizedPower: number | null
    tssEstimate: number | null
    intensity: number | null
    manuallyEditedFields: string[]
  },
  userId: string,
  requireLoad = false
): Promise<void> {
  const workoutId = workout.id

  // A 0 the athlete entered stays; elsewhere it means that the source had no data.
  if (hasEditedTss(workout)) return

  // Calculate stress score
  // Not getStressScore: a training or heart rate load must not stop normalizeTSS from storing a TSS.
  const trimp =
    workout.trimp &&
    !isImplausibleLoad(workout.trimp, workout.durationSec) &&
    refusedEffortFields(workout).length === 0
      ? workout.trimp
      : 0
  // An estimate from before the streams arrived gives way to a better source
  let tss = isEstimatedTSS(workout) ? 0 : (workout.tss ?? trimp)
  if (verboseWorkoutStressLogs) {
    console.log(
      `[calculateWorkoutStress] Workout ${workout.id}: Initial TSS=${tss} (from DB=${workout.tss}, TRIMP=${workout.trimp})`
    )
  }

  if (tss === 0) {
    // This handles cases where TSS wasn't in the FIT file header but can be derived.
    // A training load of the provider comes first, as in normalizeTSS.
    const power = workout.trainingLoad
      ? null
      : await calculatePowerLoad(
          userId,
          workout,
          await workoutStreamRepository.findByWorkoutId(workoutId)
        )
    // Otherwise the workout was changed meanwhile, and normalizeTSS reads it again.
    if (power && (await saveCalculatedLoad(workout, { tss: power.tss, ...power.values }))) {
      tss = power.tss
    }

    // If still zero, try full normalization pipeline (HR stream, TRIMP, duration estimate).
    if (tss === 0) {
      try {
        const normalized = await normalizeTSS(workoutId, userId, false)
        if (normalized.tss !== null && normalized.tss > 0) {
          tss = normalized.tss
          if (verboseWorkoutStressLogs) {
            console.log(
              `[calculateWorkoutStress] Applied normalizeTSS fallback: ${tss} (source=${normalized.source}, method=${normalized.method})`
            )
          }
        }
      } catch (error) {
        if (requireLoad) throw error
        console.error(
          `[calculateWorkoutStress] normalizeTSS fallback failed for workout ${workoutId}:`,
          error
        )
      }
    }
  }
}

/**
 * Recalculate CTL/ATL for all workouts from the day of a specific date onwards
 * Useful when a workout is deleted or modified. When it fails, it is requested again before this
 * throws: the change is saved by then, and saving it once more would change nothing.
 */
export async function recalculateStressAfterDate(userId: string, afterDate: Date): Promise<number> {
  const { workoutCount } = await updateOrRetryLoads(userId, afterDate)
  return workoutCount
}

/** Recalculate CTL/ATL of all workouts, unless `beforeWrite` refuses the result. */
export async function recalculateAllStress(
  userId: string,
  { dryRun, beforeWrite }: { dryRun: boolean; beforeWrite: BeforeWrite }
): Promise<{ workoutCount: number; changedCount: number }> {
  return updateDailyLoads(userId, new Date(0), undefined, dryRun, beforeWrite)
}

/** What recalculateStressAfterDate would do, without writing anything. */
export async function previewStressRecalculation(
  userId: string,
  afterDate: Date
): Promise<{ ctl: number; atl: number; workoutCount: number; changedCount: number }> {
  return updateDailyLoads(userId, afterDate, undefined, true)
}

/**
 * A provider can move a workout to a later day, which leaves the loads from its old day on
 * out of date. An earlier day is covered by the recalculation of the workout's new day.
 */
export async function recalculateStressAfterMove(
  userId: string,
  previousDate: Date,
  date: Date
): Promise<void> {
  const timezone = await getLoadTimezone(userId, prisma)
  if (loadDay(date, timezone) > loadDay(previousDate, timezone)) {
    await recalculateStressAfterDate(userId, previousDate)
  }
}

/**
 * For an import that moved a workout and calculates no load itself: the days from the earlier of the
 * two on are out of date.
 */
export async function scheduleLoadsAfterDateChange(
  userId: string,
  previousDate: Date | null | undefined,
  date: Date
): Promise<void> {
  if (!previousDate || previousDate.getTime() === date.getTime()) return
  try {
    const timezone = await getLoadTimezone(userId, prisma)
    if (loadDay(previousDate, timezone) === loadDay(date, timezone)) return
  } catch (error) {
    // Better one recalculation too many
    console.error('Failed to compare the training load days:', error)
  }
  await scheduleStressRecalculation(userId, previousDate < date ? previousDate : date)
}

/** Longer than the usual gap between two workouts of one import. */
const LATER_LOADS_DELAY_SEC = 120

/** How far back a delayed recalculation looks for changes that no recorded day tells about. */
const RECENT_CHANGE_MS = 24 * 60 * 60 * 1000

/** A recorded day starts no job by itself, so a failed request is worth repeating. */
const SCHEDULE_RETRY_DELAYS_MS = [250, 1000]

/** Request a recalculation from a day on. Several requests become one, from the earliest day. */
export async function scheduleStressRecalculation(userId: string, from: Date): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await recordLoadChange(userId, from)
      const { payload, key } = loadRecalculationRequest(userId, from)
      await dispatchTask('recalculate-training-load', payload, {
        debounce: { key, delaySec: LATER_LOADS_DELAY_SEC }
      })
      return
    } catch (error) {
      const delayMs = SCHEDULE_RETRY_DELAYS_MS[attempt]
      if (delayMs === undefined) {
        console.error('Failed to schedule the training load recalculation:', error)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

async function updateOrRetryLoads(userId: string, from: Date, through?: Date) {
  try {
    return await updateDailyLoads(userId, from, through)
  } catch (error) {
    await scheduleStressRecalculation(userId, from)
    throw error
  }
}

/** Request a recalculation of the days after a workout, if there are any with workouts. */
async function scheduleLaterLoads(userId: string, date: Date): Promise<void> {
  try {
    const timezone = await getLoadTimezone(userId, prisma)
    const nextDay = startOfLoadDay(new Date(loadDay(date, timezone) + DAY_MS), timezone)
    const laterWorkout = await prisma.workout.findFirst({
      where: { userId, isDuplicate: false, date: { gte: nextDay } },
      select: { id: true }
    })
    if (laterWorkout) await scheduleStressRecalculation(userId, date)
  } catch (error) {
    console.error('Failed to schedule the training load recalculation:', error)
  }
}

/**
 * Recalculate CTL/ATL from the earliest day that the job names, that a request recorded or that has a
 * recently changed workout. The recorded days stay until it worked.
 */
export async function recalculateStressAfterRecentChanges(
  userId: string,
  requested?: Date
): Promise<number> {
  const { earliest: recorded, settle } = await readLoadChanges(userId)
  const changed = await prisma.workout.findFirst({
    where: {
      userId,
      isDuplicate: false,
      updatedAt: { gte: new Date(Date.now() - RECENT_CHANGE_MS) }
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: { date: true }
  })
  const days = [requested, recorded, changed?.date].filter((day) => day != null)
  if (days.length === 0) return 0

  const from = new Date(Math.min(...days.map((day) => day.getTime())))
  const { workoutCount } = await updateDailyLoads(userId, from)
  await settle()
  return workoutCount
}
