import { requireAuth } from '../../utils/auth-guard'
import { metabolicService } from '../../utils/services/metabolicService'
import { getUserTimezone, getUserLocalDate, buildZonedDateTimeFromUtcDate } from '../../utils/date'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { getProfileForItem, getAbsorbedInInterval } from '../../utils/nutrition-domain/absorption'

export default defineEventHandler(async (event) => {
  const authUser = await requireAuth(event, ['nutrition:read'])
  const userId = authUser.id
  const timezone = await getUserTimezone(userId)
  const today = getUserLocalDate(timezone)
  const now = new Date()

  try {
    const resolveItemName = (item: any) => {
      const candidate = item?.name || item?.product_name || item?.title || item?.itemName || 'Food'
      return String(candidate).trim() || 'Food'
    }
    const toNumber = (value: unknown) => {
      const numeric = Number(value)
      return Number.isFinite(numeric) ? numeric : 0
    }

    // 1. Get Next Fueling Window and Suggested Intake
    const context = await metabolicService.getMealTargetContext(userId, today, now)

    // 2. Get Latest Activity Recommendation (for specific meal advice consistency)
    const latestRec = await prisma.activityRecommendation.findFirst({
      where: { userId, date: today, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' }
    })
    const mealRecCandidate = (latestRec?.analysisJson as any)?.meal_recommendation
    const nextWindowType = context.nextFuelingWindow?.type as string | undefined
    const recWindowType = mealRecCandidate?.windowType as string | undefined
    const recommendationText = `${mealRecCandidate?.timing || ''} ${mealRecCandidate?.reasoningText || ''}`
    const looksLikePreWorkout = /before\s+your\s+(ride|workout)|pre-?workout|head out/i.test(
      recommendationText
    )
    const windowMismatch = !!(recWindowType && nextWindowType && recWindowType !== nextWindowType)
    const staleMealRec =
      // No remaining workout-linked window to fuel, but recommendation is still pre-workout.
      (!nextWindowType && looksLikePreWorkout) ||
      // Next actionable target is recovery/base, not a pre-ride window.
      ((nextWindowType === 'POST_WORKOUT' || nextWindowType === 'DAILY_BASE') &&
        looksLikePreWorkout) ||
      // If model provided explicit window binding, enforce it.
      windowMismatch ||
      context.dailyCarbStatus?.reached === true
    const mealRec = staleMealRec ? null : mealRecCandidate

    // 3. Get Recent Activity (History) - last 3 items
    // We look back at the last 2 days to find the 3 most recent logged items
    const startDate = new Date(today)
    startDate.setUTCDate(today.getUTCDate() - 1)

    const recentRecords = await nutritionRepository.getForUser(userId, {
      startDate,
      endDate: today,
      orderBy: { date: 'desc' },
      limit: 2
    })

    const allLoggedItems: any[] = []
    const meals = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

    for (const record of recentRecords) {
      for (const meal of meals) {
        const items = Array.isArray(record[meal]) ? (record[meal] as any[]) : []
        items.forEach((item) => {
          // Attempt to parse logged_at or date
          const timeVal = item.logged_at || item.date
          let loggedAt: Date | null = null
          if (typeof timeVal === 'string' && /^\d{1,2}:\d{2}$/.test(timeVal)) {
            // It's a HH:mm string, anchor it to the record's date
            const recordDate = new Date(record.date)
            loggedAt = buildZonedDateTimeFromUtcDate(recordDate, timeVal, timezone)
          } else if (timeVal) {
            loggedAt = new Date(timeVal)
          }

          if (loggedAt && !isNaN(loggedAt.getTime())) {
            const itemName = resolveItemName(item)
            allLoggedItems.push({
              id: item.id || `${record.id}-${meal}-${itemName}`,
              name: itemName,
              carbs: toNumber(item.carbs),
              calories: toNumber(item.calories),
              loggedAt,
              mealType: meal,
              absorptionType: item.absorptionType
            })
          }
        })
      }
    }

    // Sort by loggedAt desc and take top 3
    const recentItems = allLoggedItems
      .sort((a, b) => b.loggedAt.getTime() - a.loggedAt.getTime())
      .slice(0, 3)
      .map((item) => {
        const profile = getProfileForItem(item.name, item.absorptionType)
        const minsSince = Math.max(0, (now.getTime() - item.loggedAt.getTime()) / 60000)

        // Calculate absorption percentage
        // We approximate by summing intervals of 5 mins
        let absorbed = 0
        for (let t = 0; t < minsSince; t += 5) {
          absorbed += getAbsorbedInInterval(t, t + 5, item.carbs, profile)
        }

        const absorptionProgress =
          item.carbs > 0 ? Math.min(100, Math.round((absorbed / item.carbs) * 100)) : 0

        return {
          ...item,
          absorptionProgress,
          profileLabel: profile.label
        }
      })

    return {
      success: true,
      nextWindow: context.nextFuelingWindow,
      suggestedIntake: context.suggestedIntakeNow,
      dailyCarbStatus: context.dailyCarbStatus,
      mealRecommendation: mealRec || null,
      recentItems,
      currentTank: context.currentTank
    }
  } catch (error: any) {
    console.error('Error fetching active fueling feed:', error)
    throw createError({
      statusCode: 500,
      message: error.message || 'Failed to fetch active fueling feed'
    })
  }
})
