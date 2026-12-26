import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { metabolicService } from '../../utils/services/metabolicService'

/** Summed before elapsed windows are dropped, so that a day's figures stay the same all day. */
function summariseDays(windows: any[]) {
  const days = new Map<string, any>()
  const counted = new Set<string>()

  for (const window of windows) {
    // The day it is eaten on, as the feed lists it, which can be the evening before its workout.
    const dateKey = window.eatingDateKey || window.dateKey
    let day = days.get(dateKey)
    if (!day) {
      day = {
        dateKey,
        totalCarbs: 0,
        totalProtein: 0,
        plannedCarbs: 0,
        plannedProtein: 0
      }
      days.set(dateKey, day)
    }
    day.totalCarbs += Number(window.targetCarbs || 0)
    day.totalProtein += Number(window.targetProtein || 0)

    if (!window.isLocked || counted.has(window.planMealId)) continue
    counted.add(window.planMealId)
    day.plannedCarbs += Number(window.lockedMeal?.totals?.carbs || 0)
    day.plannedProtein += Number(window.lockedMeal?.totals?.protein || 0)
  }

  return Array.from(days.values())
}

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['nutrition:read'])
  const userId = await getEffectiveUserId(event)
  const now = new Date()

  try {
    const allWindows = await metabolicService.getUpcomingFuelingWindows(userId, 7)

    // Filter for future windows (ending after now)
    const futureWindows = allWindows.filter((w) => new Date(w.endTime) > now)

    return {
      success: true,
      windows: futureWindows,
      days: summariseDays(allWindows)
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Error fetching upcoming fueling plan:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch upcoming fueling plan'
    })
  }
})
