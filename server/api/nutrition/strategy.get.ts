import { requireAuth } from '../../utils/auth-guard'
import { metabolicService } from '../../utils/services/metabolicService'
import { getUserTimezone, getUserLocalDate, formatDateUTC } from '../../utils/date'
import { remediationService } from '../../utils/services/remediationService'
import {
  getHydrationAdviceSummary,
  getHydrationRingStatus,
  HYDRATION_DEBT_FLUSH_THRESHOLD_ML
} from '../../utils/nutrition/hydration'
import { strategyText } from '../../utils/nutrition/strategy-text'
import { prisma } from '../../utils/db'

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
    // 1. Run fueling matrix (7 days), hydration debt wave (last 72h + today), and active symptom
    // override in parallel rather than sequentially.
    const matrixEndDate = new Date(today)
    matrixEndDate.setUTCDate(today.getUTCDate() + 6)
    const startDate = new Date(today)
    startDate.setUTCDate(today.getUTCDate() - 3)

    const [dayPlans, { currentHydrationDebtMl: hydrationDebt }, override] = await Promise.all([
      metabolicService.calculateFuelingPlansForRange(userId, today, matrixEndDate, {
        persist: false
      }),
      metabolicService.getWaveRange(userId, startDate, today),
      remediationService.getActiveFuelingOverride(userId, new Date())
    ])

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

    const text = strategyText(
      await prisma.user.findUnique({
        where: { id: userId },
        select: { language: true, uiLanguage: true }
      })
    )

    // 3. Simple Strategic Summary (Static for now, could be AI later)
    const highIntensityDays = fuelingMatrix.filter((d) => d.state >= 2).length
    const performanceDays = fuelingMatrix.filter((d) => d.state === 3).length

    let summary = text.strategy_fueled_days.replace('{count}', String(highIntensityDays))
    if (performanceDays > 0) {
      summary += ` ${text.strategy_performance.replace('{count}', String(performanceDays))}`
    } else {
      summary += ` ${text.strategy_steady}`
    }

    let symptomAlert: 'gi_distress' | 'fatigue' | null = null
    if (override?.isRescueProtocol) {
      const isActivated = [...dayPlans.values()].some(
        (day) => day.plan?.dailyTotals?.isRescueProtocol
      )
      if (isActivated) {
        symptomAlert = 'gi_distress'
        summary += ` ${text.strategy_gi_distress}`
      }
    } else if (override) {
      symptomAlert = 'fatigue'
      summary += ` ${text.strategy_recovery}`
    }

    const hydrationAdvice = getHydrationAdviceSummary(hydrationDebt, text)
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
        hydrationDebt >= HYDRATION_DEBT_FLUSH_THRESHOLD_ML ? text.strategy_hydration_flush : null,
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
