import { findVolumes, parseQuantity, volumeOfUnit } from '../../../shared/food-portion'
import {
  ALCOHOL_WORDS,
  COFFEE_TEA_WORDS,
  inferContainerMl,
  MEAL_LINKED_WATER_ML,
  namesDrink,
  namesPlainWater
} from './hydration'

type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks'

const MEAL_KEYS: MealKey[] = ['breakfast', 'lunch', 'dinner', 'snacks']

function toNumber(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** A sports drink or a shake is food as well as fluid. */
export const holdsNutrients = (item: any) =>
  ['calories', 'protein', 'carbs', 'fat'].some((key) => Number(item?.[key]) > 0)

/** Water with nothing in it, also where it was stored without the mark of a drink. */
export const isPlainWater = (item: any) =>
  !holdsNutrients(item) && namesPlainWater(String(item?.name || ''))

/** What counts as a drink rather than food: it is cleared with the hydration, not with a meal. */
export const isDrinkEntry = (item: any) => item?.entryType === 'HYDRATION' || isPlainWater(item)

/** A plain "oz" is a weight and food is measured in cl and dl too, unless the item is a drink. */
function isBeverage(item: Record<string, any>): boolean {
  if (item.entryType === 'HYDRATION') return true
  return namesDrink(String(item.name || ''))
}

function parseFluidMlFromQuantity(quantity: string, beverage: boolean): number {
  const [volume] = findVolumes(quantity)
  if (volume) return volume.onlyForDrinks && !beverage ? 0 : volume.ml
  const portion = beverage ? parseQuantity(quantity) : null
  return portion ? portion.amount * inferContainerMl(portion.unit) : 0
}

function parseFluidMlFromAmountAndUnit(item: Record<string, any>): number {
  const amount = toNumber(item.amount)
  const unit = String(item.unit || '')
  const volume = volumeOfUnit(unit)

  if (!amount) return 0
  if (!volume) return isBeverage(item) ? amount * inferContainerMl(unit) : 0
  return volume.onlyForDrinks && !isBeverage(item) ? 0 : amount * volume.ml
}

function inferFluidMl(item: Record<string, any>): number {
  // A correction said this item holds no fluid
  if (item.noFluid) return 0

  const explicit = toNumber(item.fluidMl) || toNumber(item.water_ml) || toNumber(item.waterMl) || 0
  if (explicit > 0) return explicit

  const fromAmountUnit = parseFluidMlFromAmountAndUnit(item)
  if (fromAmountUnit > 0) return fromAmountUnit

  if (item.quantityIsAmbiguous) return 0
  const quantity = String(item.quantity || '')
  const fromQuantity = quantity ? parseFluidMlFromQuantity(quantity, isBeverage(item)) : 0
  return fromQuantity
}

const NON_ALCOHOLIC_PATTERN =
  /non-alcoholic|alcohol free|alkoholfrei|sin alcohol|sans alcool|alkoholmentes|analcolic|senza alcol|alcoholvrij|безалкогольн|ノンアルコール|无醇|无酒精|(?<!\d[.,]?)0[.,]0(?![.,]?\d)/

function inferHydrationFactor(item: Record<string, any>): number {
  // A logged drink keeps what it was saved with: its value changes with an edit only
  if (item.entryType === 'HYDRATION' && Number.isFinite(item.hydrationFactor)) {
    return item.hydrationFactor
  }

  return hydrationFactorOf(item.name)
}

/** What a drink of this name counts for, as a part of the same volume of water. */
export function hydrationFactorOf(drinkName: unknown): number {
  const name = String(drinkName || '')
    .normalize('NFC')
    .toLowerCase()
    .trim()

  if (!name || namesPlainWater(name)) return 1

  // Non-alcoholic beverages still hydrate well, but not as much as plain water.
  if (NON_ALCOHOLIC_PATTERN.test(name)) return 0.85
  if (ALCOHOL_WORDS.test(name)) return 0.5
  if (COFFEE_TEA_WORDS.test(name)) return 0.9

  return 1
}

/**
 * Coerce a logged item into an object carrying derived hydration fields.
 *
 * The guard matters because of the spread below. Spreading a string explodes it
 * into an object keyed by character index — `{...'pasta'}` becomes
 * `{0:'p',1:'a',2:'s',3:'t',4:'a'}` — which then persists as an item with no
 * name and no macros. An athlete reported exactly that shape: nutrition entries
 * displayed with no description and zero calories, whose stored items were
 * "strings split into objects with numeric keys". Every nutrition write path
 * calls this function, so a single caller passing a bare string was enough to
 * corrupt a day's log.
 */
export function normalizeFluidFields(rawItem: Record<string, any>): Record<string, any> {
  // Coerce rather than throw. Several callers run this over items already stored
  // in the database (e.g. the remove-hydration tool iterating a day's meals), and
  // corrupt rows from before this guard exist in production - throwing there
  // would turn a read into a hard failure for precisely the affected athletes.
  // A string yields an item with no name and no macros, which the caller can see
  // and skip, instead of one keyed 0,1,2,3.
  const item: Record<string, any> =
    rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem) ? rawItem : {}

  const fluidMl = Math.max(0, Math.round(inferFluidMl(item)))
  const hydrationFactor = inferHydrationFactor(item)
  const hydrationContributionMl = Math.max(0, Math.round(fluidMl * hydrationFactor))

  return {
    ...item,
    fluidMl,
    hydrationFactor,
    hydrationContributionMl,
    // Keep legacy key used in existing payloads.
    water_ml: item.water_ml ?? fluidMl
  }
}

export function getItemHydrationContributionMl(item: Record<string, any>): number {
  const normalized = normalizeFluidFields(item)
  return toNumber(normalized.hydrationContributionMl)
}

export function isHydrationLikeItem(item: Record<string, any>): boolean {
  return item.entryType === 'HYDRATION' || getItemHydrationContributionMl(item) > 0
}

/** Food from an app that logs water itself. */
const isImported = (item: any) => item?.source === 'yazio' || item?.source === 'fitbit'

/** Whether some water is assumed with this item: food logged here that holds no fluid itself. */
export const hasAssumedWater = (item: any) =>
  item?.entryType !== 'HYDRATION' && !isImported(item) && !isHydrationLikeItem(item || {})

/**
 * A SET hydration total already includes what was logged before it. The marks only count while the
 * SET entry still exists, so deleting it restores normal totals.
 */
function coveredBySetTotal(nutrition: Record<string, any>) {
  const hasSetTotal = MEAL_KEYS.some((meal) =>
    ((nutrition[meal] as any[]) || []).some((item) => item?.setsHydrationTotal)
  )
  return (item: any) => hasSetTotal && item?.coveredByHydrationTotal === true
}

/**
 * Some water is assumed with every meal that has food logged here. The drinks of that meal take its place as
 * far as they go, so that a drink is not counted twice and never lowers the total. A drink logged
 * on its own always comes on top.
 */
export function assumedMealWater(nutrition: Record<string, any>): Partial<Record<MealKey, number>> {
  const isCoveredBySetTotal = coveredBySetTotal(nutrition)
  const assumed: Partial<Record<MealKey, number>> = {}
  const drinksWithMeals = MEAL_KEYS.flatMap((meal) => (nutrition[meal] as any[]) || []).filter(
    (item) => item?.entryType === 'HYDRATION' && item.withMeal
  )
  for (const meal of MEAL_KEYS) {
    const items = ((nutrition[meal] as any[]) || []).filter(
      (item) => item?.entryType !== 'HYDRATION'
    )
    if (!items.some(hasAssumedWater)) continue

    const ofMeal = [...items, ...drinksWithMeals.filter((item) => item.withMeal === meal)]
    if (ofMeal.some(isCoveredBySetTotal)) continue

    const drunkMl = ofMeal.reduce(
      (sum, item) => sum + getItemHydrationContributionMl(item || {}),
      0
    )
    assumed[meal] = Math.max(0, MEAL_LINKED_WATER_ML - drunkMl)
  }
  return assumed
}

export function recalculateNutritionTotals(nutrition: Record<string, any>): {
  calories: number
  protein: number
  carbs: number
  fat: number
  fiber: number
  sugar: number
  waterMl: number
} {
  let calories = 0
  let protein = 0
  let carbs = 0
  let fat = 0
  let fiber = 0
  let sugar = 0
  let waterMl = 0

  const isCoveredBySetTotal = coveredBySetTotal(nutrition)

  for (const meal of MEAL_KEYS) {
    const items = (nutrition[meal] as any[]) || []
    for (const rawItem of items) {
      const item = normalizeFluidFields(rawItem || {})
      calories += toNumber(item.calories)
      protein += toNumber(item.protein)
      carbs += toNumber(item.carbs)
      fat += toNumber(item.fat)
      fiber += toNumber(item.fiber)
      sugar += toNumber(item.sugar)
      if (!isCoveredBySetTotal(item)) waterMl += toNumber(item.hydrationContributionMl)
    }
  }

  for (const ml of Object.values(assumedMealWater(nutrition))) waterMl += ml

  return { calories, protein, carbs, fat, fiber, sugar, waterMl }
}

/**
 * The water total of a day after a sync. The synced total and the fluid logged here are floors for
 * each other, since the same drink may be in both. Water the athlete added as such comes on top of
 * the synced total, and a total set by hand wins. Worked out from the items, so a repeated sync
 * gives the same result.
 */
export function mergeSyncedWaterMl(
  syncedWaterMl: number | null,
  meals: Record<string, any[] | null>
): number {
  const items = MEAL_KEYS.flatMap((meal) => meals[meal] || [])
  const { waterMl } = recalculateNutritionTotals(meals)
  if (items.some((item) => item?.setsHydrationTotal)) return waterMl

  const added = items
    .filter((item) => item?.addsToSyncedTotal)
    .reduce((sum, item) => sum + getItemHydrationContributionMl(item), 0)
  return Math.round(Math.max(waterMl, toNumber(syncedWaterMl) + added))
}

/** The water total of the last food sync, as its provider reported it. */
function lastSyncedWaterMl(rawJson: any): number {
  return toNumber(rawJson?.summary?.water_intake ?? rawJson?.waterLog?.summary?.water)
}

/**
 * The part of the stored water total that no logged item explains: a synced or uploaded total. Food
 * logged on top leaves it as it is. Negative when the total was set to less than the items hold.
 */
export function waterBeyondItems(day: Record<string, any>): number {
  const total = toNumber(day.waterMl)
  const syncedMl = lastSyncedWaterMl(day.rawJson)
  if (syncedMl > 0 && total === mergeSyncedWaterMl(syncedMl, day)) return syncedMl
  if (day.waterMl == null) return 0
  return total - Math.round(recalculateNutritionTotals(day).waterMl)
}

/** The fluid of each logged food that counts towards the water total, in no particular order. */
export function fluidsInFood(day: Record<string, any>): number[] {
  const isCoveredBySetTotal = coveredBySetTotal(day)
  return MEAL_KEYS.flatMap((meal) => (day[meal] as any[]) || [])
    .filter((item) => item?.entryType !== 'HYDRATION' && !isCoveredBySetTotal(item))
    .map((item) => getItemHydrationContributionMl(item || {}))
    .filter((ml) => ml > 0)
}

const UPLOADED_TOTALS = ['calories', 'carbs', 'protein', 'fat', 'waterMl'] as const

/**
 * How far each uploaded total lies below the food of that upload's own app, on a day that holds
 * other food as well. The app does not know the other food, so its total says nothing against it.
 */
export function uploadedBelowItems(
  uploaded: Partial<Record<(typeof UPLOADED_TOTALS)[number], number>>,
  day: Record<string, any>,
  source: string
): Record<string, number> {
  const ofApp = Object.fromEntries(
    MEAL_KEYS.map((meal) => [
      meal,
      ((day[meal] as any[]) || []).filter((item) => item?.source === source)
    ])
  )
  if (MEAL_KEYS.every((meal) => ofApp[meal]!.length === ((day[meal] as any[]) || []).length)) {
    return {}
  }
  const known = recalculateNutritionTotals(ofApp)
  return Object.fromEntries(
    UPLOADED_TOTALS.flatMap((key) => {
      const total = uploaded[key]
      return total === undefined ? [] : [[key, Math.max(0, known[key] - total)]]
    })
  )
}

/**
 * Day totals after logged items were added, edited or deleted. A stored total can hold more than
 * its items (a sync or an API upload without items), or less (an uploaded total that corrects
 * them); that difference is kept, per field. See `uploadedBelowItems` for its limit.
 */
export function recalculateTotalsAfterItemChange(
  stored: Record<string, any>,
  mealChanges: Partial<Record<MealKey, any[]>>
): ReturnType<typeof recalculateNutritionTotals> {
  const before = recalculateNutritionTotals(stored)
  const totals = recalculateNutritionTotals({ ...stored, ...mealChanges })
  // Int columns: stored rounded, so their rounding is no surplus
  before.calories = Math.round(before.calories)
  before.waterMl = Math.round(before.waterMl)

  for (const key of Object.keys(totals) as Array<keyof typeof totals>) {
    // Nothing stored is no total that says less than the items
    if (!(toNumber(stored[key]) > 0)) continue
    const below = stored.rawJson?.belowItems?.[key]
    const difference = Math.max(
      toNumber(stored[key]) - before[key],
      typeof below === 'number' ? -below : -Infinity
    )
    // A correction as large as the food that is left was about the food that is gone
    if (totals[key] + difference > 0) totals[key] += difference
  }
  totals.calories = Math.round(totals.calories)
  totals.waterMl = Math.round(totals.waterMl)

  // The fluid of an item may be within the synced total: counted as the next sync will count it
  const syncedMl = lastSyncedWaterMl(stored.rawJson)
  if (syncedMl > 0) {
    const beyondSync = toNumber(stored.waterMl) - mergeSyncedWaterMl(syncedMl, stored)
    if (beyondSync >= 0) {
      totals.waterMl = mergeSyncedWaterMl(syncedMl, { ...stored, ...mealChanges }) + beyondSync
    }
  }

  return totals
}
