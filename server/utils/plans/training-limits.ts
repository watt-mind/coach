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
/** Two weeks that together have less than half of the usual training are a break. */
const BREAK_WEEKS = 2
const BREAK_SHARE = 0.5
/** What counts as usual: the best four weeks before the break, within this time. */
const USUAL_WEEKS = 4
const HISTORY_WEEKS = 26
/** Without a recording for longer than this, nothing is known: the watch may just not be connected. */
const KNOWN_WEEKS = 12
/** With less than this, there was no regular training that a break could interrupt. */
const MIN_USUAL_MINUTES = 120
/** For so many weeks after a break, the training is built up again from what was done last. */
const COMEBACK_WEEKS = 5
/** Lost fitness returns quicker than new fitness grows, so these steps are larger than in a plan. */
const COMEBACK_GROWTH = 1.3
/** Smaller differences to the plan are not worth a change. */
const MIN_EASING = 0.1

export interface RecentTraining {
  weeklyMinutes: number
  weeklyTss: number
  longestRunMinutes: number
  /** The best four weeks in a row of the last twelve, when those had more. */
  usualWeeklyMinutes?: number
  /** Only after a break: what the next week of a plan may hold, and what a week had before it. */
  comeback?: { minutes: number; usualMinutes: number }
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
        date: { gt: new Date(now.getTime() - HISTORY_WEEKS * 7 * DAY_MS), lte: now }
      },
      select: { type: true, date: true, durationSec: true, ...WORKOUT_LOAD_SELECT }
    }),
    prisma.workout.findFirst({
      where: { userId, isDuplicate: false },
      orderBy: { date: 'asc' },
      select: { date: true }
    })
  ])
  const knownFrom = now.getTime() - KNOWN_WEEKS * 7 * DAY_MS
  if (!workouts.some(({ date }) => date.getTime() > knownFrom)) return null

  // Someone who has just connected their watch has fewer weeks to average over.
  const knownDays = first ? (now.getTime() - first.date.getTime()) / DAY_MS : AVERAGE_DAYS
  const weeks = Math.min(AVERAGE_DAYS, Math.max(7, knownDays)) / 7
  const averageFrom = now.getTime() - AVERAGE_DAYS * DAY_MS
  const longestRunFrom = now.getTime() - LONGEST_RUN_DAYS * DAY_MS
  let minutes = 0
  let tss = 0
  let longestRunMinutes = 0
  let allMinutes = 0
  const weeklyTraining: WeeklyMinutes = Array(HISTORY_WEEKS).fill(0)
  for (const workout of workouts) {
    const duration = (workout.durationSec || 0) / 60
    if (isRun(workout.type) && workout.date.getTime() >= longestRunFrom)
      longestRunMinutes = Math.max(longestRunMinutes, duration)
    // A walk to the shop says nothing about how much training is fine.
    const isTraining = sportFamily(workout.type) !== 'Walk' || getEffectiveTss(workout) !== null
    if (isTraining) weeklyTraining[weeksAgo(workout.date, now)]! += duration
    if (workout.date.getTime() < averageFrom) continue
    allMinutes += duration
    if (!isTraining) continue
    minutes += duration
    tss += sessionLoad({ durationSec: null, tss: null, completedWorkouts: [workout] }).budgetTss
  }
  // Like the start of a new plan, which counts every walk, so that a new plan is never eased.
  const comeback = await findComeback(userId, now, weeklyTraining, allMinutes / 4)
  const usualWeeklyMinutes = Math.max(
    ...Array.from(
      { length: KNOWN_WEEKS - USUAL_WEEKS + 1 },
      (_, from) =>
        weeklyTraining.slice(from, from + USUAL_WEEKS).reduce((sum, week) => sum + week, 0) /
        USUAL_WEEKS
    )
  )
  return {
    weeklyMinutes: minutes / weeks,
    weeklyTss: tss / weeks,
    longestRunMinutes: Math.round(longestRunMinutes),
    ...(comeback && { comeback }),
    ...(usualWeeklyMinutes > minutes / weeks && { usualWeeklyMinutes })
  }
}

/** The training of the last weeks in minutes, the latest first: week 0 are the last seven days. */
type WeeklyMinutes = number[]

/** What a week had before the last break. Null without a break. */
function usualBeforeBreak(weeks: WeeklyMinutes): number | null {
  const average = (from: number, count: number) =>
    weeks.slice(from, from + count).reduce((sum, minutes) => sum + minutes, 0) / count
  for (let end = 0; end <= COMEBACK_WEEKS; end++) {
    let usual = 0
    for (let from = end + BREAK_WEEKS; from + USUAL_WEEKS <= HISTORY_WEEKS; from++) {
      usual = Math.max(usual, average(from, USUAL_WEEKS))
    }
    const isBreak = average(end, BREAK_WEEKS) < usual * BREAK_SHARE
    if (isBreak && usual >= MIN_USUAL_MINUTES) return usual
  }
  return null
}

async function findComeback(
  userId: string,
  now: Date,
  weeks: WeeklyMinutes,
  averageMinutes: number
): Promise<RecentTraining['comeback'] | null> {
  if (!usualBeforeBreak(weeks)) return null
  // Sessions that the athlete ticked off without a recording were no break.
  const doneByHand = await prisma.plannedWorkout.findMany({
    where: {
      userId,
      completed: true,
      type: { not: 'Rest' },
      completedWorkouts: { none: {} },
      date: { gt: new Date(now.getTime() - HISTORY_WEEKS * 7 * DAY_MS), lte: now }
    },
    select: { date: true, durationSec: true }
  })
  const all = [...weeks]
  for (const { date, durationSec } of doneByHand) {
    all[weeksAgo(date, now)]! += (durationSec || 0) / 60
  }
  const usualMinutes = usualBeforeBreak(all)
  if (!usualMinutes) return null
  const minutes = Math.max(
    computeRampBaseMinutes(averageMinutes),
    Math.round(Math.max(all[0]!, all[1]!) * COMEBACK_GROWTH)
  )
  return { minutes, usualMinutes }
}

const weeksAgo = (date: Date, now: Date) =>
  Math.max(
    0,
    Math.min(HISTORY_WEEKS - 1, Math.floor((now.getTime() - date.getTime()) / (7 * DAY_MS)))
  )

/**
 * The targets of a plan week, lowered after a break: the plan knows nothing of it, and going on where
 * it stopped is how athletes get hurt. Null when they stay as they are. (CW-1534)
 */
export function easeAfterBreak(
  target: { volumeTargetMinutes?: number | null; tssTarget?: number | null },
  recent: RecentTraining | null,
  options: { weeksAhead: number; days?: number }
): { volumeTargetMinutes: number | null; tssTarget: number | null } | null {
  const planned = target.volumeTargetMinutes || ((target.tssTarget || 0) / TSS_PER_HOUR) * 60
  if (!recent?.comeback || !planned) return null
  const { minutes, usualMinutes } = recent.comeback
  const weeks = (options.days ?? 7) / 7
  // Someone who always does less than planned is back when they do as much as before the break.
  const start = Math.max(minutes * weeks, (planned * minutes) / usualMinutes)
  const eased = Math.round(start * COMEBACK_GROWTH ** (options.weeksAhead - 1))
  if (eased > planned * (1 - MIN_EASING)) return null
  return {
    volumeTargetMinutes: target.volumeTargetMinutes ? eased : null,
    tssTarget: target.tssTarget ? Math.round((target.tssTarget * eased) / planned) : null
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
