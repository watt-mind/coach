import {
  getWeeklyMetric,
  isActiveGoal,
  type GoalWeek,
  type WeeklyMetric
} from '../../shared/goal-current-value'
import { getStressScore, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import { bucketOf } from './analytics/chart-buckets'
import { getEndOfDayUTC, getStartOfLocalDateUTC, getUserLocalDate } from './date'
import { prisma } from './db'
import { workoutRepository } from './repositories/workoutRepository'
import { bodyMetricResolver } from './services/bodyMetricResolver'

type WeeklyGoal = { type?: string | null; metric?: string | null; status?: string | null }

/**
 * What the athlete has completed from Monday to the end of the day of `now`, in their timezone.
 * Undefined, without a query, when no active goal counts it.
 */
export async function loadGoalWeek(
  userId: string,
  goals: WeeklyGoal[],
  timezone: string,
  now: Date = new Date()
): Promise<GoalWeek | undefined> {
  if (!goals.some((goal) => isActiveGoal(goal) && getWeeklyMetric(goal))) return undefined

  const monday = bucketOf(getUserLocalDate(timezone, now), 'weekly')
  const workouts = await workoutRepository.getForUser(userId, {
    startDate: getStartOfLocalDateUTC(timezone, monday.toISOString().slice(0, 10)),
    endDate: getEndOfDayUTC(timezone, now),
    select: { durationSec: true, ...WORKOUT_LOAD_SELECT }
  })

  const sum = (valueOf: (workout: (typeof workouts)[number]) => number) =>
    Math.round(workouts.reduce((total, workout) => total + valueOf(workout), 0) * 100) / 100
  return {
    hours: sum((workout) => (workout.durationSec || 0) / 3600),
    workouts: workouts.length,
    tss: sum(getStressScore)
  } satisfies Record<WeeklyMetric, number>
}

/** The weight and FTP that goals follow. */
export async function loadGoalProfile(userId: string) {
  const [user, weight] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } }),
    bodyMetricResolver.resolveEffectiveWeight(userId)
  ])
  return { weight: weight.value, ftp: user?.ftp }
}
