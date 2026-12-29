/** What a sync keeps of a stored day, shared by the providers that import food. */
import {
  hasOlderNotes,
  isStated,
  recalculateNutritionTotals,
  withoutDeletedFoods,
  type StatedTotals
} from './totals'

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const

type Day = Record<string, any>

const itemsOf = (day: Day): any[] =>
  MEALS.flatMap((meal) => (Array.isArray(day[meal]) ? day[meal] : []))

/** The athlete put another food in the place of an imported one. */
export const isImportReplaced = (item: any) => item?.importReplaced === true

const isFromProvider = (item: any) => item?.source === 'yazio' || item?.source === 'fitbit'

const idsIn = (rawJson: unknown, field: string): string[] => {
  const ids = (rawJson as Day | null | undefined)?.[field]
  return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
}

/** The IDs of imported foods that the athlete has deleted here. */
export const deletedImports = (rawJson: unknown) => idsIn(rawJson, 'deletedImports')

/** Only a retry looks them up, and it comes soon. */
const MAX_DELETED_ENTRIES = 50

/** The IDs of the last entries that were logged here or uploaded, and deleted since. */
export const deletedEntries = (rawJson: unknown) => idsIn(rawJson, 'deletedEntries')

/**
 * The `rawJson` to save with meals from which food was deleted. It names the foods that are gone, so
 * that neither the next sync nor a late retry of the request that added one brings them back. Empty
 * when no food with an ID is gone, unless what apps stated is still noted in an older form.
 */
export function withDeletions(day: Day, mealChanges: Day): { rawJson?: any } {
  const left = new Set(itemsOf({ ...day, ...mealChanges }).map((item) => item?.id))
  const gone = itemsOf(day).filter((item) => typeof item?.id === 'string' && !left.has(item.id))
  if (!gone.length && !hasOlderNotes(day.rawJson)) return {}
  const idsOf = (items: any[]) => items.map((item) => item.id as string)

  const rawJson =
    day.rawJson && (typeof day.rawJson !== 'object' || Array.isArray(day.rawJson))
      ? { uploaded: day.rawJson }
      : day.rawJson
  const imports = new Set([...deletedImports(rawJson), ...idsOf(gone.filter(isFromProvider))])
  const entries = idsOf(gone.filter((item) => !isFromProvider(item)))
  return {
    rawJson: {
      ...withStatedTotals(rawJson, withoutDeletedFoods(day, gone)),
      ...(imports.size ? { deletedImports: [...imports] } : {}),
      ...(entries.length
        ? {
            deletedEntries: [...new Set([...deletedEntries(rawJson), ...entries])].slice(
              -MAX_DELETED_ENTRIES
            )
          }
        : {})
    }
  }
}

/**
 * The incoming day without the foods that the athlete has replaced or deleted here, also in its
 * totals.
 */
export function withoutReplacedFoods<T extends Day>(
  incoming: T,
  existing: Day,
  identityOf: (item: any) => string | null
): T {
  const replaced = new Set(
    [
      ...itemsOf(existing).filter(isImportReplaced),
      ...deletedImports(existing.rawJson).map((id) => ({ id }))
    ]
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

const PROVIDER_KEYS = [
  'summary',
  'items',
  'waterLog',
  'independentTotals',
  'appliedUploads',
  'deletedImports',
  'deletedEntries',
  'belowItems',
  'statedTotals'
]

/**
 * The `rawJson` of a day after an upload. What the food sync stored there stays: without it, the
 * next sync can't tell the uploaded totals from its own.
 */
export function withProviderSnapshot(uploaded: unknown, stored: unknown) {
  if (!uploaded) return stored || null
  const snapshot = Object.fromEntries(
    PROVIDER_KEYS.flatMap((key) => {
      const value = (stored as Day | null | undefined)?.[key]
      return value === undefined ? [] : [[key, value]]
    })
  )
  if (!Object.keys(snapshot).length) return uploaded
  const metadata =
    typeof uploaded === 'object' && !Array.isArray(uploaded) ? uploaded : { uploaded }
  return { ...metadata, ...snapshot }
}

/** How long an app can repeat an upload with a request ID. */
const UPLOAD_RETRY_MS = 7 * 24 * 60 * 60 * 1000
/** Only keeps the row small: more than one upload a minute for a whole day. */
const MAX_APPLIED_UPLOADS = 2000

/**
 * The uploads with a request ID that this day already holds, as `content.date@minute`: hashes of
 * what was sent and of its date, and the time in base 36.
 */
export const appliedUploads = (rawJson: unknown): string[] => {
  const entries = (rawJson as Day | null | undefined)?.appliedUploads
  // An app can have sent a field of this name in its own `rawJson`
  return Array.isArray(entries) ? entries.filter((entry) => typeof entry === 'string') : []
}

/**
 * The note of an upload, if the day has one. `keys` can be of the content alone, or with the date.
 * `isPartial` says that some of its items could not be updated.
 */
export const findAppliedUpload = (rawJson: unknown, keys: string[]) => {
  for (const entry of appliedUploads(rawJson)) {
    const [content, date, partial] = entry.split('@')[0]!.split('.')
    if (keys.includes(content!) || keys.includes(`${content}.${date}`)) {
      return { isPartial: partial === 'p' }
    }
  }
  return null
}

export const appliedUploadEntry = (key: string) =>
  `${key}@${Math.floor(Date.now() / 60_000).toString(36)}`

function withoutExpired(entries: string[]) {
  const oldest = Math.floor((Date.now() - UPLOAD_RETRY_MS) / 60_000)
  return (
    entries
      // Notes of the released version carry no time: they expire from their first rewrite
      .map((entry) => (entry.includes('@') ? entry : appliedUploadEntry(entry)))
      .filter((entry) => parseInt(entry.split('@')[1] ?? '', 36) >= oldest)
      .slice(-MAX_APPLIED_UPLOADS)
  )
}

/** Notes uploads in `rawJson`, so that the write that applies one also tells that it did. */
export function withAppliedUploads(rawJson: unknown, entries: string[]) {
  if (entries.length === 0) return rawJson
  const metadata =
    rawJson && (typeof rawJson !== 'object' || Array.isArray(rawJson))
      ? { uploaded: rawJson }
      : (rawJson as Day | null)
  return { ...metadata, appliedUploads: withoutExpired(entries) }
}

/** Notes in `rawJson` what apps stated for the day. An upload can't bring notes of its own. */
export function withStatedTotals(
  rawJson: unknown,
  { apps, floors, gone }: StatedTotals
): Day | null {
  const metadata: Day | null =
    rawJson && (typeof rawJson !== 'object' || Array.isArray(rawJson))
      ? { uploaded: rawJson }
      : (rawJson as Day | null)
  const noted = [apps, floors, gone].map((ofApps) =>
    Object.fromEntries(
      Object.entries(ofApps).filter(([, totals]) => Object.keys(totals).length > 0)
    )
  )
  if (noted.every((ofApps) => Object.keys(ofApps).length === 0)) {
    if (!metadata || !('statedTotals' in metadata)) return rawJson as Day | null
    const { statedTotals: _none, ...others } = metadata
    return others
  }
  const [notedApps, notedFloors, notedGone] = noted
  return {
    ...metadata,
    statedTotals: {
      apps: notedApps,
      floors: notedFloors,
      ...(Object.keys(notedGone!).length ? { gone: notedGone } : {})
    }
  }
}

type Totals = Partial<Record<(typeof NUTRIENTS)[number], number>>

/** What `rawJson.independentTotals` remembers, as the floor can't be read off a day above it. */
interface IndependentTotals {
  kept: Totals
  /** The day total minus its items, and the food not from the provider, when saved. */
  surplus: Totals
  own: Totals
}

/**
 * Stored totals that came neither from the items of the day nor from this provider's last sync, such
 * as an upload of totals only. The same food may be in both, so they are a floor for the new totals.
 */
export function keepIndependentTotals(
  totals: Day,
  {
    stored,
    merged,
    lastSync,
    stated,
    isSynced,
    identityOf
  }: {
    stored: Day
    /** The meals of the day after this sync. */
    merged: Day
    /** The provider's last import of the day, as normalized then. */
    lastSync: Day | null
    /** Notes say what these totals are made of, so there is nothing to find out. */
    stated: StatedTotals
    isSynced: (item: any) => boolean
    identityOf: (item: any) => string | null
  }
): { kept: Totals; record: IndependentTotals | null } {
  // A provider's day figures can exceed its items. Without its last import that can't be told apart
  // from other totals, and deleted food would stay counted.
  const isUnexplained = itemsOf(stored).some((item) => {
    if (isImportReplaced(item)) return false
    if (isSynced(item)) return !lastSync
    return isFromProvider(item)
  })
  if (isUnexplained) return { kept: {}, record: null }

  const ownOf = (day: Day) =>
    recalculateNutritionTotals(
      Object.fromEntries(
        MEALS.map((meal) => [
          meal,
          (Array.isArray(day[meal]) ? day[meal] : []).filter(
            (item: any) => isImportReplaced(item) || !isSynced(item)
          )
        ])
      )
    )
  const ofItems = recalculateNutritionTotals(stored)
  const ofLastItems = recalculateNutritionTotals(lastSync ?? {})
  const ofMergedItems = recalculateNutritionTotals(merged)
  const own = ownOf(stored)
  const mergedOwn = ownOf(merged)
  const lastItems = new Map(itemsOf(lastSync ?? {}).map((item) => [identityOf(item), item]))
  /** What items stored without a figure held in the last import: the day total includes it. */
  const missingIn = (key: (typeof NUTRIENTS)[number]) =>
    itemsOf(stored)
      .filter((item) => isSynced(item) && !(Number(item[key]) > 0))
      .reduce((sum, item) => sum + Number(lastItems.get(identityOf(item))?.[key] ?? 0), 0)
  const last: IndependentTotals | undefined = stored.rawJson?.independentTotals
  const kept: Totals = {}
  const record: IndependentTotals = { kept: {}, surplus: {}, own: {} }

  for (const key of NUTRIENTS) {
    if (isStated(stated, key)) continue
    const beyondItems = Math.max(0, Number(lastSync?.[key] ?? 0) - ofLastItems[key])
    const total = Number(stored[key] ?? 0)
    let independent: number | undefined
    // One more than the known food can be rounding
    if (total > ofItems[key] + beyondItems + missingIn(key) + 1) {
      independent = total
    } else if (
      last?.kept[key] !== undefined &&
      // Edits of items leave this as it was; another total written since then replaces the floor
      Math.abs(total - ofItems[key] - (last.surplus[key] ?? 0)) <= 1
    ) {
      independent = last.kept[key]! + own[key] - (last.own[key] ?? 0)
    }
    if (independent === undefined || !(independent > 0)) continue

    const incoming = Number(totals[key] ?? 0)
    if (independent > incoming) kept[key] = independent
    record.kept[key] = independent
    record.surplus[key] = Math.max(independent, incoming) - ofMergedItems[key]
    record.own[key] = mergedOwn[key]
  }

  return { kept, record: Object.keys(record.kept).length ? record : null }
}
