import { followsNumberLabel } from './number-labels'

export interface Portion {
  amount: number
  unit: string
}

const VULGAR_FRACTIONS: Record<string, number> = {
  '½': 1 / 2,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅕': 1 / 5,
  '⅛': 1 / 8
}
const VULGAR = Object.keys(VULGAR_FRACTIONS).join('')

/** A number as people write it: "0,5", "1.000", "1/2", "½" or "1 1/2". For use in a pattern. */
export const AMOUNT_PATTERN = String.raw`(?:\d+[ \u00a0]+\d+\s*[/⁄]\s*\d+|\d+\s*[/⁄]\s*\d+|\d*[ \u00a0]?[${VULGAR}]|[1-9]\d{0,2}(?: \d{3})+(?:[.,]\d+)?|\d+(?:[.,\u00a0\u202f]\d+)*|[.,]\d+)`

/** Not in the middle of a word or of another number. */
export const AMOUNT_START = String.raw`(?<![\p{L}\p{N}/⁄])(?<!\p{N}[.,])`

// Units in which a thousands separator is common in localized free text.
const isSmallUnit = (unit: string) =>
  volumeOfUnit(unit)?.ml === 1 || /^(g|gr|grams?|mg|kcal)$/i.test(unit.trim())

export function parseAmount(text: string, unit = ''): number | null {
  const value = text.trim()

  const fraction = /^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/.exec(value)
  if (fraction) {
    const [, whole = '0', numerator, denominator] = fraction
    return Number(denominator) ? Number(whole) + Number(numerator) / Number(denominator) : null
  }
  const vulgar = new RegExp(`^(\\d*)\\s*([${VULGAR}])$`).exec(value)
  if (vulgar) return Number(vulgar[1]) + VULGAR_FRACTIONS[vulgar[2]!]!

  const digits = value.replace(/[\u00a0\u202f]|(?<=\d) (?=\d{3}(?:[ .,]|$))/g, '')
  if (!/^(\d+([.,]\d+)*|[.,]\d+)$/.test(digits)) return null
  const separators = digits.match(/[.,]/g) ?? []
  const last = separators.at(-1)
  if (!last) return Number(digits)

  // Of two kinds the last one is the decimal mark: "1.000,5"
  if (separators.some((separator) => separator !== last)) {
    const [whole, decimals, ...rest] = digits.split(last)
    return rest.length ? null : Number(`${whole!.replace(/[.,]/g, '')}.${decimals}`)
  }

  const grouped = /^[1-9]\d{0,2}([.,]\d{3})+$/.test(digits)
  if (separators.length > 1 || (grouped && isSmallUnit(unit.trim()))) {
    return grouped ? Number(digits.replace(/[.,]/g, '')) : null
  }
  return Number(digits.replace(',', '.'))
}

const TIMES_AFTER = String.raw`(?:\s*[x×*]\s*(\d+)(?![\p{L}\p{N}]|[.,]\d))?`

const OUNCE_TO_ML = 29.5735

export interface Volume {
  ml: number
  /** A plain "oz" is also a weight, and food is measured in cl and dl too. */
  onlyForDrinks: boolean
}

const VOLUME_SPELLINGS: [string, Volume][] = [
  [
    'ml|millilit(?:er|re)s?|mililitros?|millilitr[oi]|ミリリットル|毫升|мл|миллилитр(?:а|ов)?',
    { ml: 1, onlyForDrinks: false }
  ],
  ['l|lit(?:er|re|ro)s?|litri|リットル|升|л|литр(?:а|ов)?', { ml: 1000, onlyForDrinks: false }],
  [String.raw`fl\.?\s?oz`, { ml: OUNCE_TO_ML, onlyForDrinks: false }],
  ['oz|ounces?', { ml: OUNCE_TO_ML, onlyForDrinks: true }],
  ['cl|centilit(?:er|re|ro)s?|centilitri', { ml: 10, onlyForDrinks: true }],
  ['dl|decilit(?:er|re|ro)s?|decilitri', { ml: 100, onlyForDrinks: true }]
]
const VOLUME_UNITS = VOLUME_SPELLINGS.map(([pattern]) => pattern).join('|')
const VOLUME_NAMES = VOLUME_SPELLINGS.map(([pattern, volume]) => ({
  match: new RegExp('^(?:' + pattern + ')$', 'iu'),
  volume
}))
// A count can precede a grouped size, as in "2 1 000 ml bottles".
const PORTION_AMOUNT = String.raw`(?:[1-9]\d{0,2} [1-9]\d? \d{3}(?:[.,]\d+)?|${AMOUNT_PATTERN})`
const VOLUME_PATTERN = new RegExp(
  String.raw`${AMOUNT_START}(?:(\d+)\s*[x×*]\s*)?(${PORTION_AMOUNT})\s*(${VOLUME_UNITS})(?![\p{L}\p{N}])${TIMES_AFTER}`,
  'giu'
)

/** How many ml one of this unit is; null for a unit that is no volume. */
export function volumeOfUnit(unit: string): Volume | null {
  const name = unit.trim().normalize('NFKC').replace(/[.\s]/g, '')
  return VOLUME_NAMES.find(({ match }) => match.test(name))?.volume ?? null
}

const SPACED_SIZE = /^([1-9]\d{0,2}) ((?:[1-9]\d? )?\d{3}(?:[.,]\d+)?)$/
const CONTAINER =
  /^\s*(?:bottles?|cans?|glass(?:es)?|cups?|packs?|cartons?|flasks?|jars?|tins?|servings?|yoghurts?|flaschen?|dosen?|bouteilles?|canettes?|botellas?|latas?|palack(?:ok)?|doboz(?:ok)?|bottigli[ae]|lattin[ae]|tazz[ae]|flessen|fles|blikjes?|бутыл(?:ка|ки|ок)|бан(?:ка|ки|ок)|ボトル|缶|瓶|罐)(?!\p{L})/iu

function amountInContext(amount: string, unit: string, after: string, before = '') {
  const size = SPACED_SIZE.exec(amount)
  if (size && !size[2]!.startsWith('0')) {
    const count = Number(size[1])
    const portion = parseAmount(size[2]!, unit)
    if (CONTAINER.test(after) && (!before || (count <= 6 && !followsNumberLabel(before)))) {
      return portion === null ? null : count * portion
    }
    if (before || size[2]!.includes(' ')) return portion
  }
  return parseAmount(amount, unit)
}

/** The volumes a text states, such as "0,5 l" or "2x500ml". */
export function findVolumes(text: string): Volume[] {
  const normalized = text.replace(/[０-９Ａ-Ｚａ-ｚ．，]+/g, (part) => part.normalize('NFKC'))
  return Array.from(normalized.matchAll(VOLUME_PATTERN)).flatMap((match) => {
    const [, count, amount, unit, times] = match
    const volume = volumeOfUnit(unit!)!
    const after = count || times ? '' : normalized.slice(match.index + match[0].length)
    const before = count ? '' : normalized.slice(0, match.index).trimEnd()
    const quantity = amountInContext(amount!, unit!, after, before)
    const ml = (quantity ?? 0) * Number(count ?? times ?? 1) * volume.ml
    return ml > 0 ? [{ ...volume, ml }] : []
  })
}

/** The number and unit of a quantity such as "150g", "2 cups" or "3 x 40 g"; null for any other text. */
export function parseQuantity(
  quantity: unknown,
  source: 'text' | 'stored' | 'edit' = 'text'
): Portion | null {
  const match = String(quantity ?? '')
    .trim()
    .match(
      new RegExp(
        String.raw`^(?:(\d+)\s*[x×*]\s*)?(${PORTION_AMOUNT})\s*(\p{L}[\p{L} ]*?)${TIMES_AFTER}$`,
        'iu'
      )
    )
  if (!match) return null
  const [, count, number, unit, times] = match
  if (
    SPACED_SIZE.test(number!) &&
    !count &&
    !times &&
    unit!.includes(' ') &&
    !volumeOfUnit(unit!)
  ) {
    const [measure, word] = unit!.split(/ +/)
    if (!measure || (!isSmallUnit(measure) && !volumeOfUnit(measure))) return null
    const amount = amountInContext(number!, measure, word ?? '')
    return amount === null ? null : { amount, unit: measure }
  }
  // Generated quantity text uses a decimal point. A localized edit with one
  // separator and three trailing digits needs an explicit numeric amount.
  const ambiguous = /^[1-9]\d{0,2}[.,]\d{3}$/.test(number!) && isSmallUnit(unit!)
  // A single portion of 100 kg, 100 litres or 100,000 kcal is implausible.
  // Milligrams can still be grouped at that size.
  const storedDecimal =
    source === 'stored' && number!.includes('.') && Number(number) >= 100 && !/^mg$/i.test(unit!)
  if (ambiguous && source !== 'text' && !storedDecimal) return null
  const amount = ambiguous && storedDecimal ? Number(number) : parseAmount(number!, unit)
  if (amount === null) return null
  // Without the digits a product of decimals can end in: 3 x 0.1
  const total = Number((amount * Number(count ?? times ?? 1)).toPrecision(12))
  return { amount: total, unit: unit! }
}

/** Food logged in the chat has its portion in the quantity text only. */
export function portionOf(item: Record<string, any>): Portion | null {
  return Number(item.amount) > 0
    ? { amount: Number(item.amount), unit: String(item.unit ?? '') }
    : item.quantityIsAmbiguous
      ? null
      : parseQuantity(item.quantity, 'stored')
}

const UNIT_SPELLINGS: Record<string, string> = {
  gr: 'g',
  gram: 'g',
  gramme: 'g',
  milligram: 'mg',
  kilo: 'kg',
  kilogram: 'kg',
  tablespoon: 'tbsp',
  teaspoon: 'tsp'
}

/** The same for every spelling of a unit: "grams" is "g", "litre" is "l". */
export function comparableUnit(unit: string): string {
  const volume = volumeOfUnit(unit.trim())
  if (volume) return `${volume.ml} ml${volume.onlyForDrinks ? ' of a drink' : ''}`
  // Every word, as the counted one can stand first: "slices of bread"
  return unit
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => {
      const name = word.replace(/(ss|ch|sh)es$/, '$1').replace(/s$/, '')
      return UNIT_SPELLINGS[name] ?? name
    })
    .join(' ')
}

/**
 * What nutrients are multiplied with when a portion changes. Null when it stays, is of another
 * unit or there is nothing to scale from; scaling to zero could not be undone.
 */
export function portionFactor(from: Portion | null, to: Portion | null): number | null {
  if (!from || !to || !(from.amount > 0) || !(to.amount > 0)) return null
  if (from.amount === to.amount || comparableUnit(from.unit) !== comparableUnit(to.unit)) {
    return null
  }
  return to.amount / from.amount
}

/** One decimal, and two digits for less than 1, so that a small value does not end at zero. */
export function scaleNutrient(value: number, factor: number): number {
  const scaled = value * factor
  return Math.abs(scaled) < 1 ? Number(scaled.toPrecision(2)) : Math.round(scaled * 10) / 10
}
