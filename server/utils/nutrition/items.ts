/** Edits to stored food items, shared by the items endpoint and the chat tools. */
import { normalizeFluidFields } from './totals'

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

/**
 * Applies an edit to a stored item and keeps its fluid fields in step. Clients send the stored
 * `water_ml` back unchanged, and it would otherwise win over a corrected amount or unit.
 */
export function applyItemEdit(stored: Record<string, any>, edit: Record<string, any>) {
  const merged: Record<string, any> = { ...stored, ...edit }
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
    // An item stored with fluid is a drink, whatever its name. Say so, as a plain "oz" is a weight.
    const isPlainOunce = /^(oz|ounces?)$/i.test(String(rest.unit).trim())
    if (Number(storedWater) > 0 && isPlainOunce) {
      return { ...normalizeFluidFields({ ...rest, unit: 'fl oz' }), unit: rest.unit }
    }
    return normalizeFluidFields(rest)
  }

  return normalizeFluidFields(merged)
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
