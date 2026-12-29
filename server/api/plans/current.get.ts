import type { WeeklyTrainingPlan } from '@prisma/client'
import { requireAuth } from '../../utils/auth-guard'
import { findWeeklyPlan } from '../../utils/plans/current-weekly-plan'
import { readLiveWeek } from '../../utils/plans/live-week'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'

defineRouteMeta({
  openAPI: {
    tags: ['Plans'],
    summary: 'Get current training plan',
    description:
      'Returns the active training plan for the current week, with the sessions and totals as the calendar has them now.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                plan: {
                  type: 'object',
                  nullable: true,
                  properties: {
                    id: { type: 'string' },
                    status: { type: 'string' },
                    weekStartDate: { type: 'string', format: 'date-time' },
                    weekEndDate: { type: 'string', format: 'date-time' },
                    planJson: { type: 'object' },
                    totalTSS: { type: 'number' },
                    totalDuration: { type: 'integer', description: 'In seconds' },
                    workoutCount: { type: 'integer' },
                    targetTSS: {
                      type: 'number',
                      nullable: true,
                      description: 'The load that the week was generated with'
                    },
                    targetDuration: {
                      type: 'integer',
                      nullable: true,
                      description: 'The seconds that the week was generated with'
                    }
                  }
                },
                weekStart: { type: 'string', format: 'date-time' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

/** The stored week with the sessions of the calendar in place of the generated ones. */
async function withLiveSessions(userId: string, plan: WeeklyTrainingPlan) {
  const live = await readLiveWeek(userId, plan)
  const planJson = plan.planJson as { days?: any[] } | null
  const days = live.days.map((day) => {
    // Intensity, location and distance are only in the generated day, and fit while it is the same.
    const generated = planJson?.days?.find(
      (candidate) =>
        String(candidate.date).startsWith(day.date) &&
        candidate.title === day.title &&
        candidate.workoutType === day.workoutType &&
        candidate.durationMinutes === day.durationMinutes
    )
    return { ...generated, ...day }
  })
  return {
    ...plan,
    planJson: { ...planJson, totalTSS: live.totalTss, days },
    totalTSS: live.totalTss,
    totalDuration: live.totalMinutes * 60,
    workoutCount: live.workoutCount,
    targetTSS: plan.totalTSS,
    targetDuration: plan.totalDuration
  }
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['plan:read'])
  const userId = user.id
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  // Get the start of the current week (Monday) based on user's local date
  // Since 'today' is already UTC midnight representation of user's local date,
  // we can use standard Date methods to shift it.
  const currentWeekStart = new Date(today)
  const day = currentWeekStart.getUTCDay()
  const diff = currentWeekStart.getUTCDate() - day + (day === 0 ? -6 : 1) // Adjust for Sunday (0) -> prev Monday (-6)
  currentWeekStart.setUTCDate(diff)
  // No need to setHours, already UTC midnight from getUserLocalDate logic

  // The week that covers today can start on any day; without one, the last that has ended.
  const { plan } = await findWeeklyPlan(userId, today)

  return {
    plan: plan && (await withLiveSessions(userId, plan)),
    weekStart: currentWeekStart.toISOString()
  }
})
