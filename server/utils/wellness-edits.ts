import { toSleepHours } from '../../shared/sleep-quality'

/** History sources of writes the athlete made, as opposed to imports. */
export const ATHLETE_SOURCES = ['manual', 'manual_edit']

/**
 * Raw data of Withings, WHOOP and Garmin. Their keys never occur in an Intervals.icu day, which replaces
 * the rest of the raw data of a record.
 */
export const PROVIDER_RAW_KEYS = [
  'withings',
  'withings_sleep',
  'garminBodyComp',
  'recovery',
  'sleep',
  'sleepLog',
  'dailySleep',
  'sleepPeriods',
  'timeOffsetBodyBatteryValues',
  'garminSpO2',
  'garminRespiration'
]

export function isAthleteWrite(source: string) {
  return ATHLETE_SOURCES.includes(source)
}

/** Records with a write the athlete made; athleteEditedFields tells which fields it covers. */
export const ATHLETE_EDITED_WHERE = {
  OR: [...ATHLETE_SOURCES.map((source) => ({ source })), { athleteEntry: true }].map((entry) => ({
    history: { array_contains: [entry] }
  }))
}

/** Nights of 0 hours that the athlete entered; a device means by it that it recorded none. */
export const SLEEPLESS_NIGHT_WHERE = {
  sleepHours: 0,
  OR: [...ATHLETE_SOURCES.map((source) => ({ source })), { athleteEntry: true }].flatMap((writer) =>
    [{ changes: { sleepHours: { new: 0 } } }, { changedFields: ['sleepHours'] }].map((entry) => ({
      history: { array_contains: [{ ...writer, ...entry }] }
    }))
  )
}

export function isAthleteEntry(entry: any): boolean {
  return Boolean(entry?.athleteEntry) || isAthleteWrite(entry?.source)
}

/**
 * The wellness fields the athlete has entered or corrected, read from the record's history.
 * Days the athlete created before the history named the fields need the stored values too.
 */
export function athleteEditedFields(
  history: unknown,
  record?: Record<string, any> | null
): Set<string> {
  const fields = new Set<string>()
  if (!Array.isArray(history)) return fields

  for (const entry of history) {
    if (!isAthleteEntry(entry)) continue
    const changes = typeof entry.changes === 'object' ? entry.changes : null
    if (entry.changes === 'created' && !entry.changedFields) {
      // Whatever no later write touched is still what the athlete entered.
      for (const [field, value] of Object.entries(record ?? {})) {
        if (value === null || value === undefined || typeof value === 'object') continue
        if (!history.some((write) => write?.changes?.[field])) fields.add(field)
      }
    }
    for (const field of entry.changedFields ?? Object.keys(changes ?? {})) fields.add(field)
  }

  // Both hold the same duration, and reads prefer hours.
  if (fields.has('sleepSecs') || fields.has('sleepHours')) {
    fields.add('sleepSecs').add('sleepHours')
  }
  fields.delete('date')
  return fields
}

export type SleepRecord = {
  sleepHours?: number | null
  sleepSecs?: number | null
  lastSource?: string | null
  history?: unknown
}

/**
 * The hours slept on a stored day. A 0 counts when the athlete entered it, also when a device wrote
 * other values since; from a device it means that no night was recorded.
 */
export function recordedSleepHours(record: SleepRecord): number | null {
  const { sleepHours, sleepSecs, lastSource, history } = record
  const isEntered = Array.isArray(history)
    ? athleteEditedFields(history, record).has('sleepHours')
    : lastSource === 'manual'
  return toSleepHours(sleepHours, sleepSecs, isEntered ? 'manual' : null)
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
 * The value a field has without the writes of one source: what another source stored before them,
 * or null. A value that another source wrote last is returned as it is.
 */
export function valueWithoutSource(
  history: unknown,
  field: string,
  current: unknown,
  source: string
): unknown {
  let value = current
  for (const entry of (Array.isArray(history) ? history : []).toReversed()) {
    const isCreation = entry?.changes === 'created'
    const change = isCreation ? undefined : entry?.changes?.[field]
    if (!isCreation && !change) continue
    if (entry.source !== source) return value
    value = change?.old ?? null
  }
  return value
}

export const SLEEP_DETAILS = [
  'sleepScore',
  'sleepDeepSecs',
  'sleepRemSecs',
  'sleepLightSecs',
  'sleepAwakeSecs',
  'avgSleepingHr'
]

function omitSleepPayload(incoming: Record<string, any>, source: string) {
  // Garmin and Polar send a standalone sleep record. Other imports also carry daily metrics.
  if (source === 'garmin' || (source === 'polar' && incoming.sleepSecs != null)) {
    delete incoming.rawJson
    return
  }
  if (!incoming.rawJson) return
  const sleepKeys = ['sleep', 'sleepLog', 'dailySleep', 'sleepPeriods', 'withings_sleep']
  incoming.rawJson = Object.fromEntries(
    Object.entries(incoming.rawJson).filter(([key]) => !sleepKeys.includes(key))
  )
}

/** Two durations this close come from the same recording. */
export const SAME_NIGHT_TOLERANCE_SECS = 10 * 60

/** Sources that pass on what another app or device recorded. */
function isForwarder(source: string) {
  return (
    ['intervals', 'healthkit', 'health_connect'].includes(source) || source.startsWith('oauth:')
  )
}

function sleepDuration(values: Record<string, any>): number | null {
  return values.sleepSecs ?? (values.sleepHours == null ? null : values.sleepHours * 3600)
}

/** The source of the stored night, or null when no device recorded one. */
export function sleepSource(history: unknown): string | null {
  const entries: any[] = Array.isArray(history) ? history : []
  // A null marker: the night's owner went away and nobody took over.
  const released = entries.findLastIndex((entry) => entry?.sleepSource === null)
  const since = entries.slice(released + 1)
  for (const entry of [...since].reverse()) {
    if (entry?.sleepSource) return entry.sleepSource
    const isCreated = entry?.changes === 'created'
    const duration = entry?.changes?.sleepSecs ?? entry?.changes?.sleepHours
    if (!isCreated && !duration) continue
    if (!isAthleteEntry(entry)) return entry.source
    if (isCreated || duration.old == null) break
  }
  // The athlete entered the duration, so the details tell which device was worn.
  const details = since.findLast(
    (entry) => !isAthleteEntry(entry) && SLEEP_DETAILS.some((field) => entry?.changes?.[field])
  )
  if (details) return details.source
  // Sleep without any history is an old import.
  return released >= 0 || entries.some(isAthleteEntry) ? null : 'unknown'
}

/**
 * Keeps the duration, stages and score of a night from one source. The first device to record it
 * keeps it, and only a device may replace what a forwarder such as Intervals.icu passed on.
 * Another source can still fill in details the night lacks when its duration is the same.
 * Changes the sleep fields of `incoming`: null means that the stored value goes.
 * Returns whether the night now belongs to `source` instead of another one.
 */
export function mergeSleep(
  existing: Record<string, any>,
  incoming: Record<string, any>,
  source: string,
  isDurationEdited: boolean
): { isTakenOver: boolean; cleared: string[] } {
  const unchanged = { isTakenOver: false, cleared: [] }
  // Fitbit reports measured efficiency. Other providers send the athlete's own rating.
  const details = source === 'fitbit' ? [...SLEEP_DETAILS, 'sleepQuality'] : SLEEP_DETAILS
  const fields = ['sleepSecs', 'sleepHours', ...details]
  if (incoming.rawJson?.sleep === null || incoming.rawJson?.sleepLog === null) {
    incoming.rawJson = { ...incoming.rawJson }
    if (incoming.rawJson.sleep === null) delete incoming.rawJson.sleep
    if (incoming.rawJson.sleepLog === null) delete incoming.rawJson.sleepLog
  }
  if (!fields.some((field) => incoming[field] != null)) {
    if (source === 'whoop' || source === 'fitbit') omitSleepPayload(incoming, source)
    return unchanged
  }

  const owner = sleepSource(existing.history)
  const stored = sleepDuration(existing) || null
  const sent = sleepDuration(incoming)
  // A zero can retract the sender's own night, never someone else's.
  if (sent === 0 && (owner !== source || stored === null)) {
    omitSleepPayload(incoming, source)
    for (const field of fields) Reflect.deleteProperty(incoming, field)
    return unchanged
  }
  if (sent === 0) {
    incoming.sleepSecs = 0
    incoming.sleepHours = 0
  }
  const isSameNight =
    stored !== null &&
    sent !== null &&
    sent > 0 &&
    Math.abs(stored - sent) <= SAME_NIGHT_TOLERANCE_SECS
  const hasNight = stored !== null || isDurationEdited
  const mayWrite =
    !hasNight ||
    owner === null ||
    owner === source ||
    (sent !== null && isForwarder(owner) && !isForwarder(source))

  if (!mayWrite) {
    omitSleepPayload(incoming, source)
    for (const field of fields) {
      const fillsGap = isSameNight && details.includes(field) && existing[field] == null
      if (!fillsGap) Reflect.deleteProperty(incoming, field)
    }
    return unchanged
  }
  if (owner === null || sent === null) return unchanged

  // Details that this source does not send described the night it replaces.
  const isReplaced = !isDurationEdited && !isSameNight && (owner !== source || stored !== null)
  const cleared = isReplaced
    ? details.filter((field) => incoming[field] == null && existing[field] != null)
    : []
  for (const field of cleared) incoming[field] = null
  return { isTakenOver: owner !== source, cleared }
}

/** Every device measures these in its own way, so the values of two of them are not comparable. */
const RECOVERY_FIELDS = ['hrv', 'hrvSdnn', 'restingHr', 'recoveryScore', 'spO2']

/**
 * Whose recovery values a day keeps when several devices send them. Who wears a strap or ring made
 * for recovery next to a watch does so for these. The order is fixed, so that the choice is the same
 * every day, whichever device syncs first. Among sources that rank the same, the first one stays.
 */
const RECOVERY_SOURCES = ['whoop', 'oura', 'ultrahuman', 'garmin', 'polar', 'fitbit']

function recoveryRank(source: string) {
  // The pulse and oxygen of a scale or cuff are spot readings, no resting values.
  if (source === 'withings') return RECOVERY_SOURCES.length + 2
  if (isForwarder(source)) return RECOVERY_SOURCES.length + 1
  const rank = RECOVERY_SOURCES.indexOf(source)
  return rank < 0 ? RECOVERY_SOURCES.length : rank
}

/** The source of a stored value, or null when the history doesn't tell. */
export function fieldSource(history: unknown, field: string): string | null {
  const entries = (Array.isArray(history) ? history : []).filter(
    (entry) => !String(entry?.source).startsWith('backfill:')
  )
  const last = entries.findLastIndex(
    (entry) =>
      entry?.changes === 'created' ||
      entry?.changes?.[field] !== undefined ||
      entry?.recoveryFields?.includes(field)
  )
  const source = entries[last]?.source ?? null
  // A source that removed its own values left those of another behind.
  const isRemoved = entries
    .slice(Math.max(last, 0))
    .some((entry) => entry?.isRemoval && entry.source === source)
  return isRemoved ? null : source
}

/**
 * Takes the recovery values out of `incoming` that must not replace those of a preferred source.
 * A source always updates its own values, and fills in what the day lacks. Returns the fields that
 * now belong to `source` although their value stays the same, which no change would tell.
 */
export function keepRecoverySource(
  existing: Record<string, any>,
  incoming: Record<string, any>,
  source: string
): string[] {
  const takenOver: string[] = []
  for (const field of RECOVERY_FIELDS) {
    if (existing[field] == null || !(field in incoming)) continue
    const owner = fieldSource(existing.history, field)
    if (owner === null || owner === source) continue
    const isPreferred = recoveryRank(source) < recoveryRank(owner)
    if (incoming[field] == null || !isPreferred) Reflect.deleteProperty(incoming, field)
    else if (incoming[field] === existing[field]) takenOver.push(field)
  }
  return takenOver
}
