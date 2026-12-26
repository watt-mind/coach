import { prisma } from '../db'
import { metabolicService } from '../services/metabolicService'
import { withLockedTargets } from './canonical-targets'

/** One request estimates at most this span, counted back from its newest day without targets. */
const MAX_ESTIMATE_DAYS = 31

type DayRecord = {
  date: Date
  fuelingPlan?: unknown
  caloriesGoal?: number | null
  proteinGoal?: number | null
  carbsGoal?: number | null
  fatGoal?: number | null
  isManualLock?: boolean | null
}

const hasNoTargets = (day: DayRecord) =>
  !day.fuelingPlan &&
  [day.caloriesGoal, day.proteinGoal, day.carbsGoal, day.fatGoal].every((goal) => goal == null)

/**
 * A day can exist without targets, for example when water was its first entry. Such days are
 * answered with estimated ones, which are not stored.
 */
export async function withEstimatedTargets<T extends DayRecord>(
  userId: string,
  days: T[]
): Promise<T[]> {
  const missing = days.filter(hasNoTargets).map((day) => day.date.getTime())
  if (!missing.length) return days

  const newest = Math.max(...missing)
  const oldest = Math.min(
    ...missing.filter((time) => newest - time < MAX_ESTIMATE_DAYS * 24 * 60 * 60 * 1000)
  )

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { nutritionTrackingEnabled: true }
    })
    if (user?.nutritionTrackingEnabled === false) return days

    const plans = await metabolicService.calculateFuelingPlansForRange(
      userId,
      new Date(oldest),
      new Date(newest),
      { persist: false }
    )

    return days.map((day) => {
      const estimate = plans.get(day.date.toISOString().slice(0, 10))?.plan as any
      if (!hasNoTargets(day) || !estimate) return day

      const fuelingPlan = withLockedTargets(estimate, day)
      const { calories, protein, carbs, fat } = fuelingPlan.dailyTotals
      return {
        ...day,
        fuelingPlan,
        caloriesGoal: calories,
        proteinGoal: protein,
        carbsGoal: carbs,
        fatGoal: fat
      }
    })
  } catch (error) {
    console.error('Failed to estimate nutrition targets:', error)
    return days
  }
}
