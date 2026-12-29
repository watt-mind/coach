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

/** The mark that `withStatedAmounts` gives food for a simulation. It is never stored. */
const isMarkedAsStatedWater = (item: any): boolean => item?.hasStatedWater === true

/**
 * Some water is assumed with every meal that has food logged here. The drinks of that meal take its place as
 * far as they go, so that a drink is not counted twice and never lowers the total. A drink logged
 * on its own always comes on top. A meal with food whose water an app stated needs none.
 */
export function assumedMealWater(
  nutrition: Record<string, any>,
  hasStatedWater = isMarkedAsStatedWater
): Partial<Record<MealKey, number>> {
  const isCoveredBySetTotal = coveredBySetTotal(nutrition)
  const assumed: Partial<Record<MealKey, number>> = {}
  const drinksWithMeals = MEAL_KEYS.flatMap((meal) => (nutrition[meal] as any[]) || []).filter(
    (item) => item?.entryType === 'HYDRATION' && item.withMeal
  )
  for (const meal of MEAL_KEYS) {
    const items = ((nutrition[meal] as any[]) || []).filter(
      (item) => item?.entryType !== 'HYDRATION'
    )
    if (!items.some(hasAssumedWater) || items.some(hasStatedWater)) continue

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

export function recalculateNutritionTotals(
  nutrition: Record<string, any>,
  hasStatedWater = isMarkedAsStatedWater
): {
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

  for (const ml of Object.values(assumedMealWater(nutrition, hasStatedWater))) waterMl += ml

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
  return Math.round(Math.max(waterMl, toNumber(syncedWaterMl) + waterAddedToSync(items)))
}

const waterAddedToSync = (items: any[]) =>
  items
    .filter((item) => item?.addsToSyncedTotal)
    .reduce((sum, item) => sum + getItemHydrationContributionMl(item), 0)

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

type DayTotals = ReturnType<typeof recalculateNutritionTotals>
type TotalKey = keyof DayTotals

/** A total an app stated for a day, and what it was about. */
interface StatedTotal {
  total: number
  /** What the food it was about held when it was stated. Rule 2: the values the app uploaded. */
  food?: number
  /**
   * The foods it was about, by `coverKeyOf`, and for water of rule 3 the meals whose assumed water
   * it includes. Missing in the first form of the notes: then rule 2 covers all food of the app, and
   * rule 3 the amount in `food`.
   */
  covers?: string[]
}

type AppTotals = Record<string, Partial<Record<TotalKey, StatedTotal>>>

/**
 * What the totals of a day follow from, noted in `rawJson.statedTotals`:
 *
 * 1. Every food counts with its own values.
 * 2. A total that an app states along with food of its own corrects that food, and nothing else.
 *    The app does not know the other food of the day. It corrects what the app uploaded: an edit of
 *    the athlete counts on top. It ends with the last food it covers.
 * 3. A total that an app states without any food of its own is a floor for the day. The food of
 *    that moment and imported food may be the same, so they count within the floor. Food logged or
 *    uploaded later comes on top. Each app has its own floor, and the highest one counts.
 *
 * Water is assumed once with a meal, and not where an app stated the water of food in it.
 *
 * `dayTotals` works out the result from the foods and these notes alone, so the order of uploads,
 * syncs and edits does not matter. A stored total that differs from it (a day without notes, or
 * a total written since) is carried along as before.
 */
export interface StatedTotals {
  /** Per source of food, rule 2. */
  apps: AppTotals
  /** Per source, rule 3. */
  floors: AppTotals
}

/** Whose food an item is. A food put in the place of an imported or uploaded one is nobody's. */
const sourceOf = (item: any): string | null =>
  item?.importReplaced === true ? null : (item?.source ?? null)

const mealsWith = (day: Record<string, any>, isIncluded: (item: any) => boolean) =>
  Object.fromEntries(
    MEAL_KEYS.map((meal) => [
      meal,
      (Array.isArray(day[meal]) ? (day[meal] as any[]) : []).filter(isIncluded)
    ])
  )

const itemsOf = (day: Record<string, any>) => Object.values(mealsWith(day, () => true)).flat()

/** The app or the API key that sent a food. */
export const isUploadSource = (source: unknown) => /^(oauth|api_key):/.test(String(source))

const isProviderSource = (source: string | null) => source === 'yazio' || source === 'fitbit'

/** Food logged or uploaded here, and what the athlete put in the place of imported food. */
const isOwnFood = (item: any) => !isProviderSource(item?.source ?? null)

/** Old food can lack an ID. */
const coverKeyOf = (item: any): string => item?.id ?? `${item?.name}|${item?.logged_at}`

/** What the app sent for a food, without the edits made here. */
const asUploaded = (item: any) => item?.uploadedValues ?? item?.uploadedAs ?? item

/** Without assumed water. */
const explicitTotals = (day: Record<string, any>) => recalculateNutritionTotals(day, () => true)

const isObject = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object'

const notedTotals = (value: unknown): Partial<Record<TotalKey, StatedTotal>> =>
  Object.fromEntries(
    Object.entries(isObject(value) ? value : {}).filter(
      ([, note]) =>
        Number.isFinite(note?.total) && (Number.isFinite(note.food) || Array.isArray(note.covers))
    )
  )

const notedApps = (value: unknown): AppTotals =>
  Object.fromEntries(
    Object.entries(isObject(value) ? value : {}).map(([source, totals]) => [
      source,
      notedTotals(totals)
    ])
  )

function parseStatedTotals(rawJson: any): StatedTotals {
  const { apps, floors: noted, day } = rawJson?.statedTotals ?? {}
  const floors = notedApps(noted)
  // The first form of the notes held one floor per total
  for (const [key, { total, food }] of Object.entries(notedTotals(day)) as Array<
    [TotalKey, StatedTotal]
  >) {
    const source = String(day[key].source)
    floors[source] = { [key]: { total, food }, ...floors[source] }
  }
  return { apps: notedApps(apps), floors }
}

interface Correction {
  source: string
  key: TotalKey
  amount: number
  isCovered: (item: any) => boolean
}

/** What each app corrects on its own food (rule 2), without the notes whose food is gone. */
function correctionsOf(day: Record<string, any>, apps: AppTotals): Correction[] {
  return Object.entries(apps).flatMap(([source, notes]) =>
    (Object.entries(notes) as Array<[TotalKey, StatedTotal]>).flatMap(([key, note]) => {
      const isCovered = (item: any) =>
        sourceOf(item) === source && (!note.covers || note.covers.includes(coverKeyOf(item)))
      const covered = mealsWith(day, isCovered)
      if (note.covers && itemsOf(covered).length === 0) return []

      let food = note.food ?? 0
      if (key === 'waterMl' && !note.covers) {
        // The first form counted the water assumed with this food
        const assumed = Object.values(assumedMealWater(covered)).reduce((sum, ml) => sum + ml, 0)
        food = Math.max(0, food - assumed)
      }
      const amount = note.total - food
      const left = explicitTotals(covered)[key]
      // One as large as the food that is left was about the food that is gone
      if (left < food && left + amount <= 0) return []
      return [{ source, key, amount, isCovered }]
    })
  )
}

/** The food whose water an app stated. */
const withStatedWater = (corrections: Correction[]) => {
  const ofWater = corrections.filter(({ key }) => key === 'waterMl')
  return (item: any) => ofWater.some(({ isCovered }) => isCovered(item))
}

/** The food that comes on top of a floor (rule 3), with what apps corrected on it. */
function beyondFloor(
  day: Record<string, any>,
  key: TotalKey,
  note: StatedTotal,
  corrections: Correction[]
): number {
  const isBeyond = (item: any) => isOwnFood(item) && !note.covers?.includes(coverKeyOf(item))
  const beyond = mealsWith(day, isBeyond)
  let amount = explicitTotals(beyond)[key]
  if (key === 'waterMl') {
    const assumed = assumedMealWater(beyond, withStatedWater(corrections))
    for (const [meal, ml] of Object.entries(assumed)) {
      if (!note.covers?.includes(meal)) amount += ml
    }
  }
  const items = itemsOf(beyond)
  for (const correction of corrections) {
    if (correction.key === key && items.some(correction.isCovered)) amount += correction.amount
  }
  return note.covers ? amount : amount - (note.food ?? 0)
}

/** The totals of a day from its foods and from what apps stated for it. */
export function dayTotals(
  day: Record<string, any>,
  stated = parseStatedTotals(day.rawJson)
): DayTotals {
  const corrections = correctionsOf(day, stated.apps)
  const all = recalculateNutritionTotals(day, withStatedWater(corrections))
  for (const { key, amount } of corrections) all[key] += amount

  const syncedMl = lastSyncedWaterMl(day.rawJson)
  if (syncedMl > 0) {
    all.waterMl = Math.max(all.waterMl, syncedMl + waterAddedToSync(itemsOf(day)))
  }
  for (const notes of Object.values(stated.floors)) {
    for (const [key, note] of Object.entries(notes) as Array<[TotalKey, StatedTotal]>) {
      all[key] = Math.max(all[key], note.total + beyondFloor(day, key, note, corrections))
    }
  }
  // Water set by hand is the whole amount of the day
  if (itemsOf(day).some((item) => item?.setsHydrationTotal)) {
    all.waterMl = recalculateNutritionTotals(day).waterMl
  }
  // Int columns
  all.calories = Math.round(all.calories)
  all.waterMl = Math.max(0, Math.round(all.waterMl))
  return all
}

/** Whether a stored total of the day says less than its food holds. */
export function holdsMoreThanStated(day: Record<string, any>): boolean {
  const held = recalculateNutritionTotals(day)
  return (Object.keys(held) as TotalKey[]).some(
    (key) => day[key] != null && held[key] - toNumber(day[key]) > 1
  )
}

interface CountedShare {
  key: TotalKey
  share: number
  isCovered: (item: any) => boolean
}

/** The day with a part of what these foods hold. */
function withShares<T extends Record<string, any>>(day: T, shares: CountedShare[]): T {
  const asCounted = (item: any) => {
    const changes: Record<string, unknown> = {}
    for (const { key, share, isCovered } of shares) {
      if (!isCovered(item)) continue
      if (key !== 'waterMl') {
        if (toNumber(item[key]) > 0) changes[key] = toNumber(item[key]) * share
        continue
      }
      const { fluidMl } = normalizeFluidFields(item)
      if (fluidMl > 0) Object.assign(changes, { fluidMl: fluidMl * share, noFluid: share === 0 })
    }
    return { ...item, ...changes }
  }
  return {
    ...day,
    ...Object.fromEntries(
      MEAL_KEYS.filter((meal) => Array.isArray(day[meal])).map((meal) => [
        meal,
        day[meal].map(asCounted)
      ])
    )
  }
}

/**
 * The day with each food holding what the day total counts of it, so that the foods add up to no
 * more than that total. Where an app states less than its own food holds, that food gives way
 * alike. A lower total that no note explains lowers all food. A higher total stays beside the food.
 */
export function withStatedAmounts<T extends Record<string, any>>(day: T): T {
  const corrections = correctionsOf(day, statedTotalsOf(day).apps)
  const isWaterSet = itemsOf(day).some((item) => item?.setsHydrationTotal)
  const ofApps = corrections
    .filter(({ key, amount }) => amount < 0 && !(key === 'waterMl' && isWaterSet))
    .map(({ key, amount, isCovered }) => {
      const held = explicitTotals(mealsWith(day, isCovered))[key]
      return { key, isCovered, share: held > 0 ? Math.max(0, held + amount) / held : 1 }
    })
  const isStatedWater = withStatedWater(corrections)
  const lowered = withShares(day, ofApps)
  const marked = {
    ...lowered,
    ...Object.fromEntries(
      Object.entries(mealsWith(lowered, () => true)).map(([meal, items]) => [
        meal,
        items.map((item) => (isStatedWater(item) ? { ...item, hasStatedWater: true } : item))
      ])
    )
  }

  const held = explicitTotals(marked)
  const unexplained = (Object.keys(held) as TotalKey[])
    // As in `recalculateTotalsAfterItemChange`, nothing stored says nothing about the food
    .filter((key) => toNumber(day[key]) > 0 && held[key] - toNumber(day[key]) > 1)
    .map((key) => ({ key, isCovered: () => true, share: toNumber(day[key]) / held[key] }))
  return withShares(marked, unexplained)
}

/**
 * The notes of a stored day that still explain its totals. Another total written since, such as
 * cleared water, replaces the note of its field.
 */
export function statedTotalsOf(day: Record<string, any> | null | undefined): StatedTotals {
  const stated = parseStatedTotals(day?.rawJson)
  if (!day) return stated
  const totals = dayTotals(day, stated)
  const current = (apps: AppTotals): AppTotals =>
    Object.fromEntries(
      Object.entries(apps).map(([source, notes]) => [
        source,
        Object.fromEntries(
          Object.entries(notes).filter(
            ([key]) => Math.abs(toNumber(day[key]) - totals[key as TotalKey]) <= 1
          )
        )
      ])
    )
  return { apps: current(stated.apps), floors: current(stated.floors) }
}

export const isStated = ({ apps, floors }: StatedTotals, key: string) =>
  [apps, floors].some((noted) => Object.values(noted).some((totals) => key in totals))

/** What Yazio reports for its part of a day beyond the values of its foods. */
export function beyondYazioFoods(day: Record<string, any>, total: number): StatedTotal {
  const covers = itemsOf(day)
    .filter((item) => sourceOf(item) === 'yazio')
    .map(coverKeyOf)
  // Yazio can report a day without naming any food
  return { total, food: 0, ...(covers.length ? { covers } : {}) }
}

/**
 * A synced day holds the total that Yazio reports, which can be more than the values of its foods:
 * a product that could not be looked up has none.
 */
function reportedBeyondFoods(stored: Record<string, any> | null): Partial<DayTotals> {
  const isReported =
    stored?.rawJson?.summary?.meals ||
    itemsOf(stored ?? {}).some((item) => item?.unresolved_product)
  if (!stored || !isReported) return {}
  const known = dayTotals(stored, statedTotalsOf(stored))
  const { waterMl: _water, ...nutrients } = known
  return Object.fromEntries(
    Object.entries(nutrients).map(([key, value]) => [key, toNumber(stored[key]) - value])
  )
}

/** The notes of a day after the upload of `source`, whose food is in `meals` already. */
export function withUploadedTotals(
  stored: Record<string, any> | null,
  meals: Record<string, any>,
  uploaded: Partial<Record<TotalKey, number>>,
  source: string,
  // Its former food is gone, and so is what it stated for it
  replacesFood = false
): StatedTotals {
  const { apps, floors } = statedTotalsOf(stored)
  const beyondFoods = reportedBeyondFoods(stored)
  let ofApp: AppTotals[string] = (!replacesFood && apps[source]) || {}
  let floorsOfApp: AppTotals[string] = (!replacesFood && floors[source]) || {}
  const others = { ...apps }

  const foodOfApp = itemsOf(meals).filter((item) => item?.source === source)
  const own = mealsWith(meals, isOwnFood)
  for (const [key, total] of Object.entries(uploaded) as Array<[TotalKey, number | undefined]>) {
    if (total === undefined) continue
    const beyond = beyondFoods[key] ?? 0
    if (beyond > 1) others.yazio = { ...others.yazio, [key]: beyondYazioFoods(meals, beyond) }

    // A glass of water that the app logged says nothing about its calories
    const foods = foodOfApp.filter(
      (item) => key === 'waterMl' || !isDrinkEntry(item) || holdsNutrients(item)
    )
    const { [key]: _former, ...otherTotals } = ofApp
    const { [key]: former, ...otherFloors } = floorsOfApp
    ofApp = otherTotals
    floorsOfApp = otherFloors
    if (foods.length > 0) {
      ofApp[key] = {
        total,
        food: explicitTotals({ snacks: foods.map(asUploaded) })[key],
        covers: foods.filter((item) => sourceOf(item) === source).map(coverKeyOf)
      }
    } else if (former?.covers) {
      // The app sends its growing total again, and still does not know what was logged since the first
      floorsOfApp[key] = { ...former, total }
    } else if (former) {
      const corrections = correctionsOf(meals, { ...others, [source]: ofApp })
      const held = beyondFloor(meals, key, { total, covers: [] }, corrections)
      floorsOfApp[key] = { total, food: Math.min(former.food ?? 0, held) }
    } else {
      floorsOfApp[key] = {
        total,
        covers: [
          ...itemsOf(own).map(coverKeyOf),
          ...(key === 'waterMl' ? Object.keys(assumedMealWater(own)) : [])
        ]
      }
    }
  }
  return {
    apps: { ...others, [source]: ofApp },
    floors: { ...floors, [source]: floorsOfApp }
  }
}

/**
 * Day totals after logged items were added, edited or deleted. Where nothing is noted, a stored
 * total can hold more than its items (a sync or an API upload without items), or less (an uploaded
 * total that corrects them); that difference is kept, per field.
 */
export function recalculateTotalsAfterItemChange(
  stored: Record<string, any>,
  mealChanges: Partial<Record<MealKey, any[]>>
): DayTotals {
  const before = recalculateNutritionTotals(stored)
  const totals = recalculateNutritionTotals({ ...stored, ...mealChanges })
  // Int columns: stored rounded, so their rounding is no surplus
  before.calories = Math.round(before.calories)
  before.waterMl = Math.round(before.waterMl)

  for (const key of Object.keys(totals) as TotalKey[]) {
    // Nothing stored is no total that says less than the items
    if (!(toNumber(stored[key]) > 0)) continue
    // An earlier form of the notes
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

  const stated = statedTotalsOf(stored)
  const noted = dayTotals({ ...stored, ...mealChanges }, stated)
  for (const key of Object.keys(totals) as TotalKey[]) {
    if (isStated(stated, key)) totals[key] = noted[key]
  }
  return totals
}
