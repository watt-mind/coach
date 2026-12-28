import en from '../../../app/i18n/en/nutrition.json' with { type: 'json' }
import {
  AMOUNT_PATTERN,
  AMOUNT_START,
  findVolumes,
  parseAmount,
  volumeOfUnit
} from '../../../shared/food-portion'

export const PASSIVE_REHYDRATION_START_HOUR = 7
export const PASSIVE_REHYDRATION_END_HOUR = 21
export const PASSIVE_REHYDRATION_ML_PER_HOUR = 200
export const NO_EXERCISE_DEBT_DECAY_ML_PER_HOUR = 100
export const MEAL_LINKED_WATER_ML = 400
export const HYDRATION_DEBT_FLUSH_THRESHOLD_ML = 3000
export const HYDRATION_DEBT_NUDGE_THRESHOLD_ML = 2000
export const INTRA_WORKOUT_TARGET_ML_PER_HOUR = 700

/**
 * How much fluid the athlete should have taken by this point in an in-session window.
 *
 * The window's own `targetFluid` comes from their sweat rate and the session's temperature, so it
 * is prorated in preference to the flat per-hour constant. Falling back on the constant keeps this
 * usable for windows that carry no fluid target.
 */
export function getIntraWorkoutFluidTargetByNowMl(
  window: { targetFluid?: number | null; startTime?: string | Date; endTime?: string | Date },
  elapsedHours: number
): number {
  const elapsed = Math.max(0, Number(elapsedHours) || 0)
  const windowFluidMl = Number(window?.targetFluid || 0)

  const start = window?.startTime ? new Date(window.startTime).getTime() : NaN
  const end = window?.endTime ? new Date(window.endTime).getTime() : NaN
  const totalHours = Number.isFinite(start) && Number.isFinite(end) ? (end - start) / 3600000 : 0

  if (windowFluidMl > 0 && totalHours > 0) {
    return Math.round(windowFluidMl * Math.min(1, elapsed / totalHours))
  }

  return Math.round(elapsed * INTRA_WORKOUT_TARGET_ML_PER_HOUR)
}

/**
 * The fluid debt right now, out of a simulated wave that also covers the rest of the day.
 *
 * The simulation clears the debt at its first step after a reset, so a reset since the last step
 * is applied here.
 */
export function getCurrentHydrationDebtMl(
  points: Array<{ timestamp: number; fluidDeficit: number }>,
  now: Date,
  hydrationResetAt?: Date | string | null
): number {
  const nowMs = now.getTime()
  const current = [...points].reverse().find((point) => point.timestamp <= nowMs)
  if (!current) return 0

  const resetMs = hydrationResetAt ? new Date(hydrationResetAt).getTime() : NaN
  if (resetMs > current.timestamp && resetMs <= nowMs) return 0

  return Math.max(0, current.fluidDeficit)
}

export type HydrationRingStatus = 'green' | 'yellow' | 'red'

export function getHydrationRingStatus(hydrationDebtMl: number): HydrationRingStatus {
  if (hydrationDebtMl > 1500) return 'red'
  if (hydrationDebtMl > 500) return 'yellow'
  return 'green'
}

export type HydrationAdviceLevel = 'optimal' | 'moderate' | 'high' | 'severe'

/** Returns the hydration advice tier — higher debt maps to more urgent tiers. */
export function getHydrationAdviceLevel(debtMl: number): HydrationAdviceLevel {
  if (debtMl > HYDRATION_DEBT_NUDGE_THRESHOLD_ML) return 'severe'
  if (debtMl > 1500) return 'high'
  if (debtMl > 500) return 'moderate'
  return 'optimal'
}

/** Server-side strategy summary fragment for hydration debt. */
export function getHydrationAdviceSummary(
  debtMl: number,
  text: Record<
    'strategy_hydration_severe' | 'strategy_hydration_high' | 'strategy_hydration_moderate',
    string
  > = en
): string | null {
  const level = getHydrationAdviceLevel(debtMl)
  const amount = String(Math.round(debtMl))
  if (level === 'severe') {
    return ` ${text.strategy_hydration_severe.replace('{amount}', amount)}`
  }
  if (level === 'high') {
    return ` ${text.strategy_hydration_high}`
  }
  if (debtMl > 1000) {
    return ` ${text.strategy_hydration_moderate.replace('{amount}', amount)}`
  }
  return null
}

/** Matches any of the words (or their plurals) as whole words. */
export function wordPattern(words: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})s?(?![\\p{L}\\p{N}])`, 'u')
}

// The common drinks in the other languages of the app. German joins its words, as in
// "Mineralwasser"; "Schwein" keeps the wines from being matched that way.
const COFFEE_TEA = [
  'coffee',
  'espresso',
  'tea',
  'cappuccino',
  'latte',
  'kaffee',
  'café',
  'caffè',
  // Not the adjectives: "kávés", "kakaós", and "bors" is pepper
  'kávé(?!s)',
  'koffie',
  'кофе',
  'コーヒー',
  'アイスコーヒー',
  '咖啡',
  'tee',
  'eistee',
  'té',
  'thé',
  'tè',
  'thee',
  'чай',
  'お茶',
  '緑茶',
  '麦茶',
  '紅茶',
  '茶',
  '绿茶',
  '红茶'
]

const ALCOHOL = [
  'beer',
  'wine',
  'vodka',
  'whisky',
  'whiskey',
  'gin',
  'rum',
  '\\p{L}*bier',
  'bière',
  'cerveza',
  'birra',
  'sör',
  'пиво',
  'ビール',
  '啤酒',
  'wein',
  'rotwein',
  'weißwein',
  'weisswein',
  'glühwein',
  'vin',
  'vino',
  'wijn',
  'bor(?!s)',
  'вино',
  'ワイン',
  '红酒',
  '葡萄酒'
]

const OTHER_LANGUAGE_DRINKS = [
  // Water
  '\\p{L}*wasser',
  'agua',
  'água',
  'eau',
  'víz',
  'ásványvíz',
  'acqua',
  '水',
  'お水',
  '矿泉水',
  '白开水',
  'вода',
  // Milk, juice, soft drinks
  '\\p{L}*milch',
  'leche',
  'lait',
  'tej',
  'melk',
  'молоко',
  '牛乳',
  '牛奶',
  '豆浆',
  '\\p{L}*saft',
  '\\p{L}*sap',
  '\\p{L}*melk',
  // Japanese and Chinese have no spaces between the words of a name
  '\\p{L}*ジュース',
  '\\p{L}*ドリンク',
  '\\p{L}*コーヒー',
  '\\p{L}*牛乳',
  '\\p{L}*果汁',
  '豆乳',
  '\\p{L}*schorle',
  'zumo',
  'jugo',
  'jus',
  'narancslé',
  'almalé',
  'gyümölcslé',
  'succo',
  'сок',
  'ジュース',
  '果汁',
  '橙汁',
  'limonade',
  'limonada',
  'limonata',
  'limonádé',
  'лимонад',
  'refresco',
  'üdítő',
  'frisdrank',
  'kakao',
  'kakaó(?!s)',
  'cacao',
  'какао',
  // A drink as such
  'getränk',
  'bebida',
  'boisson',
  'ital',
  'bevanda',
  'drank',
  'напиток',
  '飲料',
  '饮料'
]

export const COFFEE_TEA_WORDS = wordPattern(COFFEE_TEA)
export const ALCOHOL_WORDS = wordPattern(ALCOHOL)

const BEVERAGE_WORDS = wordPattern([
  ...COFFEE_TEA,
  ...ALCOHOL,
  ...OTHER_LANGUAGE_DRINKS,
  'water',
  'americano',
  'mocha',
  'macchiato',
  'frappuccino',
  'frappe',
  'cold brew',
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
  'lager',
  'ipa',
  'stout',
  'prosecco',
  'champagne',
  'cider',
  'cocktail',
  'margarita'
])

// Foods whose name mentions a drink without being one
const SOLID_FOOD_WORDS = wordPattern([
  'bar',
  'cake',
  'cookie',
  'biscuit',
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
  'in water',
  'in broth',
  'ice cream',
  'bread',
  'dumpling',
  'cracker',
  'pudding',
  'mochi',
  'nib',
  'rib',
  'brat',
  'chew',
  'tablet',
  // The same in the other languages, where the drink is part of a food's name
  'al agua',
  'en agua',
  'au vin',
  'arroz con leche',
  'chocolat au lait',
  'cioccolato al latte',
  'in wasser',
  'in rotwein',
  'im eigenen saft',
  'chocolat lait',
  'schokolade',
  'essig',
  'reis',
  'kuchen',
  'pfannkuchen',
  'brötchen',
  'schnitte',
  '(?<=-)eis',
  'pulver',
  'en polvo',
  'en poudre',
  'in polvere',
  'порошок',
  'ゼリー',
  '\\d+ ?% (?:cacao|kakao|cocoa)',
  '(?:cacao|kakao|cocoa) \\d+ ?%'
])

// "Pan de leche", "Müsli mit Milch": what follows names an ingredient, or what a container holds.
const INGREDIENT_PATTERN =
  / (?:(de la |del |della |dello |dell['’]|des |du |de |di |d['’])|(?:mit|met|con|avec|с|al|alla|allo|au|aux|à la|a la) |(?:all|à l)['’])/

const HOLDS_DRINK = wordPattern([
  'vas(?:o|ito)',
  'copa',
  'taza',
  'botella',
  'bid[oó]n(?:es)?',
  'lata',
  'jarra',
  'sorbo',
  'trago',
  'litr[eoi]',
  'poco',
  'verre',
  'tasse',
  'bouteille',
  'canette',
  'carafe',
  'gorgée',
  'bol',
  'peu',
  'bicchier[ei]',
  'tazz(?:a|e|ina|ine)',
  'bottigli(?:a|e|etta)',
  'borracc(?:ia|e)',
  'calic[ei]',
  'lattin[ae]',
  'sors[oi]',
  "po['’]"
])

// Drinks that are only known as such where their ingredients follow, as in "cafe con leche"
const MIXED_DRINKS = wordPattern([
  'cafe',
  'caffe',
  'batido',
  'licuado',
  'granizado',
  'infusi[oó]n',
  'infuso',
  'tisane',
  'sirop'
])

const PLAIN_WATER = new RegExp(
  `^(?:(?:a )?(?:glass|bottle|cup) of )?(?:(?:plain|still|sparkling|tap|mineral|drinking|cold|warm|hot) )*(?:${[
    'water',
    '(?:(?:leitungs|mineral|sprudel|trink|tafel)|stilles )?wasser',
    'agua(?: (?:mineral|con gas|sin gas|del grifo))?',
    'água(?: (?:mineral|com gás|sem gás))?',
    'eau(?: (?:plate|gazeuse|minérale|du robinet))?',
    'acqua(?: (?:naturale|frizzante|minerale|del rubinetto))?',
    '(?:(?:ásvány|csap|szóda)?víz)',
    '(?:kraan|spa |bruisend )?water',
    '(?:минеральная |питьевая )?вода',
    'お?水',
    '矿泉水',
    '白开水'
  ].join('|')})$`,
  'u'
)

/** Whether a name says nothing but water: "Coconut water" or "Water melon" are something else. */
export function namesPlainWater(text: string): boolean {
  const name = text
    .normalize('NFC')
    .toLowerCase()
    // The athlete's own meal slot, and an amount beside the name
    .replace(/^\s*\[[^\]]*\]/, '')
    .replace(/\d+(?:[.,]\d+)?\s*(?:ml|cl|dl|l|oz)(?![\p{L}])(?: of)?/gu, '')
    // Other words in brackets can name what is in the water
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return PLAIN_WATER.test(name)
}

/** "水500mlと": Japanese and Chinese write no space around an amount. */
const spaceAmounts = (text: string) =>
  text
    .replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])(?=\d)/gu, '$1 ')
    .replace(
      /(?<=\d\s?(?:ml|cl|dl|l|oz))(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/giu,
      ' '
    )

/** Whether the name of an item, or a phrase, is about a drink. */
export function namesDrink(text: string): boolean {
  // What a drink is made with does not make it solid: "tea with milk powder"
  const name = spaceAmounts(text)
    .normalize('NFC')
    .toLowerCase()
    .split(/ with /)[0]!
  return isDrinkName(name)
}

function isDrinkName(name: string): boolean {
  const ingredient = INGREDIENT_PATTERN.exec(name)
  if (ingredient) {
    const head = name.slice(0, ingredient.index)
    const isPortion =
      ingredient[1] && (HOLDS_DRINK.test(head) || isBareAmount(head) || findVolumes(head).length)
    if (isPortion) return isDrinkName(name.slice(ingredient.index + ingredient[0].length))
    if (MIXED_DRINKS.test(head)) return true
    name = head
  }
  return !SOLID_FOOD_WORDS.test(name) && BEVERAGE_WORDS.test(name)
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6
}

/** Reads a leading container count, in digits or words. Absent or nonsensical counts mean one. */
function parseCount(raw?: string): number {
  if (!raw) return 1
  const word = WORD_NUMBERS[raw]
  if (word) return word
  const digits = parseAmount(raw) ?? 0
  if (!(digits > 0)) return 1
  // Guard against a stray year or quantity in grams being read as a drink count.
  return Math.min(12, digits)
}

/** The usual volume of a container such as a cup; 0 for any other word. */
export function inferContainerMl(container: string): number {
  const normalized = container.toLowerCase()
  if (normalized.includes('large')) return 500
  if (normalized.includes('medium')) return 350
  if (normalized.includes('small')) return 250
  if (normalized.includes('bottle')) return 500
  if (normalized.includes('glass')) return 250
  if (normalized.includes('cup')) return 240
  return 0
}

/**
 * A serving for a logged drink that came without a volume. Only for items already known to be
 * drinks: "1 cup" is also how rice is measured.
 */
export function estimateDrinkMl(item: {
  amount?: unknown
  unit?: unknown
  quantity?: unknown
}): number {
  const text = item.unit ? `${item.amount ?? ''} ${item.unit}` : String(item.quantity ?? '')
  const [, count = '', unit = ''] = text
    .trim()
    .toLowerCase()
    .match(new RegExp(`^(${AMOUNT_PATTERN})?\\s*(.*)$`, 'u'))!
  const metric = /^(dl|cl)\b/.exec(unit)
  if (metric && count) {
    return Math.round((parseAmount(count) ?? 0) * (metric[1] === 'dl' ? 100 : 10)) || 250
  }
  // The amount of any other unit, such as grams of powder, is no number of servings.
  const containerMl = inferContainerMl(unit)
  if (unit && !containerMl) return 250
  return (containerMl || 250) * parseCount(count || String(item.amount ?? ''))
}

// A leading count is common ("2 bottles", "three glasses") and was previously dropped, so a
// round of drinks logged as one phrase counted as a single container.
const CONTAINER_PATTERN = new RegExp(
  String.raw`${AMOUNT_START}(${AMOUNT_PATTERN}|one|two|three|four|five|six)?\s*(large|medium|small)?\s*(bottles?|glass(?:es)?|cups?|flasks?)\b`,
  'giu'
)

const CONTAINER_WORDS = wordPattern(['bottle', 'flask', 'cup', 'glass', 'glasses', 'sip'])

// Words that can stand beside an amount without naming what it is an amount of
const AMOUNT_WORDS = new Set(
  (
    'a an the of my i had drank just another about x large medium small ' +
    'one two three four five six bottle bottles glass glasses cup cups flask flasks sip sips ' +
    'fl'
  ).split(' ')
)

const isBareAmount = (text: string) =>
  (text.match(/\p{L}+/gu) ?? []).every(
    (word) => AMOUNT_WORDS.has(word) || volumeOfUnit(word) !== null
  )

// Separators that mark genuinely distinct drink entries rather than one drink described
// twice, e.g. "500ml + a glass of water" is two separate drinks. Explicit-volume vs.
// container-estimate double counting ("a 500ml bottle of water") is only a risk *within*
// one of these segments/clauses, so double-count suppression is scoped per segment instead
// of across the whole message. A comma between two digits is a decimal comma.
const DRINK_SEPARATOR_PATTERN = /\s*(?:\+|(?<!\d),|,(?!\d)|;|\n|\band\b|\bthen\b)\s*/

export function extractFluidIntakeMl(text: string): number {
  if (!text || typeof text !== 'string') return 0
  const lower = spaceAmounts(text).toLowerCase()
  const segments = lower.split(DRINK_SEPARATOR_PATTERN).filter(Boolean)
  if (
    !segments.flatMap((segment) => segment.split(' with ')).some(namesDrink) &&
    !CONTAINER_WORDS.test(lower)
  )
    return 0

  // "1 cup" and "8 oz" are also how food is measured
  const onlyDrinks = segments.every((segment) => namesDrink(segment) || isBareAmount(segment))

  let totalMl = 0
  for (const entry of segments) {
    // Food can come with a drink: "steak with a glass of wine"
    const [food, ...sides] = entry.split(' with ')
    const isFoodFirst =
      !namesDrink(food!) &&
      !isBareAmount(food!) &&
      findVolumes(food!).every((volume) => volume.onlyForDrinks)
    const segment = isFoodFirst && sides.length ? sides.join(' with ') : entry
    const isDrink = namesDrink(segment) || (onlyDrinks && isBareAmount(segment))
    const volumes = findVolumes(segment)

    // If this segment already gave an explicit volume ("500ml bottle"), don't also add a
    // container estimate for the same drink (which would double count).
    if (volumes.length) {
      for (const volume of volumes) {
        if (isDrink || !volume.onlyForDrinks) totalMl += volume.ml
      }
    } else if (isDrink) {
      for (const match of Array.from(segment.matchAll(CONTAINER_PATTERN))) {
        const descriptor = `${match[2] || ''} ${match[3] || ''}`.trim()
        totalMl += inferContainerMl(descriptor) * parseCount(match[1])
      }
    }
  }

  return Math.round(totalMl)
}
