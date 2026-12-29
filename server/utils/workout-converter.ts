import { createError } from 'h3'
import { create } from 'xmlbuilder2'
import { FitWriter } from '@markw65/fit-file-writer'
import { normalizeTargetPolicy } from './workout-target-policy'
import { DEFAULT_WORKOUT_LIMITS } from '../../shared/structured-workout-contract'
import {
  isRunningCadenceFamily,
  toCanonicalCadence,
  workoutCadenceScale
} from '../../shared/cadence'
import { paceToMps } from '../../shared/pace-units'
import {
  isHike,
  namedWorkoutSport,
  normalizeWorkoutSport
} from '../../shared/workout-support-matrix'
import { powerZoneTargetWatts } from '../../shared/step-zone-targets'
import { prescribedStepLength } from '../../shared/planned-step-distance'
import { readPlannedSteps, stepIntensity } from '../../shared/planned-step-reading'
import { MULTISPORT } from '../../shared/multisport'
import { RIDE_SPEED_MPS } from './structured-workout-persistence'
import { isMaxHeartRateUnit } from '../../shared/heart-rate-units'
import {
  namesRest,
  protectNameRests,
  protectNameSendoffs,
  protectNameTargets,
  WorkoutParser
} from './workout-parser'

interface WorkoutStep {
  type: 'Warmup' | 'Active' | 'Rest' | 'Cooldown'
  durationSeconds?: number
  duration?: number
  distance?: number
  /** Which length was planned when a step has both; the other one is an estimate. */
  prescribedBy?: 'distance' | 'time'
  power?: {
    value?: number
    range?: { start: number; end: number }
    ramp?: boolean
    units?: string
  }
  heartRate?: {
    value?: number
    range?: { start: number; end: number }
    ramp?: boolean
    units?: string
  }
  pace?: {
    value?: number
    range?: { start: number; end: number }
    ramp?: boolean
    units?: string
  }
  rpe?: number
  rpeCue?: boolean
  cadence?: number
  cadenceRange?: { start: number; end: number }
  primaryTarget?: 'power' | 'heartRate' | 'pace' | 'rpe' | string
  name?: string
  stroke?: string
  equipment?: string[]
  /** Time from one start of a swim to the next, for our own editor only. */
  sendoffSeconds?: number
  steps?: WorkoutStep[]
  reps?: number
}

interface WorkoutMessage {
  timestamp: number
  text: string
  duration?: number
}

interface WorkoutData {
  title: string
  description: string
  type?: string
  author?: string
  steps: WorkoutStep[]
  exercises?: any[]
  messages?: WorkoutMessage[]
  ftp?: number // Optional, for calculating absolute watts if needed
  /** Steps were planned by hand, here or elsewhere: the target each one names goes before the profile policy. */
  keepPrimaryTarget?: boolean
  /** A step without a target is meant to be open, so it gets no default one. */
  keepOpenSteps?: boolean
  /** For our own editor, which also reads a heart rate in bpm. Intervals.icu does not. */
  exactTargets?: boolean
  thresholdPace?: number // m/s, for estimating how long a distance step takes
  sportSettings?: {
    loadPreference?: string | null
    targetPolicy?: any
    intervalsHrRangeTolerancePct?: number | null
    lthr?: number | null
    hrZones?: Array<{ name?: string; min?: number; max?: number }> | null
    powerZones?: Array<{ name?: string; min?: number; max?: number }> | null
    thresholdPace?: number | null
    paceZones?: Array<{ name?: string; min?: number; max?: number }> | null
  }
  generationSettingsSnapshot?: {
    loadPreference?: string | null
    targetPolicy?: any
    thresholds?: {
      ftp?: number | null
      lthr?: number | null
      thresholdPace?: number | null
    } | null
    zones?: {
      power?: Array<{ name?: string; min?: number; max?: number }> | null
      heartRate?: Array<{ name?: string; min?: number; max?: number }> | null
      pace?: Array<{ name?: string; min?: number; max?: number }> | null
    } | null
  } | null
}

// Download formats express power either as FTP fractions or absolute watts.
// Keep relative targets (including legacy omitted units) in their existing representation.
// null means the target cannot be expressed (unresolved zone number, or no FTP to convert with)
function downloadPower(
  power: WorkoutStep['power'],
  ftp: number | undefined,
  absolute: boolean,
  workout?: WorkoutData
) {
  const target = power || { value: 0 }
  const units = String(target.units || '')
    .trim()
    .toLowerCase()
  const effectiveFtp = ftp || Number(workout?.generationSettingsSnapshot?.thresholds?.ftp) || 0

  if (units.includes('zone')) {
    const snapshotZones = workout?.generationSettingsSnapshot?.zones?.power
    const zones = snapshotZones?.length ? snapshotZones : workout?.sportSettings?.powerZones || []
    const bounds = powerZoneTargetWatts(target, zones)
    if (!bounds) return null
    const { low: lowWatts, high: highWatts, from, to } = bounds

    const wattsStart = target.ramp === true && from > to ? highWatts : lowWatts
    const wattsEnd = target.ramp === true && from > to ? lowWatts : highWatts

    if (absolute) {
      return {
        ...target,
        units: 'w',
        value: undefined,
        range: { start: wattsStart, end: wattsEnd }
      }
    }
    if (!effectiveFtp) return null
    return {
      ...target,
      units: '%',
      value: undefined,
      range: { start: wattsStart / effectiveFtp, end: wattsEnd / effectiveFtp }
    }
  }

  const inWatts = units === 'w' || units === 'watts'
  const isRelative =
    !inWatts && (units === '' || units === 'ftp' || units === '%ftp' || units.includes('%'))
  const hasTarget = Boolean(target.value || target.range?.start || target.range?.end)
  if (hasTarget && absolute !== inWatts && !effectiveFtp) return null
  const toRelativeFraction = (value: number) => (isRelative && value > 3 ? value / 100 : value)
  const convert = (value: number) => {
    if (inWatts) {
      return absolute ? value : value ? value / effectiveFtp : value
    }
    const fraction = toRelativeFraction(value)
    return absolute ? fraction * effectiveFtp : fraction
  }
  return {
    ...target,
    value: convert(target.value ?? 0),
    range: target.range
      ? { start: convert(target.range.start ?? 0), end: convert(target.range.end ?? 0) }
      : undefined
  }
}

// ERG and MRC have no "no target" point: a 0 would tell the trainer to drop all resistance.
function requireDownloadPower(
  power: WorkoutStep['power'],
  workout: WorkoutData,
  absolute: boolean
) {
  const converted = downloadPower(power, workout.ftp, absolute, workout)
  if (converted) return converted
  throw createError({
    statusCode: 422,
    message: String(power?.units || '')
      .toLowerCase()
      .includes('zone')
      ? 'This workout uses power zones that have no limits in your profile. Set your power zones to export it in this format.'
      : 'Set your FTP to export this workout in this format.'
  })
}

// ERG and MRC draw a line between two points, so a range that is no ramp is held at its middle.
function steadyOrRamp(range: { start?: number; end?: number }, ramp?: boolean) {
  const start = range.start ?? 0
  const end = range.end ?? 0
  const middle = (start + end) / 2
  return ramp === true ? { start, end } : { start: middle, end: middle }
}

function getRepeatCount(step: WorkoutStep) {
  const raw = step.reps ?? (step as any).repeat ?? (step as any).intervals
  return Math.max(1, Math.trunc(Number(raw)) || 1)
}

// The download formats are written step by step, so every repetition of a repeat set
// or a repeated step is written out in order.
function expandRepeats(steps: WorkoutStep[], expanded: WorkoutStep[] = []): WorkoutStep[] {
  for (const current of steps) {
    const reps = getRepeatCount(current)
    if (current.steps?.length) {
      for (let i = 0; i < reps; i++) expandRepeats(current.steps, expanded)
      continue
    }
    if (expanded.length + reps > DEFAULT_WORKOUT_LIMITS.maxExpandedSteps) {
      throw createError({
        statusCode: 422,
        message: 'This workout has too many repeated steps to export.'
      })
    }
    for (let i = 0; i < reps; i++) expanded.push(current)
  }
  return expanded
}

// ZWO, ERG and MRC are timed formats: a distance step needs a duration estimated from its own
// pace target, or else from the usual ride speed or, as it is a running pace, the threshold pace.
function downloadSeconds(step: WorkoutStep, workout: WorkoutData) {
  const seconds = step.durationSeconds || step.duration || 0
  const length = prescribedStepLength(step, workout.type)
  if (length.type === 'open') {
    throw createError({
      statusCode: 422,
      message: `The step "${step.name || step.type || 'Step'}" has no length, which ZWO, MRC and ERG files cannot express. Use FIT instead.`
    })
  }
  const pace = step.pace
  const target = pace?.range ? (pace.range.start + pace.range.end) / 2 : pace?.value
  if (length.type !== 'distance') return seconds
  if (seconds && !(pace?.units === 'm/s' && target)) return seconds
  const usualSpeed =
    normalizeWorkoutSport(workout.type) === 'ride' ? RIDE_SPEED_MPS : workout.thresholdPace
  const speed = (pace?.units === 'm/s' && target) || usualSpeed
  if (speed) return Math.max(1, Math.round(Number(step.distance) / speed))

  throw createError({
    statusCode: 422,
    message:
      'This workout has distance steps and no pace to estimate their duration. Set your threshold pace, or use FIT instead.'
  })
}

// The pace target of a step as a speed window in m/s, if it can be expressed as one.
function downloadSpeed(pace: WorkoutStep['pace']) {
  if (pace?.units !== 'm/s') return null
  const low = pace.range?.start ?? pace.value ?? 0
  const high = pace.range?.end ?? pace.value ?? 0
  if (!(low > 0 && high > 0)) return null
  // A single pace becomes a window of 2% on each side, like the window around a power value.
  if (low === high) return { low: low * 0.98, high: high * 1.02 }
  return { low: Math.min(low, high), high: Math.max(low, high) }
}

// FIT reads a power target of 0-1000 as a percentage of FTP and anything above as watts + 1000.
const FIT_WATTS_OFFSET = 1000

// A window from 0 to 0 stays 0 (0% of FTP); 1000 itself would mean ten times the FTP.
// The start of a descending ramp is its high end, which FIT expects in the high field.
function fitPowerWindow(start: number, end: number) {
  const low = Math.min(start, end)
  const high = Math.max(start, end)
  if (low <= 0 && high <= 0) return { low: 0, high: 0 }
  const encode = (watts: number) => FIT_WATTS_OFFSET + Math.max(1, Math.round(watts))
  return { low: encode(low), high: encode(high) }
}

// FIT reads a heart rate target of 0-100 as a percentage of the maximum heart rate and anything
// above as bpm + 100.
const FIT_BPM_OFFSET = 100

// A share of the FTP as a FIT window, as wide as the one around a single pace or heart rate.
function fitPercentWindow(start: number, end: number) {
  const [low, high] =
    start === end ? [start * 0.98, start * 1.02] : [Math.min(start, end), Math.max(start, end)]
  const percent = (value: number) => Math.min(FIT_WATTS_OFFSET, Math.round(value * 100))
  return { low: percent(low), high: percent(high) }
}

// The heart rate target of a step as a FIT window. null means the step has none.
function fitHeartRateWindow(step: WorkoutStep, workout: WorkoutData, isRequired = true) {
  const target = step.heartRate
  const start = Number(target?.range?.start ?? target?.value) || 0
  const end = Number(target?.range?.end ?? target?.value) || 0
  if (!target || (start <= 0 && end <= 0)) return null

  const units = String(target.units || '')
    .trim()
    .toLowerCase()
  // A single value becomes a window of 2% on each side, like a single pace.
  const window = (a: number, b: number) =>
    a === b ? { low: a * 0.98, high: a * 1.02 } : { low: Math.min(a, b), high: Math.max(a, b) }
  const inBpm = ({ low, high }: { low: number; high: number }) => ({
    low: FIT_BPM_OFFSET + Math.max(1, Math.round(low)),
    high: FIT_BPM_OFFSET + Math.max(1, Math.round(high))
  })
  const toFraction = (value: number) => (value > 3 ? value / 100 : value)

  if (units === 'bpm') return inBpm(window(start, end))
  if (units.includes('zone')) {
    const snapshotZones = workout.generationSettingsSnapshot?.zones?.heartRate
    const zones = snapshotZones?.length ? snapshotZones : workout.sportSettings?.hrZones || []
    const low = Number(zones[Math.round(Math.min(start, end)) - 1]?.min)
    const high = Number(zones[Math.round(Math.max(start, end)) - 1]?.max)
    if (Number.isFinite(low) && high > 0) return inBpm({ low, high })
  } else if (isMaxHeartRateUnit(units)) {
    const { low, high } = window(toFraction(start), toFraction(end))
    const percent = (value: number) => Math.min(100, Math.max(0, Math.round(value * 100)))
    return { low: percent(low), high: percent(high) }
  } else {
    const lthr = Number(
      workout.generationSettingsSnapshot?.thresholds?.lthr || workout.sportSettings?.lthr
    )
    if (lthr > 0) return inBpm(window(toFraction(start) * lthr, toFraction(end) * lthr))
  }
  if (!isRequired) return null

  throw createError({
    statusCode: 422,
    message: 'Set your threshold heart rate and heart rate zones to export this workout as FIT.'
  })
}

/** `Ski` alone stands for every kind of skiing in older imports, so it stays generic. */
const OTHER_FIT_SPORTS = [
  [/hand.?cycl/i, 'cycling'],
  [/row/i, 'rowing'],
  [/water\s?ski/i, 'water_skiing'],
  [/nordic|cross.?country|roller\s?ski|virtual\s?ski/i, 'cross_country_skiing'],
  [/(?:alpine|backcountry|downhill)\s?ski/i, 'alpine_skiing'],
  [/snowboard/i, 'snowboarding'],
  [/snow\s?shoe/i, 'snowshoeing'],
  [/ice\s?skat/i, 'ice_skating'],
  [/(?:inline|roller)\s?skat/i, 'inline_skating'],
  [/stand.?up.?paddl/i, 'stand_up_paddleboarding'],
  [/kayak/i, 'kayaking'],
  [/canoe|paddl/i, 'paddling'],
  [/elliptical|stair/i, 'fitness_equipment'],
  [/yoga|pilates|crossfit|hyrox|hiit/i, 'training']
] as const

// FitWriter writes one byte per character. Fit up to 15 complete UTF-8 bytes before the NUL.
function fitName(name: string) {
  const bytes = Buffer.alloc(15)
  return bytes.toString('latin1', 0, bytes.write(name))
}

function fitSport(type: string | undefined) {
  const sport = normalizeWorkoutSport(type)
  if (sport === 'run') {
    if (isHike(type)) return 'hiking'
    return /walk/i.test(type!) && !/run|jog/i.test(type!) ? 'walking' : 'running'
  }
  if (sport === 'swim') return 'swimming'
  if (sport === 'ride') return 'cycling'
  if (sport === 'strength') return 'training'
  const other = OTHER_FIT_SPORTS.find(([pattern]) => pattern.test(type || ''))?.[1]
  // A type that names no sport may well be a ride.
  return other ?? (namedWorkoutSport(type) || MULTISPORT.test(type || '') ? 'generic' : 'cycling')
}

function hasStepTarget(steps: WorkoutStep[], metric: 'power' | 'heartRate'): boolean {
  return steps.some((step) => Boolean(step[metric]) || hasStepTarget(step.steps || [], metric))
}

function assertHasPowerTargets(workout: WorkoutData) {
  if (hasStepTarget(workout.steps, 'power')) return
  throw createError({
    statusCode: 422,
    message: 'This workout has no power targets, so it cannot be exported in this format.'
  })
}

/** An amount in a step name that a reader of the text would take for a length. */
const NAMED_AMOUNT =
  /(?<![\w.,:/])(\d+(?:[.,]\d+)?)\s*(km|miles?|mi|yards?|yr?ds?|mtrs?|minutes?|mins?|m|hours?|h|seconds?|secs?|s)(?![\w/])/gi

const clockText = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

/** The same limit as MAX_STRENGTH_SETS, so that a typed set number cannot grow the list. */
const MAX_GYM_SETS = 100

type GymAmount = { mode: string; value: string; text?: string }
type GymSetRow = { index: number; amount?: GymAmount; load?: string; rest?: string }

const GYM_DISTANCE_UNITS: Array<[RegExp, string]> = [
  [/^(?:m|meters?|metres?)$/i, 'distance_meters'],
  [/^(?:km|kilometers?|kilometres?)$/i, 'distance_km'],
  [/^(?:ft|feet)$/i, 'distance_ft'],
  [/^(?:yd|yds|yards?)$/i, 'distance_yd'],
  [/^(?:mi|miles?)$/i, 'distance_miles']
]

/** Reads "8 reps", "8/side reps", "45 s", "1 min", "1:30" or "30 m". Seconds are the time unit. */
function parseGymAmount(text: string): GymAmount | null {
  // Published texts can hold a distance with a second unit, such as "30 m m".
  const amount = text
    .trim()
    .replace(/^(\d[\d.,\s–-]*[a-z]+)\s+(?:m|km|ft|yd|miles)$/i, (_text, distance: string) =>
      distance.replace(/,/g, '.')
    )

  const reps = amount.match(/^(.+?)\s+reps\b/i)?.[1]
  if (reps) {
    return /\/side$/i.test(reps)
      ? { mode: 'reps_per_side', value: reps.replace(/\s*\/side$/i, '') }
      : { mode: 'reps', value: reps }
  }

  const clock =
    amount.match(/^(\d+):(\d{2})$/) ||
    amount.match(/^(\d+)\s*(?:m|min|mins|minutes?)\s*(\d+)\s*(?:s|sec|secs|seconds?)$/i)
  if (clock) return { mode: 'duration', value: String(Number(clock[1]) * 60 + Number(clock[2])) }

  const measured = amount.match(/^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?\s*([a-z]+)$/i)
  if (measured) {
    const unit = measured[3]!
    const numbers = [measured[1]!, measured[2]].filter((value) => value !== undefined)
    if (/^(?:s|sec|secs|seconds?)$/i.test(unit)) {
      return { mode: 'duration', value: numbers.join('-') }
    }
    if (/^(?:min|mins|minutes?)$/i.test(unit)) {
      return { mode: 'duration', value: numbers.map((value) => Number(value) * 60).join('-') }
    }
    const mode = GYM_DISTANCE_UNITS.find(([pattern]) => pattern.test(unit))?.[1]
    if (mode) return { mode, value: numbers.join('-') }
  }

  // "3 sets x 10" and "3 sets x AMRAP"
  return /^(?:\d+(?:\s*[-–]\s*\d+)?|[a-z ]+)$/i.test(amount)
    ? { mode: 'reps', value: amount }
    : null
}

/** Reads "5 reps, 80kg, rest 90s", where each part is optional. A load alone is "@ 80". */
function parseGymSetLine(text: string): Omit<GymSetRow, 'index'> {
  const rest = text.match(/(?:^|,\s*)rest\s+(.+)$/i)
  const work = (rest ? text.slice(0, rest.index) : text).trim()
  // The amount ends at the first comma or "@", except in a list of reps such as "5, 3, 1 reps".
  const split = work.match(/^(\d+(?:,\s*\d+)+(?:\/side)?\s+reps|[^,@]+)(?:\s*[,@]\s*(.+))?$/i)
  const amount = split && parseGymAmount(split[1]!)
  // A word alone, such as "Heavy", is a load: our reps always say "reps".
  const isLoad =
    !amount ||
    (amount.mode === 'reps' && !/\breps\b|^\d|^amrap$/i.test(split![1]!.trim()) && !split![2])
  const load = isLoad ? work.replace(/^@\s+/, '') : split![2]?.trim()
  return {
    ...(isLoad ? {} : { amount: { ...amount!, text: split![1]!.trim() } }),
    ...(load ? { load } : {}),
    ...(rest ? { rest: rest[1]!.trim() } : {})
  }
}

/** Fields of a flat exercise for an amount that is the same in every set. */
function describeGymAmount({ mode, value }: GymAmount) {
  if (mode === 'reps') return { reps: value }
  if (mode === 'reps_per_side') return { reps: `${value}/side` }
  if (mode !== 'duration') {
    const valueUnit = mode.replace('distance_', '')
    return { reps: value, value, valueUnit, prescriptionType: mode }
  }
  return { duration: Number(value), prescriptionType: mode }
}

/** Fields of a flat exercise whose sets are listed one by one. */
function describeGymSets(rows: GymSetRow[], exercise: any, shared: Omit<GymSetRow, 'index'>) {
  const mode = [...rows, shared].find((row) => row.amount)?.amount?.mode || 'reps'
  const count = Math.max(
    Math.min(Number(exercise.sets) || 0, MAX_GYM_SETS),
    ...rows.map((row) => row.index)
  )
  const setRows = Array.from({ length: count }, (_, i) => {
    // What a set doesn't say itself is said once for all sets, as in "3 sets x 10 reps @ 50kg".
    const row = { ...shared, ...rows.findLast((candidate) => candidate.index === i + 1) }
    const amount = row.amount
    return {
      index: i + 1,
      // An exercise has one unit, so a set in another one keeps its own.
      value: (amount?.mode === mode ? amount.value : amount?.text) || '',
      loadValue: row.load || '',
      restOverride: row.rest || ''
    }
  })
  const summary = (field: 'value' | 'loadValue') =>
    [...new Set(setRows.map((row) => row[field]).filter(Boolean))].join(', ')
  const value = summary('value')
  const weight = summary('loadValue')

  return {
    sets: count,
    ...(value && mode !== 'duration'
      ? { reps: mode === 'reps_per_side' ? `${value}/side` : value }
      : {}),
    ...(value && mode.startsWith('distance_')
      ? { value, valueUnit: mode.replace('distance_', '') }
      : {}),
    ...(weight ? { weight } : {}),
    prescriptionType: mode,
    prescriptionMode: mode,
    setRows
  }
}

/** Whether a dashed line of a description repeats the steps, which are written from the structure. */
function isStepInstruction(line: string, workout: WorkoutData) {
  const text = line.replace(/^-+\s*/, '')
  if (/^\d+\s*x$/i.test(text)) return true
  const lengths = new Set<string>()
  const collect = (steps: any[]) => {
    for (const step of steps || []) {
      if (step.steps?.length) collect(step.steps)
      const seconds = step.durationSeconds || step.durationSec || step.duration
      if (seconds) lengths.add(`${seconds}s`)
      if (step.distance) lengths.add(`${step.distance}m`)
    }
  }
  collect(workout.steps)
  const parsed = WorkoutParser.parseStepOrSet(text, 'Active', { workoutType: workout.type })
  // "Stay in Z2 on climbs" has a target but no length, and "Eat after 45 min" no step of its length.
  return parsed.steps.some(
    (step) =>
      Boolean(step.durationSeconds || step.distance) &&
      (Boolean(step.power || step.heartRate || step.pace || step.rpe !== undefined) ||
        lengths.has(`${step.durationSeconds}s`) ||
        lengths.has(`${step.distance}m`))
  )
}

/** Two decimals, or up to four where a second needs them. */
function courseMinutes(minutes: number): string {
  return minutes.toFixed(4).replace(/0{1,2}$/, '')
}

export const WorkoutConverter = {
  toZWO(workout: WorkoutData): string {
    if (hasStepTarget(workout.steps, 'heartRate')) assertHasPowerTargets(workout)
    const root = create({ version: '1.0', encoding: 'UTF-8' })
      .ele('workout_file')
      .ele('author')
      .txt(workout.author || 'Coach Watts')
      .up()
      .ele('name')
      .txt(workout.title)
      .up()
      .ele('description')
      .txt(workout.description)
      .up()
      .ele('sportType')
      .txt('bike')
      .up()
      .ele('tags')
      .up()
      .ele('workout')

    expandRepeats(readPlannedSteps(workout.steps)).forEach((step) => {
      // Safely access power
      const power = downloadPower(step.power, workout.ftp, false, workout)
      const duration = downloadSeconds(step, workout)
      // Watts have no place in ZWO without the FTP that turns them into a share of it.
      if (!power && downloadPower(step.power, workout.ftp, true, workout)) {
        throw createError({
          statusCode: 422,
          message: 'Set your FTP to export this workout in this format.'
        })
      }
      // Without a power target, a power of 0 would tell the trainer to drop all resistance.
      if (!step.power || !power) {
        const el = root.ele('FreeRide').att('Duration', String(duration))
        if (step.cadence) el.att('Cadence', String(step.cadence))
        if (step.name) el.att('Text', step.name)
        el.up()
        return
      }
      const isRamp = power.ramp === true

      // If we only have Heart Rate, ZWO is not the best format but we can try to approximate or just use 0 power
      // Zwift is primarily power-based.

      // ZWO uses percentage of FTP (0.0 - 1.0+)
      if (power.range) {
        const tagName = isRamp
          ? step.type === 'Warmup'
            ? 'Warmup'
            : step.type === 'Cooldown'
              ? 'Cooldown'
              : 'Ramp'
          : 'SteadyState'
        const el = root.ele(tagName)
        el.att('Duration', String(duration))
        el.att('PowerLow', String(power.range.start ?? 0))
        el.att('PowerHigh', String(power.range.end ?? 0))

        if (step.cadence) el.att('Cadence', String(step.cadence))
        if (step.name) el.att('Text', step.name)
        el.up()
      } else {
        // Steady State
        const el = root
          .ele('SteadyState')
          .att('Duration', String(duration))
          .att('Power', String(power.value || 0))

        if (step.cadence) el.att('Cadence', String(step.cadence))
        if (step.name) el.att('Text', step.name) // Zwift displays this on screen
        el.up()
      }
    })

    if (workout.messages) {
      workout.messages.forEach((msg) => {
        root
          .ele('textEvent')
          .att('timeoffset', String(msg.timestamp))
          .att('message', msg.text)
          .att('duration', String(msg.duration || 10))
          .up()
      })
    }

    return root.end({ prettyPrint: true })
  },

  toFIT(workout: WorkoutData): Uint8Array {
    const fitWriter = new FitWriter()

    // FIT Epoch: Dec 31, 1989 00:00:00 UTC
    const toFitTimestamp = (date: Date) => Math.round(date.getTime() / 1000) - 631065600

    // 1. File ID
    fitWriter.writeMessage('file_id', {
      type: 'workout',
      manufacturer: 'garmin',
      product: 0,
      serial_number: 0,
      time_created: toFitTimestamp(new Date()),
      number: 0,
      product_name: 'Coach Watts'
    })

    const steps = expandRepeats(readPlannedSteps(workout.steps))

    // 2. Workout Message
    fitWriter.writeMessage('workout', {
      wkt_name: fitName(workout.title || 'Workout'),
      sport: fitSport(workout.type),
      sub_sport: 'generic',
      num_valid_steps: steps.length
    })

    // 3. Workout Steps
    steps.forEach((step, index) => {
      // Safely access power
      const watts = downloadPower(step.power, workout.ftp, true, workout)
      // Without an FTP a relative target stays one, as FIT also reads a share of the FTP.
      const percent = watts ? null : downloadPower(step.power, workout.ftp, false, workout)
      const converted = watts || percent
      const power = converted || { value: 0, range: undefined }

      // Target Value: Power
      // According to FIT SDK, 'power' steps typically use:
      // target_type: 'power_3s' or 'power_10s' or 'power_30s' or 'power_lap'
      // BUT for workout steps, we define intensity target.
      // target_type: 0 (speed), 1 (heart_rate), 2 (open), 3 (cadence), 4 (power)

      let targetType: 'power' | 'heart_rate' | 'speed' | 'cadence' | 'open' = 'power' // 4
      let customTargetValueLow: number
      let customTargetValueHigh: number

      const primary = String(step.primaryTarget || '')
        .trim()
        .toLowerCase()
      const hasOtherTarget = Boolean((step.power && converted) || downloadSpeed(step.pace))
      const preferHeartRate =
        ['heartrate', 'heart_rate', 'hr'].includes(primary) &&
        Boolean(step.heartRate) &&
        (!hasOtherTarget || fitHeartRateWindow(step, workout, false) !== null)
      const preferPace = primary === 'pace' && Boolean(step.pace)

      // Honor an explicit primaryTarget; otherwise fall back to power, then pace, then HR.
      const speed =
        preferPace || (!preferHeartRate && (!step.power || !converted))
          ? downloadSpeed(step.pace)
          : null

      if (preferHeartRate) {
        const heartRate = fitHeartRateWindow(step, workout)
        targetType = heartRate ? 'heart_rate' : 'open' // 1 or 2
        customTargetValueLow = heartRate?.low ?? 0
        customTargetValueHigh = heartRate?.high ?? 0
      } else if (speed) {
        targetType = 'speed' // 0
        // Raw FIT units: millimetres per second.
        customTargetValueLow = Math.round(speed.low * 1000)
        customTargetValueHigh = Math.round(speed.high * 1000)
      } else if (!converted || !step.power || (!power.value && !power.range && step.heartRate)) {
        const heartRate = fitHeartRateWindow(step, workout)
        targetType = heartRate ? 'heart_rate' : 'open' // 1 or 2
        customTargetValueLow = heartRate?.low ?? 0
        customTargetValueHigh = heartRate?.high ?? 0
      } else {
        // A steady target in watts becomes a window of 10 W on each side.
        const val = power.value || 0
        const target = percent
          ? fitPercentWindow(power.range?.start ?? val, power.range?.end ?? val)
          : power.range
            ? fitPowerWindow(power.range.start ?? 0, power.range.end ?? 0)
            : fitPowerWindow(val && val - 10, val && val + 10)
        customTargetValueLow = target.low
        customTargetValueHigh = target.high
      }

      if (targetType === 'open' && step.cadence) {
        targetType = 'cadence'
        const running = isRunningCadenceFamily(workout.type)
        const fitCadence = (value: number) =>
          Math.round(toCanonicalCadence(value, running)! / (running ? 2 : 1))
        const range = step.cadenceRange
        if (range) {
          const scale = workoutCadenceScale({
            type: workout.type,
            averageCadence: (range.start + range.end) / 2,
            maxCadence: Math.max(range.start, range.end)
          })
          const start = Math.round((range.start * scale) / (running ? 2 : 1))
          const end = Math.round((range.end * scale) / (running ? 2 : 1))
          customTargetValueLow = Math.min(start, end)
          customTargetValueHigh = Math.max(start, end)
        } else {
          const cadence = fitCadence(step.cadence)
          const tolerance = running ? 2 : 5
          customTargetValueLow = Math.max(0, cadence - tolerance)
          customTargetValueHigh = cadence + tolerance
        }
      }

      const length = prescribedStepLength(step, workout.type)

      fitWriter.writeMessage('workout_step', {
        message_index: { value: index },
        wkt_step_name: step.name ? fitName(step.name) : undefined,
        duration_type: length.type,
        // Raw FIT units: centimetres for distance, milliseconds for time.
        duration_value:
          length.type === 'open'
            ? undefined
            : Math.round(length.value * (length.type === 'distance' ? 100 : 1000)),
        target_type: targetType,
        custom_target_value_low: customTargetValueLow,
        custom_target_value_high: customTargetValueHigh,

        intensity: stepIntensity(step.type)
      })
    })

    const result = fitWriter.finish()
    // Convert DataView to Uint8Array to satisfy response requirements
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength)
  },

  toMRC(workout: WorkoutData): string {
    assertHasPowerTargets(workout)
    const lines: string[] = []
    lines.push('[COURSE HEADER]')
    lines.push('VERSION = 2')
    lines.push('UNITS = ENGLISH')
    lines.push(`DESCRIPTION = ${workout.description.replace(/[\r\n]+/g, ' ')}`)
    lines.push(`FILE NAME = ${workout.title.replace(/[\r\n]+/g, ' ')}`)
    lines.push('MINUTES PERCENT')
    lines.push('[END COURSE HEADER]')
    lines.push('[COURSE DATA]')

    let currentTime = 0

    expandRepeats(readPlannedSteps(workout.steps)).forEach((step) => {
      const durationMins = downloadSeconds(step, workout) / 60
      const endTime = currentTime + durationMins

      // Safely access power
      const power = requireDownloadPower(step.power, workout, false)

      // Calculate start and end power as percentage (0-100)
      let startPercent: number
      let endPercent: number

      if (power.range) {
        const { start, end } = steadyOrRamp(power.range, power.ramp)
        startPercent = start * 100
        endPercent = end * 100
      } else {
        startPercent = (power.value || 0) * 100
        endPercent = startPercent
      }

      // Add points
      // Format: Time(min) Value(%)
      lines.push(`${courseMinutes(currentTime)}	${startPercent.toFixed(0)}`)
      lines.push(`${courseMinutes(endTime)}	${endPercent.toFixed(0)}`)

      currentTime = endTime
    })

    lines.push('[END COURSE DATA]')
    return lines.join('\r\n')
  },

  toERG(workout: WorkoutData): string {
    assertHasPowerTargets(workout)
    const lines: string[] = []
    const ftp = workout.ftp

    lines.push('[COURSE HEADER]')
    lines.push('VERSION = 2')
    lines.push('UNITS = ENGLISH') // ERG standard often uses ENGLISH even for metric users, refers to formatting
    lines.push(`DESCRIPTION = ${workout.description.replace(/[\r\n]+/g, ' ')}`)
    lines.push(`FILE NAME = ${workout.title.replace(/[\r\n]+/g, ' ')}`)
    if (ftp) lines.push(`FTP = ${ftp}`)
    lines.push('MINUTES WATTS')
    lines.push('[END COURSE HEADER]')
    lines.push('[COURSE DATA]')

    let currentTime = 0

    expandRepeats(readPlannedSteps(workout.steps)).forEach((step) => {
      const durationMins = downloadSeconds(step, workout) / 60
      const endTime = currentTime + durationMins

      // Safely access power
      const power = requireDownloadPower(step.power, workout, true)

      // Calculate start and end power in Watts
      let startWatts: number
      let endWatts: number

      if (power.range) {
        const { start, end } = steadyOrRamp(power.range, power.ramp)
        startWatts = start
        endWatts = end
      } else {
        startWatts = power.value || 0
        endWatts = startWatts
      }

      // Add points
      lines.push(`${courseMinutes(currentTime)}	${Math.round(startWatts)}`)
      lines.push(`${courseMinutes(endTime)}	${Math.round(endWatts)}`)

      currentTime = endTime
    })

    lines.push('[END COURSE DATA]')
    return lines.join('\r\n')
  },

  toIntervalsICU(workout: WorkoutData): string {
    const lines: string[] = []
    const sportType = workout.type?.toLowerCase() || ''
    const isSwim = sportType.includes('swim')
    const hrZonesRaw =
      workout.generationSettingsSnapshot?.zones?.heartRate || workout.sportSettings?.hrZones || []
    const hrZones = (Array.isArray(hrZonesRaw) ? hrZonesRaw : [])
      .map((zone: any, index: number) => ({
        index: index + 1,
        min: Number(zone?.min),
        max: Number(zone?.max)
      }))
      .filter((zone) => Number.isFinite(zone.min) && Number.isFinite(zone.max))
    const lthrRef = Number(
      workout.generationSettingsSnapshot?.thresholds?.lthr || workout.sportSettings?.lthr || 0
    )
    const bpmToLthrPct = (bpm: number) => {
      if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(lthrRef) || lthrRef <= 0)
        return null
      return Math.round((bpm / lthrRef) * 100)
    }
    const zoneForBpm = (bpm: number) => {
      if (!Number.isFinite(bpm) || hrZones.length === 0) return null
      const exact = hrZones.find((zone) => bpm >= zone.min && bpm <= zone.max)
      if (exact) return exact.index

      // If BPM is outside explicit bounds, choose the closest zone by midpoint.
      const closest = hrZones.reduce(
        (best, zone) => {
          const midpoint = (zone.min + zone.max) / 2
          const distance = Math.abs(midpoint - bpm)
          if (!best || distance < best.distance) return { index: zone.index, distance }
          return best
        },
        null as { index: number; distance: number } | null
      )
      return closest?.index || null
    }
    const formatHrZoneFromBpm = (start: number, end?: number) => {
      // Any other heart rate would come back as the whole zone it lies in.
      const low = Math.min(start, end ?? start)
      const high = Math.max(start, end ?? start)
      const exact = hrZones.find((zone) => zone.min === low && zone.max === high)
      if (exact) return `Z${exact.index} HR`
      if (workout.exactTargets) return low === high ? `${low}bpm` : `${low}-${high}bpm`
      const startPct = bpmToLthrPct(start)
      const endPct = bpmToLthrPct(end ?? start)
      if (startPct && endPct) {
        return startPct === endPct ? `${startPct}% LTHR` : `${startPct}-${endPct}% LTHR`
      }
      // Without a threshold, a zone is all that Intervals.icu can read.
      if (end !== undefined) {
        // Keep export consistent with the UI "Zone" column: classify by midpoint.
        const midpointZone = zoneForBpm((start + end) / 2)
        if (midpointZone) return `Z${midpointZone} HR`
      } else {
        const singleZone = zoneForBpm(start)
        if (singleZone) return `Z${singleZone} HR`
      }
      return end === undefined || end === start ? `${start}bpm` : `${start}-${end}bpm`
    }
    const normalizeUnits = (units: unknown): string | undefined => {
      if (typeof units !== 'string') return undefined
      const v = units.trim().toLowerCase()
      return v || undefined
    }
    const normalizeTarget = (
      target: any
    ): {
      value?: number
      range?: { start: number; end: number }
      ramp?: boolean
      units?: string
      kind?: string
    } | null => {
      if (target === null || target === undefined) return null

      if (Array.isArray(target)) {
        if (target.length >= 2) {
          return { range: { start: Number(target[0]) || 0, end: Number(target[1]) || 0 } }
        }
        if (target.length === 1) {
          return { value: Number(target[0]) || 0 }
        }
        return null
      }

      if (typeof target === 'number') {
        return { value: target }
      }

      if (typeof target === 'object') {
        if (target.range && typeof target.range === 'object') {
          return {
            range: {
              start: Number(target.range.start) || 0,
              end: Number(target.range.end) || 0
            },
            ramp: target.ramp,
            units: normalizeUnits(target.units ?? target.range.units),
            kind: target.kind
          }
        }
        if (target.start !== undefined && target.end !== undefined) {
          return {
            range: {
              start: Number(target.start) || 0,
              end: Number(target.end) || 0
            },
            ramp: target.ramp,
            units: normalizeUnits(target.units)
          }
        }
        if (target.value !== undefined && !(workout.exactTargets && target.value === null)) {
          return {
            value: Number(target.value) || 0,
            units: normalizeUnits(target.units),
            kind: target.kind
          }
        }
      }

      return null
    }
    const toDurationToken = (seconds: number) => {
      if (seconds <= 0) return ''
      if (seconds % 3600 === 0) return `${seconds / 3600}h`
      if (seconds >= 3600 && seconds % 60 === 0) {
        const hours = Math.floor(seconds / 3600)
        const minutes = (seconds % 3600) / 60
        return minutes > 0 ? `${hours}h${minutes}m` : `${hours}h`
      }
      // On a swim an "m" from 25 up is read as metres, see swim-structure.ts.
      if (seconds % 60 === 0 && !(isSwim && seconds >= 25 * 60)) return `${seconds / 60}m`
      return `${seconds}s`
    }
    const toDistanceToken = (exactMeters?: number) => {
      if (!exactMeters || exactMeters <= 0) return ''
      // Three decimals would read as thousands: 402.336 m is a quarter mile, not 402 km.
      const meters = Math.round(exactMeters * 100) / 100
      if (meters % 1000 === 0) return `${meters / 1000}km`
      if (isSwim && !Number.isInteger(meters)) {
        const yards = exactMeters / 0.9144
        const isYards = Math.abs(yards - Math.round(yards)) < 0.01
        // Intervals.icu knows yards as "y".
        if (isYards) return `${Math.round(yards)}${workout.exactTargets ? 'yd' : 'y'}`
        if (!workout.exactTargets) return `${Math.round(meters)}mtr`
      }
      return `${meters}mtr`
    }
    const toValuePct = (value: number) => {
      if (!Number.isFinite(value)) return 0
      return value <= 3 ? Math.round(value * 100) : Math.round(value)
    }
    const toRangePct = (start: number, end: number) => ({
      start: toValuePct(start),
      end: toValuePct(end)
    })
    const paceZones =
      workout.generationSettingsSnapshot?.zones?.pace || workout.sportSettings?.paceZones || []
    const thresholdPace =
      Number(
        workout.generationSettingsSnapshot?.thresholds?.thresholdPace ||
          workout.sportSettings?.thresholdPace ||
          0
      ) || 0
    const getPaceZoneBoundsByIndex = (indexRaw: number) => {
      const index = Math.max(1, Math.round(indexRaw))
      const zone = Array.isArray(paceZones) ? paceZones[index - 1] : null
      if (zone && Number.isFinite(Number(zone.min)) && Number.isFinite(Number(zone.max))) {
        return { start: Number(zone.min), end: Number(zone.max) }
      }
      return null
    }
    const paceValueToMps = (value: number, units?: string) => {
      if (!Number.isFinite(value) || value <= 0) return null
      const normalizedUnits = String(units || '')
        .trim()
        .toLowerCase()
      if (normalizedUnits.includes('/')) return paceToMps(value, normalizedUnits)
      if (normalizedUnits === '%pace' || normalizedUnits === 'percentpace') {
        if (thresholdPace > 0) return (value > 3 ? value / 100 : value) * thresholdPace
        return null
      }
      if (value > 1.5 && value < 8) return value
      if (thresholdPace > 0) {
        if (value > 3) return (value / 100) * thresholdPace
        return value * thresholdPace
      }
      return null
    }
    const zoneRangeToken = (start: number, end: number) => {
      const low = Math.max(1, Math.round(Math.min(start, end)))
      const high = Math.max(1, Math.round(Math.max(start, end)))
      return low === high ? `Z${low}` : `Z${low}-${high}`
    }
    const paceTargetToZoneLabel = (target: {
      value?: number
      range?: { start: number; end: number }
      units?: string
      kind?: string
    }) => {
      const epsilon = 1e-6
      const units = String(target.units || '')
        .trim()
        .toLowerCase()
      if (units === 'pace_zone' || units === 'zone') {
        if (typeof target.value !== 'number' && target.range) {
          return `${zoneRangeToken(target.range.start, target.range.end)} Pace`
        }
        const zoneValue = Math.round(target.value ?? 0)
        return zoneValue ? `Z${zoneValue} Pace` : null
      }

      if (units === 'm/s' && target.range && Array.isArray(paceZones) && paceZones.length > 0) {
        const low = Math.min(target.range.start, target.range.end)
        const high = Math.max(target.range.start, target.range.end)
        const first = paceZones.findIndex((zone) => Math.abs(Number(zone?.min) - low) <= epsilon)
        const last = paceZones.findIndex((zone) => Math.abs(Number(zone?.max) - high) <= epsilon)
        if (first >= 0 && last >= first) return `${zoneRangeToken(first + 1, last + 1)} Pace`
      }
      // Any other entered pace stays what it is: the zone around it is wider.
      if (target.kind === 'absolute' || target.kind === 'relative') return null

      const midpoint = target.range
        ? (target.range.start + target.range.end) / 2
        : typeof target.value === 'number'
          ? target.value
          : null
      if (midpoint === null) return null
      const speedMps = paceValueToMps(midpoint, target.units)
      if (speedMps === null || !Array.isArray(paceZones) || paceZones.length === 0) return null
      const zoneIdx = paceZones.findIndex((zone: any) => {
        const min = Number(zone?.min)
        const max = Number(zone?.max)
        return Number.isFinite(min) && Number.isFinite(max) && speedMps >= min && speedMps <= max
      })
      return zoneIdx >= 0 ? `Z${zoneIdx + 1} Pace` : null
    }
    /** "2:00/500m" on a rower, "1:40/100m" in a pool. */
    const paceUnit =
      normalizeWorkoutSport(workout.type) === 'swim'
        ? { meters: 100, label: '100m' }
        : /row/.test(sportType)
          ? { meters: 500, label: '500m' }
          : { meters: 1000, label: 'km' }
    /** "5:00/km Pace" or "5:00-4:45/km Pace": Intervals.icu reads no speed in m/s. */
    const formatSpeed = (start: number, end = start, unit = paceUnit) => {
      if (!(start > 0 && end > 0)) return ''
      const clock = (speed: number) => {
        const seconds = Math.round(unit.meters / speed)
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
      }
      const [from, to] = [clock(start), clock(end)]
      return `${from === to ? from : `${from}-${to}`}/${unit.label} Pace`
    }
    /** A speed as it was meant: as a share of the threshold pace, or as a pace. */
    const formatEnteredSpeed = (kind: string | undefined, start: number, end = start) => {
      if (kind !== 'relative' || !(thresholdPace > 0)) return formatSpeed(start, end)
      const [from, to] = [start, end].map((speed) => Math.round((speed / thresholdPace) * 100))
      return `${from === to ? from : `${from}-${to}`}% Pace`
    }
    const formatMetric = (
      target: {
        value?: number
        range?: { start: number; end: number }
        ramp?: boolean
        isAssumedRamp?: boolean
        units?: string
        kind?: string
      } | null,
      kind: 'power' | 'hr' | 'pace'
    ) => {
      if (!target) return ''
      const units = target.units?.toLowerCase()
      const isHrZoneUnit = units === 'hr_zone' || units === 'zone'
      const hrLabel = isMaxHeartRateUnit(units) ? 'HR' : 'LTHR'

      const formatValue = (value: number) => {
        if (!Number.isFinite(value)) return ''
        if (kind === 'power') {
          if (units === 'power_zone' || units === 'zone') return `Z${Math.round(value)}`
          if (units === 'w' || units === 'watts') return `${Math.round(value)}w`
          if (units?.startsWith('z')) return units.toUpperCase()
          return `${toValuePct(value)}%`
        }
        if (kind === 'hr') {
          if (units === 'bpm') return formatHrZoneFromBpm(Math.round(value))
          if (workout.exactTargets && units === 'lthr' && lthrRef > 0) {
            const bpm = Math.round(value * lthrRef)
            if (value === bpm / lthrRef && value !== toValuePct(value) / 100) return `${bpm}bpm`
          }
          if (isHrZoneUnit) return `Z${Math.max(1, Math.round(value))} HR`
          return `${toValuePct(value)}% ${hrLabel}`
        }
        if (kind === 'pace') {
          const zoneLabel = paceTargetToZoneLabel(target)
          if (zoneLabel) return zoneLabel
          const paceMps = paceValueToMps(value, target.units)
          if (String(units || '').includes('/')) return `${value}${units}`
          if (paceMps !== null && units === 'm/s') return formatEnteredSpeed(target.kind, value)
        }
        if (units && units.includes('/')) return `${value}${units}`
        return `${toValuePct(value)}% Pace`
      }

      const formatRange = (start: number, end: number) => {
        if (kind === 'power') {
          if (units === 'power_zone' || units === 'zone')
            return `Z${Math.round(start)}-${Math.round(end)}`
          if (units === 'w' || units === 'watts') {
            const watts = `${Math.round(start)}-${Math.round(end)}w`
            return target.ramp === true ? `ramp ${watts}` : watts
          }
          if (units?.startsWith('z')) return units.toUpperCase()
          const pct = toRangePct(start, end)
          return target.ramp === true ? `ramp ${pct.start}-${pct.end}%` : `${pct.start}-${pct.end}%`
        }
        if (kind === 'hr') {
          const ramp = target.ramp === true && start !== end ? 'ramp ' : ''
          if (units === 'bpm' && ramp) {
            if (workout.exactTargets) return `ramp ${Math.round(start)}-${Math.round(end)}bpm`
            const [from, to] = [bpmToLthrPct(start), bpmToLthrPct(end)]
            if (from && to && from !== to) return `ramp ${from}-${to}% LTHR`
          }
          if (units === 'bpm') return formatHrZoneFromBpm(Math.round(start), Math.round(end))
          if (isHrZoneUnit) {
            return `${zoneRangeToken(start, end)} HR`
          }
          const pct = toRangePct(start, end)
          return `${pct.start === pct.end ? '' : ramp}${pct.start}-${pct.end}% ${hrLabel}`
        }
        if (kind === 'pace') {
          const isSpeedRamp =
            units === 'm/s' &&
            target.ramp === true &&
            start !== end &&
            (!target.isAssumedRamp || (Boolean(workout.exactTargets) && target.kind === 'relative'))
          // The zones around a ramp would make a steady range of it.
          const zoneLabel = isSpeedRamp ? null : paceTargetToZoneLabel(target)
          if (zoneLabel) return zoneLabel
          if (units === 'pace_zone' || units === 'zone') {
            const startBounds = getPaceZoneBoundsByIndex(start)
            const endBounds = getPaceZoneBoundsByIndex(end)
            if (startBounds && endBounds) {
              return formatSpeed(startBounds.start, endBounds.end)
            }
          }
          if (units === 'm/s') {
            const speed = formatEnteredSpeed(target.kind, start, end)
            // Without a second end, there is nothing to ramp to.
            return isSpeedRamp && /\d-\d/.test(speed) ? `ramp ${speed}` : speed
          }
        }
        if (units && units.includes('/')) return `${start}-${end}${units}`
        const pct = toRangePct(start, end)
        const isRamp = target.ramp === true && (!target.isAssumedRamp || target.kind === 'relative')
        const ramp = isRamp && pct.start !== pct.end ? 'ramp ' : ''
        return `${ramp}${pct.start}-${pct.end}% Pace`
      }

      if (target.range) return formatRange(target.range.start ?? 0, target.range.end ?? 0)
      if (typeof target.value === 'number') {
        if (target.value > 0.01 || (workout.exactTargets && kind === 'power' && target.value >= 0))
          return formatValue(target.value)
      }
      return ''
    }

    // Handle Strength Exercises
    if (workout.exercises && workout.exercises.length > 0) {
      if (workout.description) {
        lines.push(workout.description.trim())
        lines.push('')
      }

      workout.exercises.forEach((ex) => {
        lines.push(`- **${ex.name}**`)
        let details = ''
        if (ex.sets) details += `${ex.sets} sets`
        if (ex.reps) details += ` x ${ex.reps} reps`
        if (ex.weight) details += ` @ ${ex.weight}`
        if (details) lines.push(`  - ${details}`)
        if (ex.rest) lines.push(`  - Rest: ${ex.rest}`)
        if (ex.notes) lines.push(`  - Note: ${ex.notes}`)
        lines.push('')
      })

      return lines.join('\n').trim()
    }

    const isRun = !isSwim && sportType.includes('run')
    // HR-first matches the system Default profile for athletes without power meters.
    const fallbackLoadPreference = 'HR_PACE_POWER'
    const currentPolicySource = workout.sportSettings || null
    const snapshotPolicySource = workout.generationSettingsSnapshot || null
    const hasExplicitTargetPolicy = Boolean(
      currentPolicySource?.targetPolicy || snapshotPolicySource?.targetPolicy
    )
    const normalizedPolicy = normalizeTargetPolicy(
      currentPolicySource?.targetPolicy || snapshotPolicySource?.targetPolicy,
      currentPolicySource?.loadPreference ||
        snapshotPolicySource?.loadPreference ||
        fallbackLoadPreference
    )
    const metricPriority = normalizedPolicy.fallbackOrder.map((metric) => {
      if (metric === 'heartRate') return 'hr'
      if (metric === 'power') return 'power'
      if (metric === 'pace') return 'pace'
      return 'rpe'
    })
    const rawHrTolerancePct = Number(workout.sportSettings?.intervalsHrRangeTolerancePct || 0)
    const hrTolerancePct =
      rawHrTolerancePct > 1 ? rawHrTolerancePct / 100 : Math.max(0, rawHrTolerancePct)
    const normalizeHrTargetForExport = (
      target: { value?: number; range?: { start: number; end: number }; units?: string } | null
    ) => {
      if (!target) return null
      if (target.range) return target
      if (typeof target.value !== 'number') return target
      if (hrTolerancePct <= 0 || workout.exactTargets) return target

      const start = Math.max(0, target.value - hrTolerancePct)
      const end = target.value + hrTolerancePct
      return { range: { start, end }, units: target.units }
    }
    const deriveRunHeartRateTargetFromPower = (
      powerTarget: { value?: number; range?: { start: number; end: number }; units?: string } | null
    ) => {
      if (!isRun || !powerTarget) return null
      const normalizedUnits = String(powerTarget.units || '')
        .trim()
        .toLowerCase()
      const isRelativePower =
        normalizedUnits.includes('%') ||
        normalizedUnits === '' ||
        normalizedUnits === 'ftp' ||
        normalizedUnits === '%ftp'

      const normalizeRelativeValue = (value: number) => {
        if (!Number.isFinite(value) || value <= 0) return null
        if (value > 3) return value / 100
        return value
      }

      if (powerTarget.range) {
        const start = normalizeRelativeValue(powerTarget.range.start)
        const end = normalizeRelativeValue(powerTarget.range.end)
        if (!isRelativePower || start === null || end === null) return null
        return {
          range: { start, end },
          units: 'LTHR'
        }
      }

      if (typeof powerTarget.value === 'number') {
        const value = normalizeRelativeValue(powerTarget.value)
        if (!isRelativePower || value === null) return null
        return {
          value,
          units: 'LTHR'
        }
      }

      return null
    }
    const deriveRunPaceTargetFromPower = (
      powerTarget: { value?: number; range?: { start: number; end: number }; units?: string } | null
    ) => {
      if (!isRun || !powerTarget) return null
      const normalizedUnits = String(powerTarget.units || '')
        .trim()
        .toLowerCase()
      const isRelativePower =
        normalizedUnits.includes('%') ||
        normalizedUnits === '' ||
        normalizedUnits === 'ftp' ||
        normalizedUnits === '%ftp'

      const normalizeRelativeValue = (value: number) => {
        if (!Number.isFinite(value) || value <= 0) return null
        if (value > 3) return value / 100
        return value
      }

      if (powerTarget.range) {
        const start = normalizeRelativeValue(powerTarget.range.start)
        const end = normalizeRelativeValue(powerTarget.range.end)
        if (!isRelativePower || start === null || end === null) return null
        return {
          range: { start, end },
          units: 'Pace'
        }
      }

      if (typeof powerTarget.value === 'number') {
        const value = normalizeRelativeValue(powerTarget.value)
        if (!isRelativePower || value === null) return null
        return {
          value,
          units: 'Pace'
        }
      }

      return null
    }

    if (workout.description) {
      const cleanPreamble = workout.description
        .split('\n')
        .map((line) => line.trim())
        .flatMap((line) => {
          if (!line.startsWith('-')) return line || []
          // The editor reads every line with a dash as a step, so it gets no notes with one.
          if (workout.exactTargets || isStepInstruction(line, workout)) return []
          // Without the dash, Intervals.icu does not take the note for a step.
          return `• ${line.replace(/^-+\s*/, '')}`
        })
        .join('\n')

      if (cleanPreamble) {
        lines.push(cleanPreamble)
        lines.push('')
      }
    }

    let section = ''
    const preamble = workout.description?.toLowerCase() || ''

    const formatSteps = (steps: WorkoutStep[], indent = '') => {
      steps.forEach((step, index) => {
        if (indent === '') {
          const lastLine = lines.length > 0 ? lines[lines.length - 1] : ''
          if (typeof lastLine === 'string' && /^\s+-\s+/.test(lastLine)) {
            lines.push('')
          }
        }

        if (indent === '') {
          let header = ''
          if (index === 0 && step.type === 'Warmup') {
            header = 'Warmup'
          } else if (step.type === 'Cooldown' && section !== 'Cooldown') {
            header = '\nCooldown'
          } else if (!['Warmup', 'Cooldown'].includes(step.type) && section) {
            header = '\nMain Set'
          }

          if (header) {
            const cleanHeader = header.trim().toLowerCase()
            const lastLineRaw = lines.length > 0 ? lines[lines.length - 1] : ''
            const lastLine = lastLineRaw ? lastLineRaw.trim().toLowerCase() : ''
            const isRedundant =
              preamble.startsWith(cleanHeader) ||
              preamble.includes(`\n${cleanHeader}`) ||
              lastLine === cleanHeader
            if (!isRedundant) lines.push(header)
          }
          section =
            ['Warmup', 'Cooldown'].includes(step.type) && (section || header) ? step.type : ''
        }

        const reps = getRepeatCount(step)
        if (step.steps && step.steps.length > 0) {
          if (reps > 1) {
            const lastLine = lines.length > 0 ? lines[lines.length - 1] : null
            if (lastLine && typeof lastLine === 'string' && !lastLine.endsWith('\n')) lines.push('')
            lines.push(`${indent}${reps}x`)
            formatSteps(step.steps, indent + '  ')
          } else {
            formatSteps(step.steps, indent)
          }
          return
        }
        if (reps > 1) {
          if (lines.length > 0 && !lines[lines.length - 1]!.endsWith('\n')) lines.push('')
          lines.push(`${indent}${reps}x`)
          formatSteps([{ ...step, reps: 1 }], `${indent}  `)
          return
        }

        const normalizeTargetForExport = (
          target: {
            value?: number
            range?: { start: number; end: number }
            ramp?: boolean
            units?: string
            kind?: string
          } | null,
          stepType: WorkoutStep['type']
        ) => {
          if (!target?.range) return target
          // Older steps do not say whether the range is a ramp.
          if (typeof target.ramp === 'boolean') return target
          if (stepType !== 'Warmup' && stepType !== 'Cooldown') return target
          return {
            ...target,
            ramp: true,
            isAssumedRamp: true
          }
        }
        const normalizeCooldownRampForExport = <
          T extends {
            value?: number
            range?: { start: number; end: number }
            ramp?: boolean
            units?: string
          } | null
        >(
          target: T,
          stepType: WorkoutStep['type']
        ): T => {
          if (stepType !== 'Cooldown' || !target?.range || target.ramp !== true) return target
          const start = Number(target.range.start)
          const end = Number(target.range.end)
          if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return target
          return {
            ...target,
            range: { start: end, end: start }
          }
        }

        const defaultTargetValue = (stepType: WorkoutStep['type'], metric: string) => {
          if (stepType === 'Warmup') return 0.6
          if (stepType === 'Rest') return 0.5
          if (stepType === 'Cooldown') return 0.55
          if (metric === 'pace') {
            const intent = String((step as any).intent || '').toLowerCase()
            if (intent === 'threshold') return 1
            if (intent === 'tempo') return 0.9
            if (intent === 'vo2') return 1.08
            if (intent === 'endurance') return 0.85
            if (intent === 'easy' || intent === 'recovery' || intent === 'drills') return 0.75
          }
          return 0.75
        }

        let power = normalizeCooldownRampForExport(
          normalizeTargetForExport(normalizeTarget(step.power), step.type),
          step.type
        )
        const rawHeartRate = normalizeTargetForExport(normalizeTarget(step.heartRate), step.type)
        // Values derived from the power say nothing that was planned.
        const derivedFrom = workout.keepPrimaryTarget ? null : power
        let heartRate = normalizeCooldownRampForExport(
          normalizeHrTargetForExport(
            rawHeartRate || deriveRunHeartRateTargetFromPower(derivedFrom)
          ),
          step.type
        )
        const rawPace = normalizeTargetForExport(normalizeTarget(step.pace), step.type)
        let pace = normalizeCooldownRampForExport(
          rawPace || deriveRunPaceTargetFromPower(derivedFrom),
          step.type
        )
        const chosenTargets: Record<string, unknown> = {
          power,
          heartRate,
          pace,
          rpe: typeof step.rpe === 'number'
        }
        const chosenMetric =
          workout.keepPrimaryTarget && chosenTargets[String(step.primaryTarget)]
            ? String(step.primaryTarget)
            : null
        const primaryExportMetric = chosenMetric || normalizedPolicy.primaryMetric
        const missingPrimaryTarget =
          (primaryExportMetric === 'power' && !power) ||
          (primaryExportMetric === 'heartRate' && !heartRate) ||
          (primaryExportMetric === 'pace' && !pace) ||
          (primaryExportMetric === 'rpe' && typeof step.rpe !== 'number')

        // What the athlete entered without a target stays without one.
        if (
          hasExplicitTargetPolicy &&
          normalizedPolicy.strictPrimary &&
          missingPrimaryTarget &&
          !workout.keepPrimaryTarget &&
          !(workout.keepOpenSteps && !Object.values(chosenTargets).some(Boolean))
        ) {
          const value = defaultTargetValue(step.type, primaryExportMetric)
          if (primaryExportMetric === 'power') power = { value, units: '%' }
          if (primaryExportMetric === 'heartRate') heartRate = { value, units: 'LTHR' }
          if (primaryExportMetric === 'pace') pace = { value, units: 'Pace' }
        }
        const length = prescribedStepLength(step, workout.type)
        const distanceStr = length.type === 'distance' ? toDistanceToken(length.value) : ''
        const durationStr = length.type === 'time' ? toDurationToken(length.value) : ''

        const intensities: string[] = []
        const getPowerStr = () => formatMetric(power, 'power')
        const getHrStr = () => formatMetric(heartRate, 'hr')
        const getPaceStr = () => {
          // A whole second per 100 m can change the time of every repeat in a yard pool.
          // Intervals.icu knows the unit as "/100y".
          if (distanceStr.endsWith('yd') && pace?.units === 'm/s' && rawPace?.kind === 'absolute') {
            const start = pace.range?.start ?? pace.value
            const end = pace.range?.end ?? start
            if (start && end) {
              const seconds = Math.round(length.value / ((start + end) / 2))
              const atSplit = (meters: number) => {
                const speed = (mps: number) => meters / Math.round(meters / mps)
                return Math.round(length.value / ((speed(start) + speed(end)) / 2))
              }
              if (atSplit(100) !== seconds && atSplit(91.44) === seconds) {
                return formatSpeed(start, end, { meters: 91.44, label: '100y' })
              }
            }
          }
          return formatMetric(pace, 'pace')
        }
        const getRpeStr = () =>
          typeof step.rpe === 'number' && Number.isFinite(step.rpe) ? `RPE ${step.rpe}` : ''
        const chosenToken = chosenMetric === 'heartRate' ? 'hr' : chosenMetric
        const metrics = chosenToken
          ? [chosenToken, ...metricPriority.filter((metric) => metric !== chosenToken)]
          : metricPriority
        const shouldExportSinglePrimaryMetric =
          normalizedPolicy.strictPrimary || !normalizedPolicy.allowMixedTargetsPerStep
        // A run by heart rate also shows its pace, unless the athlete chose another metric.
        const prefersRunDualMetricExport =
          isRun && metrics[0] === 'hr' && metricPriority[0] === 'hr' && metricPriority[1] === 'pace'
        const suppressPowerForRunDualMetric =
          prefersRunDualMetricExport && Boolean(heartRate || pace)
        const maxMetricsToExport = prefersRunDualMetricExport
          ? 2
          : shouldExportSinglePrimaryMetric
            ? 1
            : Number.POSITIVE_INFINITY

        for (const metric of metrics) {
          if (metric === 'hr') {
            const s = getHrStr()
            if (s) {
              intensities.push(s)
              if (intensities.length >= maxMetricsToExport) break
            }
          } else if (metric === 'power') {
            if (suppressPowerForRunDualMetric) continue
            const s = getPowerStr()
            if (s) {
              intensities.push(s)
              if (intensities.length >= maxMetricsToExport) break
            }
          } else if (metric === 'pace') {
            const s = getPaceStr()
            if (s) {
              intensities.push(s)
              if (intensities.length >= maxMetricsToExport) break
            }
          } else if (metric === 'rpe') {
            const s = getRpeStr()
            if (s) {
              intensities.push(s)
              if (intensities.length >= maxMetricsToExport) break
            }
          }
        }

        if (intensities.length === 0) {
          const fallback = getHrStr() || getPowerStr() || getPaceStr() || getRpeStr()
          if (fallback) {
            intensities.push(fallback)
          } else if (isRun && step.type !== 'Rest' && !workout.keepOpenSteps) {
            intensities.push('60% LTHR')
          }
        }

        // A pace per 100 m tells a swimmer how fast to go, whichever metric comes first.
        const poolPace = isSwim && rawPace?.kind === 'absolute' ? getPaceStr() : ''
        if (poolPace && !intensities.includes(poolPace)) intensities.push(poolPace)

        // The editor would lose an effort that the profile leaves out of the text.
        const effort = workout.exactTargets ? getRpeStr() : ''
        if (effort && !intensities.includes(effort)) intensities.push(effort)

        // In the editor a bare power percentage must precede labelled targets.
        if (workout.exactTargets) {
          const targets = [getPowerStr(), getHrStr(), getPaceStr()].filter(Boolean)
          if (targets.length > 1 || targets.some((token) => !intensities.includes(token))) {
            const others = intensities.filter((token) => !targets.includes(token))
            intensities.splice(0, intensities.length, ...targets, ...others)
          }
        }
        const intensityStr = intensities.join(' ')
        let line = `${indent}-`
        let name = (step.name || (step.type === 'Rest' ? 'Rest' : '')).trim()
        if (workout.exactTargets) name = name.replace(/[\r\n]+/g, ' ')

        let nameHasLength = false
        // Behind the length, the editor would read the rest that a name tells as one more step.
        const keepsLengthApart = Boolean(workout.exactTargets) && namesRest(name)
        // At the start of a line, "8x 100m" would be read as a set, so the length goes there.
        const isSetName =
          Boolean(distanceStr || durationStr) &&
          (isSwim || Boolean(workout.exactTargets)) &&
          /^\d+\s*[x×](?:\s|\d)/i.test(name)
        if (isSetName) {
          name = name
            .replace(/^(\d+\s*[x×])(?=\d)/i, '$1 ')
            .replace(/(\d[hm])(?=\d+[ms]\b)/gi, '$1 ')
        }
        if (name) {
          // The first amount on the line is read as the length of the step. An amount in the name
          // that repeats the length stands for it; any other one is written so that it is no amount.
          name = name.replace(NAMED_AMOUNT, (text, digits, rawUnit) => {
            const unit = rawUnit.toLowerCase()
            if (/^(mi(les?)?|y.*)$/.test(unit)) return `${digits}-${rawUnit}`
            const isThousands = unit === 'm' && /^[1-9][.,]\d{3}$/.test(digits)
            const amount = Number(
              digits.replace(isThousands ? /[.,]/ : ',', isThousands ? '' : '.')
            )
            const meters =
              /^(k|mt)/.test(unit) || unit === 'm' ? amount * (unit === 'km' ? 1000 : 1) : 0
            const perUnit =
              unit[0] === 'h' ? 3600 : unit[0] === 's' ? 1 : /^m(in|$)/.test(unit) ? 60 : 0
            const isLength =
              length.type === 'distance'
                ? meters === length.value
                : length.type === 'time' && amount * perUnit === length.value
            if (isLength && !nameHasLength && !isSetName && !keepsLengthApart) {
              nameHasLength = true
              return distanceStr || durationStr
            }
            if (/^(km|mt)/.test(unit)) return `${digits}-${rawUnit}`
            if (unit === 'm') return amount < 100 && !isSwim ? `${digits} min` : `${digits}-m`
            if (unit === 's' || unit === 'h') return `${digits} ${unit === 's' ? 'sec' : 'hours'}`
            return text
          })
        }

        if (isRun && name) {
          name = name
            .replace(/\s*\(\s*\d+(-\d+)?\s*w\s*\)/gi, '')
            .replace(/\s+/g, ' ')
            .trim()

          // Intervals.icu may infer bare "Z2" as power zone; annotate HR explicitly
          // when this run step is heart-rate targeted.
          if (heartRate) {
            name = name.replace(/\bZ([1-7])\b(?!\s*HR\b)/gi, 'Z$1 HR')
          }
        }

        const lengthStr = nameHasLength ? '' : distanceStr || durationStr
        const isLengthFirst = isSetName || (isSwim && Boolean(distanceStr))
        if (workout.exactTargets && name) {
          name = protectNameTargets(
            name,
            !intensityStr || nameHasLength || isLengthFirst || isSwim || /\brpe\b/i.test(name)
          )
          if (isLengthFirst && lengthStr) name = protectNameRests(name)
          if (isSwim) name = protectNameSendoffs(name)
        }
        const cue = getRpeStr()
        if (
          step.rpeCue &&
          !workout.exactTargets &&
          cue &&
          !intensities.includes(cue) &&
          !name.toUpperCase().includes(cue)
        ) {
          name = [name, cue].filter(Boolean).join(' ')
        }
        if (isLengthFirst && lengthStr) line += ` ${lengthStr}`
        if (name) line += ` ${name}`
        if (lengthStr && !isLengthFirst) line += ` ${lengthStr}`

        if (intensityStr) line += ` ${intensityStr}`
        if (workout.exactTargets && step.cadenceRange) {
          line += ` ${step.cadenceRange.start}-${step.cadenceRange.end}rpm`
        } else if (step.cadence) line += ` ${step.cadence}rpm`
        // The editor would lose them. Other readers get them as words of the name.
        if (isSwim && workout.exactTargets) {
          const plain = (word: unknown) =>
            String(word)
              .replace(/[[\],\s]+/g, ' ')
              .trim()
          const equipment = Array.isArray(step.equipment)
            ? step.equipment.map(plain).filter(Boolean)
            : []
          if (step.stroke) line += ` [stroke: ${plain(step.stroke)}]`
          if (equipment.length) line += ` [equipment: ${equipment.join(', ')}]`
          if (Number(step.sendoffSeconds) > 0)
            line += ` on ${clockText(Math.round(Number(step.sendoffSeconds)))}`
        }
        lines.push(line.trimEnd())
      })
    }

    formatSteps(readPlannedSteps(workout.steps))
    return lines.join('\n')
  },

  parseIntervalsGymDescription(description: string): any[] {
    const exercises: any[] = []
    if (!description) return exercises

    const lines = description.split('\n')
    let currentExercise: any = null
    let setRows: GymSetRow[] = []
    let sharedSet: Omit<GymSetRow, 'index'> = {}
    const finishExercise = () => {
      if (!currentExercise) return
      if (setRows.length) {
        Object.assign(currentExercise, describeGymSets(setRows, currentExercise, sharedSet))
      }
      exercises.push(currentExercise)
      setRows = []
      sharedSet = {}
    }

    for (const line of lines) {
      const trimmed = line.trim()
      // ">" starts the heading or the note of a block, which belongs to no exercise.
      if (!trimmed || trimmed.startsWith('>')) continue

      // Exercise Name: "- **Name**"
      const nameMatch = trimmed.match(/^-\s+\*\*(.+)\*\*$/)
      if (nameMatch) {
        finishExercise()
        currentExercise = { name: nameMatch[1] }
        continue
      }

      if (!currentExercise) continue

      const noteMatch = trimmed.match(/^-\s+Note:\s+(.+)$/)
      if (noteMatch) {
        currentExercise.notes = noteMatch[1]
        continue
      }

      const setMatch = trimmed.match(/^-\s+Set\s+(\d+):\s*(.+)$/i)
      if (setMatch) {
        const index = Number(setMatch[1])
        if (index >= 1 && index <= MAX_GYM_SETS) {
          setRows.push({ index, ...parseGymSetLine(setMatch[2]!) })
        }
        continue
      }

      // Details line (Sets/Reps/Weight)
      // Matches: "  - 3 sets", "  - 3 sets x 10 reps", "  - 3 sets x 10 reps @ 50kg"
      // But avoid matching "  - Rest:" or "  - Note:"
      // Note: We check for '- ' or '  - ' prefix generically
      if (
        (trimmed.startsWith('- ') || trimmed.startsWith('  - ')) &&
        !trimmed.includes('Rest:') &&
        !trimmed.includes('Note:') &&
        !trimmed.includes('**')
      ) {
        // Remove bullet
        const text = trimmed.replace(/^[-\s]+/, '')

        const setsMatch = text.match(/^(\d+)\s+sets?\b/)
        if (setsMatch) currentExercise.sets = parseInt(setsMatch[1]!, 10)

        const amountMatch = text.match(/^\d+\s+sets?\s+x\s+(.+?)(?:\s+@\s.*)?$/)
        const amount = amountMatch && parseGymAmount(amountMatch[1]!)
        const repsMatch = text.match(/x\s+(.+?)\s+reps/)
        const weightMatch = text.match(/@\s+(.+)$/)
        if (weightMatch) currentExercise.weight = weightMatch[1]!
        if (amount) sharedSet.amount = { ...amount, text: amountMatch![1]!.trim() }
        if (weightMatch) sharedSet.load = weightMatch[1]!

        if (amount?.mode === 'duration' && !/^\d+$/.test(amount.value)) {
          // The duration field holds whole seconds only, so a range such as "30-45" is kept per set.
          const count = Math.min(Math.max(currentExercise.sets, 1), MAX_GYM_SETS)
          setRows = Array.from({ length: count }, (_, i) => ({
            index: i + 1,
            amount,
            load: currentExercise.weight
          }))
        } else if (amount) Object.assign(currentExercise, describeGymAmount(amount))
        else if (repsMatch) currentExercise.reps = repsMatch[1]!

        continue
      }

      // Rest
      // Matches: "  - Rest: 60s"
      if (trimmed.includes('Rest:')) {
        const restMatch = trimmed.match(/Rest:\s+(.+)$/)
        if (restMatch) {
          currentExercise.rest = restMatch[1]
        }
        continue
      }

      // Note
      // Matches: "  Note: ..."
      if (trimmed.includes('Note:')) {
        const looseNoteMatch = trimmed.match(/Note:\s+(.+)$/)
        if (looseNoteMatch) {
          currentExercise.notes = looseNoteMatch[1]
        }
        continue
      }
    }

    finishExercise()

    return exercises
  }
}
