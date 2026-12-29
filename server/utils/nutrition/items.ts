/** Edits to stored food items, shared by the items endpoint and the chat tools. */
import {
  comparableUnit,
  parseQuantity,
  portionFactor,
  portionOf,
  scaleNutrient,
  volumeOfUnit
} from '../../../shared/food-portion'
import {
  holdsNutrients,
  hydrationFactorOf,
  isDrinkEntry,
  isPlainWater,
  isUnnamedUpload,
  isUploadSource,
  normalizeFluidFields,
  itemKcal,
  statedTotalsOf,
  withDerivedCalories,
  withRenamedFloor
} from './totals'
import { withStatedTotals } from './synced-day'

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
  'calories',
  'protein',
  'carbs',
  'fat',
  'absorptionType',
  'absorption_type',
  'amount',
  'unit',
  ...EXTRA_NUTRIENTS,
  ...FLUID_FIELDS,
  'noFluid',
  'hydrationFactor',
  'hydrationContributionMl',
  'quantity',
  'quantityIsAmbiguous',
  'entryType',
  'setsHydrationTotal',
  'addsToSyncedTotal',
  // What an app sent for the old food
  'uploadedAs',
  'uploadedValues',
  'correctedNutrients',
  'correctedFields',
  // The product of an import. Its identity stays, so that the next sync knows what was replaced.
  'product_id',
  'product_name',
  'product_brand',
  'product_nutrients',
  'unresolved_product',
  'nutrients',
  'brand',
  'serving',
  'serving_quantity',
  'is_ai_generated',
  'raw'
]

/**
 * The stored values the edit does not give, brought to the new amount of the same unit. Null when
 * there is nothing to scale.
 */
function scaledToAmount(stored: Record<string, any>, edit: Record<string, any>) {
  const to =
    edit.amount !== undefined
      ? { amount: Number(edit.amount), unit: String(edit.unit ?? stored.unit ?? '') }
      : edit.unit === undefined
        ? parseQuantity(edit.quantity, 'edit')
        : null
  const factor = portionFactor(portionOf(stored), to)
  if (!factor) return null

  // The fluid fields name one volume: a given one must not be outweighed by a scaled other
  const fluidGiven = FLUID_FIELDS.some((field) => edit[field] !== undefined)
  const scaled: Record<string, number> = {}

  for (const field of PORTION_FIELDS) {
    const value = stored[field]
    if (edit[field] !== undefined || value == null || value === '') continue
    if (fluidGiven && FLUID_FIELDS.includes(field)) continue
    if (Number.isFinite(Number(value))) {
      scaled[field] = scaleNutrient(Number(value), factor)
    }
  }

  return scaled
}

/** A weight or a volume, which cannot be a number of pieces. */
const isMeasure = (unit: string) =>
  volumeOfUnit(unit.split(' ')[0]!) !== null ||
  volumeOfUnit(unit) !== null ||
  /^(m?g|gr|grams?|dkg|dag|kg|kilos?|kilograms?|lbs?|pounds?|cups?|tbsp|tsp)(?!\p{L})/iu.test(unit)

/**
 * The unit of an amount that came without one: the one the quantity text beside it names, else the
 * one of food that has only a quantity text.
 */
function withStoredUnit(stored: Record<string, any>, edit: Record<string, any>) {
  if (edit.amount === undefined || edit.unit !== undefined) return edit
  if (edit.quantity !== undefined) {
    const named = parseQuantity(edit.quantity)
    if (named?.amount !== Number(edit.amount)) return edit
    const known = portionOf(stored)?.unit
    // Pieces without a unit: "3 eggs" for a stored 2
    if (known === '' && !isMeasure(named.unit)) return edit
    // The stored spelling of the same unit, so that the values scale: "3 slices of bread"
    const isKnown = [named.unit, named.unit.split(' ')[0]!].some(
      (unit) => known && comparableUnit(known) === comparableUnit(unit)
    )
    return { ...edit, unit: isKnown ? known : named.unit }
  }
  if (Number(stored.amount) > 0) return edit
  const portion = portionOf(stored)
  return portion ? { ...edit, unit: portion.unit } : edit
}

/**
 * An edit of the quantity text alone, with the amount and unit it names. Food that has only the
 * text keeps it so while the unit stays: its values are scaled by the text.
 */
function withQuantityAsAmount(stored: Record<string, any>, edit: Record<string, any>) {
  const portion = parseQuantity(edit.quantity, 'edit')
  if (edit.amount !== undefined || edit.unit !== undefined || edit.quantity === stored.quantity)
    return edit
  if (!portion) return parseQuantity(edit.quantity) ? { ...edit, quantityIsAmbiguous: true } : edit
  if (stored.amount == null && portionFactor(portionOf(stored), portion)) return edit
  return { ...edit, ...portion }
}

/** Marks a field of an imported item as set by the athlete, so that the next sync keeps it. */
export function keepAtNextSync(item: Record<string, any>, field: 'Time' | 'Meal') {
  return item.source === 'fitbit' || item.source === 'yazio'
    ? { [`${item.source}${field}Derived`]: false }
    : {}
}

/**
 * Applies an edit to a stored item and keeps its nutrients and fluid fields in step. A field the
 * edit gives is stored as given. Clients send the stored `water_ml` back unchanged, and it would
 * otherwise win over a corrected amount or unit. `replaced` says that the item now holds another
 * food, so nothing that described the old one is kept or scaled. `fromApp` marks what an app sends
 * again, which is not water the athlete added here. `exact` says that only changed values are given,
 * so that none of them is a rounded copy of the stored one.
 */
export function applyItemEdit(
  stored: Record<string, any>,
  given: Record<string, any>,
  options: { replaced?: boolean; fromApp?: boolean; exact?: boolean } = {}
) {
  const loggedAt = String(given.logged_at ?? '').trim()
  const isMovedInTime = loggedAt !== '' && loggedAt !== String(stored.logged_at ?? '').trim()
  const edited = {
    ...applyFields(withWaterPortion(stored, given), given, options),
    ...(isMovedInTime ? keepAtNextSync(stored, 'Time') : {})
  }
  // A stated figure, or another food, is not energy that was worked out from the macros
  const isStated =
    given.calories !== undefined && Math.abs(Number(given.calories) - stored.calories) > 0.5
  if (options.replaced || isStated) delete edited.caloriesFromMacros
  if (options.fromApp) return edited
  if (!options.replaced) followMacros(stored, given, edited)
  return withWaterMark(
    stored,
    {
      ...(options.replaced ? edited : withCorrections(stored, given, edited, options.exact)),
      ...uploadedValues(stored, options.replaced)
    },
    options.replaced
  )
}

const macroKcal = (item: Record<string, any>) => itemKcal({ ...item, calories: undefined })

/**
 * Calories that were worked out from the macros follow them. They are known as such where the app
 * sent none and the stored ones still are what the macros give. All others stay as given.
 */
function followMacros(
  stored: Record<string, any>,
  given: Record<string, any>,
  edited: Record<string, any>
) {
  const isDerived =
    (stored.caloriesFromMacros ||
      (stored.uploadedAs && stored.uploadedAs.calories === undefined)) &&
    stored.calories != null &&
    Number(stored.calories) === macroKcal(stored)
  // Editors send the stored figure back, some rounded
  const isUntouched =
    given.calories === undefined || Math.abs(Number(given.calories) - stored.calories) <= 0.5
  const haveMacrosChanged = ['protein', 'carbs', 'fat'].some(
    (key) => Number(edited[key] ?? 0) !== Number(stored[key] ?? 0)
  )
  if (isDerived && isUntouched && haveMacrosChanged) edited.calories = macroKcal(edited)
}

/** What the fluid and the nutrients of a food follow from. */
const VALUE_FIELDS = [
  ...PORTION_FIELDS,
  'name',
  'quantity',
  'amount',
  'unit',
  'entryType',
  'hydrationFactor',
  'noFluid'
]

/**
 * Keeps what an app uploaded for a food that the athlete changes here: a total of the app is about
 * those values. An item that notes it in `uploadedAs` has it until another food takes its place.
 */
function uploadedValues(stored: Record<string, any>, replaced = false) {
  if (!isUploadSource(stored.source) || stored.importReplaced) {
    return stored.uploadedValues ? { uploadedValues: stored.uploadedValues } : {}
  }
  const sent = stored.uploadedValues ?? stored.uploadedAs ?? stored
  return {
    ...(replaced ? { importReplaced: true } : {}),
    ...(replaced || !stored.uploadedAs
      ? {
          uploadedValues: Object.fromEntries(
            VALUE_FIELDS.filter((field) => sent[field] !== undefined).map((field) => [
              field,
              sent[field]
            ])
          )
        }
      : {})
  }
}

/** Water with nothing in it that was stored as a volume alone: a new amount is in ml. */
function withWaterPortion(stored: Record<string, any>, edit: Record<string, any>) {
  const ml = Number(stored.water_ml ?? stored.fluidMl)
  const isBareDrink =
    isDrinkEntry(stored) &&
    !holdsNutrients(stored) &&
    !(Number(stored.amount) > 0) &&
    !stored.unit &&
    !stored.quantity
  // Clients that show no amount for it send a zero along with other edits
  return edit.amount > 0 && isBareDrink && ml > 0 ? { ...stored, amount: ml, unit: 'ml' } : stored
}

/** Notes what the athlete set on an imported food, so that the next sync keeps it. */
function withCorrections(
  stored: Record<string, any>,
  given: Record<string, any>,
  edited: Record<string, any>,
  exact = false
) {
  const isImport =
    (stored.source === 'yazio' || stored.source === 'fitbit') && !stored.importReplaced
  if (!isImport) return edited
  const nutrients = UPLOAD_NUTRIENTS.filter(
    // The mobile app sends every value back, rounded
    (field) =>
      given[field] !== undefined &&
      Math.abs(Number(given[field]) - Number(stored[field] ?? 0)) > (exact ? 0 : 0.5)
  )
  const fields = CORRECTED_FIELDS.filter(
    (field) =>
      given[field] !== undefined && comparableValue(given, field) !== comparableValue(stored, field)
  )
  const withNoted = (key: string, changed: string[]) =>
    changed.length ? { [key]: [...new Set([...(stored[key] ?? []), ...changed])] } : {}
  return {
    ...edited,
    ...withNoted('correctedNutrients', nutrients),
    ...withNoted('correctedFields', fields)
  }
}

const CORRECTED_FIELDS = ['name', 'absorptionType']

/**
 * An imported food as the provider sends it now, with the name and the absorption that the athlete
 * gave it. One that is the same again is no correction any more.
 */
export function withCorrectedFields(incoming: Record<string, any>, stored: Record<string, any>) {
  const corrected = ((stored.correctedFields ?? []) as string[]).filter(
    (field) => comparableValue(stored, field) !== comparableValue(incoming, field)
  )
  if (!corrected.length) return incoming
  return {
    ...incoming,
    ...Object.fromEntries(corrected.map((field) => [field, stored[field]])),
    correctedFields: corrected
  }
}

/**
 * Water logged here comes on top of what a food app reports, also when an edit or a replacement
 * makes an item plain water. A food app's own water is part of its total already.
 */
function withWaterMark(
  stored: Record<string, any>,
  edited: Record<string, any>,
  replaced?: boolean
) {
  if (!isPlainWater(edited)) {
    // A drink with nothing in it stays added water under another name
    if (edited.entryType === 'HYDRATION' && !holdsNutrients(edited)) return edited
    const { addsToSyncedTotal: _mark, ...food } = edited
    return food
  }
  const isImport =
    (edited.source === 'yazio' || edited.source === 'fitbit') && !edited.importReplaced
  const becameWater = replaced || !isPlainWater(stored)
  return becameWater && !isImport && !edited.withMeal && !edited.setsHydrationTotal
    ? { ...edited, addsToSyncedTotal: true }
    : edited
}

function applyFields(
  stored: Record<string, any>,
  given: Record<string, any>,
  { replaced = false }: { replaced?: boolean }
): Record<string, any> {
  let edit = withStoredUnit(stored, withQuantityAsAmount(stored, given))

  if (replaced) {
    const kept = Object.fromEntries(
      Object.entries(stored).filter(([field]) => !REPLACED_FIELDS.includes(field))
    )
    return normalizeFluidFields({
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      ...kept,
      ...edit,
      ...(stored.source === 'fitbit' || stored.source === 'yazio' ? { importReplaced: true } : {})
    })
  }

  // The editor sends only the changed unit. Keep the amount before dropping the quantity text.
  if (
    edit.unit !== undefined &&
    edit.amount === undefined &&
    edit.quantity === undefined &&
    !stored.amount
  ) {
    const portion = portionOf(stored)
    if (portion) edit = { ...edit, amount: portion.amount }
  }

  const scaled = scaledToAmount(stored, edit)
  const merged: Record<string, any> = { ...stored, ...scaled, ...edit }
  // Another name can be another drink. A better name for the same kind keeps what was stored.
  if (hydrationFactorOf(edit.name ?? stored.name) !== hydrationFactorOf(stored.name)) {
    delete merged.hydrationFactor
  }
  const amountChanged =
    edit.amount !== undefined && Number(edit.amount) !== Number(stored.amount ?? 0)
  const unitChanged = edit.unit !== undefined && edit.unit !== (stored.unit ?? '')
  const storedWater = stored.water_ml ?? stored.fluidMl ?? stored.waterMl
  const waterChanged = edit.water_ml !== undefined && edit.water_ml !== Number(storedWater ?? 0)

  // The quantity text and the amount with its unit name one portion
  if (edit.quantity === undefined) {
    if (amountChanged || unitChanged) delete merged.quantity
  } else if (edit.quantity !== stored.quantity) {
    if (edit.amount === undefined) delete merged.amount
    if (edit.amount === undefined && edit.unit === undefined) delete merged.unit
  }

  if (
    (edit.quantity !== undefined &&
      edit.quantity !== stored.quantity &&
      !edit.quantityIsAmbiguous) ||
    amountChanged ||
    unitChanged
  )
    delete merged.quantityIsAmbiguous

  // A unit that gives no volume (e.g. glass or cup) can't replace the stored one
  const describesFluid =
    merged.amount != null &&
    // Asked about the unit alone: whether this item is a drink is decided on re-derive
    volumeOfUnit(String(merged.unit || '')) !== null

  if (waterChanged) {
    const { fluidMl, waterMl, noFluid, ...rest } = merged
    // Without the mark, a zero would be read as "not given" and derived from amount or quantity
    return normalizeFluidFields(edit.water_ml === 0 ? { ...rest, noFluid: true } : rest)
  }

  // More of a food that was corrected to hold no fluid still holds none
  const staysDry = scaled && stored.noFluid
  if ((amountChanged || unitChanged) && describesFluid && !staysDry) {
    const { fluidMl, water_ml, waterMl, noFluid, ...rest } = merged
    const derived = normalizeFluidFields(rest)
    if (derived.fluidMl > 0 || !(Number(storedWater) > 0) || !/^\s*[cd]l\s*$/i.test(merged.unit)) {
      return derived
    }
    // Drinks are known by their English names only. One that held fluid stays a drink in cl or dl.
    const { fluidMl: volume } = normalizeFluidFields({
      name: 'water',
      amount: merged.amount,
      unit: merged.unit
    })
    return normalizeFluidFields({ ...rest, water_ml: volume })
  }

  return normalizeFluidFields(merged)
}

const UPLOAD_NUTRIENTS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar']
const UPLOADED_FIELDS = [
  ...UPLOAD_NUTRIENTS,
  'name',
  'logged_at',
  'meal',
  'absorptionType',
  'quantity'
]

/**
 * What the app sent for this food before. The released version did not note it, but stored the item
 * as sent: every edit made here adds fields of its own. Null when the item has been edited.
 */
export function uploadBaseline(stored: Record<string, any>): Record<string, any> | null {
  if (stored.uploadedAs) return stored.uploadedAs
  // A water total set by hand marks the food that it covers, and leaves its values
  const {
    id: _id,
    source: _source,
    coveredByHydrationTotal: _covered,
    caloriesFromMacros: _worked,
    ...sent
  } = stored
  return Object.keys(sent).every((field) => UPLOADED_FIELDS.includes(field)) ? sent : null
}

/** Whether a stored upload is the food that is sent now, by all that the app tells about it. */
const isSameUpload = (stored: any, sent: Record<string, any>) =>
  // Calories that the app leaves out are stored since CW-1627
  UPLOAD_NUTRIENTS.every(
    (field) => withDerivedCalories(stored)[field] === withDerivedCalories(sent)[field]
  ) &&
  String(stored.name) === String(sent.name) &&
  Date.parse(stored.logged_at) === Date.parse(sent.logged_at)

/** Whether the day holds uploads or totals from before API keys had a source of their own. */
export function hasUnnamedUploads(day: Record<string, any>): boolean {
  const { apps, floors, day: firstFloors } = day.rawJson?.statedTotals ?? {}
  return (
    MEALS.some((meal) => Array.isArray(day[meal]) && day[meal].some(isUnnamedUpload)) ||
    Boolean(apps?.manual || floors?.manual) ||
    Object.values(firstFloors ?? {}).some((note: any) => note?.source === 'manual')
  )
}

/**
 * The day with the uploads of before as food of this API key, so that its next upload replaces and
 * corrects them, and what was stated for them. Where another key can have uploaded them, only the
 * foods that this key sends again are known to be its own. The rest stays as it is.
 */
export function withUploadsOf<T extends Record<string, any>>(
  day: T,
  source: string,
  { isOnlyKey, sent }: { isOnlyKey: boolean; sent: Array<Record<string, any>> }
): T {
  if (!hasUnnamedUploads(day)) return day
  const isTheirs = (item: any) =>
    isUnnamedUpload(item) &&
    (isOnlyKey || sent.some((food) => food.id === item.id || isSameUpload(item, food)))
  const items = MEALS.flatMap((meal) => (Array.isArray(day[meal]) ? day[meal] : []))
  const adopted = new Set(items.filter(isTheirs).map((item) => item.id))
  if (!isOnlyKey && !adopted.size) return day

  const stated = statedTotalsOf(day)
  const { manual: ofFoods = {}, ...apps } = stated.apps
  const { manual: ofDay, ...floors } = stated.floors
  const { manual: ofGone, ...gone } = stated.gone
  const split = (isAdopted: boolean) =>
    Object.fromEntries(
      Object.entries(ofFoods).flatMap(([key, note]) => {
        if (!('foods' in note)) return []
        const all = Object.entries(note.foods)
        const foods = all.filter(([id]) => adopted.has(id) === isAdopted)
        // Water beyond the foods goes with the ones that are sent again
        const isBeyondHere = (isOnlyKey || all.some(([id]) => adopted.has(id))) === isAdopted
        const beyond =
          isBeyondHere && note.beyond
            ? { beyond: note.beyond, ...(note.within && { within: note.within }) }
            : {}
        return foods.length || 'beyond' in beyond
          ? [[key, { foods: Object.fromEntries(foods), ...beyond }]]
          : []
      })
    )
  const appsOfKeys = {
    ...apps,
    manual: split(false),
    [source]: { ...split(true), ...apps[source] }
  }
  return {
    ...day,
    ...Object.fromEntries(
      MEALS.filter((meal) => Array.isArray(day[meal])).map((meal) => [
        meal,
        day[meal].map((item: any) => (isTheirs(item) ? { ...item, source } : item))
      ])
    ),
    rawJson: withStatedTotals(day.rawJson, {
      apps: isOnlyKey ? withRenamedFloor(appsOfKeys, 'manual', source) : appsOfKeys,
      floors: isOnlyKey ? { ...floors, [source]: { ...ofDay, ...floors[source] } } : stated.floors,
      gone: isOnlyKey ? { ...gone, [source]: { ...ofGone, ...gone[source] } } : stated.gone
    })
  }
}

/** The fields an app sends that differ from what is stored. `sent` has its time resolved. */
export function changedFromStored(stored: Record<string, any>, sent: Record<string, any>) {
  const now: Record<string, any> = sent.uploadedAs ?? {}
  return Object.keys(now).filter((field) => {
    if (field === 'name') {
      const name = String(now.name).trim()
      return name !== '' && name !== stored.name
    }
    if (field === 'logged_at') {
      return (
        now.logged_at !== stored.logged_at &&
        Date.parse(sent.logged_at) !== Date.parse(stored.logged_at)
      )
    }
    return now[field] !== stored[field]
  })
}

/**
 * A food that an app sends again under its ID. `uploadedAs` holds what the app sent before, so only
 * what the app has changed since is applied, and edits made here stay. Null when nothing changed,
 * or when it can't be told what the app has changed.
 */
export function applyUploadCorrection(stored: Record<string, any>, sent: Record<string, any>) {
  const before = uploadBaseline(stored)
  const now = sent.uploadedAs
  if (!before || !now || stored.source !== sent.source) return null
  const changed = stored.uploadedAs
    ? Object.keys(now).filter((field) => now[field] !== before[field])
    : changedFromStored(stored, sent)
  if (!changed.length) return null
  // The nutrients sent with another portion belong to it
  if (changed.includes('quantity')) {
    changed.push(...UPLOAD_NUTRIENTS.filter((field) => now[field] !== undefined))
  }
  const edit = Object.fromEntries(
    changed.filter((field) => field !== 'meal').map((field) => [field, sent[field]])
  )
  // A field that was left out this time keeps what was sent for it before, for the portion of now
  const scaled = applyItemEdit(before, edit, { fromApp: true })
  const portion = Object.fromEntries(
    UPLOAD_NUTRIENTS.filter((field) => before[field] !== undefined).map((field) => [
      field,
      scaled[field]
    ])
  )
  const corrected = applyItemEdit(stored, edit, { fromApp: true })
  // Calories that were worked out from the macros follow them, unless the athlete changed them
  const isDerived =
    before.calories === undefined &&
    now.calories === undefined &&
    (stored.calories === undefined ||
      stored.calories === itemKcal(before) ||
      stored.calories === macroKcal(stored))
  return {
    ...(isDerived ? withDerivedCalories({ ...corrected, calories: undefined }) : corrected),
    uploadedAs: { ...before, ...portion, ...now }
  }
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
 * field was changed in both places. With `nutrientsMatchAmount`, the nutrients of a changed amount
 * count as changed too, as the athlete saw them beside it.
 */
export function pickChangedFields(
  stored: Record<string, any>,
  original: Record<string, any>,
  edit: Record<string, any>,
  { nutrientsMatchAmount = false } = {}
): Record<string, any> | null {
  const changes: Record<string, any> = {}
  const openedAmount = Number(portionOf(original)?.amount ?? original.amount) || 0
  const given =
    nutrientsMatchAmount && openedAmount !== comparableValue(edit, 'amount')
      ? ['calories', 'protein', 'carbs', 'fat']
      : []

  // The editor shows the quantity text of food logged in the chat as amount and unit
  const withPortion = (item: Record<string, any>) =>
    Number(item.amount) > 0 ? item : { ...item, ...portionOf(item) }

  for (const field of [...EDITABLE_NUMBERS, ...EDITABLE_TEXTS]) {
    if (edit[field] === undefined) continue
    const [now, shown, wanted] = [withPortion(stored), withPortion(original), edit].map((item) =>
      comparableValue(item, field)
    )
    // A time that was left to the server can't have been changed by anyone else. The editor sends
    // it as empty; an item that never had a time lacks the field.
    const opened =
      field === 'logged_at' && original.logged_at === '' && edit.logged_at ? now : shown
    if (wanted === opened && !given.includes(field)) continue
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
