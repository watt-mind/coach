import type { Prisma } from '@prisma/client'
import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { assertQuotaAllowed } from '../../../utils/quotas/http'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../utils/repositories/nutritionRepository'
import { generateStructuredAnalysis } from '../../../utils/gemini'
import { z } from 'zod/v3'
import {
  getEntryTimeOnDay,
  getUserTimezone,
  buildZonedDateTimeFromUtcDate,
  parseCalendarDate
} from '../../../utils/date'
import { metabolicService } from '../../../utils/services/metabolicService'
import { nutritionPlanService } from '../../../utils/services/nutritionPlanService'
import { getUserNutritionSettings } from '../../../utils/nutrition/settings'
import { estimateDrinkMl, extractFluidIntakeMl } from '../../../utils/nutrition/hydration'
import { getIntraWorkoutFluidStatus } from '../../../utils/nutrition/intra-fluid'
import {
  normalizeFluidFields,
  recalculateNutritionTotals,
  recalculateTotalsAfterItemChange,
  holdsNutrients,
  isPlainWater
} from '../../../utils/nutrition/totals'
import { pickUnstatedMealTime } from '../../../utils/nutrition/meal-pattern'
import { assertPlausibleFood } from '../../../utils/nutrition/limits'
import { deletedEntries } from '../../../utils/nutrition/synced-day'

/** How far apart a drink and a meal of one entry can be, when both times are stated. */
const DRUNK_WITH_MEAL_MS = 60 * 60 * 1000

/**
 * Marks the drinks of an entry with the meal of that entry they were drunk with. They take the
 * place of the water assumed with that meal, while a drink logged on its own is added to it.
 */
function markDrinksWithMeals(items: any[], untimedDrinks: Set<any>, defaultMeal = 'snacks') {
  const food = items.filter((item) => item.entryType !== 'HYDRATION')
  const at = (item: any) => new Date(item.logged_at).getTime()

  for (const drink of items) {
    if (drink.entryType !== 'HYDRATION') continue
    const distance = (item: any) => Math.abs(at(item) - at(drink)) || 0
    const [closest] = [...food].sort((a, b) => distance(a) - distance(b))
    if (!closest) continue
    if (untimedDrinks.has(drink) || distance(closest) <= DRUNK_WITH_MEAL_MS) {
      drink.withMeal = closest.mealType || defaultMeal
    }
  }
}

/** Enough for a whole day of meals in one entry. */
const MAX_QUERY_LENGTH = 2000

const LogSchema = z.object({
  query: z.string(),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snacks']).optional(),
  /** The athlete picked `mealType`. Without this it is only the default for a meal not recognized. */
  mealChosen: z.boolean().optional(),
  /** Chosen by the client for this entry. The same id sent again adds nothing. */
  entryId: z.string().uuid().optional()
})

/** The items of a day that an entry with this id has already added. */
function itemsOfEntry(nutrition: any, entryId?: string): any[] {
  if (!nutrition || !entryId) return []
  return ['breakfast', 'lunch', 'dinner', 'snacks']
    .flatMap((meal) => (Array.isArray(nutrition[meal]) ? nutrition[meal] : []))
    .filter((item) => typeof item?.id === 'string' && item.id.startsWith(`${entryId}-`))
}

/** Whether this day got an entry with this id before, also when its food was deleted since. */
const hadEntry = (nutrition: any, entryId?: string) =>
  itemsOfEntry(nutrition, entryId).length > 0 ||
  (Boolean(entryId) &&
    deletedEntries(nutrition?.rawJson).some((id) => id.startsWith(`${entryId}-`)))

const FoodItemSchema = z.object({
  items: z.array(
    z.object({
      name: z.string().describe('Clear name of the food item (e.g. "Oatmeal", "Blueberries")'),
      calories: z.number().describe('Estimated calories'),
      protein: z.number().describe('Grams of protein'),
      carbs: z.number().describe('Grams of carbohydrates'),
      fat: z.number().describe('Grams of fat'),
      fiber: z.number().optional().describe('Grams of fiber'),
      sugar: z.number().optional().describe('Grams of sugar'),
      absorptionType: z
        .enum(['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD'])
        .optional()
        .describe('How fast the food is absorbed'),
      amount: z.number().optional().describe('Numeric quantity'),
      unit: z.string().optional().describe('Unit of measurement (e.g. "g", "ml", "cup")'),
      quantity: z
        .string()
        .optional()
        .describe('Human readable quantity (e.g. "1 bowl", "a handful")'),
      entryType: z
        .enum(['FOOD', 'HYDRATION'])
        .optional()
        .describe('Use HYDRATION for water/coffee/tea/electrolyte logs that are fluid-first'),
      waterMl: z
        .number()
        .optional()
        .describe(
          'Fluid volume in ml of every drink, whatever its entryType (convert oz/L; estimate a serving when none is given). Omit for solid food.'
        ),
      mealType: z
        .enum(['breakfast', 'lunch', 'dinner', 'snacks'])
        .optional()
        .describe('The meal category'),
      mealStated: z
        .boolean()
        .optional()
        .describe(
          "True only when the user's own words name the meal of this item, in any language. A time of day alone does not."
        ),
      logged_at: z
        .string()
        .optional()
        .describe('Time of consumption in HH:mm format (24h) if mentioned')
    })
  )
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id
  const timezone = await getUserTimezone(userId)
  const settings = await getUserNutritionSettings(userId)
  const id = getRouterParam(event, 'id')
  const body = await readBody(event)
  if (typeof body?.query === 'string' && body.query.length > MAX_QUERY_LENGTH) {
    throw createError({
      statusCode: 400,
      message: `Food entry is too long. Please keep it under ${MAX_QUERY_LENGTH} characters.`
    })
  }
  const { query, mealType, mealChosen, entryId } = LogSchema.parse(body)

  let nutrition: any
  let dateStr: string | undefined = /^\d{4}-\d{2}-\d{2}$/.test(id!) ? id! : undefined
  if (dateStr) {
    const dateObj = parseCalendarDate(id!)
    if (!dateObj) {
      throw createError({ statusCode: 400, message: `Invalid calendar date: ${id}` })
    }
    nutrition = await nutritionRepository.getByDate(userId, dateObj)
  } else {
    nutrition = await nutritionRepository.getById(id!, userId)
    if (nutrition) {
      dateStr = nutrition.date.toISOString().split('T')[0]
    }
  }

  if (!nutrition) {
    // If not found, we still need a date to create one later
    if (!dateStr) throw createError({ statusCode: 404, message: 'Nutrition entry not found' })
  }
  if (!dateStr) {
    throw createError({ statusCode: 404, message: 'Nutrition entry not found' })
  }

  // Safe to repeat: a retry does it again, in case the first request stopped after saving
  const refreshPlan = async (date: Date) => {
    try {
      await metabolicService.calculateFuelingPlanForDate(userId, date, { persist: true })
      await nutritionPlanService.reconcileLoggedMealsForDate(userId, date, timezone)
      await metabolicService.recloseDays(userId, [date])
    } catch (err) {
      console.error('[NutritionLog] Failed to trigger regeneration:', err)
    }
  }

  if (hadEntry(nutrition, entryId)) {
    await refreshPlan(new Date(`${dateStr}T00:00:00Z`))
    return { success: true, itemsAdded: itemsOfEntry(nutrition, entryId), hydration: [] }
  }

  let itemNumber = 0
  const newItemId = () => (entryId ? `${entryId}-${++itemNumber}` : crypto.randomUUID())

  await assertQuotaAllowed(
    userId,
    'nutrition_log',
    'AI food logging quota exceeded. Please wait or upgrade your plan.',
    event
  )

  // Use AI to parse the query
  const prompt = `
    You are a nutrition expert. Analyze the following food log entry and extract individual food items with their estimated nutritional values.
    
    User Query: "${query}"
    Target Date: ${dateStr}
    Default Meal Type: ${mealType || 'unknown'}

    CRITICAL INSTRUCTIONS:
    1. For each food item, provide a clear 'name'.
    2. Estimate calories, protein, carbs, and fat based on standard nutritional data if not provided.
    3. Always record the portion when the user gives one: "100gr yoghurt" is amount 100 and unit "g", "2 eggs" is amount 2 and unit "piece".
       Use the 'quantity' field for descriptions without a clear number, like "a handful".
    4. If the user mentions a specific time (e.g. "at 9:30", "around 10am"), extract it into 'logged_at' in HH:mm format (24h).
    5. If the user doesn't specify a meal type (breakfast, lunch, dinner, snacks), try to infer it from the query context (e.g. "morning" implies breakfast) or the time mentioned.
       Set 'mealStated' to true only when the query names the meal of the item.
    6. Assign an 'absorptionType': 
       - 'RAPID' for pure sugar/liquids (gels, juice, honey, sports drink).
       - 'FAST' for simple carbs (white bread, ripe fruit, banana, candy).
       - 'BALANCED' for complex carbs (oats, pasta, rice, potato, bars).
       - 'DENSE' for items high in protein/fat/fiber (meat, nuts, avocado, whole grains).
       - 'HYPER_LOAD' for very large, high-calorie meals (pizza, Thanksgiving dinner, big pasta party).
    7. Detect hydration entries (water, coffee, tea, sports drink, bottles, oz/ml/L) and mark them as entryType='HYDRATION' with waterMl in milliliters.
       Every drink needs waterMl, in whatever language it is written, also a drink that belongs to a meal.
       If no volume is given, estimate it (a glass is 250, a cup 240, a bottle 500).
    8. Keep hydration entries separate from food logs. Only return mealType for FOOD entries.
    9. Return a JSON object with an 'items' array matching the schema.
  `

  const result = await generateStructuredAnalysis<any>(prompt, FoodItemSchema, 'flash', {
    userId,
    operation: 'LOG_NUTRITION_AI'
  })

  const parsedItems = Array.isArray(result.items) ? result.items : []
  const inferredFluidMl = extractFluidIntakeMl(query)
  for (const item of parsedItems) assertPlausibleFood(item)
  if (parsedItems.length === 0 && inferredFluidMl <= 0) {
    return { success: false, message: 'Could not parse any food items from your query.' }
  }

  // Group items by target date
  const itemsByDate: Record<
    string,
    {
      items: any[]
      mealTypes: Set<string>
      hydrationMl: number
      hydrationLoggedAt: string | null
    }
  > = {}

  const untimedDrinks = new Set<any>()

  parsedItems.forEach(({ mealStated, ...item }: any) => {
    // The athlete's choice of meal wins over the model's guess; a meal named in the text over both
    const isStated = Boolean(mealStated && item.mealType)
    if (mealChosen && mealType && !isStated) item.mealType = mealType
    // Keeps the food in that meal, also when it was eaten around a session
    if (isStated || (mealChosen && mealType)) item.mealChosen = true

    let targetDateStr = dateStr
    let normalizedLoggedAt = item.logged_at

    // No time is provided, or one that no clock shows.
    const clock = /^(\d{2}):(\d{2})/.exec(normalizedLoggedAt || '')
    const isUntimed =
      !normalizedLoggedAt || (clock && !/^(([01]\d|2[0-3]):[0-5]\d|24:00)/.test(clock[0]))
    if (isUntimed) {
      const effectiveMealType = (item.mealType || mealType || 'snacks') as
        'breakfast' | 'lunch' | 'dinner' | 'snacks'
      normalizedLoggedAt = pickUnstatedMealTime({
        mealType: effectiveMealType,
        mealPattern: settings.mealPattern,
        dateStr,
        timezone
      })
    }

    if (normalizedLoggedAt.includes('T')) {
      targetDateStr = normalizedLoggedAt.split('T')[0]
    } else if (/^\d{2}:\d{2}/.test(normalizedLoggedAt)) {
      const timeMatch = normalizedLoggedAt.match(/^(\d{2}):(\d{2})/)
      if (timeMatch) {
        const h = parseInt(timeMatch[1]!)
        const m = parseInt(timeMatch[2]!)
        const hh = String(h).padStart(2, '0')
        const mm = String(m).padStart(2, '0')
        const baseDate = new Date(`${targetDateStr}T00:00:00Z`)
        const finalDate = buildZonedDateTimeFromUtcDate(baseDate, `${hh}:${mm}`, timezone)
        normalizedLoggedAt = finalDate.toISOString()
      }
    }

    if (!itemsByDate[targetDateStr]) {
      itemsByDate[targetDateStr] = {
        items: [],
        mealTypes: new Set<string>(),
        hydrationMl: 0,
        hydrationLoggedAt: null
      }
    }

    const isHydrationItem = item.entryType === 'HYDRATION'

    if (isHydrationItem) {
      // The model marked this as a drink, so it holds fluid even when the volume was left out
      const fluidMl = Math.round(
        Number(item.waterMl) ||
          normalizeFluidFields({ ...item, water_ml: undefined }).fluidMl ||
          estimateDrinkMl(item)
      )
      // A drink that is also food stays in the meal that the athlete named for it
      const drinkMeal = isStated && holdsNutrients(item) ? item.mealType : undefined
      const hydrationItem = normalizeFluidFields({
        ...item,
        mealType: drinkMeal,
        id: crypto.randomUUID(),
        name: item.name || 'Water',
        water_ml: fluidMl,
        entryType: 'HYDRATION',
        logged_at: typeof normalizedLoggedAt === 'string' ? normalizedLoggedAt : undefined,
        source: 'ai'
      })
      if (isUntimed) untimedDrinks.add(hydrationItem)
      itemsByDate[targetDateStr]!.items.push(hydrationItem)
      itemsByDate[targetDateStr]!.mealTypes.add(drinkMeal || 'snacks')
      if (fluidMl > 0) {
        itemsByDate[targetDateStr]!.hydrationMl += fluidMl
        // Progress is worked out up to the last drink of the entry
        const latest = itemsByDate[targetDateStr]!.hydrationLoggedAt
        if (!latest || new Date(normalizedLoggedAt) > new Date(latest)) {
          itemsByDate[targetDateStr]!.hydrationLoggedAt = normalizedLoggedAt
        }
      }
      return
    }

    // Ensure absorptionType is set
    const processedItem = normalizeFluidFields({
      ...item,
      logged_at: normalizedLoggedAt,
      absorptionType: item.absorptionType || 'BALANCED'
    })

    itemsByDate[targetDateStr]!.items.push(processedItem)
    itemsByDate[targetDateStr]!.mealTypes.add(item.mealType || mealType || 'snacks')
  })

  const addedItems: any[] = []
  const hydrationUpdates: any[] = []

  // The model's items are the reading of the entry, drinks included. Only when it returned nothing
  // is the water read from the raw text, so that the same drink is not counted twice.
  if (inferredFluidMl > 0 && parsedItems.length === 0) {
    if (!itemsByDate[dateStr]) {
      itemsByDate[dateStr] = {
        items: [],
        mealTypes: new Set<string>(),
        hydrationMl: 0,
        hydrationLoggedAt: null
      }
    }

    const loggedAt = getEntryTimeOnDay(new Date(`${dateStr}T00:00:00Z`), timezone).toISOString()
    // Add as a discrete item instead of just a scalar update
    itemsByDate[dateStr]!.items.push(
      normalizeFluidFields({
        id: crypto.randomUUID(),
        name: 'Water',
        water_ml: inferredFluidMl,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        entryType: 'HYDRATION',
        logged_at: loggedAt,
        source: 'ai'
      })
    )
    itemsByDate[dateStr]!.mealTypes.add('snacks')
    itemsByDate[dateStr]!.hydrationMl += inferredFluidMl
    itemsByDate[dateStr]!.hydrationLoggedAt = loggedAt
  }

  const alreadySavedDates: Date[] = []

  // Save all dates of the entry or none: a retry can't tell which part of it is missing
  const saveDays = async (tx?: Prisma.TransactionClient) => {
    const inTransaction: [Prisma.TransactionClient?] = tx ? [tx] : []
    const saved: Array<{
      targetDateStr: string
      grouped: any
      stored: any[]
      targetNutrition: any
    }> = []
    // Process each date group. In a fixed order, or two entries can wait for each other's days.
    for (const targetDateStr of Object.keys(itemsByDate).sort()) {
      const grouped = itemsByDate[targetDateStr]!
      const targetDate = new Date(`${targetDateStr}T00:00:00Z`)
      const items = grouped.items
      markDrinksWithMeals(items, untimedDrinks, mealType)
      // Water logged on its own comes on top of what a food app reports
      for (const item of items) {
        if (item.entryType === 'HYDRATION' && !item.withMeal && isPlainWater(item)) {
          item.addsToSyncedTotal = true
        }
      }

      // Get or create record for this date
      let targetNutrition = await nutritionRepository.getByDate(
        userId,
        targetDate,
        ...inTransaction
      )

      // The same entry, sent twice, was saved while this one was being read
      if (hadEntry(targetNutrition, entryId)) {
        addedItems.push(...itemsOfEntry(targetNutrition, entryId))
        alreadySavedDates.push(targetDate)
        continue
      }
      const stored: any[] = []
      const toStored = (item: any) => {
        const saving = { ...item, id: newItemId(), source: 'ai' }
        stored.push(saving)
        return saving
      }

      if (!targetNutrition) {
        const meals: any = { breakfast: [], lunch: [], dinner: [], snacks: [] }
        items.forEach((item: any) => {
          const targetMeal = item.mealType || mealType || 'snacks'
          meals[targetMeal].push(toStored(item))
        })

        // Compute totals from the in-memory meal state up front so the new row
        // is created with correct totals in a single write (no separate
        // follow-up totals write that a concurrent request could race with).
        const totals = recalculateNutritionTotals(meals)

        try {
          targetNutrition = await nutritionRepository.create(
            {
              userId,
              date: targetDate,
              ...meals,
              calories: totals.calories,
              protein: totals.protein,
              carbs: totals.carbs,
              fat: totals.fat,
              fiber: totals.fiber,
              sugar: totals.sugar,
              waterMl: totals.waterMl
            },
            ...inTransaction
          )
        } catch (err: any) {
          // Another request created the row for this date between our read and
          // this create (unique userId+date constraint violation).
          if (err?.code === 'P2002') {
            throw createError({
              statusCode: 409,
              message: `Nutrition entry for ${targetDateStr} was created elsewhere. Please retry.`
            })
          }
          throw err
        }
      } else {
        // Update existing. Merge the meal-array changes and the recalculated
        // totals into a single payload so the whole mutation lands in one
        // atomic, version-checked write instead of a separate meal write
        // followed by a separate totals write.
        const expectedUpdatedAt = targetNutrition.updatedAt
        const updates: any = {}
        items.forEach((item: any) => {
          const targetMeal = item.mealType || mealType || 'snacks'
          if (!updates[targetMeal]) {
            updates[targetMeal] = [
              ...((targetNutrition![targetMeal as keyof typeof targetNutrition] as any[]) || [])
            ]
          }
          updates[targetMeal].push(toStored(item))
        })

        const totals = recalculateTotalsAfterItemChange(targetNutrition, updates)

        const result = await nutritionRepository.updateWithVersionCheck(
          targetNutrition.id,
          expectedUpdatedAt,
          {
            ...updates,
            calories: totals.calories,
            protein: totals.protein,
            carbs: totals.carbs,
            fat: totals.fat,
            fiber: totals.fiber,
            sugar: totals.sugar,
            waterMl: totals.waterMl
          },
          ...inTransaction
        )

        if (result === CONCURRENT_UPDATE_CONFLICT) {
          throw createError({
            statusCode: 409,
            message: `Nutrition entry for ${targetDateStr} was updated elsewhere. Please retry.`
          })
        }

        targetNutrition = result
      }

      saved.push({ targetDateStr, grouped, stored, targetNutrition })
    }
    return saved
  }
  const savedDays =
    Object.keys(itemsByDate).length > 1
      ? await prisma.$transaction((tx) => saveDays(tx))
      : await saveDays()

  for (const { targetDateStr, grouped, stored, targetNutrition } of savedDays) {
    const targetDate = new Date(`${targetDateStr}T00:00:00Z`)
    const addedFluidMl = Math.max(0, Math.round(grouped.hydrationMl))
    if (addedFluidMl > 0) {
      let intraWorkout: any = null
      const loggedAt = grouped.hydrationLoggedAt ? new Date(grouped.hydrationLoggedAt) : new Date()
      // The drink is saved by now. An error here would make the athlete log it again.
      try {
        intraWorkout = await getIntraWorkoutFluidStatus(
          userId,
          { date: targetDate, nutrition: targetNutrition },
          loggedAt,
          timezone
        )
        if (intraWorkout) intraWorkout.type = 'INTRA_WORKOUT'
      } catch (err) {
        console.error('[NutritionLog] Failed to compare the drink with the fueling plan:', err)
      }

      hydrationUpdates.push({
        date: targetDateStr,
        fluidMl: addedFluidMl,
        inferredFluidMl: grouped.hydrationMl,
        intraWorkout
      })
    }

    // REACTIVE: Trigger fueling plan update for the log date
    await refreshPlan(targetDate)

    addedItems.push(...stored)
  }
  for (const date of alreadySavedDates) await refreshPlan(date)

  return { success: true, itemsAdded: addedItems, hydration: hydrationUpdates }
})
