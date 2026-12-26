import { requireAuth } from '../../utils/auth-guard'
import { loadMealMarker } from '../../utils/nutrition/excluded-meals'
import { parseCalendarDate } from '../../utils/date'
import { prisma } from '../../utils/db'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import {
  applyCanonicalNutritionTargets,
  withLockedTargets
} from '../../utils/nutrition/canonical-targets'
import { metabolicService } from '../../utils/services/metabolicService'
import { nutritionPlanService } from '../../utils/services/nutritionPlanService'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:read'])

  const userId = user.id
  const id = getRouterParam(event, 'id')
  const query = getQuery(event)
  const currentTime = query.currentTime ? new Date(query.currentTime as string) : new Date()

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Nutrition ID is required'
    })
  }

  let nutrition: any = null
  let dateObj: Date | null = null

  // Check if ID is a date string (YYYY-MM-DD)
  if (/^\d{4}-\d{2}-\d{2}$/.test(id)) {
    dateObj = parseCalendarDate(id)
    if (!dateObj) {
      throw createError({ statusCode: 400, message: `Invalid calendar date: ${id}` })
    }
    nutrition = await nutritionRepository.getByDate(userId, dateObj)
  }

  // Fallback to searching by UUID if not found by date or if not a date string
  if (!nutrition) {
    nutrition = await nutritionRepository.getById(id, userId)
    if (nutrition) dateObj = new Date(nutrition.date)
  }

  // CARRYOVER LOGIC: Get yesterday's ending state via metabolicService
  let startingGlycogen: number = 85
  let startingFluid: number = 0
  let energyPoints: any[] = []
  let journeyEvents: any[] = []
  let glycogenState: any = null
  let chainCalibration: any = null

  if (dateObj) {
    const preloadedWindow = await metabolicService.preloadMetabolicStateWindow(
      userId,
      dateObj,
      undefined,
      currentTime
    )

    const lookbackStart = new Date(dateObj)
    lookbackStart.setUTCDate(dateObj.getUTCDate() - 6)

    const [state, recentChain] = await Promise.all([
      metabolicService.getMetabolicStateForDate(userId, dateObj, 0, preloadedWindow),
      preloadedWindow
        ? Promise.resolve(
            Array.from(preloadedWindow.nutritionByDate.values()).filter((d: any) => {
              const dt = new Date(d.date)
              return dt >= lookbackStart && dt <= dateObj!
            })
          )
        : prisma.nutrition.findMany({
            where: {
              userId,
              date: {
                gte: lookbackStart,
                lte: dateObj
              }
            },
            select: {
              date: true,
              calories: true,
              carbs: true,
              breakfast: true,
              lunch: true,
              dinner: true,
              snacks: true,
              startingGlycogenPercentage: true,
              endingGlycogenPercentage: true
            }
          })
    ])
    startingGlycogen = state.startingGlycogen
    startingFluid = state.startingFluid

    // Unified Server-side calculation
    const timelineResult = await metabolicService.getDailyTimeline(
      userId,
      dateObj,
      startingGlycogen,
      startingFluid,
      currentTime,
      preloadedWindow
    )
    energyPoints = timelineResult.points
    glycogenState = timelineResult.liveStatus
    journeyEvents = timelineResult.journeyEvents

    const anchoredDays = recentChain.filter((d) => {
      const hasChainState =
        d.startingGlycogenPercentage != null || d.endingGlycogenPercentage != null
      const hasMealLogs =
        (Array.isArray(d.breakfast) && d.breakfast.length > 0) ||
        (Array.isArray(d.lunch) && d.lunch.length > 0) ||
        (Array.isArray(d.dinner) && d.dinner.length > 0) ||
        (Array.isArray(d.snacks) && d.snacks.length > 0)
      const hasMacroSignal = (d.carbs || 0) > 0 || (d.calories || 0) > 0
      return hasChainState || hasMealLogs || hasMacroSignal
    }).length

    chainCalibration = {
      anchoredDays,
      totalDays: 7,
      confidence: anchoredDays >= 5 ? 'HIGH' : anchoredDays >= 3 ? 'MEDIUM' : 'CALIBRATING',
      isCalibrating: anchoredDays < 7
    }

    // Use unified service for fueling plan if missing or needs refresh
    if (!nutrition || !(nutrition.fuelingPlan as any)?.windows?.length) {
      const shouldPersist = !nutrition
      const planResult = await metabolicService.calculateFuelingPlanForDate(userId, dateObj, {
        persist: shouldPersist
      })
      const estimate = planResult.plan as any
      if (!shouldPersist && estimate?.windows?.length) {
        const mealPlan = await nutritionPlanService.findPlanForDate(userId, dateObj)
        estimate.windows = nutritionPlanService.markSavedMeals(
          estimate.windows,
          mealPlan?.meals ?? []
        )
      }

      if (shouldPersist) {
        nutrition = await nutritionRepository.getByDate(userId, dateObj)
      }

      if (!nutrition) {
        nutrition = {
          date: dateObj,
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          caloriesGoal: estimate.dailyTotals.calories,
          proteinGoal: estimate.dailyTotals.protein,
          carbsGoal: estimate.dailyTotals.carbs,
          fatGoal: estimate.dailyTotals.fat,
          fuelingPlan: estimate,
          aiAnalysisStatus: 'NOT_STARTED',
          isEstimate: true
        }
      } else {
        // Targets set by hand stay, also next to estimated windows
        nutrition.fuelingPlan = withLockedTargets(estimate, nutrition)
        const { dailyTotals } = nutrition.fuelingPlan
        nutrition.caloriesGoal = dailyTotals.calories
        nutrition.proteinGoal = dailyTotals.protein
        nutrition.carbsGoal = dailyTotals.carbs
        nutrition.fatGoal = dailyTotals.fat
      }
    }

    if (nutrition) {
      nutrition = applyCanonicalNutritionTargets({
        ...nutrition,
        fuelingPlan: withLockedTargets(nutrition.fuelingPlan, nutrition)
      })
    }
  }

  if (!nutrition) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(id)) {
      return {
        date: id,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        aiAnalysisStatus: 'NOT_STARTED'
      }
    }

    throw createError({
      statusCode: 404,
      message: 'Nutrition entry not found'
    })
  }

  // Saved plan meals inside the stored windows are checked against today's constraints
  const storedPlan = nutrition.fuelingPlan as any
  if (storedPlan?.windows?.some((window: any) => window.lockedMeal)) {
    const markMeal = await loadMealMarker(userId)
    nutrition = {
      ...nutrition,
      fuelingPlan: {
        ...storedPlan,
        windows: storedPlan.windows.map((window: any) =>
          window.lockedMeal ? { ...window, lockedMeal: markMeal(window.lockedMeal) } : window
        )
      }
    }
  }

  const llmUsage = nutrition.id
    ? await prisma.llmUsage.findFirst({
        where: {
          entityId: nutrition.id,
          entityType: 'Nutrition',
          success: true
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          feedback: true,
          feedbackText: true
        }
      })
    : null

  return {
    ...applyCanonicalNutritionTargets(nutrition),
    startingGlycogen,
    startingFluid,
    energyPoints,
    journeyEvents,
    ...(glycogenState || {}),
    chainCalibration,
    date:
      nutrition.date instanceof Date
        ? nutrition.date.toISOString().split('T')[0]
        : (nutrition.date as string),
    llmUsageId: llmUsage?.id,
    feedback: llmUsage?.feedback,
    feedbackText: llmUsage?.feedbackText
  }
})
