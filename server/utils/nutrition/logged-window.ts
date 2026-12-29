import { dailyBaseWindowKey } from '../../../shared/window-keys'
import { mealTypeForSlotName } from '../../../shared/meal-slot'
import { holdsNutrients, isHydrationLikeItem } from './totals'

/** Windows can overlap or touch, but a logged item is credited to only one of them. */
const CREDIT_PRIORITY = ['INTRA_WORKOUT', 'PRE_WORKOUT', 'POST_WORKOUT', 'TRANSITION']

const creditRank = (type: string) => {
  const rank = CREDIT_PRIORITY.indexOf(type)
  return rank === -1 ? CREDIT_PRIORITY.length : rank
}

/** The window that food eaten at this time counts for. The end of a window is not part of it. */
export function creditedWindow<
  T extends { type: string; startTime: string | Date; endTime: string | Date }
>(windows: T[], at: Date): T | undefined {
  const startOf = (window: T) => new Date(window.startTime).getTime()
  return windows
    .filter((window) => {
      const time = at.getTime()
      return time >= startOf(window) && time < new Date(window.endTime).getTime()
    })
    .sort((a, b) => creditRank(a.type) - creditRank(b.type) || startOf(a) - startOf(b))[0]
}

/** How well a slot fits a logged item by its name; 0 when it is the slot of another meal. */
function slotFit(window: any, item: any) {
  const key = String(window.windowKey || dailyBaseWindowKey(window.slotName || window.label))
  const slug = key.split(':')[1] || ''
  const name = String(window.slotName || slug.replace(/-/g, ' ')).toLowerCase()
  const itemName = String(item.name || '')
    .trim()
    .toLowerCase()
  if (name && [name, slug.replace(/-/g, ' ')].some((slot) => itemName.startsWith(`[${slot}]`))) {
    return 3
  }

  // The logged meal is one of the plural Nutrition arrays ('snacks'), slots are singular ('snack').
  const mealType = String(item.mealType || '').toLowerCase()
  const slotMealType = mealTypeForSlotName(name)
  // "After dinner snack" is a snack: a dinner does not fit it because its name mentions one.
  if (slotMealType) return slotMealType === mealType ? 2 : 0
  if (mealType && slug.includes(mealType.replace(/s$/, ''))) return 2
  // Athletes name slots in their own words. A name that tells no meal leaves it to the time.
  return 1
}

/**
 * The one daily slot that a logged item belongs to. A slot of the meal the athlete chose wins over
 * the time of the item. Else it is, of those open at its time, the one whose name fits best, and of
 * equal ones the one that started last.
 */
export function slotOfLoggedItem(windows: any[], item: any) {
  const startOf = (window: any) => new Date(window.startTime).getTime()
  const distance = (window: any) =>
    Math.max(startOf(window) - item.at, item.at - new Date(window.endTime).getTime(), 0)
  const daily = windows.filter((window) => window?.type === 'DAILY_BASE')
  const ofChosenMeal =
    item.mealType === 'snacks' ? [] : daily.filter((window) => slotFit(window, item) >= 2)

  return (ofChosenMeal.length ? ofChosenMeal : daily.filter((window) => distance(window) === 0))
    .map((window) => ({ window, fit: slotFit(window, item) }))
    .filter(({ fit }) => fit > 0)
    .sort(
      (a, b) =>
        b.fit - a.fit ||
        distance(a.window) - distance(b.window) ||
        startOf(b.window) - startOf(a.window)
    )[0]?.window
}

/**
 * The one window that a logged item counts for, for the state of the planned meals and for the
 * progress: a slot of the meal the athlete explicitly chose, else the session it was eaten around,
 * else the slot of its meal, else the window that was open.
 */
export function creditedWindowOfItem(
  windows: any[],
  item: any,
  /** Also those of the days before and after, for a session around midnight. */
  nearbyWindows: any[] = windows
) {
  const slot = slotOfLoggedItem(windows, item)
  if (item.mealChosen && slot && slotFit(slot, item) >= 2) return slot
  const timed = creditedWindow(nearbyWindows, item.at)
  if (timed && timed.type !== 'DAILY_BASE') return timed
  return slot ?? creditedWindow(windows, item.at)
}

/** The part of its carbohydrate that has to be logged before a planned meal counts as eaten. */
const EATEN_SHARE = 2 / 3
/** Below this many grams the carbohydrate says little about a meal: any food completes it. */
const MIN_MEAL_CARBS_G = 15

const carbsOf = (value: unknown) => Math.max(0, Number(value) || 0)

const sumCarbs = (food: any[]) => food.reduce((sum, item) => sum + carbsOf(item.carbs), 0)

/** Up to this many grams under its target a window needs no food any more. */
const COVERED_CARBS_G = 5

/**
 * The logged items that were eaten for the meal planned for this window. Food that was eaten before
 * the meal was picked counts with what a later correction added to it. Meals saved before that was
 * noted know only its id, and leave it out.
 */
export function foodOfPlannedMeal(
  planMeal: any,
  window: any,
  items: any[],
  windows: any[],
  /** Also those of the days before and after, for a session around midnight. */
  nearbyWindows: any[] = windows
) {
  const earlierIds: unknown[] = planMeal?.mealJson?.earlierItemIds ?? []
  const earlierCarbs = planMeal?.mealJson?.earlierItemCarbs ?? {}
  const sinceThen = items.flatMap((item) => {
    if (!item?.id) return []
    if (!earlierIds.includes(item.id)) return [item]
    const added = carbsOf(item.carbs) - (earlierCarbs[item.id] ?? Infinity)
    return added > COVERED_CARBS_G ? [{ ...item, carbs: added }] : []
  })
  return sinceThen.filter((item) => {
    if (!(item.at instanceof Date) || Number.isNaN(item.at.getTime())) return false
    // Plain water is not a meal. A drink with nutrients in it can be one.
    if (!holdsNutrients(item) && isHydrationLikeItem(item)) return false

    if (creditedWindowOfItem(windows, item, nearbyWindows) !== window) return false
    // The progress also counts food for the open slot of another meal. It is not food of this one.
    return window.type !== 'DAILY_BASE' || slotOfLoggedItem(windows, item) === window
  })
}

/**
 * What a new meal keeps about the food that was eaten before it: the ids, and by id how much
 * carbohydrate counted by then. `food` comes from `foodOfPlannedMeal`, for the meal with `before`.
 */
export function withEarlierFood(
  before: { earlierItemIds?: string[]; earlierItemCarbs?: Record<string, number> } | undefined,
  food: any[],
  otherIds: Array<string | null | undefined> = []
) {
  const ids = [...(before?.earlierItemIds ?? []), ...otherIds, ...food.map((item) => item.id)]
  const carbs = { ...before?.earlierItemCarbs }
  for (const { id, carbs: eaten } of food) carbs[id] = (carbs[id] ?? 0) + carbsOf(eaten)
  const earlierItemIds = [...new Set(ids.filter(Boolean))] as string[]
  return {
    ...(earlierItemIds.length > 0 && { earlierItemIds }),
    ...(Object.keys(carbs).length > 0 && { earlierItemCarbs: carbs })
  }
}

export function isPlannedMealEaten(planMeal: any, food: any[]) {
  if (food.length === 0) return false
  const planned = carbsOf(planMeal?.mealJson?.totals?.carbs)
  return planned < MIN_MEAL_CARBS_G || sumCarbs(food) >= planned * EATEN_SHARE
}

/** The part of a planned meal that is still to be eaten, from 1 (all of it) down to 0. */
export function openShareOfPlannedMeal(planMeal: any, food: any[]) {
  const planned = carbsOf(planMeal?.mealJson?.totals?.carbs)
  return planned > 0 ? Math.max(0, 1 - sumCarbs(food) / planned) : 1
}

/**
 * Carbohydrate of ticked off meals whose place this one took. It was eaten and stays counted, until
 * their food is logged after all: `food` of this window beyond what this meal holds.
 */
export function tickedOffBefore(planMeal: any, food: any[]) {
  const eaten = carbsOf(planMeal?.mealJson?.eatenBefore?.carbs)
  if (!eaten) return 0
  const isSkipped = String(planMeal.status || '').toUpperCase() === 'SKIPPED'
  const planned = isSkipped ? 0 : carbsOf(planMeal.mealJson.totals?.carbs)
  return Math.max(0, eaten - Math.max(0, sumCarbs(food) - planned))
}

/** Whether nothing is left to eat for a window that had carbohydrate to be eaten. */
export function isCarbTargetCovered(target: number, open: number) {
  return target > COVERED_CARBS_G && open <= COVERED_CARBS_G
}

/**
 * Carbohydrate that counts as eaten without a logged food: of meals that were only ticked off,
 * and of those whose place another one took.
 */
export function carbsTickedOff(
  meals: any[],
  windowOf: (meal: any) => any,
  items: any[],
  windows: any[],
  nearbyWindows: any[] = windows
) {
  // Food that is linked to a saved meal is the food of that meal only.
  const linkedIds = new Set(meals.flatMap((meal) => meal.actualNutritionItemId || []))
  const unlinked = items.filter((item) => !linkedIds.has(item?.id))
  return meals.reduce((sum, meal) => {
    const window = windowOf(meal)
    const foodAmong = (among: any[]) =>
      window ? foodOfPlannedMeal(meal, window, among, windows, nearbyWindows) : []
    const before = tickedOffBefore(meal, foodAmong(items))
    const isTickedOff =
      String(meal.status || '').toUpperCase() === 'DONE' &&
      !meal.actualNutritionItemId &&
      !meal.mealJson?.isLogged
    if (!isTickedOff) return sum + before
    // Its food may have been imported too.
    const open = carbsOf(meal.mealJson?.totals?.carbs) - sumCarbs(foodAmong(unlinked))
    return sum + before + Math.max(0, open)
  }, 0)
}

/** Carbohydrate of the logged food that counts for a window. */
export function carbsLoggedFor(
  window: any,
  items: any[],
  windows: any[],
  nearbyWindows: any[] = windows
) {
  return sumCarbs(
    items.filter((item) => creditedWindowOfItem(windows, item, nearbyWindows) === window)
  )
}
