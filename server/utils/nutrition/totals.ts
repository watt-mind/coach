import { findVolumes, parseQuantity, volumeOfUnit } from '../../../shared/food-portion'
import { calculateMacroTargetCalories } from '../nutrition-domain/energy'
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

const NUTRIENT_KEYS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const

/** A total that holds for the day beside what its foods add up to. */
interface StatedTotal {
  total: number
  /** What the food it was about held when it was stated: only in the first form of the notes. */
  food?: number
  /**
   * The foods it was about, by `foodKeyOf`, and for water the meals whose assumed water it
   * includes. Missing in the first form of the notes: then the amount in `food` is within it.
   */
  covers?: string[]
}

/** What an app stated for its foods: for each, by `foodKeyOf`, the uploaded and the stated amount. */
interface StatedFoods {
  foods: Record<string, [uploaded: number, stated: number]>
  /** Water beyond what the foods hold. It was drunk beside them and stays when one is deleted. */
  beyond?: number
  /** The sources whose floors, by rule 3, include the water beyond. Missing in older notes. */
  within?: string[]
}

type PerSource<T> = Record<string, Partial<Record<TotalKey, T>>>

/**
 * What the totals of a day follow from, noted in `rawJson.statedTotals`:
 *
 * 1. Every food counts with its own values.
 * 2. A total that an app states along with food of its own is shared out over that food, and says
 *    nothing about other food: the app does not know it. A share is about what the app uploaded,
 *    so an edit of the athlete counts on top. It ends with its food, but for water that the food
 *    does not hold.
 * 3. A total that an app states without any food of its own is a floor for the day. The food of
 *    that moment and imported food may be the same, so they count within the floor. Food logged or
 *    uploaded later comes on top. Each app has its own floor, and the highest one counts.
 *
 * Water that an app states beyond its foods counts within a floor, or on top of it, as those foods do.
 * That stays so when they are deleted.
 *
 * Water is assumed once with a meal, and not where an app stated the water of food in it.
 *
 * `dayTotals` works out the result from the foods and these notes alone, so the order of uploads,
 * syncs and edits does not matter. A stored total that differs from it (a day without notes, or
 * a total written since) is carried along as before.
 */
export interface StatedTotals {
  /** Per source of food, rule 2. For a food provider, what it reports beyond its foods. */
  apps: PerSource<StatedFoods | StatedTotal>
  /** Per source, rule 3. */
  floors: PerSource<StatedTotal>
  /**
   * Per source, what it stated or uploaded for foods that the athlete deleted here. Its next total
   * can still include them.
   */
  gone: PerFood
}

type PerFood = Record<string, Record<string, Partial<Record<TotalKey, number>>>>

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

/**
 * Whether an upload stored this item as `manual`, as all but those of OAuth apps did before API keys
 * had a source of their own. Food logged by hand has that source too, but it has always held an
 * amount or fluid fields, and never the meal as an app names it. An uploaded item that was edited
 * here can look the same: then it stays, as food of the athlete.
 */
export function isUnnamedUpload(item: any): boolean {
  if (item?.source !== 'manual') return false
  if (item.uploadedAs || 'meal' in item) return true
  return !['fluidMl', 'amount', 'unit'].some((field) => field in item)
}

const isProviderSource = (source: string | null) => source === 'yazio' || source === 'fitbit'

/** Food logged or uploaded here, and what the athlete put in the place of imported food. */
const isOwnFood = (item: any) => !isProviderSource(item?.source ?? null)

/** Old food can lack an ID. */
const foodKeyOf = (item: any): string => item?.id ?? `${item?.name}|${item?.logged_at}`

/** What the app sent for a food, without the edits made here. */
const asUploaded = (item: any) => {
  const sent = item?.uploadedValues ?? item?.uploadedAs
  return sent ? { ...sent, source: item.source } : item
}

/** Without assumed water. */
const explicitTotals = (day: Record<string, any>) => recalculateNutritionTotals(day, () => true)

const sumOf = (amounts: number[]) => amounts.reduce((sum, amount) => sum + amount, 0)

/** The mark that `withStatedAmounts` gives food whose energy an app stated. It is never stored. */
const hasStatedCalories = (item: any): boolean => item?.hasStatedCalories === true

/**
 * Only in an upload is a zero a figure. Importers write 0 for one that their service leaves out, and
 * so does the form of a food for calories that the athlete did not fill in.
 */
const statesCalories = (item: any): boolean =>
  hasStatedCalories(item) ||
  toNumber(item?.calories) !== 0 ||
  (item?.calories != null && (isUploadSource(sourceOf(item)) || isUnnamedUpload(item)))

/** The energy of a logged item, from its macros where nobody states any. */
export const itemKcal = (item: any): number =>
  statesCalories(item)
    ? toNumber(item.calories)
    : calculateMacroTargetCalories(
        toNumber(item?.carbs),
        toNumber(item?.protein),
        toNumber(item?.fat)
      )

/** A food as it is stored when an app sends it: with the energy of its macros if it states none. */
export function withDerivedCalories<T extends Record<string, any>>(item: T): T {
  if (item.calories != null) return item
  const calories = itemKcal(item)
  return calories > 0 ? { ...item, calories } : item
}

const explicitAmount = (item: any, key: TotalKey): number =>
  key === 'waterMl' ? getItemHydrationContributionMl(item || {}) : toNumber(item?.[key])

/** What a food holds, for a total that an app states about it. */
const heldAmount = (item: any, key: TotalKey): number =>
  key === 'calories' ? itemKcal(item) : explicitAmount(item, key)

const isObject = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object'

const isStatedFoods = (note: any): note is StatedFoods => isObject(note?.foods)

const isStatedTotal = (note: any): note is StatedTotal =>
  Number.isFinite(note?.total) && (Number.isFinite(note.food) || Array.isArray(note.covers))

function mapNotes<T, R>(
  notes: unknown,
  change: (note: T, key: TotalKey, source: string) => R | null
): PerSource<R> {
  const ofSource = (source: string, ofKeys: unknown) =>
    Object.fromEntries(
      Object.entries(isObject(ofKeys) ? ofKeys : {}).flatMap(([key, note]) => {
        const changed = change(note, key as TotalKey, source)
        return changed === null ? [] : [[key, changed]]
      })
    )
  return Object.fromEntries(
    Object.entries(isObject(notes) ? notes : {}).map(([source, ofKeys]) => [
      source,
      ofSource(source, ofKeys)
    ])
  )
}

/** Shares `total` out by these amounts, or alike where they are all zero. */
function sharesOf(total: number, amounts: number[]): number[] {
  const sum = sumOf(amounts)
  return amounts.map((amount) =>
    sum > 0 ? total * (amount / sum) : total / Math.max(1, amounts.length)
  )
}

/** Shares `total` out over foods that hold `held` and that the app is known to say `said` of. */
function statedFoods(
  items: any[],
  key: TotalKey,
  total: number,
  held: number[],
  said = held
): StatedFoods {
  const beyond = key === 'waterMl' ? Math.max(0, total - sumOf(said)) : 0
  const shares = sharesOf(total - beyond, said)
  return {
    foods: Object.fromEntries(
      items.map((item, index) => [foodKeyOf(item), [held[index]!, shares[index]!]])
    ),
    ...(beyond > 0 ? { beyond } : {})
  }
}

/** An older note, which held one total for all of its foods, shared out over those that are left. */
function sharedOut(
  day: Record<string, any>,
  source: string,
  key: TotalKey,
  note: StatedTotal
): StatedFoods | null {
  const covered = mealsWith(
    day,
    (item) =>
      sourceOf(item) === source &&
      (source !== 'manual' || isUnnamedUpload(item)) &&
      (!note.covers || note.covers.includes(foodKeyOf(item)))
  )
  const items = itemsOf(covered)
  if (!items.length) return null

  let food = note.food ?? 0
  if (key === 'waterMl' && !note.covers) {
    // The first form counted the water assumed with this food
    food = Math.max(0, food - sumOf(Object.values(assumedMealWater(covered))))
  }
  const amount = note.total - food
  const left = explicitTotals(covered)[key]
  // One as large as the food that is left was about the food that is gone
  if (left < food && left + amount <= 0) return null
  // About what the foods hold now: an edit has changed the total of the day by its amount already
  const held = items.map((item) => heldAmount(item, key))
  return statedFoods(items, key, left + amount, held)
}

/** Without the shares of foods that the day does not hold any more. */
function sharesOnDay(day: Record<string, any>, apps: StatedTotals['apps']): StatedTotals['apps'] {
  const items = itemsOf(day)
  return mapNotes(apps, (note: StatedFoods | StatedTotal, _key, source) => {
    if (!isStatedFoods(note)) return note
    const onDay = new Set(items.filter((item) => item?.source === source).map(foodKeyOf))
    const left = Object.entries(note.foods).filter(([food]) => onDay.has(food))
    return left.length || note.beyond ? { ...note, foods: Object.fromEntries(left) } : null
  })
}

function parseStatedTotals(day: Record<string, any> | null | undefined): StatedTotals {
  const { apps, floors: noted, gone, day: firstFloors } = day?.rawJson?.statedTotals ?? {}
  const floors = mapNotes(noted, (note) => (isStatedTotal(note) ? note : null))
  // The first form of the notes held one floor per total
  for (const [key, note] of Object.entries(isObject(firstFloors) ? firstFloors : {})) {
    if (!isStatedTotal(note)) continue
    const source = String((note as any).source)
    floors[source] = { [key]: { total: note.total, food: note.food }, ...floors[source] }
  }
  return {
    apps: sharesOnDay(
      day ?? {},
      mapNotes(apps, (note, key, source) => {
        if (isStatedFoods(note)) return note
        if (!isStatedTotal(note)) return null
        return isProviderSource(source) ? note : sharedOut(day!, source, key, note)
      })
    ),
    floors,
    gone: isObject(gone) ? gone : {}
  }
}

/**
 * Whether the day still has notes that held one total for all foods of an app. They are shared out
 * by what the foods hold, so an edit has to be stored with the shares from before it.
 */
export const hasOlderNotes = (rawJson: any): boolean =>
  Object.entries(rawJson?.statedTotals?.apps ?? {}).some(
    ([source, notes]) =>
      !isProviderSource(source) && Object.values(notes ?? {}).some((note) => !isStatedFoods(note))
  )

/** What a food counts for, where its app states another amount than it uploaded. */
function countedAmount(held: number, [uploaded, stated]: [number, number]): number {
  // An increase by the athlete counts on top, and a smaller portion takes its part of the share
  return held < uploaded ? stated * (held / uploaded) : held + stated - uploaded
}

const statedPair = (stated: StatedTotals, item: any, key: TotalKey) => {
  const note = stated.apps[sourceOf(item) ?? '']?.[key]
  return isStatedFoods(note) ? note.foods[foodKeyOf(item)] : undefined
}

function amountOf(stated: StatedTotals, item: any, key: TotalKey): number {
  const pair = statedPair(stated, item, key)
  return pair ? countedAmount(heldAmount(item, key), pair) : explicitAmount(item, key)
}

/** Whether water that an app stated beyond its foods comes on top of the floor of this source. */
function isBesideFloor(water: StatedFoods, source: string, floor: StatedTotal): boolean {
  if (water.within) return !water.within.includes(source)
  const foods = Object.keys(water.foods)
  return foods.length > 0 && !foods.some((food) => floor.covers?.includes(food))
}

/** The totals of a day from its foods and from what apps stated for it. */
export function dayTotals(day: Record<string, any>, stated = parseStatedTotals(day)): DayTotals {
  const items = itemsOf(day)
  const assumedWater = Object.entries(
    assumedMealWater(day, (item) => Boolean(statedPair(stated, item, 'waterMl')))
  )
  const all = recalculateNutritionTotals({})
  for (const key of Object.keys(all) as TotalKey[]) {
    all[key] = sumOf(items.map((item) => amountOf(stated, item, key)))
    if (key === 'waterMl') all[key] += sumOf(assumedWater.map(([, ml]) => ml))

    for (const [source, notes] of Object.entries(stated.apps)) {
      const note = notes[key]
      if (isStatedFoods(note)) all[key] += note.beyond ?? 0
      if (!note || isStatedFoods(note)) continue
      const isLeft =
        !note.covers ||
        items.some((item) => sourceOf(item) === source && note.covers!.includes(foodKeyOf(item)))
      if (isLeft) all[key] += note.total - (note.food ?? 0)
    }
  }

  const syncedMl = lastSyncedWaterMl(day.rawJson)
  if (syncedMl > 0) all.waterMl = Math.max(all.waterMl, syncedMl + waterAddedToSync(items))

  for (const [source, notes] of Object.entries(stated.floors)) {
    for (const [key, note] of Object.entries(notes) as Array<[TotalKey, StatedTotal]>) {
      const isBeyond = (food: string) => !note.covers?.includes(food)
      const beyond =
        sumOf(
          items
            .filter((item) => isOwnFood(item) && isBeyond(foodKeyOf(item)))
            .map((item) => amountOf(stated, item, key))
        ) +
        (key === 'waterMl'
          ? sumOf(assumedWater.filter(([meal]) => isBeyond(meal)).map(([, ml]) => ml))
          : 0)
      const besideFoods = Object.values(stated.apps).map((ofApp) => {
        const water = ofApp[key]
        if (!isStatedFoods(water) || !water.beyond) return 0
        return isBesideFloor(water, source, note) ? water.beyond : 0
      })
      const within = note.covers ? 0 : (note.food ?? 0)
      all[key] = Math.max(all[key], note.total + Math.max(0, beyond + sumOf(besideFoods) - within))
    }
  }
  // Water set by hand is the whole amount of the day
  if (items.some((item) => item?.setsHydrationTotal)) {
    all.waterMl = recalculateNutritionTotals(day).waterMl
  }
  // Shares of a total add up to it but for the last digits
  for (const key of Object.keys(all) as TotalKey[]) all[key] = Math.round(all[key] * 1e6) / 1e6
  // Int columns
  all.calories = Math.round(all.calories)
  all.waterMl = Math.max(0, Math.round(all.waterMl))
  return all
}

/**
 * Whether the notes in `rawJson` can change what a food of the day counts for: an app can state
 * totals for its own food, and a stored total can say less than the food holds.
 */
export function canCountDifferently(day: Record<string, any>): boolean {
  if (itemsOf(day).some((item) => isUploadSource(item?.source) || isUnnamedUpload(item))) {
    return true
  }
  const held = recalculateNutritionTotals(day)
  return (Object.keys(held) as TotalKey[]).some(
    (key) => day[key] != null && held[key] - toNumber(day[key]) > 1
  )
}

/** A food with a part of what it holds. */
function withShare(item: any, key: TotalKey, share: number) {
  if (key !== 'waterMl') {
    return toNumber(item?.[key]) > 0 ? { ...item, [key]: toNumber(item[key]) * share } : item
  }
  const { fluidMl } = normalizeFluidFields(item)
  return fluidMl > 0 ? { ...item, fluidMl: fluidMl * share, noFluid: share === 0 } : item
}

/**
 * The day with each food holding what the day total counts of it, so that the foods add up to no
 * more than that total. A lower total that no note explains lowers all food. What a floor or a food
 * provider adds stays beside the food, and so does water that an app states beyond its food: it
 * does not say when that was drunk.
 */
export function withStatedAmounts<T extends Record<string, any>>(day: T): T {
  const stated = statedTotalsOf(day)
  const isWaterSet = itemsOf(day).some((item) => item?.setsHydrationTotal)
  const withFood = (food: Record<string, any>, change: (item: any) => any) => ({
    ...food,
    ...Object.fromEntries(
      MEAL_KEYS.filter((meal) => Array.isArray(food[meal])).map((meal) => [
        meal,
        food[meal].map(change)
      ])
    )
  })
  const counted = withFood(day, (item) => {
    let changed = item
    for (const key of NUTRIENT_KEYS) {
      if (statedPair(stated, item, key)) {
        changed = { ...changed, [key]: amountOf(stated, item, key) }
        if (key === 'calories') changed.hasStatedCalories = true
      }
    }
    if (!statedPair(stated, item, 'waterMl')) return changed
    const held = explicitAmount(item, 'waterMl')
    const ml = amountOf(stated, item, 'waterMl')
    if (ml < held && !isWaterSet) changed = withShare(changed, 'waterMl', ml / held)
    return { ...changed, hasStatedWater: true }
  })

  const held = explicitTotals(counted)
  const unexplained = (Object.keys(held) as TotalKey[]).filter(
    // As in `recalculateTotalsAfterItemChange`, nothing stored says nothing about the food
    (key) => toNumber(day[key]) > 0 && held[key] - toNumber(day[key]) > 1
  )
  return withFood(counted, (item) =>
    unexplained.reduce((food, key) => withShare(food, key, toNumber(day[key]) / held[key]), item)
  ) as T
}

/**
 * The notes of a stored day that still explain its totals. Another total written since, such as
 * cleared water, replaces the note of its field.
 */
export function statedTotalsOf(day: Record<string, any> | null | undefined): StatedTotals {
  const stated = parseStatedTotals(day)
  if (!day) return stated
  const totals = dayTotals(day, stated)
  const current = <T>(note: T, key: TotalKey) =>
    Math.abs(toNumber(day[key]) - totals[key]) <= 1 ? note : null
  return {
    apps: mapNotes(stated.apps, current<StatedFoods | StatedTotal>),
    floors: mapNotes(stated.floors, current<StatedTotal>),
    gone: stated.gone
  }
}

export const isStated = ({ apps, floors }: StatedTotals, key: string) =>
  [apps, floors].some((noted) => Object.values(noted).some((totals) => key in totals))

/** What Yazio reports for its part of a day beyond the values of its foods. */
export function beyondYazioFoods(day: Record<string, any>, total: number): StatedTotal {
  const covers = itemsOf(day)
    .filter((item) => sourceOf(item) === 'yazio')
    .map(foodKeyOf)
  // Yazio can report a day without naming any food
  return { total, food: 0, ...(covers.length ? { covers } : {}) }
}

/**
 * A synced day holds the total that Yazio reports, which can be more than the values of its foods:
 * a product that could not be looked up has none. What no note says of it yet.
 */
export function reportedBeyondFoods(stored: Record<string, any> | null): Partial<DayTotals> {
  const isReported =
    stored?.rawJson?.summary?.meals ||
    itemsOf(stored ?? {}).some((item) => item?.unresolved_product)
  if (!stored || !isReported) return {}
  const known = dayTotals(stored, statedTotalsOf(stored))
  return Object.fromEntries(
    NUTRIENT_KEYS.map((key) => [key, toNumber(stored[key]) - known[key]] as const).filter(
      ([, beyond]) => beyond > 1
    )
  )
}

/** What the app of a food said that it holds: the share of its total, else what it uploaded. */
const saidByApp = (stated: StatedTotals, item: any, key: TotalKey): number => {
  const uploaded = heldAmount(asUploaded(item), key)
  const note = stated.apps[item?.source ?? '']?.[key]
  const pair = isStatedFoods(note) ? note.foods[foodKeyOf(item)] : undefined
  return pair ? countedAmount(uploaded, pair) : uploaded
}

/** Only the next upload looks them up, as with `deletedEntries`. */
const MAX_GONE_FOODS = 50

/** The notes of a day after the athlete deleted these foods. */
export function withoutDeletedFoods(day: Record<string, any>, deleted: any[]): StatedTotals {
  const stated = statedTotalsOf(day)
  const gone: PerFood = { ...stated.gone }
  for (const item of deleted) {
    if (!isUploadSource(item?.source) && !isUnnamedUpload(item)) continue
    const said = (['waterMl', ...NUTRIENT_KEYS] as TotalKey[])
      .map((key) => [key, saidByApp(stated, item, key)] as const)
      .filter(([, amount]) => amount > 0)
    if (!said.length) continue
    gone[item.source] = Object.fromEntries(
      [
        ...Object.entries(gone[item.source] ?? {}),
        [foodKeyOf(item), Object.fromEntries(said)] as const
      ].slice(-MAX_GONE_FOODS)
    )
  }
  return { ...stated, gone }
}

/** The part of the total of an app that is about foods which are still there. */
function withoutGoneFoods(
  total: number,
  key: TotalKey,
  held: number,
  gone: PerFood[string],
  resent: any[]
): number {
  const resentKeys = new Set(resent.map(foodKeyOf))
  const amountIn = (food: string) => gone[food]?.[key]
  const ofResent = resent.map((item) => amountIn(foodKeyOf(item)) ?? heldAmount(item, key))
  const ofOthers = Object.keys(gone)
    .filter((food) => !resentKeys.has(food))
    .map((food) => amountIn(food) ?? 0)
  const left = total - sumOf(ofResent)
  // An app that sends no food along can know of the deletion or not: the nearer sum tells
  const others = sumOf(ofOthers)
  return Math.max(0, left > held + others / 2 ? left - others : left)
}

/** The notes of apps, with the water that they state beyond their foods within a new floor. */
const withinFloor = (apps: StatedTotals['apps'], ofKey: TotalKey, source: string) =>
  mapNotes(apps, (note: StatedFoods | StatedTotal, key) =>
    key === ofKey && isStatedFoods(note) && note.beyond && note.within
      ? { ...note, within: [...new Set([...note.within, source])] }
      : note
  )

/** The notes of apps after the floor of a source went over to another one. */
export const withRenamedFloor = (apps: StatedTotals['apps'], from: string, to: string) =>
  mapNotes(apps, (note: StatedFoods | StatedTotal) =>
    isStatedFoods(note) && note.within
      ? { ...note, within: note.within.map((source) => (source === from ? to : source)) }
      : note
  )

/** The notes of a day after the upload of `source`, whose food is in `meals` already. */
export function withUploadedTotals(
  stored: Record<string, any> | null,
  meals: Record<string, any>,
  uploaded: Partial<Record<TotalKey, number>>,
  source: string,
  {
    resent = [],
    inPlaceOf = new Map()
  }: {
    /** Foods of this upload that the athlete has deleted, and that stay so. */
    resent?: any[]
    /** The former IDs of foods that the app sent anew, by their new ones. */
    inPlaceOf?: Map<string, string>
  } = {}
): StatedTotals {
  const former = statedTotalsOf(stored)
  const sentAnew = new Map([...inPlaceOf].map(([id, before]) => [before, id]))
  const stated: StatedTotals = {
    apps: { ...former.apps, [source]: { ...former.apps[source] } },
    floors: mapNotes(former.floors, (note: StatedTotal) => {
      if (!note.covers) return note
      return { ...note, covers: note.covers.map((food) => sentAnew.get(food) ?? food) }
    }),
    gone: former.gone
  }
  const beyondFoods = reportedBeyondFoods(stored)
  const foodOfApp = itemsOf(meals).filter((item) => item?.source === source)
  const own = mealsWith(meals, isOwnFood)
  for (const [key, total] of Object.entries(uploaded) as Array<[TotalKey, number | undefined]>) {
    if (total === undefined) continue
    const beyond = beyondFoods[key]
    if (beyond) {
      stated.apps.yazio = { ...stated.apps.yazio, [key]: beyondYazioFoods(meals, beyond) }
    }

    // A glass of water that the app logged says nothing about its calories
    const foods = foodOfApp.filter(
      (item) => key === 'waterMl' || !isDrinkEntry(item) || holdsNutrients(item)
    )
    const said = foods.map((item) => saidByApp(former, item, key))
    const gone = former.gone[source] ?? {}
    const left = withoutGoneFoods(total, key, sumOf(said), gone, resent)
    const { [key]: before, ...otherTotals } = stated.apps[source]!
    const { [key]: floor, ...otherFloors } = stated.floors[source] ?? {}
    const ofApp: PerSource<StatedFoods | StatedTotal>[string] = otherTotals
    const floorsOfApp: PerSource<StatedTotal>[string] = otherFloors
    stated.apps[source] = ofApp
    stated.floors[source] = floorsOfApp
    if (foods.length > 0 || (isStatedFoods(before) && before.beyond)) {
      const held = foods.map((item) => heldAmount(asUploaded(item), key))
      const note = statedFoods(foods, key, left, held, said)
      ofApp[key] = note
      if (note.beyond) {
        const former = isStatedFoods(before) && before.beyond ? before : note
        note.within = Object.entries(stated.floors)
          .filter(([other, floors]) => floors[key] && !isBesideFloor(former, other, floors[key]))
          .map(([other]) => other)
      }
    } else if (left < 1e-6 && total > 0) {
      // All of it was about food that the athlete deleted
    } else if (floor?.covers) {
      // The app sends its growing total again, and still does not know what was logged since the first
      floorsOfApp[key] = { ...floor, total: left }
    } else {
      const assumed = key === 'waterMl' ? assumedMealWater(own) : {}
      const held = sumOf(itemsOf(own).map((item) => amountOf(stated, item, key)))
      floorsOfApp[key] = floor
        ? { total: left, food: Math.min(floor.food ?? 0, held + sumOf(Object.values(assumed))) }
        : { total: left, covers: [...itemsOf(own).map(foodKeyOf), ...Object.keys(assumed)] }
      if (!floor) stated.apps = withinFloor(stated.apps, key, source)
    }
  }
  return { ...stated, apps: sharesOnDay(meals, stated.apps) }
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
