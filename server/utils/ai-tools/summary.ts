import { COMPLETION_FIELDS, isCompletedPlannedWorkout } from '../published-event-removal'
import { recordedSleepHours } from '../wellness-edits'
import { tool } from 'ai'
import { parseToolDateRange } from './date-range'
import { z } from 'zod/v3'
import { prisma } from '../db'
import { NOT_NOTE_WHERE, NOT_TEMPLATE_WHERE } from '../planned-sessions'
import { sortByStartTime } from '../planned-start-time'
import {
  formatUserDate,
  formatDateUTC,
  getUserLocalDate,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC
} from '../date'
import type { McpToolRuntimeContext } from '../mcp/types'
import { activityRecommendationRepository } from '../repositories/activityRecommendationRepository'
import { recommendationRepository } from '../repositories/recommendationRepository'
import { isOutdatedAdvice, OUTDATED_ADVICE_NOTE } from './outdated-advice'
import { workoutRepository } from '../repositories/workoutRepository'
import {
  addDays,
  calculatePMCForDateRange,
  getCurrentFitnessSummary,
  getInitialPMCValues,
  getLoadTimezone,
  startOfLoadDay
} from '../training-stress'
import { readExactProviderLoads } from '../period-loads'
import { formatReadiness } from '../../../shared/readiness'
import { getReadinessScale } from '../readiness-scale'

const round = (value: number) => Math.round(value * 10) / 10

/** The loads of a calendar day, as the dashboard and the chart show them. */
async function getDayLoads(userId: string, timezone: string, day: Date) {
  const today = getUserLocalDate(timezone)
  if (day > today) return null

  const exactProviderLoads = await readExactProviderLoads(userId)
  if (day.getTime() === today.getTime()) {
    const summary = await getCurrentFitnessSummary(userId, undefined, {
      adjustForTodayUncompletedPlannedTSS: !exactProviderLoads,
      timezone,
      exactProviderLoads
    })
    return summary.day ? summary : null
  }

  const initial = await getInitialPMCValues(userId, day, undefined, {
    timezone,
    exactProviderLoads
  })
  const [metrics] = await calculatePMCForDateRange(
    day,
    day,
    userId,
    initial.ctl,
    initial.atl,
    undefined,
    { timezone, exactProviderLoads }
  )
  // All zero: nothing is recorded up to that day.
  return metrics && (metrics.ctl || metrics.atl) ? metrics : null
}

export const summaryTools = (
  userId: string,
  timezone: string,
  mcpContext?: McpToolRuntimeContext
) => ({
  get_daily_summary: tool({
    description:
      'Get a single-day dashboard summary: local time context, planned workouts, today recommendation, wellness snapshot, training load, and recent activity.',
    inputSchema: z.object({
      date: z.string().optional().describe('Date in YYYY-MM-DD. Defaults to the user local today.')
    }),
    execute: async ({ date }) => {
      const dateStr = date || formatDateUTC(getUserLocalDate(timezone))
      const parsed = parseToolDateRange(dateStr)
      if ('error' in parsed) return parsed.error
      const queryDate = parsed.start!
      const start = getStartOfLocalDateUTC(timezone, dateStr)
      const end = getEndOfLocalDateUTC(timezone, dateStr)
      const loadDay = queryDate

      const canReadPlanned = !mcpContext || mcpContext.scopes.has('planning:read')
      const canReadWellness = !mcpContext || mcpContext.scopes.has('health:read')
      const canReadRecommendations = !mcpContext || mcpContext.scopes.has('recommendations:read')
      const canReadTrainingLoad = !mcpContext || mcpContext.scopes.has('analysis:read')
      const canReadWorkouts = !mcpContext || mcpContext.scopes.has('workout:read')

      const loadTimezone = canReadTrainingLoad
        ? await getLoadTimezone(userId, prisma, timezone)
        : timezone

      const now = new Date()
      const hourOfDay = parseInt(
        now.toLocaleString('en-US', { timeZone: timezone, hour: 'numeric', hour12: false })
      )
      let timeOfDay = 'morning'
      if (hourOfDay >= 12 && hourOfDay < 17) timeOfDay = 'afternoon'
      else if (hourOfDay >= 17 && hourOfDay < 21) timeOfDay = 'evening'
      else if (hourOfDay >= 21 || hourOfDay < 5) timeOfDay = 'late night'

      const [plannedWorkouts, wellness, activityRec, pendingRecs, latestWorkout, loads] =
        await Promise.all([
          canReadPlanned
            ? prisma.plannedWorkout.findMany({
                where: { userId, date: queryDate, ...NOT_TEMPLATE_WHERE, ...NOT_NOTE_WHERE },
                orderBy: { startTime: 'asc' },
                select: {
                  id: true,
                  title: true,
                  type: true,
                  startTime: true,
                  durationSec: true,
                  tss: true,
                  ...COMPLETION_FIELDS
                }
              })
            : Promise.resolve([]),
          canReadWellness
            ? prisma.wellness.findFirst({
                where: { userId, date: queryDate },
                select: {
                  recoveryScore: true,
                  hrv: true,
                  restingHr: true,
                  sleepHours: true,
                  sleepSecs: true,
                  sleepScore: true,
                  readiness: true,
                  lastSource: true,
                  history: true,
                  fatigue: true,
                  soreness: true,
                  stress: true,
                  mood: true
                }
              })
            : Promise.resolve(null),
          canReadRecommendations
            ? activityRecommendationRepository.findToday(userId, queryDate)
            : Promise.resolve(null),
          canReadRecommendations
            ? recommendationRepository.list(userId, { status: 'ACTIVE', limit: 5 })
            : Promise.resolve([]),
          canReadTrainingLoad && canReadWorkouts
            ? workoutRepository.getForUser(userId, {
                limit: 1,
                where: { date: { lt: startOfLoadDay(addDays(loadDay, 1), loadTimezone) } },
                orderBy: { date: 'desc' },
                select: { id: true, date: true, title: true }
              })
            : Promise.resolve([]),
          canReadTrainingLoad ? getDayLoads(userId, loadTimezone, loadDay) : Promise.resolve(null)
        ])

      const loadWorkout = latestWorkout[0]
      const isOutdated = await isOutdatedAdvice(userId, activityRec, timezone)
      const notPermitted: string[] = []
      if (!canReadPlanned) notPermitted.push('planned_workouts')
      if (!canReadRecommendations) {
        notPermitted.push('activity_recommendation', 'pending_profile_recommendations')
      }
      if (!canReadWellness) notPermitted.push('wellness')
      if (!canReadTrainingLoad) notPermitted.push('training_load')
      else if (!canReadWorkouts) notPermitted.push('training_load.as_of_workout')

      return {
        date: dateStr,
        local_time: {
          iso: now.toISOString(),
          formatted: formatUserDate(now, timezone, 'EEEE, MMMM d, yyyy h:mm a'),
          timezone,
          time_of_day: timeOfDay
        },
        ...(canReadPlanned
          ? {
              planned_workouts: sortByStartTime(plannedWorkouts).map((workout) => {
                const completed = isCompletedPlannedWorkout({
                  ...workout,
                  completedWorkouts: workout.completedWorkouts ?? []
                })
                return {
                  id: workout.id,
                  title: workout.title,
                  type: workout.type,
                  start_time: workout.startTime,
                  duration_minutes: workout.durationSec
                    ? Math.round(workout.durationSec / 60)
                    : null,
                  tss: workout.tss,
                  completed,
                  completion_status: completed ? 'COMPLETED' : workout.completionStatus
                }
              })
            }
          : {}),
        ...(canReadRecommendations
          ? {
              activity_recommendation: activityRec
                ? {
                    id: activityRec.id,
                    recommendation:
                      activityRec.status === 'COMPLETED' ? activityRec.recommendation : null,
                    confidence: activityRec.status === 'COMPLETED' ? activityRec.confidence : null,
                    status: activityRec.status,
                    ...(isOutdated && { note: OUTDATED_ADVICE_NOTE }),
                    user_accepted: activityRec.userAccepted,
                    planned_workout_id: activityRec.plannedWorkoutId
                  }
                : null,
              pending_profile_recommendations: pendingRecs.map((rec) => ({
                id: rec.id,
                title: rec.title,
                category: rec.category,
                priority: rec.priority
              }))
            }
          : {}),
        ...(canReadWellness
          ? {
              wellness: wellness
                ? {
                    ...wellness,
                    sleepHours: recordedSleepHours(wellness),
                    readiness:
                      wellness.readiness == null
                        ? null
                        : formatReadiness(wellness.readiness, {
                            ...wellness,
                            readinessScale: await getReadinessScale(userId)
                          }),
                    sleepSecs: undefined,
                    // Only needed for the scale above
                    history: undefined
                  }
                : null
            }
          : {}),
        ...(canReadTrainingLoad
          ? {
              training_load: {
                ctl: loads ? round(loads.ctl) : null,
                atl: loads ? round(loads.atl) : null,
                tsb: loads ? round(loads.tsb) : null,
                as_of_workout: loadWorkout
                  ? {
                      id: loadWorkout.id,
                      title: loadWorkout.title,
                      date: formatUserDate(loadWorkout.date, timezone, 'yyyy-MM-dd')
                    }
                  : null
              }
            }
          : {}),
        recent_activity_window: {
          start: start.toISOString(),
          end: end.toISOString()
        },
        ...(notPermitted.length > 0 ? { not_permitted: notPermitted } : {})
      }
    }
  })
})
