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
export function getHydrationAdviceSummary(debtMl: number): string | null {
  const level = getHydrationAdviceLevel(debtMl)
  if (level === 'severe') {
    return ` WARNING: You are carrying a significant fluid debt of ${Math.round(debtMl)}ml. Prioritize rehydration today.`
  }
  if (level === 'high') {
    return ' High fluid debt detected. Add 500ml of water to your next two meals to normalize.'
  }
  if (debtMl > 1000) {
    return ` Moderate fluid debt of ${Math.round(debtMl)}ml. Increase intake today.`
  }
  return null
}

const FLUID_KEYWORDS = [
  'water',
  'coffee',
  'espresso',
  'tea',
  'matcha',
  'latte',
  'cappuccino',
  'americano',
  'juice',
  'milk',
  'smoothie',
  'electrolyte',
  'sports drink',
  'drink',
  'bottle',
  'flask',
  'cup',
  'glass',
  'sip'
]

const OUNCE_TO_ML = 29.5735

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
  const digits = Number(raw)
  if (!Number.isFinite(digits) || digits < 1) return 1
  // Guard against a stray year or quantity in grams being read as a drink count.
  return Math.min(12, Math.floor(digits))
}

function inferContainerMl(container: string): number {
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
    .match(/^([\d.,]*)\s*(.*)$/)!
  const metric = /^(dl|cl)\b/.exec(unit)
  if (metric && count) {
    return Math.round(Number(count.replace(',', '.')) * (metric[1] === 'dl' ? 100 : 10)) || 250
  }
  // The amount of any other unit, such as grams of powder, is no number of servings.
  const containerMl = inferContainerMl(unit)
  if (unit && !containerMl) return 250
  return (containerMl || 250) * parseCount(count || String(item.amount ?? ''))
}

const EXPLICIT_VOLUME_PATTERN =
  /(\d+(?:\.\d+)?)\s*(ml|milliliters?|millilitres?|l|liters?|litres?|oz|fl\s?oz)\b/gi

// A leading count is common ("2 bottles", "three glasses") and was previously dropped, so a
// round of drinks logged as one phrase counted as a single container.
const CONTAINER_PATTERN =
  /\b(\d+|one|two|three|four|five|six)?\s*(large|medium|small)?\s*(bottles?|glass(?:es)?|cups?|flasks?)\b/gi

// Separators that mark genuinely distinct drink entries rather than one drink described
// twice, e.g. "500ml + a glass of water" is two separate drinks. Explicit-volume vs.
// container-estimate double counting ("a 500ml bottle of water") is only a risk *within*
// one of these segments/clauses, so double-count suppression is scoped per segment instead
// of across the whole message.
const DRINK_SEPARATOR_PATTERN = /\s*(?:\+|,|;|\n|\band\b|\bthen\b)\s*/

export function extractFluidIntakeMl(text: string): number {
  if (!text || typeof text !== 'string') return 0
  const lower = text.toLowerCase()
  const hasFluidKeyword = FLUID_KEYWORDS.some((keyword) => lower.includes(keyword))
  if (!hasFluidKeyword) return 0

  let totalMl = 0
  for (const segment of lower.split(DRINK_SEPARATOR_PATTERN)) {
    if (!segment) continue

    let segmentMl = 0
    let hasExplicitVolume = false
    for (const match of Array.from(segment.matchAll(EXPLICIT_VOLUME_PATTERN))) {
      const value = Number(match[1] || 0)
      const unit = (match[2] || '').toLowerCase()
      if (!value) continue
      hasExplicitVolume = true
      if (unit === 'ml' || unit.startsWith('millil')) segmentMl += value
      else if (unit === 'l' || unit.startsWith('liter') || unit.startsWith('litre'))
        segmentMl += value * 1000
      else segmentMl += value * OUNCE_TO_ML
    }

    // If this segment already gave an explicit volume ("500ml bottle"), don't also add a
    // container estimate for the same drink (which would double count).
    if (!hasExplicitVolume) {
      for (const match of Array.from(segment.matchAll(CONTAINER_PATTERN))) {
        const descriptor = `${match[2] || ''} ${match[3] || ''}`.trim()
        const perContainerMl = inferContainerMl(descriptor)
        if (!perContainerMl) continue
        segmentMl += perContainerMl * parseCount(match[1])
      }
    }

    totalMl += segmentMl
  }

  return Math.round(totalMl)
}
