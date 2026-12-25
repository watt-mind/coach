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

/** The source that last wrote the sleep duration of a wellness record that has one. */
export function lastSleepSource(history: unknown): string | undefined {
  if (!Array.isArray(history)) return undefined
  return history.findLast(
    ({ changes }) => changes === 'created' || changes?.sleepSecs || changes?.sleepHours
  )?.source
}
