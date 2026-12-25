import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { getStressScore, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import { prisma } from './db'
import { OPEN_PLANNED_WORKOUT_WHERE } from './recommendation-guardrails'
import { auditLogRepository } from './repositories/auditLogRepository'
import { getCanonicalWellnessStress } from './wellness'
import { athleteEditedFields } from './wellness-edits'

const DAY_MS = 24 * 60 * 60 * 1000

/** Logged for each recommendation that is started today, whoever starts it. */
export const AUTO_RUN_ACTION = 'AUTO_ANALYZE_READINESS'
/** Marks the runs of the daily email job. */
export const AUDIT_SOURCE = 'daily-recommendation-email'
/** Marks the runs that a sync started. */
export const SYNC_SOURCE = 'ingest-all'

/** Rounds to whole steps, so that a small change of a value is not new data. */
const inSteps = (value: number | null, step: number) =>
  value === null ? null : Math.round(value / step)

const WELLNESS_SELECT = {
  date: true,
  hrv: true,
  hrvSdnn: true,
  restingHr: true,
  sleepSecs: true,
  sleepHours: true,
  sleepScore: true,
  recoveryScore: true,
  readiness: true,
  stress: true,
  fatigue: true,
  soreness: true,
  mood: true,
  motivation: true,
  hydration: true,
  injury: true,
  lastSource: true,
  rawJson: true,
  history: true
} as const

/** What the advice reads of a day, without what a device keeps counting until the evening. */
function wellnessInputs({
  rawJson,
  history,
  lastSource,
  sleepSecs,
  sleepHours,
  ...day
}: Prisma.WellnessGetPayload<{ select: typeof WELLNESS_SELECT }>) {
  // Garmin's scores follow what the day used up so far. The raw data can be that of another source.
  const isWrittenBy = (source: string) =>
    ((history ?? []) as any[]).some((entry) => entry?.source === source)
  const runsDown = isWrittenBy('garmin')
  // Not simply the last source: a scale that adds a weight would hide what Intervals.icu reported.
  const stressSource = athleteEditedFields(history).has('stress')
    ? 'manual'
    : isWrittenBy('intervals')
      ? 'intervals'
      : lastSource
  return {
    ...day,
    hrv: inSteps(day.hrv, 1),
    hrvSdnn: inSteps(day.hrvSdnn, 1),
    restingHr: inSteps(day.restingHr, 2),
    sleepHours: inSteps(sleepHours ?? (sleepSecs === null ? null : sleepSecs / 3600), 0.25),
    recoveryScore: runsDown ? null : inSteps(day.recoveryScore, 5),
    readiness: runsDown ? null : inSteps(day.readiness, 5),
    stress: getCanonicalWellnessStress({ stress: day.stress, lastSource: stressSource, rawJson })
  }
}

/** About one meal before a workout: a snack alone rarely reaches the next step. */
const CARBS_STEP = 60

/**
 * Tells whether new data arrived since a recommendation was started. A sync writes the same rows
 * again, so neither its counts nor `updatedAt` tell that. Every difference can cost an AI call, so
 * only what changes the advice belongs here. `today` is a stored day. The part after the colon is
 * about the plan, which the athlete changes by accepting the advice.
 */
export async function recommendationInputs(userId: string, today: Date): Promise<string> {
  const date = { gte: new Date(today.getTime() - 7 * DAY_MS) }
  const [wellness, workouts, planned, notes, checkins, user, nutrition] = await Promise.all([
    prisma.wellness.findMany({
      where: { userId, date },
      orderBy: { date: 'asc' },
      select: WELLNESS_SELECT
    }),
    prisma.workout.findMany({
      where: { userId, date, isDuplicate: false },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      select: {
        date: true,
        type: true,
        durationSec: true,
        rpe: true,
        sessionRpe: true,
        feel: true,
        ...WORKOUT_LOAD_SELECT
      }
    }),
    // One that is done or skipped is no longer advised on
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        date: { gte: today, lte: new Date(today.getTime() + 14 * DAY_MS) },
        ...OPEN_PLANNED_WORKOUT_WHERE
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        date: true,
        startTime: true,
        title: true,
        description: true,
        type: true,
        durationSec: true,
        tss: true,
        workIntensity: true
      }
    }),
    // Illness, injury and holidays
    prisma.calendarNote.findMany({
      where: {
        userId,
        startDate: { lte: today },
        OR: [{ endDate: null }, { endDate: date }]
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        title: true,
        description: true,
        category: true,
        startDate: true,
        endDate: true
      }
    }),
    // Questions are generated; only what the athlete answered is new
    prisma.dailyCheckin
      .findMany({
        where: { userId, date },
        orderBy: { date: 'asc' },
        select: { date: true, questions: true, userNotes: true }
      })
      .then((checkins) =>
        checkins
          .map(({ questions, ...checkin }) => ({
            ...checkin,
            answers: ((questions ?? []) as any[]).filter((question) => question?.answer)
          }))
          .filter(({ answers, userNotes }) => answers.length > 0 || userNotes)
      ),
    prisma.user.findUnique({ where: { id: userId }, select: { nutritionTrackingEnabled: true } }),
    prisma.nutrition.findUnique({
      where: { userId_date: { userId, date: today } },
      select: { carbs: true }
    })
  ])

  // Meals are only advised for a workout that is still to come.
  const isFueling =
    user?.nutritionTrackingEnabled !== false &&
    planned.some((workout) => workout.date.getTime() === today.getTime())
  const athlete = [
    wellness.map(wellnessInputs),
    workouts.map(({ date, type, durationSec, rpe, sessionRpe, feel, ...load }) => ({
      day: date.toISOString().slice(0, 10),
      type,
      minutes: inSteps(durationSec, 60),
      rpe,
      sessionRpe,
      feel,
      load: inSteps(getStressScore(load), 5)
    })),
    notes,
    checkins
  ]
  const plan = [planned, isFueling ? Math.floor((nutrition?.carbs ?? 0) / CARBS_STEP) : null]
  return [athlete, plan]
    .map((part) => createHash('sha256').update(JSON.stringify(part)).digest('hex'))
    .join(':')
}

/**
 * Notes what a recommendation that the athlete asks for is made from, so that a sync does not replace
 * it without new data. Call it before the recommendation is stored.
 */
export async function logManualRecommendation(userId: string, today: Date) {
  try {
    await auditLogRepository.log({
      userId,
      action: AUTO_RUN_ACTION,
      resourceType: 'ActivityRecommendation',
      metadata: {
        day: today.toISOString().slice(0, 10),
        source: 'manual',
        inputs: await recommendationInputs(userId, today)
      }
    })
  } catch (error) {
    console.error('Failed to log the inputs of a recommendation:', error)
  }
}

/**
 * The last recommendation that was started today, whether it was made from the data that is still the
 * latest, and how often a sync renewed the first one.
 */
export async function findTodaysRecommendationRun(userId: string, today: Date) {
  const inputs = await recommendationInputs(userId, today)
  const runs = await prisma.auditLog.findMany({
    where: {
      userId,
      action: AUTO_RUN_ACTION,
      metadata: { path: ['day'], equals: today.toISOString().slice(0, 10) }
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, createdAt: true, metadata: true }
  })
  const run = runs.at(-1)
  if (!run) return { inputs, lastRunId: null, isCurrent: false, syncRenewals: 0 }

  const syncRenewals = runs
    .slice(1)
    .filter(({ metadata }) => (metadata as { source?: string }).source === SYNC_SOURCE).length
  const ofToday = { userId, date: today, status: 'COMPLETED' }
  const lastInputs = (run.metadata as { inputs?: string }).inputs
  const hasSameData =
    lastInputs === inputs ||
    // Accepting the advice changes the plan, which is no reason for other advice.
    (lastInputs?.split(':')[0] === inputs.split(':')[0] &&
      !!(await prisma.activityRecommendation.findFirst({
        where: { ...ofToday, userAccepted: true },
        select: { id: true }
      })))
  // Without a result the run failed or was lost, so a sync makes up for it.
  const isCurrent =
    hasSameData &&
    !!(await prisma.activityRecommendation.findFirst({
      where: { ...ofToday, createdAt: { gte: run.createdAt } },
      select: { id: true }
    }))
  return { inputs, lastRunId: run.id, isCurrent, syncRenewals }
}
