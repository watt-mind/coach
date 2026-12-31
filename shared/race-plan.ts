import { adaptiveSport } from './adaptive-sports'
import type { CourseLeg, RaceCourse } from './race-course'
import { isWholeSession, raceFormat, sportFamily } from './sport-family'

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
/** A run counts as hard when it promises a time at least this much better than the usual run. */
const HARD_RUN_SHARE = 0.93
/** How much faster than their easy runs suggest a runner may well be in a race. */
const EASY_RUN_RESERVE = 0.08

const FASTEST_5K_SEC = 720
const SLOWEST_MPS = 0.9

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
  /** True when no run stands out from the others, so that all of them may have been easy. */
  mayBeFaster: boolean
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
  /** The race is too short to need food or a drink on the way. */
  isShort: boolean
}

export interface RacePower {
  /** Normalized power to hold. */
  watts: { low: number; high: number }
  /** The same as a share of the threshold power, in percent. */
  percent: { low: number; high: number }
  ftp: number
  /** The riding time that this is for. */
  seconds: number
  /** The bike leg of a longer race, whose time is an estimate. */
  isLeg: boolean
  /** Where a climb should stay below, on a course with climbs. */
  climbWatts: number | null
  /** Set when no ride of the last weeks came near the riding time. */
  shortLongestRideSec: number | null
}

export type RaceWeekStep = 'taper' | 'gear' | 'carbs' | 'logistics' | 'breakfast' | 'start'

export interface RacePlan {
  prediction: RacePrediction | null
  noPrediction: NoPredictionReason | null
  /** The time that pacing and fueling are worked out for. */
  target: { seconds: number; source: 'event' | 'prediction' } | null
  /**
   * The expected duration of the event when it is outside of what the runs suggest. The target
   * still follows it unless it is dangerously fast.
   */
  unlikelyDuration: { seconds: number; isFaster: boolean } | null
  sections: RaceSection[]
  /** What to ride at, for athletes with a power meter. */
  power: RacePower | null
  /** The only thing missing for `power` is how long the race takes. */
  powerNeedsDuration: boolean
  /** What a GPX file of the course would be used for; null when the race has no use for one. */
  courseLeg: CourseLeg | null
  course: RaceCourse | null
  fueling: RaceFueling | null
  /** False when the athlete turned nutrition tracking off. */
  hasNutrition: boolean
  week: { step: RaceWeekStep; daysBefore: number }[]
}

/** Null for events a race plan makes no sense for, such as swims and workshops. */
export function raceSport({ type, subType }: Pick<RaceEvent, 'type' | 'subType'>) {
  if (/^social.ride$/i.test(subType || '')) return null
  const name = (type || '').toLowerCase()
  if (isWholeSession(name) || isWholeSession(subType)) return 'TRIATHLON'
  const family = sportFamily(name)
  if (family === 'Run') return 'RUN'
  if (family === 'Ride') return 'RIDE'
  return null
}

/** Race fueling also applies to adaptive events without a cycling or running plan. */
export function enduranceRaceSport(event: Pick<RaceEvent, 'type' | 'subType'>) {
  if (/^social.ride$/i.test(event.subType || '')) return null
  return adaptiveSport(event.type) ?? raceSport(event)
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

/** The best prediction of every run, the fastest first. */
function bestOfEachRun(efforts: RaceEffort[], distanceM: number) {
  const best = new Map<string | undefined, { effort: RaceEffort; middle: number }>()
  for (const effort of efforts.filter(isPlausibleEffort)) {
    const id = effort.workout?.id
    const middle = riegel(effort.durationSec, effort.distanceM, distanceM, BEYOND_HALF.middle)
    if (middle < (best.get(id)?.middle ?? Infinity)) best.set(id, { effort, middle })
  }
  return [...best.values()].sort((a, b) => a.middle - b.middle)
}

/** False for a drive recorded as a run, a jump of the GPS, or a walk. */
export function isPlausibleEffort({ distanceM, durationSec }: RaceEffort) {
  if (!(distanceM >= MIN_EFFORT_M) || !(durationSec > 0)) return false
  if (distanceM / durationSec < SLOWEST_MPS) return false
  return durationSec >= FASTEST_5K_SEC * (distanceM / 5000) ** RIEGEL
}

/** The longest run for endurance, without the recordings that the prediction rejects too. */
export function longestRunMeters(runs: { distanceM: number; durationSec: number }[]) {
  return Math.max(0, ...runs.filter(isPlausibleEffort).map((run) => run.distanceM))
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
  const runs = bestOfEachRun(options.efforts, distanceM)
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
  const isBacked = runs.length > 1 && runs[1]!.middle <= runs[0]!.middle * 1.06
  // Easy runs back each other up as well. A hard one is clearly faster than the usual run.
  const usual = runs[Math.floor(runs.length / 2)]?.middle ?? 0
  const mayBeFaster = Boolean(basis.workout) && runs[0]!.middle > usual * HARD_RUN_SHARE
  const isLongRunShort = distanceM > 15000 && longestRunM < distanceM * 0.6

  let confidence: RaceConfidence = 'medium'
  if (!basis.workout || ratio > 4.5 || (!isRecent && !isBacked)) confidence = 'low'
  else if (ratio <= 2.2 && isRecent && isBacked && !isLongRunShort && !mayBeFaster) {
    confidence = 'high'
  }

  // A marathon is limited by endurance, so easy runs hide less there.
  const reserve = mayBeFaster && distanceM <= HALF_MARATHON_M ? EASY_RUN_RESERVE : 0

  return {
    fastSec: roundTime(at(BEYOND_HALF.fast) * (1 - spread - reserve), distanceM),
    middleSec: roundTime(at(BEYOND_HALF.middle) * (1 + climb / 2), distanceM),
    slowSec: roundTime(at(BEYOND_HALF.slow) * (1 + spread + climb), distanceM),
    confidence,
    basis,
    mayBeFaster,
    shortLongestRunM: isLongRunShort ? longestRunM : null
  }
}

/**
 * The time to pace for. The athlete's own time wins, because training runs are rarely all-out.
 * Only one that is far too fast does not, and beyond the half marathon that is soon the case.
 */
export function raceTarget(
  prediction: RacePrediction,
  expectedSec: number,
  distanceM: number
): Pick<RacePlan, 'target' | 'unlikelyDuration'> {
  const { fastSec, slowSec } = prediction
  // 0 when there was no run at all, which is short too.
  const isLongRunShort = prediction.shortLongestRunM !== null
  const likelySec = isLongRunShort ? slowSec : prediction.middleSec
  if (!(expectedSec > 0)) {
    return { target: { seconds: likelySec, source: 'prediction' }, unlikelyDuration: null }
  }

  const { basis, middleSec } = prediction
  const isBeyondHalf = distanceM > HALF_MARATHON_M
  let limitSec = isBeyondHalf ? fastSec : Math.min(fastSec, middleSec * 0.85)
  if (isLongRunShort) limitSec = middleSec * 0.95
  // Nobody holds the pace of a shorter run for a longer race.
  if (distanceM > basis.distanceM * 1.02) {
    limitSec = Math.max(limitSec, (basis.durationSec * distanceM) / basis.distanceM)
  }

  const isFollowed = expectedSec >= limitSec
  const likelyFromSec = isLongRunShort ? middleSec : fastSec
  const isLikely = isFollowed && expectedSec >= likelyFromSec && expectedSec <= slowSec
  return {
    target: isFollowed
      ? { seconds: expectedSec, source: 'event' }
      : { seconds: likelySec, source: 'prediction' },
    unlikelyDuration: isLikely ? null : { seconds: expectedSec, isFaster: expectedSec < slowSec }
  }
}

/** A controlled start, the race pace, and a little faster at the end. */
export function sectionShape(distanceM: number) {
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

/** For an athlete who did not set one. */
export const DEFAULT_SWEAT_RATE_LPH = 0.8

/** What to drink on the way, and the sodium that goes with it. */
export function raceFluid(options: {
  seconds: number
  weightKg: number | null
  sweatRateLph: number
  sodiumMgPerLiter: number
}) {
  const { seconds, weightKg } = options
  // Drinking more than is sweated out is the bigger danger, most of all for light and slow athletes.
  const isAtRisk = seconds > 4 * HOUR || (weightKg !== null && weightKg < 60)
  const limit = Math.min(options.sweatRateLph, isAtRisk ? 0.6 : 0.8) * 1000
  const perHourMl = { low: roundTo(limit / 2, 50), high: roundTo(limit, 50) }
  const sodium = (options.sodiumMgPerLiter * (perHourMl.low + perHourMl.high)) / 2 / 1000
  return { perHourMl, sodiumPerHourMg: roundTo(sodium, 50) }
}

function carbsForWeight(weightKg: number | null, low: number, high: number) {
  // Nobody needs more than about 800 g a day, however heavy they are.
  const eatingWeight = Math.min(weightKg ?? 0, 80)
  return eatingWeight > 0
    ? { low: roundTo(low * eatingWeight, 10), high: roundTo(high * eatingWeight, 10) }
    : null
}

/** How many days before a long race the carbohydrate stores are filled. */
export const RACE_LOADING_DAYS = 2

/** Grams a day on the days before a race; null when the race is too short for it. */
export function raceLoadingCarbs(seconds: number, weightKg: number | null) {
  return seconds >= CARB_LOADING_FROM_SEC ? carbsForWeight(weightKg, 8, 10) : null
}

export function raceFueling(options: {
  seconds: number
  weightKg: number | null
  carbLimitPerHour: number
  sweatRateLph: number
  sodiumMgPerLiter: number
}): RaceFueling {
  const { seconds, weightKg } = options
  // Rounding must not lift either number over the athlete's maximum.
  const limit = options.carbLimitPerHour
  const carbs = Math.min(roundTo(carbsPerHour(seconds, limit), 5), limit)
  const fluid = raceFluid(options)

  return {
    isShort: seconds < 0.75 * HOUR,
    carbsPerHour: carbs,
    carbsTotal: Math.min(
      roundTo((carbs * seconds) / HOUR, 5),
      Math.floor((limit * seconds) / HOUR)
    ),
    fluidPerHourMl: seconds >= 0.75 * HOUR ? fluid.perHourMl : null,
    sodiumPerHourMg: seconds >= 2 * HOUR ? fluid.sodiumPerHourMg : null,
    mealCarbs:
      seconds >= 1.25 * HOUR ? carbsForWeight(weightKg, 2, 3) : carbsForWeight(weightKg, 1, 2),
    loadingCarbsPerDay: raceLoadingCarbs(seconds, weightKg),
    hasCarbLoading: seconds >= CARB_LOADING_FROM_SEC
  }
}

/** Races that are decided at the front from the first minute. */
const FAST_START = /\bcrit(erium)?\b|cyclo[- ]?cross|road ?race|\bxco?\b/i
/** Races without a steady effort, and those where a motor helps. */
const UNSTEADY_RIDE = /downhill|enduro|bmx|track/i
const MOTOR_RIDE = /e-?(mountain-?)?bik|electric/i

export const hasMotor = (type?: string | null) => MOTOR_RIDE.test(type ?? '')

/**
 * What a trained amateur holds, as normalized power by threshold power, for hours of riding. The
 * usual guidelines for time trials, long road events and long-distance triathlon.
 */
const RIDE_INTENSITY = [
  { hours: 0.33, low: 1, high: 1.06 },
  { hours: 1, low: 0.94, high: 1 },
  { hours: 2, low: 0.87, high: 0.93 },
  { hours: 3, low: 0.81, high: 0.88 },
  { hours: 4, low: 0.77, high: 0.84 },
  { hours: 6, low: 0.7, high: 0.78 },
  { hours: 8, low: 0.65, high: 0.73 },
  { hours: 12, low: 0.58, high: 0.67 },
  { hours: 24, low: 0.48, high: 0.57 }
]
/** What a triathlete keeps for the run, as a share of the threshold power. */
const RUN_RESERVE = 0.07
const BIKE_SHARE: Record<string, number> = { triathlon: 0.5, duathlon: 0.55, aquabike: 0.85 }
/** From here on a hard climb costs more later than it gains. */
const STEADY_CLIMBS_FROM_SEC = 1.25 * HOUR

function rideIntensity(seconds: number) {
  const hours = seconds / HOUR
  const next = RIDE_INTENSITY.findIndex((point) => point.hours >= hours)
  if (next === 0) return RIDE_INTENSITY[0]!
  if (next < 0) return null
  const from = RIDE_INTENSITY[next - 1]!
  const to = RIDE_INTENSITY[next]!
  const share = (hours - from.hours) / (to.hours - from.hours)
  return {
    low: from.low + (to.low - from.low) * share,
    high: from.high + (to.high - from.high) * share
  }
}

/** The part of a race that is ridden at a steady power; null for a race without one. */
export function steadyBikeShare(
  event: Pick<RaceEvent, 'type' | 'subType'> & { title?: string | null }
): number | null {
  // Synced events have no race type, but often a title that tells.
  const kind = `${event.type ?? ''} ${event.subType || event.title || ''}`.replaceAll('_', ' ')
  if (adaptiveSport(kind) || UNSTEADY_RIDE.test(kind) || hasMotor(kind)) return null
  const sport = raceSport(event)
  if (sport === 'RIDE') return FAST_START.test(kind) ? null : 1
  // The race type tells a duathlon from a triathlon, both have the sport Triathlon.
  const format = raceFormat(event.subType) ?? raceFormat(event.type)
  return sport === 'TRIATHLON' ? (BIKE_SHARE[format ?? ''] ?? null) : null
}

/** The riding time of a race; for a bike leg an estimate. */
export const bikeLegSeconds = (raceSec: number, bikeShare: number) =>
  bikeShare < 1 ? roundTo(raceSec * bikeShare, 300) : raceSec

/** Null for more hours than there is a guideline for. */
export function racePower(options: {
  raceSec: number
  /** See `steadyBikeShare`. */
  bikeShare: number
  /** False for a race that ends on the bike. */
  hasRunAfter: boolean
  ftp: number
  hasClimbs: boolean
  longestRideSec: number
}): RacePower | null {
  const { bikeShare, ftp, longestRideSec } = options
  const isLeg = bikeShare < 1
  const seconds = bikeLegSeconds(options.raceSec, bikeShare)
  const intensity = rideIntensity(seconds)
  if (!intensity) return null
  const { low, high } = intensity
  const reserve = options.hasRunAfter ? RUN_RESERVE : 0
  const watts = { low: roundTo((low - reserve) * ftp, 5), high: roundTo((high - reserve) * ftp, 5) }
  const isLongRideShort = seconds > 2 * HOUR && longestRideSec < seconds * 0.6

  return {
    watts,
    percent: { low: Math.round((low - reserve) * 100), high: Math.round((high - reserve) * 100) },
    ftp,
    seconds,
    isLeg,
    climbWatts:
      options.hasClimbs && seconds >= STEADY_CLIMBS_FROM_SEC
        ? roundTo(Math.min(ftp, watts.high * 1.1), 5)
        : null,
    shortLongestRideSec: isLongRideShort ? longestRideSec : null
  }
}

export const TAPER_DAYS = 7
/** Days before a B race on which the training block reduces the load. */
export const B_RACE_TAPER_DAYS = [2, 1] as const

export function raceWeek(options: {
  hasCarbLoading: boolean
  hasNutrition: boolean
  subType?: string | null
  priority?: string | null
}) {
  const { hasNutrition } = options
  const steps: RacePlan['week'] = []
  if (options.priority !== 'C') {
    const daysBefore = options.priority === 'B' ? B_RACE_TAPER_DAYS[0] : TAPER_DAYS
    steps.push({ step: 'taper', daysBefore })
  }
  steps.push({ step: 'gear', daysBefore: 3 })
  if (hasNutrition && options.hasCarbLoading) {
    steps.push({ step: 'carbs', daysBefore: RACE_LOADING_DAYS })
  }
  steps.push({ step: 'logistics', daysBefore: 1 })
  if (hasNutrition) steps.push({ step: 'breakfast', daysBefore: 0 })
  if (!FAST_START.test((options.subType ?? '').replaceAll('_', ' '))) {
    steps.push({ step: 'start', daysBefore: 0 })
  }
  return steps.sort((a, b) => b.daysBefore - a.daysBefore)
}
