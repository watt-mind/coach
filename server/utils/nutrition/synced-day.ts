/** What a sync keeps of a stored day, shared by the providers that import food. */
import { recalculateNutritionTotals } from './totals'

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const

type Day = Record<string, any>

const itemsOf = (day: Day): any[] =>
  MEALS.flatMap((meal) => (Array.isArray(day[meal]) ? day[meal] : []))

/** The athlete put another food in the place of an imported one. */
export const isImportReplaced = (item: any) => item?.importReplaced === true

/** The incoming day without the foods that the athlete has replaced here, also in its totals. */
export function withoutReplacedFoods<T extends Day>(
  incoming: T,
  existing: Day,
  identityOf: (item: any) => string | null
): T {
  const replaced = new Set(
    itemsOf(existing)
      .filter(isImportReplaced)
      .map(identityOf)
      .filter((identity) => identity !== null)
  )
  const isReplaced = (item: any) => replaced.has(identityOf(item) ?? '')
  if (!itemsOf(incoming).some(isReplaced)) return incoming

  const removed: Day = {}
  const kept: Day = {}
  for (const meal of MEALS) {
    const items: any[] = incoming[meal] || []
    removed[meal] = items.filter(isReplaced)
    const others = items.filter((item) => !isReplaced(item))
    kept[meal] = others.length ? others : null
  }

  const removedTotals = recalculateNutritionTotals(removed)
  const totals = Object.fromEntries(
    NUTRIENTS.map((key) => [
      key,
      incoming[key] == null ? incoming[key] : Math.max(0, incoming[key] - removedTotals[key])
    ])
  )
  return { ...incoming, ...kept, ...totals }
}

/**
 * Stored totals that came neither from the items of the day nor from this provider's last sync, such
 * as an upload of totals only. The same food may be in both, so they are a floor for the new totals.
 */
export function keepIndependentTotals(
  totals: Day,
  {
    stored,
    lastSync,
    isSynced
  }: {
    stored: Day
    /** The provider's last import of the day, as normalized then. */
    lastSync: Day | null
    isSynced: (item: any) => boolean
  }
): Partial<Record<(typeof NUTRIENTS)[number], number>> {
  // A provider's day figures can exceed its items. Without its last import that can't be told apart
  // from other totals, and deleted food would stay counted.
  const isUnexplained = itemsOf(stored).some((item) => {
    if (isImportReplaced(item)) return false
    if (isSynced(item)) return !lastSync
    return item?.source === 'yazio' || item?.source === 'fitbit'
  })
  if (isUnexplained) return {}

  const ofItems = recalculateNutritionTotals(stored)
  const ofLastItems = recalculateNutritionTotals(lastSync ?? {})
  const kept: Partial<Record<(typeof NUTRIENTS)[number], number>> = {}

  for (const key of NUTRIENTS) {
    const beyondItems = Math.max(0, Number(lastSync?.[key] ?? 0) - ofLastItems[key])
    const total = Number(stored[key] ?? 0)
    // One more than the known food can be rounding
    if (total > ofItems[key] + beyondItems + 1 && total > Number(totals[key] ?? 0)) {
      kept[key] = total
    }
  }
  return kept
}
