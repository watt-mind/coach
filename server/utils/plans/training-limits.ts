import { sportFamily } from '../../../shared/sport-family'
import { getEffectiveTss, WORKOUT_LOAD_SELECT } from '../../../shared/training-load'
import { prisma } from '../db'
import type { WeekVolumeTarget } from './block-volume'
import { sessionLoad } from './session-load'
import { applyRampCap, computeRampBaseMinutes, TSS_PER_HOUR } from './week-targets'

/**
 * Fixed limits for generated training, from what the athlete has recorded lately. The AI proposes,
 * these decide. They don't touch sessions of the athlete. (CW-1534)
 */

const DAY_MS = 24 * 60 * 60 * 1000
const AVERAGE_DAYS = 28
const LONGEST_RUN_DAYS = 42
/** A run may get this much longer from week to week. */
export const LONG_RUN_STEP_MINUTES = 15
/** A run of this length is fine for everyone. */
export const LONG_RUN_FLOOR_MINUTES = 60
/** How much harder than the average week a week without a plan may be, and what is always fine. */
const MAX_LOAD_GROWTH = 1.2
const LOAD_FLOOR_TSS = 300

export interface RecentTraining {
  weeklyMinutes: number
  weeklyTss: number
  longestRunMinutes: number
}

const isRun = (type?: string | null) => sportFamily(type) === 'Run'

/** Null for athletes without a recent recording: nothing is known about their training then. */
export async function loadRecentTraining(
  userId: string,
  now = new Date()
): Promise<RecentTraining | null> {
  const [workouts, first] = await Promise.all([
    prisma.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        date: { gte: new Date(now.getTime() - LONGEST_RUN_DAYS * DAY_MS), lte: now }
      },
      select: { type: true, date: true, durationSec: true, ...WORKOUT_LOAD_SELECT }
    }),
    prisma.workout.findFirst({
      where: { userId, isDuplicate: false },
      orderBy: { date: 'asc' },
      select: { date: true }
    })
  ])
  if (workouts.length === 0) return null

  // Someone who has just connected their watch has fewer weeks to average over.
  const knownDays = first ? (now.getTime() - first.date.getTime()) / DAY_MS : AVERAGE_DAYS
  const weeks = Math.min(AVERAGE_DAYS, Math.max(7, knownDays)) / 7
  const averageFrom = now.getTime() - AVERAGE_DAYS * DAY_MS
  let minutes = 0
  let tss = 0
  let longestRunMinutes = 0
  for (const workout of workouts) {
    const duration = (workout.durationSec || 0) / 60
    if (isRun(workout.type)) longestRunMinutes = Math.max(longestRunMinutes, duration)
    if (workout.date.getTime() < averageFrom) continue
    // A walk to the shop says nothing about how much training is fine.
    if (sportFamily(workout.type) === 'Walk' && getEffectiveTss(workout) === null) continue
    minutes += duration
    tss += sessionLoad({ durationSec: null, tss: null, completedWorkouts: [workout] }).budgetTss
  }
  return {
    weeklyMinutes: minutes / weeks,
    weeklyTss: tss / weeks,
    longestRunMinutes: Math.round(longestRunMinutes)
  }
}

/** Which week from today a training week is: the running one and the next seven days are 1. */
export function weeksAhead(today: Date, weekEnd: Date): number {
  return Math.max(1, Math.ceil((weekEnd.getTime() - today.getTime()) / (7 * DAY_MS)))
}

type Limits = Pick<WeekVolumeTarget, 'maxMinutes' | 'maxTss' | 'maxRunMinutes'>

/**
 * The limits of a generated week. One of a training plan has targets that grow within limits of
 * their own, see `applyRampCap`, so only its longest run needs one.
 */
export function generatedWeekLimits(
  recent: RecentTraining | null,
  options: { weeksAhead: number; hasPlanTargets: boolean; days?: number }
): Limits {
  if (!recent) return {}
  const maxRunMinutes = Math.max(
    LONG_RUN_FLOOR_MINUTES,
    recent.longestRunMinutes + LONG_RUN_STEP_MINUTES * options.weeksAhead
  )
  if (options.hasPlanTargets) return { maxRunMinutes }

  const weeks = Math.max(1, (options.days ?? 7) / 7)
  const grown = (value: number) =>
    value ? applyRampCap(Infinity, options.weeksAhead, value * weeks) : 0
  const maxMinutes = grown(computeRampBaseMinutes(recent.weeklyMinutes))
  return {
    maxRunMinutes,
    maxMinutes,
    maxTss: Math.round(
      Math.max(
        LOAD_FLOOR_TSS * weeks,
        grown(recent.weeklyTss * MAX_LOAD_GROWTH),
        (maxMinutes / 60) * TSS_PER_HOUR
      )
    )
  }
}
