/**
 * The part of a recipe that belongs to one planned meal. A recipe split over several meals keeps
 * its full ingredient list on each of them.
 */
export function mealShare(meal: { allocation?: { ratio?: unknown } | null } | null | undefined) {
  const ratio = meal?.allocation?.ratio
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : 1
}

const VULGAR_FRACTIONS: Record<string, string> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅛': '1/8'
}

/** Reads an amount such as `80`, `"1/2"`, `"1 1/2"` or `"1½"`. Null when it is no number. */
export function parseQuantity(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || !value.trim()) return null

  const text = value
    .replace(/[¼½¾⅓⅔⅛]/g, (sign) => ` ${VULGAR_FRACTIONS[sign]}`)
    .replace('⁄', '/')
    .trim()
  const [, whole, top, bottom] = /^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(text) ?? []
  const parsed = top ? Number(whole ?? 0) + Number(top) / Number(bottom) : Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

/** One decimal, but amounts below one keep two digits: 0.04 cups are not zero cups. */
export function roundIngredientQuantity(quantity: number) {
  return Math.abs(quantity) < 1 ? Number(quantity.toPrecision(2)) : Math.round(quantity * 10) / 10
}

/** The amount of an ingredient this meal needs. Amounts written as words stay as they are. */
export function mealIngredientQuantity(
  meal: Parameters<typeof mealShare>[0],
  ingredient: { quantity?: unknown }
) {
  const share = mealShare(meal)
  const quantity = parseQuantity(ingredient.quantity)
  if (share === 1 || !quantity) return ingredient.quantity
  return roundIngredientQuantity(quantity * share)
}
