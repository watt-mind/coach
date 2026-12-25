/** Edits to stored food items, shared by the items endpoint and the chat tools. */
import { normalizeFluidFields } from './totals'

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

const FLUID_FIELDS = ['water_ml', 'fluidMl', 'waterMl']
const EXTRA_NUTRIENTS = [
  'fiber',
  'sugar',
  'sodium',
  'sodium_mg',
  'caffeine',
  'caffeine_mg',
  'saturated_fat',
  'saturated_fat_g',
  'potassium',
  'magnesium',
  'alcohol'
]
const PORTION_FIELDS = ['calories', 'protein', 'carbs', 'fat', ...EXTRA_NUTRIENTS, ...FLUID_FIELDS]

// What describes the food an item held before another food was put in its place
const REPLACED_FIELDS = [
  ...EXTRA_NUTRIENTS,
  ...FLUID_FIELDS,
  'noFluid',
  'hydrationFactor',
  'hydrationContributionMl',
  'quantity',
  'entryType',
  'setsHydrationTotal',
  'addsToSyncedTotal'
]

/** The stored values the edit does not give, brought to the new amount of the same unit. */
function scaledToAmount(stored: Record<string, any>, edit: Record<string, any>) {
  const from = Number(stored.amount)
  const to = Number(edit.amount)
  const unitChanged = edit.unit !== undefined && edit.unit !== (stored.unit ?? '')
  const scaled: Record<string, number> = {}
  // Nothing to scale from, and scaling to zero could not be undone
  if (!(from > 0) || !(to > 0) || from === to || unitChanged) return scaled

  // The fluid fields name one volume: a given one must not be outweighed by a scaled other
  const fluidGiven = FLUID_FIELDS.some((field) => edit[field] !== undefined)

  for (const field of PORTION_FIELDS) {
    const value = stored[field]
    if (edit[field] !== undefined || value == null || value === '') continue
    if (fluidGiven && FLUID_FIELDS.includes(field)) continue
    if (Number.isFinite(Number(value))) {
      scaled[field] = Math.round(((Number(value) * to) / from) * 10) / 10
    }
  }

  return scaled
}

/**
 * Applies an edit to a stored item and keeps its nutrients and fluid fields in step. A field the
 * edit gives is stored as given. Clients send the stored `water_ml` back unchanged, and it would
 * otherwise win over a corrected amount or unit. `replaced` says that the item now holds another
 * food, so nothing that described the old one is kept or scaled.
 */
export function applyItemEdit(
  stored: Record<string, any>,
  edit: Record<string, any>,
  { replaced = false } = {}
) {
  if (replaced) {
    const kept = Object.fromEntries(
      Object.entries(stored).filter(([field]) => !REPLACED_FIELDS.includes(field))
    )
    return normalizeFluidFields({ ...kept, ...edit })
  }

  const merged: Record<string, any> = { ...stored, ...scaledToAmount(stored, edit), ...edit }
  const amountChanged =
    edit.amount !== undefined && Number(edit.amount) !== Number(stored.amount ?? 0)
  const unitChanged = edit.unit !== undefined && edit.unit !== (stored.unit ?? '')
  const storedWater = stored.water_ml ?? stored.fluidMl ?? stored.waterMl
  const waterChanged = edit.water_ml !== undefined && edit.water_ml !== Number(storedWater ?? 0)

  // A unit that gives no volume (e.g. glass or cup) can't replace the stored one
  const describesFluid =
    merged.amount != null &&
    // Asked about the unit alone, so as a drink: whether this item is one is decided on re-derive
    normalizeFluidFields({ name: 'water', amount: 1, unit: merged.unit }).fluidMl > 0

  if (waterChanged) {
    const { fluidMl, waterMl, noFluid, ...rest } = merged
    // Without the mark, a zero would be read as "not given" and derived from amount or quantity
    return normalizeFluidFields(edit.water_ml === 0 ? { ...rest, noFluid: true } : rest)
  }

  if ((amountChanged || unitChanged) && describesFluid) {
    const { fluidMl, water_ml, waterMl, noFluid, hydrationFactor, ...rest } = merged
    return normalizeFluidFields(rest)
  }

  return normalizeFluidFields(merged)
}

const EDITABLE_NUMBERS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'water_ml',
  'amount'
]
const EDITABLE_TEXTS = ['name', 'unit', 'logged_at', 'absorptionType']

/** Editors fill in what an item lacks, so an empty value equals the default it is shown with. */
function comparableValue(item: Record<string, any>, field: string) {
  if (EDITABLE_NUMBERS.includes(field)) return Number(item[field]) || 0
  const text = String(item[field] ?? '').trim()
  return field === 'absorptionType' ? text.toUpperCase() || 'BALANCED' : text
}

/**
 * Reduces an edit to the fields the athlete changed, given the item as it was when the editor
 * opened. Everything else keeps its stored value, which may be newer. Returns null when the same
 * field was changed in both places.
 */
export function pickChangedFields(
  stored: Record<string, any>,
  original: Record<string, any>,
  edit: Record<string, any>
): Record<string, any> | null {
  const changes: Record<string, any> = {}

  for (const field of [...EDITABLE_NUMBERS, ...EDITABLE_TEXTS]) {
    if (edit[field] === undefined) continue
    const [now, opened, wanted] = [stored, original, edit].map((item) =>
      comparableValue(item, field)
    )
    if (wanted === opened) continue
    if (now !== opened && now !== wanted) return null
    changes[field] = edit[field]
  }

  return changes
}

/**
 * Gives every repeated item ID on a day a new one, so that each item can be edited on its own.
 * The first item keeps the ID. Returns the changed meals.
 */
export function separateDuplicateIds(day: Record<string, any>): Record<string, any[]> {
  const seen = new Set<string>()
  const changes: Record<string, any[]> = {}

  for (const meal of MEALS) {
    const items = (day[meal] as any[]) || []
    const separated = items.map((item) => {
      if (!item?.id) return item
      if (!seen.has(item.id)) {
        seen.add(item.id)
        return item
      }
      return { ...item, id: crypto.randomUUID() }
    })
    if (separated.some((item, index) => item !== items[index])) changes[meal] = separated
  }

  return changes
}
