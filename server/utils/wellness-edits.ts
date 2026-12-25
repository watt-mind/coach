/** History sources of writes the athlete made, as opposed to imports. */
const ATHLETE_SOURCES = ['manual', 'manual_edit']

export function isAthleteWrite(source: string) {
  return ATHLETE_SOURCES.includes(source)
}

/** Records with a write the athlete made; athleteEditedFields tells which fields it covers. */
export const ATHLETE_EDITED_WHERE = {
  OR: [...ATHLETE_SOURCES.map((source) => ({ source })), { athleteEntry: true }].map((entry) => ({
    history: { array_contains: [entry] }
  }))
}

/** The wellness fields the athlete has entered or corrected, read from the record's history. */
export function athleteEditedFields(history: unknown): Set<string> {
  const fields = new Set<string>()
  if (!Array.isArray(history)) return fields

  for (const entry of history) {
    if (!entry?.athleteEntry && !isAthleteWrite(entry?.source)) continue
    const changes = typeof entry.changes === 'object' ? entry.changes : null
    for (const field of entry.changedFields ?? Object.keys(changes ?? {})) fields.add(field)
  }

  // Both hold the same duration, and reads prefer hours.
  if (fields.has('sleepSecs') || fields.has('sleepHours')) {
    fields.add('sleepSecs').add('sleepHours')
  }
  fields.delete('date')
  return fields
}

/** The body measurements that the athlete removed from a stored wellness record. */
export function clearedBodyMetrics(record: {
  weight?: number | null
  bodyFat?: number | null
  history?: unknown
}): Array<'weight' | 'body_fat_pct'> {
  const edited = athleteEditedFields(record.history)
  const cleared: Array<'weight' | 'body_fat_pct'> = []
  if (record.weight == null && edited.has('weight')) cleared.push('weight')
  if (record.bodyFat == null && edited.has('bodyFat')) cleared.push('body_fat_pct')
  return cleared
}

/**
 * Whether the sleep of a wellness record that has one was last recorded by another source.
 * Corrections by the athlete don't count: the import keeps those fields on its own.
 */
export function isSleepFromOtherDevice(history: unknown, source: string): boolean {
  const writes = (Array.isArray(history) ? history : []).filter(
    ({ changes }) => changes === 'created' || changes?.sleepSecs || changes?.sleepHours
  )
  const device = writes.findLast((entry) => !entry.athleteEntry && !isAthleteWrite(entry.source))
  // Sleep without any history is an old import; Withings saved none before it kept one.
  return device ? device.source !== source : writes.length === 0
}
