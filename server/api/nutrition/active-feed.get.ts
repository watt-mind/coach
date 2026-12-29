import { requireAuth } from '../../utils/auth-guard'
import { metabolicService } from '../../utils/services/metabolicService'
import { getUserTimezone, getUserLocalDate, parseDateTimeInTimezone } from '../../utils/date'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import {
  dietaryConstraintValues,
  namesExcludedFood
} from '../../utils/nutrition/dietary-constraints'
import { getProfileForItem, getAbsorbedFraction } from '../../utils/nutrition-domain/absorption'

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

    // Run target context, latest activity recommendation, and recent logged items in parallel.
    const startDate = new Date(today)
    startDate.setUTCDate(today.getUTCDate() - 1)

    const [context, latestRec, recentRecords] = await Promise.all([
      metabolicService.getMealTargetContext(userId, today, now),
      prisma.activityRecommendation.findFirst({
        // Dismissed advice takes its meal along, and does not bring back that of an older one.
        where: { userId, date: today, status: { in: ['COMPLETED', 'DISMISSED'] } },
        orderBy: { createdAt: 'desc' },
        select: { status: true, analysisJson: true }
      }),
      nutritionRepository.getForUser(userId, {
        startDate,
        endDate: today,
        orderBy: { date: 'desc' },
        limit: 2,
        select: {
          id: true,
          date: true,
          breakfast: true,
          lunch: true,
          dinner: true,
          snacks: true
        }
      })
    ])
    const mealRecCandidate =
      latestRec?.status === 'DISMISSED'
        ? undefined
        : (latestRec?.analysisJson as any)?.meal_recommendation
    const nextWindowType = context.nextFuelingWindow?.type as string | undefined
    const recWindowType = mealRecCandidate?.windowType as string | undefined
    const recommendationText = `${mealRecCandidate?.timing || ''} ${mealRecCandidate?.reasoning || ''}`
    const looksLikePreWorkout = /before\s+your\s+(ride|workout)|pre-?workout|head out/i.test(
      recommendationText
    )
    const nextWindowKey = (context.nextFuelingWindow as any)?.windowKey
    const recWindowKey = mealRecCandidate?.windowKey
    const windowMismatch =
      !!(recWindowType && nextWindowType && recWindowType !== nextWindowType) ||
      !!(recWindowKey && nextWindowKey && recWindowKey !== nextWindowKey)
    // Advice stored without session ids has only the window to go by.
    const nextWorkoutIds: string[] = context.nextFuelingWindow?.plannedWorkoutIds ?? []
    const sessionGone = ((mealRecCandidate?.plannedWorkoutIds ?? []) as string[]).some(
      (id) => !nextWorkoutIds.includes(id)
    )
    const staleMealRec =
      // No remaining workout-linked window to fuel, but recommendation is still pre-workout.
      (!nextWindowType && looksLikePreWorkout) ||
      // Next actionable target is recovery/base, not a pre-ride window.
      ((nextWindowType === 'POST_WORKOUT' || nextWindowType === 'DAILY_BASE') &&
        looksLikePreWorkout) ||
      // If model provided explicit window binding, enforce it.
      windowMismatch ||
      sessionGone ||
      // It was made for the windows of today, whose keys the day before and after use as well.
      Boolean(context.nextFuelingWindow?.planDate) ||
      context.dailyCarbStatus?.reached === true
    // The athlete may have excluded the food after it was recommended
    const isExcluded = async () =>
      namesExcludedFood(
        [mealRecCandidate.item, mealRecCandidate.reasoning],
        dietaryConstraintValues(
          await prisma.userNutritionSettings.findUnique({
            where: { userId },
            select: {
              dietaryProfile: true,
              foodAllergies: true,
              foodIntolerances: true,
              lifestyleExclusions: true
            }
          })
        )
      )
    const mealRec =
      staleMealRec || !mealRecCandidate || (await isExcluded()) ? null : mealRecCandidate

    const allLoggedItems: any[] = []
    const meals = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

    for (const record of recentRecords) {
      for (const meal of meals) {
        const items = Array.isArray(record[meal]) ? (record[meal] as any[]) : []
        items.forEach((item) => {
          // Attempt to parse logged_at or date
          const timeVal = item.logged_at || item.date
          // Times without an offset (HH:mm, Yazio) are the athlete's local time
          const loggedAt = parseDateTimeInTimezone(timeVal, timezone, record.date)

          if (loggedAt) {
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

        const absorptionProgress =
          item.carbs > 0 ? Math.round(getAbsorbedFraction(minsSince, profile) * 100) : 0

        return {
          ...item,
          absorptionProgress,
          profileLabel: profile.label
        }
      })

    return {
      success: true,
      // The athlete's day that the feed is for
      dateKey: context.dateKey,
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
