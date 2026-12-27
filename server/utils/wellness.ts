import {
  athleteEditedFields,
  isAthleteEntry,
  sleepSource,
  SAME_NIGHT_TOLERANCE_SECS
} from './wellness-edits'
import { isSleepEfficiency, sleepQualityPercent } from '../../shared/sleep-quality'
import { readinessOutOf } from '../../shared/readiness'

export function ownedWhoopSleep(wellness: Record<string, any>) {
  const sleep = wellness.rawJson?.sleep
  if (!sleep) return undefined
  // A night the athlete cleared has no stages either.
  if (
    wellness.sleepSecs == null &&
    wellness.sleepHours == null &&
    athleteEditedFields(wellness.history, wellness).has('sleepSecs')
  )
    return undefined
  const owner = sleepSource(wellness.history)
  if (owner !== 'whoop' && owner !== 'unknown') return undefined
  const stages = sleep.score?.stage_summary
  if (stages && wellness.sleepSecs != null) {
    const asleep =
      (stages.total_light_sleep_time_milli ?? 0) +
      (stages.total_rem_sleep_time_milli ?? 0) +
      (stages.total_slow_wave_sleep_time_milli ?? 0)
    if (asleep && Math.abs(asleep / 1000 - wellness.sleepSecs) > SAME_NIGHT_TOLERANCE_SECS)
      return undefined
  }
  return sleep
}

/** The skin temperature of a day: the stored value, or the raw one of older imports. */
export function skinTemperature(wellness: Record<string, any>): number | null {
  if (wellness.skinTemp != null) return wellness.skinTemp
  if (athleteEditedFields(wellness.history, wellness).has('skinTemp')) return null
  const raw = wellness.rawJson
  return raw?.recovery?.score?.skin_temp_celsius ?? raw?.skinTemp ?? null
}

/** The hours of sleep as the pages show them, also for providers that only send seconds. */
export function toSleepHours(
  sleepHours: number | null | undefined,
  sleepSecs: number | null | undefined
): number | null {
  return sleepHours ?? (sleepSecs != null ? Math.round((sleepSecs / 3600) * 10) / 10 : null)
}

export function getMoodLabel(score: number | null | undefined): string {
  if (score === null || score === undefined || score === 0) return 'N/A'
  if (score >= 8) return 'Great'
  if (score >= 6) return 'Good'
  if (score >= 4) return 'OK'
  return 'Grumpy'
}

export function normalizeStressScore(score: number | null | undefined): number | null {
  if (score === null || score === undefined) return null
  if (score > 10) return Math.max(0, Math.min(10, Math.round(score) / 10))
  return score
}

export function normalizeStressScoreForStorage(score: number | null | undefined): number | null {
  const normalized = normalizeStressScore(score)
  if (normalized === null) return null
  return Math.round(normalized)
}

export function getStressLabel(score: number | null | undefined): string {
  score = normalizeStressScore(score)
  if (score === null || score === undefined || score === 0) return 'N/A'
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getSorenessLabel(score: number | null | undefined): string {
  if (score === null || score === undefined || score === 0) return 'N/A'
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getFatigueLabel(score: number | null | undefined): string {
  if (score === null || score === undefined || score === 0) return 'N/A'
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getMotivationLabel(score: number | null | undefined): string {
  if (score === null || score === undefined || score === 0) return 'N/A'
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getHydrationLabel(val: string | number | null | undefined): string {
  const score = typeof val === 'string' ? parseInt(val) : val
  if (!score) return ''
  const map: Record<number, string> = {
    1: 'Good',
    2: 'OK',
    3: 'Poor',
    4: 'Bad'
  }
  return map[score] || ''
}

export function getInjuryLabel(val: string | number | null | undefined): string {
  const score = typeof val === 'string' ? parseInt(val) : val
  if (!score) return ''
  const map: Record<number, string> = {
    1: 'None',
    2: 'Niggle',
    3: 'Poor',
    4: 'Injured'
  }
  return map[score] || ''
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function mapIntervalsStressValue(value: unknown): number | null {
  const numericValue = toFiniteNumber(value)
  if (numericValue !== null) {
    if (numericValue >= 1 && numericValue <= 4) {
      const map: Record<number, number> = { 1: 1, 2: 4, 3: 7, 4: 10 }
      return map[Math.round(numericValue)] || null
    }

    return normalizeStressScoreForStorage(numericValue)
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    const map: Record<string, number> = {
      low: 1,
      average: 4,
      avg: 4,
      medium: 4,
      moderate: 4,
      high: 7,
      extreme: 10,
      very_high: 10,
      veryhigh: 10
    }

    return map[normalized] ?? null
  }

  return null
}

export function getWellnessDisplayColor(value: number, type: 'hrv' | 'rhr' | 'readiness') {
  if (type === 'readiness') {
    if (value >= 8) return 'text-green-500'
    if (value >= 6) return 'text-amber-500'
    return 'text-red-500'
  }

  return 'text-gray-500'
}

export function getWellnessTrendIcon(current: number, previous: number) {
  if (current > previous) return 'i-ph-trend-up-bold'
  if (current < previous) return 'i-ph-trend-down-bold'
  return 'i-ph-minus-bold'
}

export function formatWellnessValue(value: number | null, type: string) {
  if (value === null) return '--'
  if (type === 'hrv') return `${Math.round(value)} ms`
  if (type === 'rhr') return `${Math.round(value)} bpm`
  if (type === 'weight') return `${value.toFixed(1)} kg`
  return value.toString()
}

export function normalizeWellnessTags(tags: any): string | null {
  if (!tags) return null
  if (typeof tags === 'string') return tags
  if (Array.isArray(tags)) return tags.join(', ')
  return null
}

export function mapWellnessCategory(category: string): string | null {
  const map: Record<string, string> = {
    sleep: 'sleep',
    readiness: 'readiness',
    recovery: 'readiness',
    activity: 'activity',
    stress: 'stress',
    workout: 'activity'
  }

  const normalized = category.toLowerCase()
  for (const [key, value] of Object.entries(map)) {
    if (normalized.includes(key)) return value
  }

  return null
}

export function normalizeInjuryStatus(status: any): string | null {
  if (!status) return null
  const normalized = String(status).toLowerCase()
  if (normalized.includes('injured')) return 'INJURED'
  if (normalized.includes('sick')) return 'SICK'
  if (normalized.includes('normal')) return 'HEALTHY'
  return null
}

export function mapWellnessMood(mood: any): number | null {
  if (!mood) return null
  if (typeof mood === 'number') return mood

  const normalized = String(mood).toLowerCase()
  const map: Record<string, number> = {
    great: 5,
    good: 4,
    normal: 3,
    poor: 2,
    bad: 1
  }

  for (const [key, value] of Object.entries(map)) {
    if (normalized.includes(key)) return value
  }

  return null
}

export function normalizeWellnessStress(stress: any): number | null {
  if (stress === null || stress === undefined) return null
  if (typeof stress === 'number') {
    if (stress > 10) return Math.min(100, Math.max(1, Math.round(stress)))
    return Math.min(100, Math.max(1, Math.round(stress * 10)))
  }

  const normalized = String(stress).toLowerCase()
  const map: Record<string, number> = {
    high: 90,
    moderate: 60,
    medium: 60,
    low: 30,
    none: 10,
    rest: 10
  }

  for (const [key, value] of Object.entries(map)) {
    if (normalized.includes(key)) return value
  }

  return null
}

export function getCanonicalWellnessStress(
  wellness:
    | {
        history?: unknown
        stress?: number | null
        lastSource?: string | null
        rawJson?: any | null
      }
    | null
    | undefined
): number | null {
  if (!wellness) return null

  if (athleteEditedFields(wellness.history, wellness).has('stress'))
    return normalizeStressScoreForStorage(wellness.stress)
  const source = `${wellness.lastSource || ''}`.toLowerCase()
  const raw = wellness.rawJson
  const nonSubjectiveSources = new Set([
    'garmin',
    'oura',
    'whoop',
    'fitbit',
    'ultrahuman',
    'polar',
    'withings'
  ])

  if (raw && typeof raw === 'object') {
    if (source === 'intervals') {
      const intervalsStress = mapIntervalsStressValue(raw.stress)
      if (intervalsStress !== null) return intervalsStress
      if (raw.stress == null) return null
    }
  }

  // Another provider's later write of other values does not make it the writer of this one.
  const write = Array.isArray(wellness.history)
    ? wellness.history.findLast(
        (entry: any) => entry?.changes === 'created' || entry?.changes?.stress
      )
    : undefined
  const writer = `${write?.source || source}`.toLowerCase()
  if (nonSubjectiveSources.has(writer)) return null

  return normalizeStressScoreForStorage(wellness.stress)
}

type MeasuredDay = { history?: unknown; lastSource?: string | null; rawJson?: unknown }

/**
 * Whether the stored HRV of a day is Fitbit's. An edit by the athlete leaves it a Fitbit day. When
 * the history does not tell who measured it, any trace of Fitbit counts: a needless warning is
 * better than a missing one.
 */
export function hasFitbitHrv({ history, lastSource, rawJson }: MeasuredDay): boolean {
  const entries: any[] = Array.isArray(history) ? history : []
  for (const entry of entries.toReversed()) {
    const change = entry?.changes?.hrv
    if (isAthleteEntry(entry)) {
      // Nobody had measured it before the athlete entered it.
      if (change && change.old == null) break
    } else if (change || entry?.changes === 'created') {
      return entry.source === 'fitbit'
    }
  }
  return (
    lastSource?.toLowerCase() === 'fitbit' ||
    entries.some((entry) => entry?.source === 'fitbit') ||
    Boolean((rawJson as Record<string, unknown> | null | undefined)?.hrvSummary)
  )
}

/** Below this, a night was poor: the efficiency in percent, or the athlete's own rating out of 10. */
const POOR_SLEEP_EFFICIENCY = 75
const POOR_SLEEP_RATING = 5

/** Whether the sleep quality is an efficiency that Fitbit measured, also when stored out of 10. */
function hasFitbitSleepQuality({ history, lastSource }: MeasuredDay): boolean {
  const entries: any[] = Array.isArray(history) ? history : []
  const writer = entries.findLast(
    (entry) => entry?.changes === 'created' || entry?.changes?.sleepQuality
  )
  if (writer) return writer.source === 'fitbit' && !isAthleteEntry(writer)
  return lastSource?.toLowerCase() === 'fitbit'
}

function isPoorSleepQuality(quality: number, day: MeasuredDay): boolean {
  return isSleepEfficiency(quality) || hasFitbitSleepQuality(day)
    ? sleepQualityPercent(quality)! < POOR_SLEEP_EFFICIENCY
    : quality < POOR_SLEEP_RATING
}

export interface FitbitRecoveryAlertInput extends MeasuredDay {
  hrv?: number | null
  sleepHours?: number | null
  sleepQuality?: number | null
  sleepScore?: number | null
  atl?: number | null
  recentHrvValues?: Array<number | null | undefined>
}

export interface FitbitRecoveryAlertResult {
  isFitbit: boolean
  lowHrv: boolean
  poorSleep: boolean
  highAtl: boolean
  triggered: boolean
  baselineHrv: number | null
  summary: string
}

export function evaluateFitbitRecoveryAlert(
  input: FitbitRecoveryAlertInput
): FitbitRecoveryAlertResult {
  const isFitbit = hasFitbitHrv(input)

  const currentHrv = toFiniteNumber(input.hrv)
  const sleepHours = toFiniteNumber(input.sleepHours)
  const sleepQuality = toFiniteNumber(input.sleepQuality)
  const sleepScore = toFiniteNumber(input.sleepScore)
  const atl = toFiniteNumber(input.atl)

  const recentHrvValues = (input.recentHrvValues || [])
    .map((value) => toFiniteNumber(value))
    .filter((value): value is number => value !== null)

  const baselineHrv =
    recentHrvValues.length >= 5
      ? recentHrvValues.reduce((sum, value) => sum + value, 0) / recentHrvValues.length
      : null

  const lowHrv =
    currentHrv !== null &&
    ((baselineHrv !== null && currentHrv < baselineHrv * 0.85) ||
      (baselineHrv === null && currentHrv < 35))

  const poorSleep =
    (sleepHours !== null && sleepHours < 6.5) ||
    (sleepScore !== null && sleepScore < 70) ||
    (sleepQuality !== null && isPoorSleepQuality(sleepQuality, input))

  const highAtl = atl !== null && atl >= 95
  const triggered = isFitbit && lowHrv && poorSleep && highAtl

  const baselineText = baselineHrv !== null ? `${baselineHrv.toFixed(1)}ms` : 'unknown'
  const summary = triggered
    ? `FITBIT RECOVERY ALERT: low HRV + poor sleep + high ATL detected (HRV ${currentHrv ?? 'n/a'}ms vs baseline ${baselineText}, ATL ${atl ?? 'n/a'}). Bias recommendation to rest/reduce intensity today.`
    : isFitbit
      ? `Fitbit recovery flags - lowHRV:${lowHrv ? 'yes' : 'no'}, poorSleep:${poorSleep ? 'yes' : 'no'}, highATL:${highAtl ? 'yes' : 'no'}. No Fitbit recovery alert triggered.`
      : `Not a Fitbit-sourced wellness day; Fitbit recovery alert not evaluated. Flags - lowHRV:${lowHrv ? 'yes' : 'no'}, poorSleep:${poorSleep ? 'yes' : 'no'}, highATL:${highAtl ? 'yes' : 'no'}.`

  return {
    isFitbit,
    lowHrv,
    poorSleep,
    highAtl,
    triggered,
    baselineHrv,
    summary
  }
}

// The wellness columns the AI analysis prompt is built from.
export const WELLNESS_ANALYSIS_INPUT_FIELDS = [
  'date',
  'recoveryScore',
  'restingHr',
  'hrv',
  'hrvSdnn',
  'sleepHours',
  'sleepSecs',
  'sleepScore',
  'readiness',
  'stress',
  'fatigue',
  'soreness',
  'mood',
  'motivation',
  'hydration',
  'injury',
  'spO2',
  'weight',
  'skinTemp'
]

function getWellnessTags(tags?: string | null): string {
  return (tags ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
    .sort()
    .join(',')
}

/** Tags are the wellness events the analysis reads; the comment is their description. */
export function getWellnessEventInputs(wellness: {
  tags?: string | null
  comments?: string | null
}): string {
  const tags = getWellnessTags(wellness.tags)
  return JSON.stringify([tags, tags ? wellness.comments?.trim() || null : null])
}

/** Whether a record holds a measurement that an analysis can be written about. */
export function hasWellnessAnalysisData(wellness: any): boolean {
  return [
    'hrv',
    'hrvSdnn',
    'restingHr',
    'sleepHours',
    'sleepSecs',
    'recoveryScore',
    'readiness'
  ].some((field) => wellness[field] != null)
}

// Comparable snapshot of what the analysis reads on a record. Without the comment: Ultrahuman writes
// the step count into it, and two providers replace each other's comment at every sync.
export function getWellnessAnalysisInputs(wellness: any): string {
  const raw = wellness.rawJson as any

  return JSON.stringify([
    ...WELLNESS_ANALYSIS_INPUT_FIELDS.map((field) => wellness[field]),
    getWellnessTags(wellness.tags),
    // The same number reads as out of 10 or out of 100, depending on who wrote it.
    wellness.readiness == null ? null : readinessOutOf(wellness.readiness, wellness),
    getCanonicalWellnessStress(wellness),
    ownedWhoopSleep(wellness)?.score,
    raw?.sportInfo?.[0],
    raw?.rampRate,
    raw?.recovery?.score?.skin_temp_celsius,
    raw?.skinTemp
  ])
}
