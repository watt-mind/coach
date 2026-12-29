import type { WeeklyTrainingPlan } from '@prisma/client'
import { requireAuth } from '../../utils/auth-guard'
import { findWeeklyPlan } from '../../utils/plans/current-weekly-plan'
import { readCurrentPlan, readLiveWeek } from '../../utils/plans/live-week'
import { getUserLocalDate, getUserTimezone } from '../../utils/date'

defineRouteMeta({
  openAPI: {
    tags: ['Plans'],
    summary: 'Get current training plan',
    description:
      'Returns the active training plan for the current week, with the sessions and totals as the calendar has them now. That is the week generated for today, else the week of the active multi-week plan, else the last generated week that has ended.',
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
                    id: {
                      type: 'string',
                      description:
                        'Of the generated week, or of the training week of a multi-week plan'
                    },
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
                      description: 'The load that the week was generated or planned with'
                    },
                    targetDuration: {
                      type: 'integer',
                      nullable: true,
                      description: 'The seconds that the week was generated or planned with'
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
    // Intensity and location are only in the generated day, and fit while it is the same.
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
    totalDuration: live.totalSeconds,
    workoutCount: live.workoutCount,
    targetTSS: plan.totalTSS,
    targetDuration: plan.totalDuration
  }
}

/** The week of the multi-week plan that covers `today`, in the shape of a generated one. */
async function readTrainingWeek(userId: string, today: Date) {
  const { trainingWeek, week } = await readCurrentPlan(userId, today)
  if (!trainingWeek || !week) return null
  const { weekStartDate, weekEndDate, targetTss, targetMinutes } = week
  return {
    id: trainingWeek.id,
    userId,
    weekStartDate,
    weekEndDate,
    daysPlanned: 7,
    status: 'ACTIVE',
    generatedBy: 'PLAN',
    modelVersion: null,
    userAccepted: null,
    userModified: null,
    appliedToIntervals: false,
    notes: null,
    adjustmentReason: null,
    createdAt: trainingWeek.createdAt,
    updatedAt: trainingWeek.updatedAt,
    planJson: {
      ...(trainingWeek.explanation && { weekSummary: trainingWeek.explanation }),
      totalTSS: week.totalTss,
      days: week.days
    },
    totalTSS: week.totalTss,
    totalDuration: week.totalSeconds,
    workoutCount: week.workoutCount,
    targetTSS: targetTss,
    targetDuration: targetMinutes === null ? null : targetMinutes * 60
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

  // The week that covers today can start on any day.
  const { plan, isCurrent } = await findWeeklyPlan(userId, today)
  const trainingWeek = isCurrent ? null : await readTrainingWeek(userId, today)

  return {
    plan: trainingWeek ?? (plan && (await withLiveSessions(userId, plan))),
    weekStart: currentWeekStart.toISOString()
  }
})
