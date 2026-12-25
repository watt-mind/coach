export interface Portion {
  amount: number
  unit: string
}

/** The number and unit of a quantity such as "150g" or "2 cups"; null for any other text. */
export function parseQuantity(quantity: unknown): Portion | null {
  const match = String(quantity ?? '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*(\p{L}[\p{L} ]*)$/u)
  return match ? { amount: Number(match[1]), unit: match[2]! } : null
}

/** Food logged in the chat has its portion in the quantity text only. */
export function portionOf(item: Record<string, any>): Portion | null {
  return Number(item.amount) > 0
    ? { amount: Number(item.amount), unit: String(item.unit ?? '') }
    : parseQuantity(item.quantity)
}

const comparableUnit = (unit: string) => unit.trim().toLowerCase().replace(/s$/, '')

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
