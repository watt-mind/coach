import { sportFamily } from '../../shared/sport-family'
import { getStressScore, type WorkoutLoad } from '../../shared/training-load'
import { formatDateUTC } from './date'
import { recordedSleepHours } from './wellness-edits'

export type ProactiveAlert =
  | { kind: 'load'; percent: number }
  | { kind: 'hrv' }
  | { kind: 'sleep'; hours: number }
  | { kind: 'missed'; count: number }

interface OpenSession {
  date: Date
  type: string | null
  durationSec: number | null
  tss: number | null
  workIntensity: number | null
}

/** A visible workout that is not linked to a session. */
export interface UnplannedWorkout extends WorkoutLoad {
  /** Local day (yyyy-MM-dd). */
  day: string
  type: string | null
  durationSec: number | null
}

export interface AlertInputs {
  /** The athlete's local day, as its UTC midnight. */
  today: Date
  /** The 35 days up to yesterday, oldest first. */
  loads: { tss: number; tsb: number }[]
  wellness: {
    date: Date
    hrv: number | null
    hrvSdnn: number | null
    sleepSecs: number | null
    sleepHours: number | null
    /** Tells a night without sleep from one that was not recorded. */
    history?: unknown
    tags: string | null
    injury: string | null
  }[]
  /** Open sessions of the last seven days, without today. */
  openSessions: OpenSession[]
  /** Local days (yyyy-MM-dd) of the visible workouts since the day before the open sessions. */
  trainedDays: Set<string>
  /** The workouts of those days that are not linked to a session, nor of one marked as done. */
  unplannedWorkouts: UnplannedWorkout[]
  /** Local days (yyyy-MM-dd) that a calendar note marks as sick, injured or on holiday. */
  daysOff: Set<string>
  /** A source of activities has failed since its last import, so done sessions can be missing. */
  activitySyncFailed?: boolean
}

export const LOAD_DAYS = 35
export const WELLNESS_DAYS = 32
export const SESSION_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

const LOAD_RATIO = 1.5
const MIN_USUAL_WEEK_TSS = 100
const TIRED_TSB = -15

const NIGHTS = 3
const MIN_BASELINE_NIGHTS = 14
const MIN_HRV_DROP = 0.1
const SHORT_NIGHT_HOURS = 6
const MIN_SLEEP_LOSS_HOURS = 1

/** On different days. */
const MIN_MISSED = 2
export const KEY_TSS = 70
const KEY_INTENSITY = 0.85
const KEY_INTENSITY_MIN_SEC = 30 * 60
/** A workout of another sport stands in for a session from this share of its load on. */
const MIN_EFFORT_SHARE = 0.5

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function findLoadAlert({ loads }: AlertInputs): ProactiveAlert | null {
  if (loads.length < LOAD_DAYS) return null
  const days = loads.slice(-LOAD_DAYS)
  const week = sum(days.slice(-7).map(({ tss }) => tss))
  const usualWeek = sum(days.slice(0, -7).map(({ tss }) => tss)) / 4
  if (usualWeek < MIN_USUAL_WEEK_TSS) return null
  // Days without data count as 0, so an empty week means a new athlete or a break, not a low load.
  const weeks = [0, 7, 14, 21].map((from) => days.slice(from, from + 7))
  if (weeks.some((days) => sum(days.map(({ tss }) => tss)) === 0)) return null
  if (week < usualWeek * LOAD_RATIO || days.at(-1)!.tsb > TIRED_TSB) return null
  return { kind: 'load', percent: Math.round((week / usualWeek - 1) * 100) }
}

/** The last nights and the ones before them, or nothing when either says too little. */
function recentNights(
  inputs: AlertInputs,
  read: (day: AlertInputs['wellness'][number]) => number | null
) {
  const nights = inputs.wellness
    .filter((day) => day.date <= inputs.today)
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .flatMap((day) => {
      const value = read(day)
      return value === null ? [] : [{ date: day.date, value }]
    })
  const recent = nights.slice(-NIGHTS)
  const usual = nights.slice(0, -NIGHTS).map(({ value }) => value)
  if (usual.length < MIN_BASELINE_NIGHTS) return null
  // In a row, up to today or, before today's sync, up to yesterday.
  const last = recent.at(-1)!.date.getTime()
  if (last < inputs.today.getTime() - DAY_MS) return null
  if (recent[0]!.date.getTime() !== last - (NIGHTS - 1) * DAY_MS) return null
  return { recent: recent.map(({ value }) => value), usual }
}

function findHrvAlert(inputs: AlertInputs): ProactiveAlert | null {
  // The two measures have different scales, so the nights must all come from the same one.
  for (const key of ['hrv', 'hrvSdnn'] as const) {
    const nights = recentNights(inputs, (day) => day[key] || null)
    if (!nights) continue
    const average = mean(nights.usual)
    const deviation = Math.sqrt(mean(nights.usual.map((value) => (value - average) ** 2)))
    const limit = Math.min(average - deviation, average * (1 - MIN_HRV_DROP))
    if (nights.recent.every((value) => value < limit)) return { kind: 'hrv' }
  }
  return null
}

function findSleepAlert(inputs: AlertInputs): ProactiveAlert | null {
  const nights = recentNights(inputs, recordedSleepHours)
  if (!nights) return null
  const limit = Math.min(SHORT_NIGHT_HOURS, mean(nights.usual) - MIN_SLEEP_LOSS_HOURS)
  if (!nights.recent.every((hours) => hours < limit)) return null
  return { kind: 'sleep', hours: Math.round(mean(nights.recent) * 10) / 10 }
}

export const isKeySession = ({
  type,
  durationSec,
  tss,
  workIntensity
}: Omit<OpenSession, 'date'>) =>
  type !== 'Rest' &&
  ((tss ?? 0) >= KEY_TSS ||
    ((workIntensity ?? 0) >= KEY_INTENSITY && (durationSec ?? 0) >= KEY_INTENSITY_MIN_SEC))

/**
 * An injury is a grade from Intervals.icu (1 none, 2 niggle, 3 poor, 4 injured), a status or the
 * athlete's own words, in any language of the app. Only a grade from 3 keeps from training.
 */
const NO_INJURY =
  /^\s*([0-2]|healthy|normal|ok|n\/?a|-+|(none|no|not|nope|nothing|kein\w*|nein|ning\S*|nada|nessun\w*|aucun\w*|non|geen|nee|nincs\w*|nem|нет|без|なし|无|没有)(\s.*)?)?[\s.!]*$/i
export const isInjured = (injury: string | null | undefined) => !NO_INJURY.test(injury ?? '')
const UNWELL_TAGS = /\b(sick|ill|injur)/i
const AWAY_TAGS = /\b(travel|holiday|vacation)/i

const sportOf = (type: string | null) => sportFamily(type) ?? type?.toLowerCase()
const isSameSport = (session: OpenSession, workout: UnplannedWorkout) =>
  Boolean(session.type) && sportOf(session.type) === sportOf(workout.type)

/** At least half of the planned load, or of the planned time when one of the loads is unknown. */
function isSimilarEffort({ tss, durationSec }: OpenSession, workout: UnplannedWorkout) {
  const load = getStressScore(workout)
  if (tss && load > 0) return load >= tss * MIN_EFFORT_SHARE
  return Boolean(durationSec) && (workout.durationSec ?? 0) >= durationSec! * MIN_EFFORT_SHARE
}

/**
 * Pairs the sessions with workouts that may just not be linked to them, each with one. Takes both
 * out of their lists and returns the sessions.
 */
function takeDone<T extends OpenSession>(
  sessions: Set<T>,
  workouts: Set<UnplannedWorkout>,
  dayOffsets: number[],
  matches: typeof isSameSport
): T[] {
  return [...sessions].filter((session) => {
    const days = dayOffsets.map((offset) =>
      formatDateUTC(new Date(session.date.getTime() + offset * DAY_MS))
    )
    const candidates = [...workouts].filter((workout) => matches(session, workout))
    const done = days.flatMap((day) => candidates.filter((workout) => workout.day === day))[0]
    if (!done) return false
    workouts.delete(done)
    return sessions.delete(session)
  })
}

/** Key sessions first, then the oldest. */
const byImportance = <T extends OpenSession>(sessions: T[]) =>
  [...sessions].sort(
    (a, b) =>
      Number(isKeySession(b)) - Number(isKeySession(a)) || a.date.getTime() - b.date.getTime()
  )

/** How far a workout is from the planned load and time of a session: 0 when it is just as planned. */
function distanceFromPlan({ tss, durationSec }: OpenSession, workout: UnplannedWorkout) {
  const factors = [
    [getStressScore(workout), tss ?? 0],
    [workout.durationSec ?? 0, durationSec ?? 0]
  ].flatMap(([done, planned]) =>
    done! > 0 && planned! > 0 ? [Math.abs(Math.log(done! / planned!))] : []
  )
  if (!factors.length) return Number.MAX_VALUE
  return factors.reduce((sum, factor) => sum + factor, 0) / factors.length
}

/**
 * Finds the sessions, such as those marked as done by hand, that have a workout which is just not
 * linked: one of the same day and sport that fits none of the other sessions better. `left` are the
 * workouts that can still stand in for another session.
 */
export function matchRecordings<T extends OpenSession>(
  sessions: T[],
  others: OpenSession[],
  unplannedWorkouts: UnplannedWorkout[]
): { recorded: T[]; left: UnplannedWorkout[] } {
  const pairsOf = (some: OpenSession[]) =>
    some.flatMap((session) =>
      unplannedWorkouts
        .filter((w) => w.day === formatDateUTC(session.date) && isSameSport(session, w))
        .map((workout) => ({ session, workout, distance: distanceFromPlan(session, workout) }))
    )
  const matched = new Map<OpenSession, UnplannedWorkout>()
  const taken = new Set<UnplannedWorkout>()
  // Of two that fit as well, one of `sessions` comes first.
  const pairs = [...pairsOf(sessions), ...pairsOf(others)]
  for (const { session, workout } of pairs.sort((a, b) => a.distance - b.distance)) {
    if (matched.has(session) || taken.has(workout)) continue
    matched.set(session, workout)
    taken.add(workout)
  }
  const recorded = sessions.filter((session) => matched.has(session))
  const used = new Set(recorded.map((session) => matched.get(session)))
  return { recorded, left: unplannedWorkouts.filter((workout) => !used.has(workout)) }
}

/** The open sessions that a workout of the same day and sport stands in for. */
export function sessionsDoneUnlinked<T extends OpenSession>(
  openSessions: T[],
  unplannedWorkouts: UnplannedWorkout[]
): T[] {
  return takeDone(new Set(byImportance(openSessions)), new Set(unplannedWorkouts), [0], isSameSport)
}

/** The open sessions that no workout stands in for: the key ones first, then the oldest. */
export function missedSessions<T extends OpenSession>(
  openSessions: T[],
  unplannedWorkouts: UnplannedWorkout[]
): T[] {
  const workouts = new Set(unplannedWorkouts)
  const sessions = new Set(byImportance(openSessions))
  takeDone(sessions, workouts, [0], isSameSport)
  const isKey = (session: T) => isKeySession(session)
  const groups = [[...sessions].filter(isKey), [...sessions].filter((s) => !isKey(s))]
  return groups.flatMap((group) => {
    const missed = new Set(group)
    takeDone(missed, workouts, [0], isSimilarEffort)
    // Or the athlete moved it by a day.
    takeDone(missed, workouts, [-1, 1], isSameSport)
    takeDone(missed, workouts, [-1, 1], isSimilarEffort)
    return [...missed]
  })
}

/** Whether the athlete logged an illness or injury on this day. */
export const isUnwellDay = ({ tags, injury }: { tags: string | null; injury: string | null }) =>
  UNWELL_TAGS.test(tags ?? '') || isInjured(injury)

/** Whether the athlete logged a holiday or a trip on this day. */
export const isAwayDay = ({ tags }: { tags: string | null }) => AWAY_TAGS.test(tags ?? '')

function findMissedAlert(inputs: AlertInputs): ProactiveAlert | null {
  // Without any workout the athlete has stopped, or the sync has. Someone who is ill or away knows
  // why the sessions are open.
  if (inputs.trainedDays.size === 0 || inputs.activitySyncFailed) return null
  const from = inputs.today.getTime() - SESSION_DAYS * DAY_MS
  if (inputs.daysOff.size > 0) return null
  const isUnavailable = inputs.wellness.some(
    (day) => day.date.getTime() >= from && (isUnwellDay(day) || isAwayDay(day))
  )
  if (isUnavailable) return null

  const missed = missedSessions(inputs.openSessions, inputs.unplannedWorkouts).filter(isKeySession)
  const missedDays = new Set(missed.map(({ date }) => formatDateUTC(date)))
  return missedDays.size >= MIN_MISSED ? { kind: 'missed', count: missed.length } : null
}

/** What the athlete should hear about today, the most important first. Fixed rules, no AI. */
export function findProactiveAlerts(inputs: AlertInputs): ProactiveAlert[] {
  return [
    findHrvAlert(inputs),
    findSleepAlert(inputs),
    findLoadAlert(inputs),
    findMissedAlert(inputs)
  ].filter((alert) => alert !== null)
}
