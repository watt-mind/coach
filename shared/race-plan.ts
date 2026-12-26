/** The fixed formulas behind the race plan of an event: finish time, pacing, fueling, race week. */

const HALF_MARATHON_M = 21097.5
const MARATHON_M = 42195
const STANDARD_DISTANCES_M = [5000, 10000, HALF_MARATHON_M, MARATHON_M]
const DISTANCE_BY_RACE_TYPE: Record<string, number> = {
  'Running (5k)': 5000,
  'Running (10k)': 10000,
  'Half Marathon': HALF_MARATHON_M,
  Marathon: MARATHON_M
}

const MIN_PREDICTED_M = 4500
const MAX_PREDICTED_M = 43000
/** Above this climb per kilometer the course decides the time, not the pace on the flat. */
const MAX_CLIMB_M_PER_KM = 20
/** A meter of climb costs a runner about as much time as eight flat meters (Scarf 2007). */
const FLAT_METERS_PER_CLIMB_METER = 8

/** Riegel's exponent, good up to the half marathon. */
const RIEGEL = 1.06
/**
 * Beyond the half marathon Riegel is at least 10 minutes too fast for half of recreational runners
 * (Vickers and Vertosick 2016), so it is only the fast end there.
 */
const BEYOND_HALF = { fast: RIEGEL, middle: 1.12, slow: 1.18 }

/** Runs older than this say little about the shape of today. */
export const RACE_EFFORT_WINDOW_DAYS = 84
export const MIN_EFFORT_M = 4900
const RECENT_EFFORT_DAYS = 42

const FASTEST_5K_SEC = 720
const SLOWEST_MPS = 1.2

const HOUR = 3600
/** About how long the stores of a rested athlete last at race effort. */
const CARB_LOADING_FROM_SEC = 1.5 * HOUR

export interface RaceEvent {
  type?: string | null
  subType?: string | null
  distanceKm?: number | null
  elevationM?: number | null
  terrain?: string | null
}

export interface RaceEffort {
  distanceM: number
  durationSec: number
  /** Missing for the pace at threshold, which is no single run. */
  workout?: { id: string; title: string; date: string }
}

export type RaceConfidence = 'high' | 'medium' | 'low'

export interface RacePrediction {
  fastSec: number
  middleSec: number
  slowSec: number
  confidence: RaceConfidence
  basis: RaceEffort
  /** Set when no run of the last weeks came near the race distance. */
  shortLongestRunM: number | null
}

export type NoPredictionReason = 'distance_missing' | 'distance_range' | 'course' | 'no_runs'

export interface RaceSection {
  fromM: number
  toM: number
  paceSecPerKm: number
  /** Race time at the end of the section. */
  endSec: number
}

export interface RaceFueling {
  carbsPerHour: number
  carbsTotal: number
  fluidPerHourMl: { low: number; high: number } | null
  sodiumPerHourMg: number | null
  /** Grams in the meal about three hours before the start; null without a known weight. */
  mealCarbs: { low: number; high: number } | null
  /** Grams a day on the two days before; null when the race is too short for it. */
  loadingCarbsPerDay: { low: number; high: number } | null
  hasCarbLoading: boolean
}

export type RaceWeekStep = 'taper' | 'gear' | 'carbs' | 'logistics' | 'breakfast' | 'start'

export interface RacePlan {
  prediction: RacePrediction | null
  noPrediction: NoPredictionReason | null
  /** The time that pacing and fueling are worked out for. */
  target: { seconds: number; source: 'event' | 'prediction' } | null
  /** The expected duration of the event when it is outside of what the runs suggest. */
  unlikelyDuration: { seconds: number; isFaster: boolean } | null
  sections: RaceSection[]
  fueling: RaceFueling | null
  /** False when the athlete turned nutrition tracking off. */
  hasNutrition: boolean
  week: { step: RaceWeekStep; daysBefore: number }[]
}

/** Null for events a race plan makes no sense for, such as swims and workshops. */
export function raceSport({ type, subType }: Pick<RaceEvent, 'type' | 'subType'>) {
  const name = (type || '').toLowerCase()
  if (/triathlon|duathlon/.test(`${name} ${(subType || '').toLowerCase()}`)) return 'TRIATHLON'
  if (name.includes('run')) return 'RUN'
  if (/ride|bike|cycl/.test(name)) return 'RIDE'
  return null
}

/** Meters. A distance that is a standard one but for rounding counts as the standard one. */
export function raceDistance({ distanceKm, subType }: RaceEvent): number | null {
  if (!distanceKm || distanceKm <= 0) return DISTANCE_BY_RACE_TYPE[subType ?? ''] ?? null
  const meters = distanceKm * 1000
  return STANDARD_DISTANCES_M.find((d) => Math.abs(d - meters) <= d * 0.01) ?? meters
}

export function noPredictionReason(
  event: RaceEvent
): Exclude<NoPredictionReason, 'no_runs'> | null {
  const kind = `${event.type ?? ''} ${event.subType ?? ''}`
  if (/trail|ultra/i.test(kind) || /mountain|technical/i.test(event.terrain ?? '')) return 'course'

  const distance = raceDistance(event)
  if (!distance) return 'distance_missing'
  if (distance < MIN_PREDICTED_M || distance > MAX_PREDICTED_M) return 'distance_range'
  const climbPerKm = (event.elevationM ?? 0) / (distance / 1000)
  return climbPerKm > MAX_CLIMB_M_PER_KM ? 'course' : null
}

function riegel(seconds: number, from: number, to: number, beyondHalf: number) {
  if (to <= HALF_MARATHON_M) return seconds * (to / from) ** RIEGEL
  const start = Math.max(from, HALF_MARATHON_M)
  return seconds * (start / from) ** RIEGEL * (to / start) ** (to > start ? beyondHalf : RIEGEL)
}

/** False for a drive recorded as a run, a jump of the GPS, or a walk. */
export function isPlausibleEffort({ distanceM, durationSec }: RaceEffort) {
  if (!(distanceM >= MIN_EFFORT_M) || !(durationSec > 0)) return false
  if (distanceM / durationSec < SLOWEST_MPS) return false
  return durationSec >= FASTEST_5K_SEC * (distanceM / 5000) ** RIEGEL
}

/** What an athlete holds for about an hour, for athletes without a run to go by. */
export function thresholdEffort(thresholdPaceMps: number | null | undefined): RaceEffort | null {
  if (!thresholdPaceMps) return null
  const effort = { distanceM: thresholdPaceMps * HOUR, durationSec: HOUR }
  return isPlausibleEffort(effort) ? effort : null
}

const daysBetween = (from: string | Date, to: Date) =>
  (to.getTime() - new Date(from).getTime()) / (24 * HOUR * 1000)

function roundTime(seconds: number, distance: number) {
  const step = distance < 12000 ? 5 : 60
  return Math.round(seconds / step) * step
}

export function predictRace(options: {
  distanceM: number
  elevationM?: number | null
  efforts: RaceEffort[]
  threshold?: RaceEffort | null
  longestRunM: number
  now: Date
}): RacePrediction | null {
  const { distanceM, threshold, longestRunM, now } = options
  const runs = options.efforts
    .filter(isPlausibleEffort)
    .map((effort) => ({
      effort,
      middle: riegel(effort.durationSec, effort.distanceM, distanceM, BEYOND_HALF.middle)
    }))
    .sort((a, b) => a.middle - b.middle)

  const basis = runs[0]?.effort ?? threshold
  if (!basis) return null

  const from = basis.distanceM
  const ratio = Math.max(distanceM / from, from / distanceM)
  const spread = Math.min(0.05, 0.02 + 0.01 * Math.log2(ratio))
  const climb = ((options.elevationM ?? 0) * FLAT_METERS_PER_CLIMB_METER) / distanceM
  const at = (exponent: number) => riegel(basis.durationSec, from, distanceM, exponent)

  const isRecent = basis.workout
    ? daysBetween(basis.workout.date, now) <= RECENT_EFFORT_DAYS
    : false
  const isBacked = runs.some(
    ({ effort, middle }) =>
      effort.workout?.id !== basis.workout?.id && middle <= runs[0]!.middle * 1.06
  )
  const isLongRunShort = distanceM > 15000 && longestRunM < distanceM * 0.6

  let confidence: RaceConfidence = 'medium'
  if (!basis.workout || ratio > 4.5 || (!isRecent && !isBacked)) confidence = 'low'
  else if (ratio <= 2.2 && isRecent && isBacked && !isLongRunShort) confidence = 'high'

  return {
    fastSec: roundTime(at(BEYOND_HALF.fast) * (1 - spread), distanceM),
    middleSec: roundTime(at(BEYOND_HALF.middle) * (1 + climb / 2), distanceM),
    slowSec: roundTime(at(BEYOND_HALF.slow) * (1 + spread + climb), distanceM),
    confidence,
    basis,
    shortLongestRunM: isLongRunShort ? longestRunM : null
  }
}

/** A controlled start, the race pace, and a little faster at the end. */
function sectionShape(distanceM: number) {
  if (distanceM <= 12000) return { ends: [0.2, 0.8], factors: [1.01, 1, 0.99] }
  if (distanceM <= 30000) return { ends: [0.15, 0.75], factors: [1.015, 1, 0.99] }
  return { ends: [0.12, 0.71], factors: [1.01, 1, 1] }
}

/** Sections end at whole kilometers or miles, where the course has its markers. */
export function raceSections(distanceM: number, seconds: number, unitM: number): RaceSection[] {
  const { ends, factors } = sectionShape(distanceM)
  const marks = [0, ...ends.map((end) => Math.round((end * distanceM) / unitM) * unitM), distanceM]
  const weighted = factors.reduce((sum, f, i) => sum + f * (marks[i + 1]! - marks[i]!), 0)

  let elapsed = 0
  return factors.map((factor, i) => {
    const secondsPerMeter = (factor * seconds) / weighted
    elapsed += secondsPerMeter * (marks[i + 1]! - marks[i]!)
    return {
      fromM: marks[i]!,
      toM: marks[i + 1]!,
      paceSecPerKm: secondsPerMeter * 1000,
      endSec: Math.round(elapsed)
    }
  })
}

const roundTo = (value: number, step: number) => Math.round(value / step) * step

/** Carbohydrate per hour by duration, as in the usual sports nutrition guidelines. */
function carbsPerHour(seconds: number, limit: number) {
  if (seconds < 0.75 * HOUR) return 0
  if (seconds < 1.25 * HOUR) return Math.min(30, limit)
  if (seconds < 2.5 * HOUR) return Math.min(60, limit)
  return Math.min(90, limit)
}

export function raceFueling(options: {
  seconds: number
  weightKg: number | null
  carbLimitPerHour: number
  sweatRateLph: number
  sodiumMgPerLiter: number
}): RaceFueling {
  const { seconds, weightKg } = options
  const carbs = roundTo(carbsPerHour(seconds, options.carbLimitPerHour), 5)

  // Drinking more than is sweated out is the bigger danger, so the sweat rate is the ceiling.
  const high = Math.min(options.sweatRateLph, 0.8) * 1000
  const fluid = { low: roundTo(high / 2, 50), high: roundTo(high, 50) }
  const sodium = (options.sodiumMgPerLiter * (fluid.low + fluid.high)) / 2 / 1000

  const perKg = (low: number, up: number) =>
    weightKg ? { low: roundTo(low * weightKg, 10), high: roundTo(up * weightKg, 10) } : null
  const hasCarbLoading = seconds >= CARB_LOADING_FROM_SEC

  return {
    carbsPerHour: carbs,
    carbsTotal: roundTo((carbs * seconds) / HOUR, 5),
    fluidPerHourMl: seconds >= 0.75 * HOUR ? fluid : null,
    sodiumPerHourMg: seconds >= 2 * HOUR ? roundTo(sodium, 50) : null,
    mealCarbs: seconds >= 1.25 * HOUR ? perKg(2, 3) : perKg(1, 2),
    loadingCarbsPerDay: hasCarbLoading ? perKg(8, 10) : null,
    hasCarbLoading
  }
}

export function raceWeek(options: { hasCarbLoading: boolean; hasNutrition: boolean }) {
  const steps: RacePlan['week'] = [
    { step: 'taper', daysBefore: 7 },
    { step: 'gear', daysBefore: 3 }
  ]
  if (options.hasNutrition && options.hasCarbLoading) steps.push({ step: 'carbs', daysBefore: 2 })
  steps.push({ step: 'logistics', daysBefore: 1 })
  if (options.hasNutrition) steps.push({ step: 'breakfast', daysBefore: 0 })
  steps.push({ step: 'start', daysBefore: 0 })
  return steps
}
