import { MEAL_LINKED_WATER_ML } from './hydration'

type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks'

const MEAL_KEYS: MealKey[] = ['breakfast', 'lunch', 'dinner', 'snacks']
const OUNCE_TO_ML = 29.5735

function toNumber(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** Matches any of the words (or their plurals) as whole words. */
function wordPattern(words: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})s?(?![\\p{L}\\p{N}])`, 'u')
}

const BEVERAGE_WORDS = wordPattern([
  'water',
  'coffee',
  'espresso',
  'americano',
  'cappuccino',
  'latte',
  'mocha',
  'macchiato',
  'frappuccino',
  'frappe',
  'cold brew',
  'tea',
  'chai',
  'matcha',
  'rooibos',
  'kombucha',
  'kefir',
  'milk',
  'milkshake',
  'shake',
  'smoothie',
  'juice',
  'oj',
  'lemonade',
  'horchata',
  'soda',
  'cola',
  'coke',
  'pepsi',
  'sprite',
  'fanta',
  'ale',
  'tonic',
  'seltzer',
  'drink',
  'beverage',
  'electrolyte',
  'isotonic',
  'gatorade',
  'powerade',
  'liquid iv',
  'nuun',
  'red bull',
  'cocoa',
  'hot chocolate',
  'broth',
  'soup',
  'beer',
  'lager',
  'ipa',
  'stout',
  'wine',
  'prosecco',
  'champagne',
  'cider',
  'cocktail',
  'margarita',
  'vodka',
  'whisky',
  'whiskey',
  'gin',
  'rum'
])

// Common drinks in the other app languages. German, Dutch and Hungarian join words
// ("Orangensaft", "narancslé"), and Japanese and Chinese have no spaces, so these match the end of a word or name.
const TRANSLATED_BEVERAGE_PATTERN = new RegExp(
  `(?:${[
    // de, nl
    'wasser|kaffee|tee|milch|saft|schorle|limonade|bier|wein|suppe|brühe|getränk',
    'koffie|thee|melk|(?<!\\p{L})sap|sinaasappelsap|appelsap|wijn|soep|bouillon|frisdrank',
    // es, fr, it
    'agua|café|(?<!\\p{L})té|leche|zumo|jugo|refresco|cerveza|vino|sopa|batido|bebida',
    '(?<!\\p{L})eau|(?<!\\p{L})thé|(?<!\\p{L})lait|(?<!\\p{L})jus|bière|(?<!\\p{L})vin|soupe|boisson',
    'acqua|caffè|(?<!\\p{L})tè|latte|succo|birra|brodo|zuppa|bevanda|frullato',
    // hu, ru
    'víz|kávé|tea|tej|(?<!\\p{L})lé|narancslé|almalé|gyümölcslé|(?<!\\p{L})sör|(?<!\\p{L})bor|leves|turmix|üdítő',
    'вода|кофе|чай|молоко|(?<!\\p{L})сок|пиво|вино|суп|бульон|напиток|квас'
  ].join('|')})(?!\\p{L})|(?:水|茶|咖啡|コーヒー|ジュース|牛乳|牛奶|果汁|啤酒|ビール|汤|スープ)$`,
  'u'
)

// Foods whose name mentions a drink without being one
const SOLID_FOOD_WORDS = wordPattern([
  'bar',
  'cake',
  'cookie',
  'candy',
  'cheese',
  'chestnut',
  'bean',
  'powder',
  'milk chocolate',
  'steak',
  'sauce',
  'vinegar',
  'braised',
  'marinated',
  'rubbed',
  'battered',
  'in water'
])

/** A plain "oz" is a weight unless the item is a drink. */
function isBeverage(item: Record<string, any>): boolean {
  if (item.entryType === 'HYDRATION') return true
  // What a drink is made with does not make it solid: "tea with milk powder"
  const name = String(item.name || '')
    .toLowerCase()
    .split(/ with /)[0]!
  if (SOLID_FOOD_WORDS.test(name)) return false
  return BEVERAGE_WORDS.test(name) || TRANSLATED_BEVERAGE_PATTERN.test(name)
}

function parseFluidMlFromQuantity(quantity: string, beverage: boolean): number {
  const normalized = quantity.toLowerCase()
  const match = normalized.match(
    /\b(\d+(?:\.\d+)?)\s*(ml|l|oz|fl\s?oz|liter|liters|litre|litres|milliliter|milliliters|millilitre|millilitres|ounce|ounces)\b/
  )
  if (!match) return 0

  const value = toNumber(match[1])
  const unit = match[2]
  if (!value || !unit) return 0

  if (
    unit === 'ml' ||
    unit === 'milliliter' ||
    unit === 'milliliters' ||
    unit === 'millilitre' ||
    unit === 'millilitres'
  )
    return value
  if (
    unit === 'l' ||
    unit === 'liter' ||
    unit === 'liters' ||
    unit === 'litre' ||
    unit === 'litres'
  )
    return value * 1000
  if (!beverage && !unit.startsWith('fl')) return 0
  return value * OUNCE_TO_ML
}

function parseFluidMlFromAmountAndUnit(item: Record<string, any>): number {
  const amount = toNumber(item.amount)
  const unit = String(item.unit || '')
    .toLowerCase()
    .trim()

  if (!amount || !unit) return 0
  if (
    unit === 'ml' ||
    unit === 'milliliter' ||
    unit === 'milliliters' ||
    unit === 'millilitre' ||
    unit === 'millilitres'
  )
    return amount
  if (
    unit === 'l' ||
    unit === 'liter' ||
    unit === 'liters' ||
    unit === 'litre' ||
    unit === 'litres'
  )
    return amount * 1000
  if (unit === 'fl oz' || unit === 'floz') return amount * OUNCE_TO_ML
  if (unit === 'oz' || unit === 'ounce' || unit === 'ounces')
    return isBeverage(item) ? amount * OUNCE_TO_ML : 0

  return 0
}

function inferFluidMl(item: Record<string, any>): number {
  // A correction said this item holds no fluid
  if (item.noFluid) return 0

  const explicit = toNumber(item.fluidMl) || toNumber(item.water_ml) || toNumber(item.waterMl) || 0
  if (explicit > 0) return explicit

  const fromAmountUnit = parseFluidMlFromAmountAndUnit(item)
  if (fromAmountUnit > 0) return fromAmountUnit

  const quantity = String(item.quantity || '')
  const fromQuantity = quantity ? parseFluidMlFromQuantity(quantity, isBeverage(item)) : 0
  return fromQuantity
}

const NON_ALCOHOLIC_PATTERN = /non-alcoholic|alcohol free|(?<![\d.])0\.0(?![\d.])/
const ALCOHOL_WORDS = wordPattern(['beer', 'wine', 'vodka', 'whisky', 'whiskey', 'gin', 'rum'])
const COFFEE_TEA_WORDS = wordPattern(['coffee', 'espresso', 'tea', 'cappuccino', 'latte'])

function inferHydrationFactor(item: Record<string, any>): number {
  if (item.entryType === 'HYDRATION') return 1

  const name = String(item.name || '')
    .toLowerCase()
    .trim()

  if (!name) return 1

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

  // A SET hydration total already includes what was logged before it. The marks only
  // count while the SET entry still exists, so deleting it restores normal totals.
  const hasSetTotal = MEAL_KEYS.some((meal) =>
    ((nutrition[meal] as any[]) || []).some((item) => item?.setsHydrationTotal)
  )
  const isCoveredBySetTotal = (item: any) => hasSetTotal && item?.coveredByHydrationTotal === true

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

  // Add scalar bonuses for each meal that has entries but NO explicit hydration items.
  // This avoids double counting when a user explicitly logs water/coffee with their meal.
  let mealsWithoutExplicitHydration = 0
  for (const meal of MEAL_KEYS) {
    const items = (nutrition[meal] as any[]) || []
    if (items.length > 0) {
      const hasExplicitHydration = items.some(
        (item) => isCoveredBySetTotal(item) || isHydrationLikeItem(item)
      )
      if (!hasExplicitHydration) {
        mealsWithoutExplicitHydration++
      }
    }
  }

  waterMl += mealsWithoutExplicitHydration * MEAL_LINKED_WATER_ML

  return { calories, protein, carbs, fat, fiber, sugar, waterMl }
}
