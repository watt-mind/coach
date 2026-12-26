import { Prisma, type Wellness } from '@prisma/client'
import {
  ATHLETE_EDITED_WHERE,
  athleteEditedFields,
  isAthleteEntry,
  isAthleteWrite
} from './wellness-edits'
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
  if (history.length === 0 && (row.rawJson === null || isAthleteWrite(row.lastSource ?? ''))) {
    return 'keep'
  }
  const entries = history.filter(isAthleteEntry)
  if (row.rawJson === null && entries.length === history.length) return 'keep'

  const entered = athleteEditedFields(history, row)
  const values: Record<string, unknown> = { ...row, ...corrected }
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
        Object.entries(corrected).map(([field, value]) => [
          field,
          { old: row[field as 'weight' | 'bodyFat'], new: value }
        ])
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
    history: entries as Prisma.InputJsonArray,
    lastSource: entries.at(-1)?.source ?? 'manual_edit',
    aiAnalysis: null,
    aiAnalysisJson: Prisma.DbNull,
    aiAnalysisStatus: 'NOT_STARTED',
    aiAnalyzedAt: null
  }
}
