import { Prisma, type BodyMeasurementEntry, type Wellness } from '@prisma/client'
import {
  ATHLETE_EDITED_WHERE,
  athleteEditedFields,
  isAthleteEntry,
  isAthleteWrite
} from './wellness-edits'
import { roundToTwoDecimals } from './number'
import { USER_EDITED_KEY } from './services/bodyMeasurementService'
import { wellnessPatchSchema } from './wellnessPatch'

/** The columns that hold a reading or an entry; everything else is bookkeeping. */
const VALUE_FIELDS = [
  ...Object.keys(wellnessPatchSchema.shape).filter((field) => field !== 'date'),
  'tsb'
]

/** Days that may hold something the athlete entered. All other days are imports. */
export const MAYBE_ENTERED_WHERE = {
  OR: [
    ...ATHLETE_EDITED_WHERE.OR,
    // Older than the history
    { history: { equals: Prisma.AnyNull } },
    { history: { equals: [] } }
  ]
} satisfies Prisma.WellnessWhereInput

const isEmpty = (value: unknown) =>
  value == null || (typeof value === 'object' && Object.keys(value).length === 0)

const SLEEP_DURATIONS = ['sleepSecs', 'sleepHours']

/** An athlete's value of a field, also when an import of the time before edits were protected replaced it. */
function enteredValue(history: any[], field: string, current: unknown): unknown {
  const fields = SLEEP_DURATIONS.includes(field) ? SLEEP_DURATIONS : [field]
  const entered = history.findLastIndex(
    (entry) =>
      isAthleteEntry(entry) &&
      fields.some((name) => entry.changedFields?.includes(name) || entry.changes?.[name])
  )
  if (entered < 0) return current
  const replaced = history.slice(entered + 1).find((entry) => entry?.changes?.[field])
  return replaced ? replaced.changes[field].old : current
}

/** The athlete's entries without the imported values that they replaced. */
function withoutReplacedImports(entries: any[]): any[] {
  const entered = new Map<string, unknown>()
  return entries.map((entry) => {
    if (!entry.changes || typeof entry.changes !== 'object') return entry
    const changes = Object.fromEntries(
      Object.entries<any>(entry.changes).map(([field, change]) => {
        const old = entered.get(field) ?? null
        entered.set(field, change?.new)
        return [field, { ...change, old }]
      })
    )
    return { ...entry, changes }
  })
}

/** What a wipe did to a wellness day: `unknown` for one that an earlier wipe deleted. */
export type WipedDay = 'unknown' | 'keep' | 'delete' | Prisma.WellnessUpdateInput

/** Whether an entry in Measurements is the copy of an imported wellness value that a wipe removes. */
export function isWipedMeasurement(
  entry: Pick<
    BodyMeasurementEntry,
    'source' | 'metricKey' | 'value' | 'isDeleted' | 'customMetrics'
  >,
  day: WipedDay
): boolean {
  if (day === 'keep' || isAthleteWrite(entry.source)) return false
  const isEdited =
    (entry.customMetrics as Record<string, unknown> | null)?.[USER_EDITED_KEY] === true
  if (isEdited && !entry.isDeleted) return false
  // Our own app writes the athlete's entries under these names too, and only the day told them apart.
  if (day === 'unknown') return entry.source !== 'wellness' && !entry.source.startsWith('oauth:')
  if (day === 'delete') return true

  const kept =
    entry.metricKey === 'weight'
      ? day.weight
      : entry.metricKey === 'body_fat_pct'
        ? day.bodyFat
        : null
  if (typeof kept !== 'number') return true
  // A deletion also hides the value that stays on the day.
  return !isEdited && !entry.isDeleted && entry.value !== roundToTwoDecimals(kept)
}

/**
 * What a wipe of the imported data leaves of a day: 'keep' for a day without imported data,
 * 'delete' for a day without entries of the athlete, and otherwise the update that removes the
 * imported fields. `corrected` holds values the athlete corrected outside of the day, in Measurements.
 */
export function withoutImportedWellness(
  row: Wellness,
  corrected: { weight?: number; bodyFat?: number } = {}
): 'keep' | 'delete' | Prisma.WellnessUpdateInput {
  const history: any[] = Array.isArray(row.history) ? row.history : []

  // No history tells who wrote these days, but every import also stores the provider's raw data.
  if (
    history.length === 0 &&
    (isAthleteWrite(row.lastSource ?? '') || (row.rawJson === null && !row.lastSource))
  ) {
    return 'keep'
  }
  const entries = history.filter(isAthleteEntry)
  if (row.rawJson === null && entries.length > 0 && entries.length === history.length) return 'keep'

  const entered = athleteEditedFields(history, row)
  const values: Record<string, unknown> = {
    ...row,
    ...Object.fromEntries(
      [...entered].map((field) => [
        field,
        enteredValue(history, field, row[field as keyof Wellness])
      ])
    ),
    ...corrected
  }
  for (const field of Object.keys(corrected)) entered.add(field)
  const kept = VALUE_FIELDS.filter((field) => entered.has(field) && !isEmpty(values[field]))
  if (kept.length === 0) return 'delete'

  const correctedFields = Object.keys(corrected)
  if (correctedFields.length > 0) {
    entries.push({
      timestamp: new Date().toISOString(),
      source: 'manual_edit',
      changedFields: correctedFields,
      changes: Object.fromEntries(
        Object.entries(corrected).map(([field, value]) => [field, { old: null, new: value }])
      )
    })
  }

  return {
    ...Object.fromEntries(
      VALUE_FIELDS.filter((field) => field !== 'customMetrics').map((field) => [
        field,
        kept.includes(field) ? values[field] : null
      ])
    ),
    ...(kept.includes('customMetrics') ? {} : { customMetrics: {} }),
    rawJson: Prisma.DbNull,
    // Without the imports' entries, which would claim the values of a new sync as their own.
    history: withoutReplacedImports(entries) as Prisma.InputJsonArray,
    lastSource: entries.at(-1)?.source ?? 'manual_edit',
    aiAnalysis: null,
    aiAnalysisJson: Prisma.DbNull,
    aiAnalysisStatus: 'NOT_STARTED',
    aiAnalyzedAt: null
  }
}
