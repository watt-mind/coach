import { requireAuth } from '../../utils/auth-guard'
import { metabolicService } from '../../utils/services/metabolicService'
import { getUserTimezone, getUserLocalDate, formatDateUTC } from '../../utils/date'
import { prisma } from '../../utils/db'
import {
  getHydrationAdviceSummary,
  getHydrationRingStatus,
  HYDRATION_DEBT_FLUSH_THRESHOLD_ML
} from '../../utils/nutrition/hydration'

defineRouteMeta({
  openAPI: {
    tags: ['Nutrition'],
    summary: 'Get metabolic strategy summary',
    description: 'Returns weekly fueling states, hydration debt, and strategic fueling insights.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                hydrationDebt: { type: 'number' },
                fuelingMatrix: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      date: { type: 'string' },
                      state: { type: 'integer' },
                      label: { type: 'string' },
                      carbsTarget: { type: 'number' },
                      isRest: { type: 'boolean' }
                    }
                  }
                },
                symptomAlert: {
                  type: 'string',
                  nullable: true,
                  enum: ['gi_distress', 'fatigue']
                },
                summary: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['nutrition:read'])
  const userId = authUser.id
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)

  try {
    // 1. Calculate Fueling Matrix (7 days: Today + 6 ahead)
    // CW-83: a single batched call for the whole 7-day window instead of 7 sequential
    // calculateFuelingPlanForDate() calls, each of which independently re-fetched timezone,
    // nutrition settings, weight and that single day's workouts. (The per-day settings/user/weight
    // fetches this replaced were already unused by the rest of this handler - calculateFuelingPlansForRange
    // resolves them itself from the shared context it fetches once.)
    const matrixEndDate = new Date(today)
    matrixEndDate.setUTCDate(today.getUTCDate() + 6)
    const dayPlans = await metabolicService.calculateFuelingPlansForRange(
      userId,
      today,
      matrixEndDate,
      { persist: false }
    )

    const fuelingMatrix = []
    for (let i = 0; i < 7; i++) {
      const date = new Date(today)
      date.setUTCDate(today.getUTCDate() + i)
      const dateKey = formatDateUTC(date)

      const dayPlan = dayPlans.get(dateKey)
      const plan = dayPlan?.plan as any

      const totals = plan.dailyTotals
      const state = totals.fuelState || 1

      fuelingMatrix.push({
        date: dateKey,
        state,
        label: state === 3 ? 'Performance' : state === 2 ? 'Steady' : 'Eco',
        carbsTarget: Math.round(totals.carbs),
        isRest: !plan.windows.some((w: any) => w.type !== 'DAILY_BASE')
      })
    }

    // 2. Calculate Hydration Debt (Last 72h + Today)
    const startDate = new Date(today)
    startDate.setUTCDate(today.getUTCDate() - 3)
    const { points } = await metabolicService.getWaveRange(userId, startDate, today)
    const lastPoint = points[points.length - 1]

    const hydrationDebt = lastPoint ? Math.max(0, lastPoint.fluidDeficit) : 0

    // 2.5 Wellness Pattern Analysis (Recent symptoms)
    const recentSymptoms = await prisma.athleteJourneyEvent.findMany({
      where: {
        userId,
        timestamp: { gte: startDate },
        eventType: 'SYMPTOM'
      },
      orderBy: { timestamp: 'desc' },
      take: 3
    })

    // 3. Simple Strategic Summary (Static for now, could be AI later)
    const highIntensityDays = fuelingMatrix.filter((d) => d.state >= 2).length
    const performanceDays = fuelingMatrix.filter((d) => d.state === 3).length

    let summary = `Your upcoming week features ${highIntensityDays} fueled days.`
    if (performanceDays > 0) {
      summary += ` You have ${performanceDays} high-performance session(s) requiring aggressive carb loading.`
    } else {
      summary += ` Focus on metabolic efficiency and steady endurance.`
    }

    let symptomAlert: 'gi_distress' | 'fatigue' | null = null
    if (recentSymptoms.length > 0) {
      const mostRecent = recentSymptoms[0]!
      if (mostRecent.category === 'GI_DISTRESS' && mostRecent.severity >= 7) {
        symptomAlert = 'gi_distress'
        summary += ` HEADS UP: You recently logged severe GI distress. We've activated a rescue fueling protocol (low-fiber/liquid) for your next session.`
      } else if (
        (mostRecent.category === 'FATIGUE' || mostRecent.category === 'MUSCLE_PAIN') &&
        mostRecent.severity >= 7
      ) {
        symptomAlert = 'fatigue'
        summary += ` RECOVERY ALERT: High fatigue/muscle pain logged. We've increased your carbohydrate targets for the next 24 hours to support replenishment.`
      }
    }

    const hydrationAdvice = getHydrationAdviceSummary(hydrationDebt)
    if (hydrationAdvice) {
      summary += hydrationAdvice
    }

    return {
      success: true,
      hydrationDebt: Math.round(hydrationDebt),
      hydrationStatus: getHydrationRingStatus(Math.round(hydrationDebt)),
      hydrationAdvice,
      showHydrationFlushPrompt: hydrationDebt >= HYDRATION_DEBT_FLUSH_THRESHOLD_ML,
      hydrationFlushPrompt:
        hydrationDebt >= HYDRATION_DEBT_FLUSH_THRESHOLD_ML
          ? 'Your hydration debt is high. Have you been drinking water without logging? Tap to reset to zero.'
          : null,
      fuelingMatrix,
      symptomAlert,
      summary
    }
  } catch (error: any) {
    console.error('Error fetching strategy summary:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to fetch metabolic strategy'
    })
  }
})
