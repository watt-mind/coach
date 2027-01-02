import { prisma } from './db'
import {
  getEndOfDayUTC,
  getStartOfDaysAgoUTC,
  getStartOfDayUTC,
  getTimestampDateKey,
  getUserLocalDate,
  getUserTimezone
} from './date'
import {
  NOT_NOTE_WHERE,
  NOT_TEMPLATE_WHERE,
  PLANNED_SESSION_WHERE,
  RACE_CATEGORIES
} from './planned-sessions'
import { plannedWorkoutRepository } from './repositories/plannedWorkoutRepository'
import { activityRecommendationRepository } from './repositories/activityRecommendationRepository'
import { isTodaysAdviceObsolete } from './recommendation-inputs'
import { wellnessRepository } from './repositories/wellnessRepository'
import { workoutRepository } from './repositories/workoutRepository'
import {
  MIN_SESSION_SEC,
  pickIdeas,
  repeatableWorkouts,
  wasHardDay,
  type PastIdea,
  type PastSession
} from './today-idea-rules'
import {
  inBaselineWindow,
  minimumBaselineReadings,
  recoveryStatus,
  usualRange
} from '../../app/utils/recovery-baseline'
import { getTssLoad, withTssOrigin, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import { sportFamily } from '../../shared/sport-family'
import type { TodayIdeas, WorkoutIdea } from '../../shared/today-ideas'

const HISTORY_DAYS = 90
/** The next session of the plan is only offered when it is this close. */
const NEXT_SESSION_DAYS = 3
const LIBRARY_CANDIDATES = 30
const MAX_RECENT = 40
const NO_COMMUTE = { OR: [{ commute: null }, { commute: false }] }

const dayOf = (date: Date) => date.toISOString().slice(0, 10)
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000)

async function loadPastSessions(userId: string, timezone: string): Promise<PastSession[]> {
  const workouts = (await workoutRepository.getForUser(userId, {
    startDate: getStartOfDaysAgoUTC(timezone, HISTORY_DAYS),
    endDate: new Date(getStartOfDayUTC(timezone).getTime() - 1),
    limit: 300,
    where: NO_COMMUTE,
    select: {
      id: true,
      title: true,
      type: true,
      date: true,
      durationSec: true,
      intensity: true,
      ...WORKOUT_LOAD_SELECT,
      plannedWorkout: {
        select: {
          id: true,
          title: true,
          type: true,
          durationSec: true,
          tss: true,
          workIntensity: true
        }
      }
    }
  })) as any[]
  return workouts
    .filter(({ type }) => type && type !== 'Rest' && type !== 'Note')
    .map((workout) => ({
      id: workout.id,
      title: workout.title,
      type: workout.type,
      day: getTimestampDateKey(workout.date, timezone),
      durationSec: workout.durationSec,
      tss: Math.round(getTssLoad(workout)) || null,
      intensity: workout.intensity,
      plan: workout.plannedWorkout
    }))
}

/** Adds the steps, which are too large to read for every candidate. */
async function withSteps(userId: string, ideas: WorkoutIdea[]): Promise<WorkoutIdea[]> {
  const planIdOf = (idea: WorkoutIdea) =>
    idea.source === 'plan' ? idea.id : ((idea as PastIdea).planId ?? null)
  const planIds = ideas.map(planIdOf).filter((id): id is string => id !== null)
  const templateIds = ideas.filter(({ source }) => source === 'library').map(({ id }) => id)
  const select = { id: true, description: true, category: true, structuredWorkout: true } as const
  const [plans, templates] = await Promise.all([
    planIds.length
      ? plannedWorkoutRepository.list(userId, { where: { id: { in: planIds } }, select })
      : [],
    templateIds.length
      ? prisma.workoutTemplate.findMany({ where: { id: { in: templateIds }, userId }, select })
      : []
  ])
  const details = new Map<string, any>(
    [...plans, ...templates].map((row: any) => [
      row.id,
      // Doing a past race again is training
      { ...row, category: RACE_CATEGORIES.includes(row.category) ? null : row.category }
    ])
  )
  return ideas.map((idea) => {
    const { planId: _, ...rest } = idea as PastIdea
    return { ...rest, ...details.get(planIdOf(idea) ?? idea.id), id: idea.id }
  })
}

/** Whether today's HRV is below the usual range, judged as on the dashboard. */
async function isRecoveryLow(userId: string, today: Date): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { dashboardSettings: true }
  })
  const settings = (user?.dashboardSettings as any)?.fitnessCharts?.hrvRhrDual
  const days = Number(settings?.baselineDays) || 30
  const readings = (await wellnessRepository.getForUser(userId, {
    startDate: addDays(today, -days),
    endDate: today,
    select: { date: true, hrv: true }
  })) as Array<{ date: Date; hrv: number | null }>
  const current = readings.find(({ date }) => date.getTime() === today.getTime())?.hrv
  const usual = inBaselineWindow(readings, today, days)
    .map(({ hrv }) => hrv)
    .filter((hrv): hrv is number => Boolean(hrv))
  if (!current || usual.length < minimumBaselineReadings(days)) return false
  const range = usualRange(usual, Number(settings?.stdDevMultiplier) || 1)
  return recoveryStatus(current, range) === 'Strained'
}

/** Whether the coach's advice that stands on the card is to rest or to go easy. */
async function isEasyDayAdvised(userId: string, today: Date): Promise<boolean> {
  const advice = await activityRecommendationRepository.findToday(userId, today)
  return (
    advice?.status === 'COMPLETED' &&
    ['rest', 'reduce_intensity'].includes(advice.recommendation) &&
    !(await isTodaysAdviceObsolete(userId, today))
  )
}

/** The next session of the plan, when it comes within days. Races keep their date. */
async function loadNextSession(userId: string, today: Date): Promise<WorkoutIdea | null> {
  const [next] = (await plannedWorkoutRepository.list(userId, {
    where: {
      date: { gt: today, lte: addDays(today, NEXT_SESSION_DAYS) },
      completed: false,
      completionStatus: { not: 'SKIPPED' },
      AND: [PLANNED_SESSION_WHERE, NOT_TEMPLATE_WHERE]
    },
    orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    limit: 1,
    select: {
      id: true,
      title: true,
      type: true,
      date: true,
      durationSec: true,
      tss: true,
      workIntensity: true
    }
  })) as any[]
  if (!next) return null
  const { date, ...session } = next
  return {
    ...session,
    source: 'plan',
    type: session.type || 'Ride',
    durationSec: session.durationSec ?? 0,
    day: dayOf(date)
  }
}

async function loadLibrary(userId: string): Promise<WorkoutIdea[]> {
  const templates = await prisma.workoutTemplate.findMany({
    where: { userId },
    orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
    take: LIBRARY_CANDIDATES,
    select: {
      id: true,
      title: true,
      type: true,
      durationSec: true,
      tss: true,
      workIntensity: true,
      lastUsedAt: true
    }
  })
  return templates.map(({ lastUsedAt, ...template }) => ({
    ...template,
    source: 'library',
    day: lastUsedAt?.toISOString() ?? null
  }))
}

/** What was recorded today. A walk, a commute or a few minutes don't make it a day of training. */
async function loadRecordedToday(
  userId: string,
  timezone: string
): Promise<TodayIdeas['recorded']> {
  const workouts = (await workoutRepository.getForUser(userId, {
    startDate: getStartOfDayUTC(timezone),
    endDate: getEndOfDayUTC(timezone),
    where: { ...NO_COMMUTE, durationSec: { gte: MIN_SESSION_SEC } },
    select: {
      id: true,
      title: true,
      type: true,
      date: true,
      durationSec: true,
      ...WORKOUT_LOAD_SELECT
    }
  })) as any[]
  return workouts
    .filter(({ type }) => sportFamily(type) !== 'Walk')
    .map(({ date, ...workout }) => ({
      ...withTssOrigin(workout),
      endedAt: new Date(date.getTime() + workout.durationSec * 1000).toISOString()
    })) as TodayIdeas['recorded']
}

/** What the dashboard shows on a day without a planned workout. */
export async function getTodayIdeas(userId: string): Promise<TodayIdeas> {
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)
  const nothing: TodayIdeas = { recorded: [], ideas: [], easyBecause: null }

  const planned = (await plannedWorkoutRepository.list(userId, {
    where: { date: today, ...NOT_NOTE_WHERE },
    select: { type: true, completed: true, completionStatus: true }
  })) as Array<{ type: string | null; completed: boolean | null; completionStatus: string }>
  const isTrainingPlanned = planned.some(
    ({ type, completed, completionStatus }) =>
      type !== 'Rest' && (completed || completionStatus !== 'SKIPPED')
  )
  if (isTrainingPlanned) return nothing

  const recorded = await loadRecordedToday(userId, timezone)
  if (recorded.length > 0) return { ...nothing, recorded }

  const [sessions, next, library, easyAdvised, recoveryLow] = await Promise.all([
    loadPastSessions(userId, timezone),
    loadNextSession(userId, today),
    loadLibrary(userId),
    isEasyDayAdvised(userId, today),
    isRecoveryLow(userId, today)
  ])
  const easyBecause = easyAdvised
    ? 'advice'
    : recoveryLow
      ? 'recovery'
      : wasHardDay(sessions, dayOf(addDays(today, -1)))
        ? 'yesterday'
        : null
  const ideas = pickIdeas({
    today: dayOf(today),
    next,
    library,
    sessions,
    easyOnly: easyBecause !== null
  })
  return { recorded: [], ideas: await withSteps(userId, ideas), easyBecause }
}

/** The athlete's past workouts to choose one from, each once. */
export async function getRepeatableWorkouts(userId: string): Promise<WorkoutIdea[]> {
  const timezone = await getUserTimezone(userId)
  const sessions = await loadPastSessions(userId, timezone)
  const ideas = repeatableWorkouts(sessions, dayOf(getUserLocalDate(timezone)))
  return await withSteps(userId, ideas.slice(0, MAX_RECENT))
}
