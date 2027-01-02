import { formatPromptPace } from './ai-prompt-format'
import { calculateAerobicDecoupling } from './interval-detection'
import { workoutEmailText, type WorkoutEmailText } from './workout-email-text'
import { sampleCoverageSeconds } from '../../shared/sample-clock'
import { calculateZoneSeconds, hasReadings, type Zone } from '../../shared/zone-times'
import { sportFamily } from '../../shared/sport-family'
import { splitPaceMeters, splitPaceText } from '../../shared/swim-pace'
import { isWorkoutEligibleForAutomaticInsights } from './automatic-workout-insights'
import { selectComparableEfforts } from './efficiency-trends'

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
const METERS_PER_MILE = 1609.344
const FEET_PER_METER = 3.28084

/** Columns of the session chart: narrow enough for a phone, wide enough for a one-minute effort. */
const SHAPE_COLUMNS = 48
const SHAPE_HEIGHT = 72
const WEEK_HEIGHT = 56

/** Sessions of the sport before this one, from which a record or "longest" means something. */
const MIN_HISTORY = 8
const MIN_COMPARABLE = 4
const COMPARABLE_DAYS = 42
/** Days without the sport after which starting again is the news. */
const BREAK_DAYS = 21

/** Load per hour: 100 is an hour at threshold, 42 an hour at 65% of it. */
const HARD_LOAD_PER_HOUR = 70
const EASY_LOAD_PER_HOUR = 45

/** The colors of the seven zones, as `zones` in shared/colors/tokens.json. */
const ZONE_COUNT = 7

export interface WorkoutEmailSession {
  date: Date
  type?: string | null
  durationSec: number
  distanceMeters?: number | null
  elevationGain?: number | null
  averageWatts?: number | null
  normalizedPower?: number | null
  averageHr?: number | null
  /** Null when nothing measured it. */
  load: number | null
  /** Set for a load from TRIMP alone, which is on another scale than a planned one. */
  isTrimp?: boolean
}

export interface WorkoutEmailEffort {
  seconds: number
  watts?: number | null
  /** Metres per second. */
  speed?: number | null
  heartRate?: number | null
}

export interface WorkoutEmailInput {
  language?: string | null
  distanceUnits?: string | null
  timezone: string
  workout: WorkoutEmailSession
  streams?: {
    time?: number[] | null
    watts?: (number | null)[] | null
    heartrate?: (number | null)[] | null
    distance?: (number | null)[] | null
  } | null
  powerZones?: Zone[]
  hrZones?: Zone[]
  ftp?: number | null
  lthr?: number | null
  warmupSeconds?: number
  /** The work intervals of the session, in order. */
  efforts?: WorkoutEmailEffort[]
  /** Personal bests that this workout set. */
  records?: Array<{ type: string; value: number }>
  /** All sessions of the last weeks before this one. */
  history: WorkoutEmailSession[]
  /** The first weeks, in which there is nothing to compare with yet. */
  isNew?: boolean
  plan?: { durationSec?: number | null; load?: number | null } | null
  next?: {
    title: string
    /** Calendar days from the day of the email. */
    inDays: number
    /** Calendar days after this workout, when that was on an earlier day. */
    daysAfter?: number
    weekday: string
    durationSec?: number | null
    load?: number | null
  } | null
  event?: { title: string; inDays: number } | null
  /** Fitness and fatigue at the end of the day of this workout; null when that day is over. */
  fitness?: { ctl: number; atl: number } | null
}

/** `usual` is the same figure of a typical session of the sport. */
interface Stat {
  label: string
  value: string
  unit: string
  usual?: string
}

interface Finding {
  key: string
  title: string
  text: string
  /** Good enough to be the headline of the email. */
  leads?: boolean
}

type Intensity = 'recovery' | 'endurance' | 'tempo' | 'threshold' | 'high'

export interface WorkoutEmailReport {
  headline: string
  summary: string
  stats: Stat[]
  shape?: {
    label: string
    /** `zone` counts from 0. */
    columns: Array<{ height: number; zone: number }>
    start: string
    end: string
  }
  /** `percent` of the zone with the most time. */
  zones?: Array<{ name: string; time: string; percent: number; zone: number }>
  findings: Array<{ title: string; text: string }>
  efforts?: Array<{ label: string; value: string }>
  plan?: { verdict?: string; rows: Array<{ label: string; planned: string; done: string }> }
  week?: {
    columns: Array<{ label: string; value: string; height: number; current: boolean }>
    text: string
    fitness?: Stat[]
    fitnessText?: string
  }
  next?: { title: string; detail: string; note?: string }
  event?: string
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const average = (values: number[]) => (values.length ? sum(values) / values.length : 0)

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** "1:12 h" or "48 min". */
function duration(seconds: number, say: WorkoutEmailText) {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return { value: String(minutes), unit: say('minutes') }
  return {
    value: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`,
    unit: say('hours')
  }
}

const durationText = (seconds: number, say: WorkoutEmailText) => {
  const { value, unit } = duration(seconds, say)
  return `${value} ${unit}`
}

/** "8:00", for efforts and records. */
function clock(seconds: number) {
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const rest = [Math.floor((total % 3600) / 60), total % 60]
  const parts = hours ? [hours, ...rest] : rest
  return parts.map((part, index) => (index ? String(part).padStart(2, '0') : part)).join(':')
}

/** Measured efforts are often a second short, such as 9:59 for ten minutes. */
const effortLength = (seconds: number) =>
  clock(seconds >= 120 ? Math.round(seconds / 5) * 5 : seconds)

/** Swims and rows are told in metres, whatever unit the athlete runs and rides in. */
function distanceOf(
  meters: number,
  type: string | null | undefined,
  units: string | null | undefined,
  say: WorkoutEmailText
) {
  if (splitPaceMeters(type)) return { value: say.number(Math.round(meters)), unit: 'm' }
  const isMiles = units === 'Miles'
  const value = meters / (isMiles ? METERS_PER_MILE : 1000)
  return { value: say.number(Math.round(value * 10) / 10), unit: isMiles ? 'mi' : 'km' }
}

function paceOf(
  session: { type?: string | null },
  metersPerSecond: number,
  units: string | null | undefined
) {
  const secondsPerKm = 1000 / metersPerSecond
  const meters = splitPaceMeters(session.type)
  return meters ? splitPaceText(secondsPerKm, meters)! : formatPromptPace(secondsPerKm, units)
}

/** Metres per second that people reach over a whole session, in sports whose speed is a pace. */
const PACE_LIMITS: Record<string, [slowest: number, fastest: number]> = {
  Run: [0.8, 7],
  Swim: [0.25, 2.3],
  Rowing: [0.8, 6.5]
}
const MAX_SPEED = 30

const isPace = (type: string | null | undefined, speed: number) => {
  const limits = PACE_LIMITS[sportFamily(type) ?? '']
  return Boolean(limits && speed >= limits[0] && speed <= limits[1])
}

const hasPace = (type?: string | null) => (sportFamily(type) ?? '') in PACE_LIMITS

/** Sports with lifts, whose metres of climbing say nothing about the athlete. */
const LIFT_SPORT = /^(alpine|downhill)|^ski(ing)?$|^snowboard/i

/** Sports that tire the muscles more than heart rate shows, so that a low one means no easy day. */
const MUSCLE_SPORT = /crossfit|hyrox|hiit|high.?intensity|climb|surf|^(workout|training)$/i

const isMuscular = (type?: string | null) =>
  sportFamily(type) === 'Strength' || LIFT_SPORT.test(type ?? '') || MUSCLE_SPORT.test(type ?? '')

/** What a session can be compared with: the motor of an e-bike makes it another sport than a ride. */
function sportOf(type?: string | null) {
  const key = (type ?? '').toLowerCase().replace(/[^a-z]/g, '')
  if (/^e(mountain)?bik/.test(key)) return 'ebike'
  if (/^(nordicski|crosscountryski)/.test(key)) return 'nordicski'
  return sportFamily(type) ?? key
}

const sameSport = (a?: string | null, b?: string | null) => sportOf(a) === sportOf(b)

/** Leaves out what no body does, such as the jump of a lost GPS signal. */
function withoutErrors<T extends WorkoutEmailSession>(session: T): T {
  const speed = (session.distanceMeters ?? 0) / (session.durationSec || 1)
  const fastest = PACE_LIMITS[sportFamily(session.type) ?? '']?.[1] ?? MAX_SPEED
  const { averageHr, averageWatts } = session
  return {
    ...session,
    distanceMeters: speed > fastest ? null : session.distanceMeters,
    averageHr: averageHr && averageHr >= 40 && averageHr <= 230 ? averageHr : null,
    averageWatts: averageWatts && averageWatts <= 1000 ? averageWatts : null
  }
}

/** Whether a sensor recorded at least half of the session, or it would be told from a small part. */
function hasRecording({ streams, workout }: WorkoutEmailInput, name: 'watts' | 'heartrate') {
  const time = streams?.time
  const values = streams?.[name]
  if (!time || time.length < 60 || !hasReadings(values) || values.length !== time.length)
    return false
  const recorded = sampleCoverageSeconds(time).filter((_, index) =>
    name === 'watts' ? values[index] !== null : (values[index] ?? 0) > 0
  )
  return sum(recorded) >= workout.durationSec * 0.5
}

/** The channel that tells how hard the session was: power with zones for it, else heart rate. */
function pickChannel(input: WorkoutEmailInput) {
  const { streams, powerZones, hrZones, ftp, lthr } = input
  if (hasRecording(input, 'watts') && powerZones?.length)
    return {
      metric: 'power' as const,
      time: streams!.time!,
      values: streams!.watts!,
      zones: powerZones,
      threshold: ftp
    }
  if (hasRecording(input, 'heartrate') && hrZones?.length)
    return {
      metric: 'heartRate' as const,
      time: streams!.time!,
      values: streams!.heartrate!,
      zones: hrZones,
      threshold: lthr
    }
  return null
}

type Channel = NonNullable<ReturnType<typeof pickChannel>>

/** Zones in order, without the ones that lie across others, such as sweet spot. */
function plainZones(zones: Zone[]) {
  return zones.filter((zone, index) => index === 0 || zone.min >= zones[index - 1]!.max)
}

const zoneColor = (index: number) => Math.min(index, ZONE_COUNT - 1)

function buildShape(channel: Channel, say: WorkoutEmailText): WorkoutEmailReport['shape'] {
  const { time, values, metric } = channel
  const zones = plainZones(channel.zones)
  const seconds = sampleCoverageSeconds(time)
  const total = sum(seconds)
  if (total < 5 * 60) return undefined

  const readings = Array.from({ length: SHAPE_COLUMNS }, () => ({ sum: 0, seconds: 0 }))
  let elapsed = 0
  values.forEach((value, index) => {
    const column = Math.min(SHAPE_COLUMNS - 1, Math.floor((elapsed / total) * SHAPE_COLUMNS))
    elapsed += seconds[index] ?? 0
    if (value === null || (metric === 'heartRate' && value <= 0)) return
    readings[column]!.sum += value * (seconds[index] ?? 0)
    readings[column]!.seconds += seconds[index] ?? 0
  })
  const averages = readings.map((column) => (column.seconds ? column.sum / column.seconds : 0))
  const highest = Math.max(...averages)
  if (!highest) return undefined
  // A heart never beats near zero, so the lower part of that scale would be empty
  const known = averages.filter((value) => value > 0)
  const floor = metric === 'heartRate' ? Math.min(...known) * 0.8 : 0

  return {
    label: say(metric === 'power' ? 'shape_power' : 'shape_hr'),
    columns: averages.map((value) => {
      const index = zones.findIndex((zone) => value <= zone.max)
      return {
        height: value
          ? Math.max(3, Math.round(((value - floor) / (highest - floor)) * SHAPE_HEIGHT))
          : 1,
        zone: zoneColor(index === -1 ? zones.length - 1 : index)
      }
    }),
    start: '0',
    end: durationText(total, say)
  }
}

function buildZones(channel: Channel, say: WorkoutEmailText): WorkoutEmailReport['zones'] {
  const zones = plainZones(channel.zones)
  const seconds = calculateZoneSeconds(
    channel.time,
    channel.values,
    zones,
    channel.metric === 'heartRate' ? (value) => value > 0 : undefined
  )
  const total = sum(seconds)
  if (!total) return undefined
  const longest = Math.max(...seconds)
  return zones
    .map((zone, index) => ({
      name: say.zone(zone.name) || `Z${index + 1}`,
      time: durationText(seconds[index]!, say),
      percent: Math.round((seconds[index]! / longest) * 100),
      zone: zoneColor(index),
      seconds: seconds[index]!
    }))
    .filter((zone) => zone.seconds >= 60)
    .map(({ seconds: _, ...zone }) => zone)
}

/** Shares of the threshold, so that it does not depend on how many zones an athlete uses. */
const INTENSITY_BOUNDS = {
  power: [0.55, 0.75, 0.9, 1.05],
  heartRate: [0.8, 0.89, 0.94, 1.0]
}

function findIntensity(channel: Channel): Intensity | null {
  const { threshold, metric, time, values } = channel
  if (!threshold) return null
  const bounds = INTENSITY_BOUNDS[metric]
  const zones = [...bounds, Infinity].map((max, index) => ({
    name: '',
    min: index ? bounds[index - 1]! * threshold : 0,
    max: max * threshold
  }))
  const seconds = calculateZoneSeconds(time, values, zones, (value) => value > 0)
  const total = sum(seconds)
  if (!total) return null
  const [easy, , tempo, threshold_, high] = seconds as [number, number, number, number, number]
  if (high >= 8 * 60 || high / total >= 0.15) return 'high'
  if (threshold_ + high >= 12 * 60 || (threshold_ + high) / total >= 0.25) return 'threshold'
  if (tempo + threshold_ + high >= 20 * 60 && (tempo + threshold_ + high) / total >= 0.25)
    return 'tempo'
  return easy / total >= 0.7 ? 'recovery' : 'endurance'
}

/** Records by how much they say about an athlete's shape; only the first ones are named. */
const RECORD_ORDER = [
  'RUN_MARATHON',
  'RUN_HM',
  'RUN_10K',
  'RUN_5K',
  'POWER_20M',
  'POWER_60M',
  'POWER_1H',
  'POWER_10M',
  'POWER_5M',
  'RUN_1MI',
  'RUN_1K',
  'RUN_400M',
  'POWER_2M',
  'POWER_1M',
  'POWER_30S',
  'POWER_5S'
]

const RUN_NAMES: Record<string, string> = {
  RUN_400M: '400 m',
  RUN_1K: '1 km',
  RUN_5K: '5 km',
  RUN_10K: '10 km'
}

function findRecord(input: WorkoutEmailInput, say: WorkoutEmailText): Finding | null {
  const known = input.history.filter((entry) => sameSport(entry.type, input.workout.type))
  if (known.length < MIN_HISTORY) return null
  const records = (input.records ?? [])
    .map((record) => ({
      ...record,
      base: record.type.replace(/^(RUN|OTHER|WHEELCHAIR|HANDCYCLE)_(?=POWER)/, '')
    }))
    .filter((record) => RECORD_ORDER.includes(record.base))
    .sort((a, b) => RECORD_ORDER.indexOf(a.base) - RECORD_ORDER.indexOf(b.base))
  const [best, ...others] = records
  if (!best) return null

  const describe = ({ base, value }: { base: string; value: number }) => {
    const power = /^POWER_(\d+)([SMH])$/.exec(base)
    if (!power) {
      const name = { RUN_1MI: say('mile'), RUN_HM: say('half'), RUN_MARATHON: say('marathon') }[
        base
      ]
      return { effort: name ?? RUN_NAMES[base]!, value: clock(value) }
    }
    const unit = { S: say('seconds'), M: say('minutes'), H: say('hours') }[power[2]!]
    return {
      effort: `${power[1]} ${unit}`,
      value: `${say.number(Math.round(value))} ${say('watts')}`
    }
  }
  const named = describe(best)
  const also = others
    .slice(0, 2)
    .map(describe)
    .map(({ effort, value }) => `${effort}: ${value}`)
    .join(', ')
  return {
    key: 'record',
    leads: true,
    title: say('record_title', named),
    text: say.sentences(
      say('record_text', named),
      also ? say('record_also', { list: also }) : undefined
    )
  }
}

function findLongest(input: WorkoutEmailInput, say: WorkoutEmailText): Finding | null {
  const { workout, history } = input
  const earlier = history.filter((entry) => sameSport(entry.type, workout.type))
  if (earlier.length < MIN_HISTORY) return null
  // An indoor ride often has no distance, so then the time has to tell
  const byDistance =
    (hasPace(workout.type) || sportFamily(workout.type) === 'Ride') &&
    Boolean(workout.distanceMeters) &&
    earlier.filter((entry) => entry.distanceMeters).length >= earlier.length / 2
  const size = (entry: WorkoutEmailSession) =>
    byDistance ? (entry.distanceMeters ?? 0) : entry.durationSec
  const own = size(workout)
  if (!own || sportFamily(workout.type) === 'Strength') return null
  const asLong = earlier.filter((entry) => size(entry) >= own * 0.97)
  const since = asLong.length
    ? Math.max(...asLong.map((entry) => entry.date.getTime()))
    : Math.min(...earlier.map((entry) => entry.date.getTime()))
  const weeks = Math.floor((workout.date.getTime() - since) / WEEK_MS)
  if (weeks < 4) return null
  const usual = median(earlier.map(size).filter(Boolean))
  const format = (value: number) => {
    if (!byDistance) return durationText(value, say)
    const { value: amount, unit } = distanceOf(value, workout.type, input.distanceUnits, say)
    return `${amount} ${unit}`
  }
  return {
    key: 'longest',
    leads: true,
    title: say(
      sportFamily(workout.type) === 'Ride'
        ? 'longest_ride'
        : sportFamily(workout.type) === 'Run'
          ? 'longest_run'
          : 'longest_session',
      { weeks }
    ),
    text: say('longest_text', { value: format(own), usual: format(usual) })
  }
}

/** More power or speed at the same heart rate than in the similar sessions of the last weeks. */
function findEfficiency(
  input: WorkoutEmailInput,
  intensity: Intensity | null,
  say: WorkoutEmailText
): Finding | null {
  const { workout, history } = input
  if (intensity === 'high') return null
  const similar = history.filter(
    (entry) =>
      sameSport(entry.type, workout.type) &&
      workout.date.getTime() - entry.date.getTime() <= COMPARABLE_DAYS * DAY_MS &&
      entry.durationSec >= workout.durationSec * 0.6 &&
      entry.durationSec <= workout.durationSec * 1.6 &&
      Math.abs((entry.averageHr ?? 0) - (workout.averageHr ?? 0)) <= 10
  )
  const { metric, efforts } = selectComparableEfforts([...similar, workout])
  if (!metric || !(efforts as unknown[]).includes(workout)) return null
  const others = (efforts as unknown as WorkoutEmailSession[]).filter((entry) => entry !== workout)
  if (others.length < MIN_COMPARABLE || !workout.averageHr) return null

  const output = (entry: WorkoutEmailSession) =>
    metric === 'power'
      ? entry.normalizedPower || entry.averageWatts || 0
      : (entry.distanceMeters ?? 0) / entry.durationSec
  const perBeat = (entry: WorkoutEmailSession) => output(entry) / entry.averageHr!
  const usual = median(others.map(perBeat))
  const gain = perBeat(workout) / usual - 1
  if (gain < 0.03 || gain > 0.25) return null

  const show = (value: number) =>
    metric === 'power'
      ? `${say.number(Math.round(value))} ${say('watts')}`
      : paceOf(workout, value, input.distanceUnits)
  return {
    key: 'efficiency',
    leads: true,
    title: say(metric === 'power' ? 'efficiency_power_title' : 'efficiency_pace_title'),
    text: say('efficiency_text', {
      hr: workout.averageHr,
      now: show(output(workout)),
      count: others.length,
      usual: show(usual * workout.averageHr)
    })
  }
}

/** The first session of a sport after weeks without it. */
function findReturn(input: WorkoutEmailInput, say: WorkoutEmailText): Finding | null {
  const { workout, history } = input
  const earlier = history.filter((entry) => sameSport(entry.type, workout.type))
  if (earlier.length < MIN_COMPARABLE) return null
  const dates = earlier.map((entry) => entry.date.getTime()).sort((x, y) => x - y)
  const days = Math.round((workout.date.getTime() - dates.at(-1)!) / DAY_MS)
  // Someone who swims once a month is not back after a break
  const usualGap = median(dates.slice(1).map((date, index) => date - dates[index]!)) / DAY_MS
  if (days < BREAK_DAYS || days < usualGap * 2) return null
  return {
    key: 'return',
    leads: true,
    title: say('return_title'),
    text: say('return_text', { days })
  }
}

/** Faster than in the sessions of similar length, for swims, rows and runs without heart rate. */
function findFaster(input: WorkoutEmailInput, say: WorkoutEmailText): Finding | null {
  const { workout, history } = input
  const speed = (entry: WorkoutEmailSession) => (entry.distanceMeters ?? 0) / entry.durationSec
  const isFlat = (entry: WorkoutEmailSession) =>
    sportFamily(entry.type) !== 'Run' ||
    (entry.elevationGain ?? 0) / (entry.distanceMeters! / 1000) <= 15
  const counts = (entry: WorkoutEmailSession) =>
    isPace(entry.type, speed(entry)) && entry.durationSec >= 15 * 60 && isFlat(entry)
  if (!counts(workout)) return null
  const similar = history.filter(
    (entry) =>
      sameSport(entry.type, workout.type) &&
      workout.date.getTime() - entry.date.getTime() <= COMPARABLE_DAYS * DAY_MS &&
      counts(entry) &&
      Math.abs(entry.distanceMeters! / workout.distanceMeters! - 1) <= 0.3
  )
  if (similar.length < MIN_COMPARABLE) return null
  const usual = median(similar.map(speed))
  const gain = speed(workout) / usual - 1
  if (gain < 0.03 || gain > 0.25) return null
  return {
    key: 'faster',
    leads: true,
    title: say('faster_title'),
    text: say('faster_text', {
      now: paceOf(workout, speed(workout), input.distanceUnits),
      usual: paceOf(workout, usual, input.distanceUnits),
      count: similar.length
    })
  }
}

/** Efforts of about the same length, which is what an interval session is made of. */
function similarEfforts(efforts: WorkoutEmailEffort[] = []) {
  if (efforts.length < 3) return []
  const typical = median(efforts.map((effort) => effort.seconds))
  const main = efforts.filter(({ seconds }) => Math.abs(seconds / typical - 1) <= 0.25)
  return main.length >= 3 && main.length >= efforts.length * 0.7 && typical >= 30 ? main : []
}

function findEvenness(
  efforts: WorkoutEmailEffort[],
  input: WorkoutEmailInput,
  say: WorkoutEmailText
): Finding | null {
  const byPower = efforts.every((effort) => effort.watts)
  // The speed of a ride or a ski tour says more about the terrain than about the athlete
  if (!byPower && !efforts.every(({ speed }) => isPace(input.workout.type, speed ?? 0))) return null
  const values = efforts.map((effort) => (byPower ? effort.watts : effort.speed) ?? 0)
  if (!values.length || values.some((value) => !value)) return null
  const show = (value: number) =>
    byPower
      ? `${say.number(Math.round(value))} ${say('watts')}`
      : paceOf(input.workout, value, input.distanceUnits)
  const spread = (Math.max(...values) - Math.min(...values)) / average(values)
  const change = values.at(-1)! / values[0]! - 1
  const params = {
    count: efforts.length,
    length: effortLength(median(efforts.map((effort) => effort.seconds))),
    value: show(average(values)),
    first: show(values[0]!),
    last: show(values.at(-1)!),
    percent: Math.round(Math.abs(change) * 100)
  }
  if (change <= -0.06)
    return { key: 'efforts', title: say('fade_title'), text: say('fade_text', params) }
  if (change >= 0.04)
    return {
      key: 'efforts',
      leads: true,
      title: say(
        values.every((value, index) => !index || value >= values[index - 1]! * 0.995)
          ? 'build_title'
          : 'finish_title'
      ),
      text: say('build_text', params)
    }
  if (spread <= 0.05)
    return {
      key: 'efforts',
      leads: true,
      title: say('even_title', params),
      text: say('even_text', params)
    }
  return { key: 'efforts', title: say('efforts_title', params), text: say('efforts_text', params) }
}

/** Heart rate against power over both halves, for steady sessions that were long enough. */
function findDrift(
  input: WorkoutEmailInput,
  intensity: Intensity | null,
  say: WorkoutEmailText
): Finding | null {
  const { workout, streams } = input
  const { averageWatts, normalizedPower } = workout
  if (!streams?.time || !streams.watts || !streams.heartrate || workout.durationSec < 60 * 60)
    return null
  if (intensity === 'high' || intensity === 'threshold' || !averageWatts) return null
  if (normalizedPower && normalizedPower / averageWatts > 1.15) return null
  const drift = calculateAerobicDecoupling(
    streams.time,
    streams.watts as number[],
    streams.heartrate as number[],
    { skipSeconds: input.warmupSeconds ?? 600 }
  )
  if (drift === null) return null
  const percent = Math.round(drift * 100)
  if (percent <= 5 && percent >= -5)
    return {
      key: 'steady',
      title: say('steady_title'),
      text: say(percent >= 1 ? 'steady_text' : 'steady_text_none', { percent })
    }
  return percent > 8
    ? { key: 'drift', title: say('drift_title'), text: say('drift_text', { percent }) }
    : null
}

/** The pace of both halves of a run, by distance. */
function findSplit(input: WorkoutEmailInput, say: WorkoutEmailText): Finding | null {
  const { workout, streams } = input
  if (sportFamily(workout.type) !== 'Run' || workout.durationSec < 30 * 60) return null
  const { time, distance } = streams ?? {}
  if (!time || !distance || distance.length !== time.length) return null
  if ((workout.elevationGain ?? 0) / ((workout.distanceMeters ?? 1) / 1000) > 15) return null
  const seconds = sampleCoverageSeconds(time)
  const start = distance.find((value) => value !== null) ?? 0
  const end = distance.findLast((value) => value !== null) ?? 0
  const middle = distance.findIndex((value) => (value ?? 0) >= start + (end - start) / 2)
  if (middle < 1 || end - start < 3000) return null
  const first = (end - start) / 2 / sum(seconds.slice(0, middle))
  const second = (end - start) / 2 / sum(seconds.slice(middle))
  const gain = second / first - 1
  if (gain < 0.015 || gain > 0.25) return null
  return {
    key: 'split',
    leads: true,
    title: say('split_title'),
    text: say('split_text', {
      first: paceOf(workout, first, input.distanceUnits),
      second: paceOf(workout, second, input.distanceUnits)
    })
  }
}

type PlanVerdict = 'done' | 'shorter' | 'longer' | 'harder' | 'easier'

/** The load of strength work and the like is a guess from heart rate, so a plan can't be held to it. */
const hasPlannedLoad = ({ plan, workout }: WorkoutEmailInput) =>
  Boolean(plan?.load) && workout.load !== null && !workout.isTrimp && !isMuscular(workout.type)

function comparePlan(input: WorkoutEmailInput): PlanVerdict | null {
  const { plan, workout } = input
  const time = plan?.durationSec ? workout.durationSec / plan.durationSec : null
  const load = hasPlannedLoad(input) ? workout.load! / plan!.load! : null
  if (time === null && load === null) return null
  if (time !== null && time < 0.85) return 'shorter'
  // Without a planned length the load alone has to tell
  const expected = time ?? 1
  if (load !== null && load / expected > 1.2 && load > 1.15) return 'harder'
  if (load !== null && load / expected < 0.8 && load < 0.85) return 'easier'
  return time !== null && time > 1.2 ? 'longer' : 'done'
}

function buildPlan(
  input: WorkoutEmailInput,
  verdict: PlanVerdict,
  params: Record<string, string | number>,
  /** The summary of the email says it already. */
  isNews: boolean,
  say: WorkoutEmailText
): WorkoutEmailReport['plan'] {
  const { plan, workout } = input
  const rows = []
  if (plan?.durationSec)
    rows.push({
      label: say('duration'),
      planned: durationText(plan.durationSec, say),
      done: durationText(workout.durationSec, say)
    })
  if (hasPlannedLoad(input))
    rows.push({
      label: say('load'),
      planned: say.number(Math.round(plan!.load!)),
      done: say.number(Math.round(workout.load!))
    })
  const text =
    verdict === 'done' && rows.length === 1
      ? plan?.durationSec
        ? 'plan_done_time'
        : 'plan_done_load'
      : (`plan_${verdict}` as const)
  return { verdict: isNews ? undefined : say(text, params), rows }
}

/** Load of the last seven days and of the three weeks before. */
function buildWeek(input: WorkoutEmailInput, say: WorkoutEmailText): WorkoutEmailReport['week'] {
  const { workout, history, fitness } = input
  const all = [...history, workout]
  const totals = [3, 2, 1, 0].map((weeksAgo) => {
    const end = workout.date.getTime() - weeksAgo * WEEK_MS
    return all.filter(({ date }) => date.getTime() <= end && date.getTime() > end - WEEK_MS)
  })
  const loads = totals.map((week) => sum(week.map((entry) => entry.load ?? 0)))
  const current = totals.at(-1)!
  const load = Math.round(loads.at(-1)!)
  const hasHistory = totals[0]!.length > 0 && loads.slice(0, 3).filter(Boolean).length === 3
  const sessions = say('sessions', {
    count: current.length,
    time: durationText(sum(current.map((entry) => entry.durationSec)), say)
  })
  if (!hasHistory || !load) return undefined

  const time = (week: WorkoutEmailSession[]) => sum(week.map((entry) => entry.durationSec))
  /** A week of which a good part has no load only looks like an easy one. */
  const isPartial = totals.some((week) => {
    const sessions = week.filter((entry) => isWorkoutEligibleForAutomaticInsights(entry.type))
    return time(sessions.filter((entry) => entry.load === null)) > time(sessions) * 0.2
  })
  const usual = average(loads.slice(0, 3))
  const change = Math.round((load / usual - 1) * 100)
  const trend = change >= 30 ? 'much' : change >= 8 ? 'more' : change > -8 ? 'same' : 'less'
  const highest = Math.max(...loads)
  const form = fitness ? Math.round(fitness.ctl) - Math.round(fitness.atl) : 0
  return {
    columns: loads.map((value, index) => ({
      label:
        index === 3
          ? say('week_now')
          : say(index === 2 ? 'week_ago' : 'weeks_ago', { count: 3 - index }),
      value: say.number(Math.round(value)),
      height: Math.max(3, Math.round((value / highest) * WEEK_HEIGHT)),
      current: index === 3
    })),
    text: say.sentences(
      sessions,
      isPartial
        ? say('week_partial')
        : say(`week_${trend}`, { percent: Math.abs(change), usual: Math.round(usual) })
    ),
    ...(fitness &&
      workout.load && {
        fitness: [
          { label: say('fitness'), value: say.number(Math.round(fitness.ctl)), unit: '' },
          { label: say('fatigue'), value: say.number(Math.round(fitness.atl)), unit: '' },
          { label: say('form'), value: say.signed(form), unit: '' }
        ],
        fitnessText: say.sentences(
          // Both averages are linear: this is the difference to a day without the workout
          say('fitness_added', {
            fitness: Math.round((workout.load / 42) * 10) / 10,
            fatigue: Math.round(workout.load / 7)
          }),
          form <= -25
            ? say('form_tired')
            : say(form > 5 ? 'form_fresh' : form > -10 ? 'form_balanced' : 'form_building')
        )
      })
  }
}

function buildNext(
  input: WorkoutEmailInput,
  isHard: boolean,
  say: WorkoutEmailText
): WorkoutEmailReport['next'] {
  const { next, workout } = input
  if (!next) return undefined
  const day = next.inDays === 0 ? say('today') : next.inDays === 1 ? say('tomorrow') : next.weekday
  const daysAfter = next.daysAfter ?? next.inDays
  const perHour = next.load && next.durationSec ? next.load / (next.durationSec / 3600) : null
  const nextIsHard = perHour !== null && perHour >= HARD_LOAD_PER_HOUR
  const nextIsEasy = perHour !== null && perHour <= EASY_LOAD_PER_HOUR && next.durationSec! <= 5400
  return {
    title: next.title,
    detail: [
      day,
      next.durationSec && durationText(next.durationSec, say),
      next.load && say('load_value', { value: Math.round(next.load) })
    ]
      .filter(Boolean)
      .join(' · '),
    note:
      isHard && daysAfter <= 1 && nextIsHard
        ? say('next_hard')
        : isHard && daysAfter <= 2 && nextIsEasy
          ? say('next_easy')
          : undefined
  }
}

function buildStats(input: WorkoutEmailInput, say: WorkoutEmailText) {
  const { workout, distanceUnits } = input
  const others = input.history.filter((entry) => sameSport(entry.type, workout.type))
  /** The middle one of the last weeks, once there are enough to call it usual. */
  const usual = (read: (entry: WorkoutEmailSession) => number | null | undefined) => {
    const values = others.flatMap((entry) => read(entry) || [])
    return values.length >= MIN_COMPARABLE ? median(values) : null
  }
  const named = (value: number | null, show: (value: number) => string) =>
    value === null ? undefined : say('usual', { value: show(value) })
  const stats: Stat[] = [
    {
      label: say('duration'),
      ...duration(workout.durationSec, say),
      usual: named(
        usual((entry) => entry.durationSec),
        (value) => durationText(value, say)
      )
    }
  ]
  const { distanceMeters, averageHr, elevationGain, load } = workout
  const watts = workout.averageWatts
  if (distanceMeters && distanceMeters > 0)
    stats.push({
      label: say('distance'),
      ...distanceOf(distanceMeters, workout.type, distanceUnits, say),
      usual: named(
        usual((entry) => entry.distanceMeters),
        (value) => Object.values(distanceOf(value, workout.type, distanceUnits, say)).join(' ')
      )
    })
  if (load !== null)
    stats.push({
      label: say('load'),
      value: say.number(Math.round(load)),
      unit: workout.isTrimp ? 'TRIMP' : '',
      usual: named(
        usual((entry) => (Boolean(entry.isTrimp) === Boolean(workout.isTrimp) ? entry.load : null)),
        (value) => say.number(Math.round(value))
      )
    })
  const speed = (distanceMeters ?? 0) / (workout.durationSec || 1)
  if (isPace(workout.type, speed)) {
    const [value, unit] = paceOf(workout, speed, distanceUnits).split('/')
    stats.push({ label: say('pace'), value: value!, unit: `/${unit}` })
  } else if (watts)
    stats.push({ label: say('power'), value: say.number(watts), unit: say('watts') })
  if (averageHr)
    stats.push({ label: say('heartRate'), value: say.number(averageHr), unit: say('bpm') })
  if (elevationGain && elevationGain >= 50 && !LIFT_SPORT.test(workout.type ?? '')) {
    const isMiles = distanceUnits === 'Miles'
    stats.push({
      label: say('climb'),
      value: say.number(Math.round(elevationGain * (isMiles ? FEET_PER_METER : 1))),
      unit: isMiles ? 'ft' : 'm'
    })
  }
  return stats
}

/**
 * Everything the email after a workout says, worked out from the numbers alone: no language model
 * takes part, and nothing is said that the data does not carry.
 */
export function buildWorkoutEmailReport(data: WorkoutEmailInput): WorkoutEmailReport {
  const input = {
    ...data,
    workout: withoutErrors(data.workout),
    history: data.history.filter((entry) => entry.durationSec > 0).map(withoutErrors)
  }
  const say = workoutEmailText(input.language)
  const { workout, history } = input
  const channel = pickChannel(input)
  const measured = channel && findIntensity(channel)
  const muscular = isMuscular(workout.type)
  const intensity = muscular && measured !== 'threshold' && measured !== 'high' ? null : measured
  const efforts = similarEfforts(input.efforts)
  const verdict = comparePlan(input)

  const efficiency = findEfficiency(input, intensity, say)
  const findings = [
    findRecord(input, say),
    findReturn(input, say),
    findLongest(input, say),
    efficiency ?? (efforts.length ? null : findFaster(input, say)),
    findEvenness(efforts, input, say),
    findSplit(input, say),
    findDrift(input, intensity, say)
  ].filter((finding) => finding !== null)

  const usualLoad = median(history.flatMap((entry) => (entry.load ? [entry.load] : [])))
  const isHard =
    intensity === 'high' ||
    intensity === 'threshold' ||
    Boolean(workout.load && usualLoad && workout.load >= usualLoad * 1.5)

  const time = durationText(workout.durationSec, say)
  const planParams = {
    time,
    planned_time: durationText(input.plan?.durationSec ?? 0, say),
    load: Math.round(workout.load ?? 0),
    planned_load: Math.round(input.plan?.load ?? 0)
  }
  // A plan that was missed matters more than a good figure; a record stays the news of the day
  const missed: Finding | null =
    verdict && verdict !== 'done'
      ? {
          key: 'plan',
          title: say(`${verdict}_title`),
          text: say(`plan_${verdict}`, planParams)
        }
      : null
  const news = findings.find((finding) => finding.leads)
  const lead = news?.key === 'record' ? news : (missed ?? news)
  const isStrength = sportFamily(workout.type) === 'Strength'
  const headline =
    lead?.title ??
    (verdict === 'done'
      ? say('done_title')
      : isStrength
        ? say('is_strength', { time })
        : intensity
          ? say(`is_${intensity}`)
          : say('is_logged', { time }))
  const hasSensor = Boolean(workout.averageHr || workout.averageWatts)
  const summary =
    lead?.text ??
    (isStrength || (muscular && !intensity)
      ? say('means_strength')
      : intensity
        ? say(`means_${intensity}`)
        : workout.load === null
          ? say.sentences(say('no_load'), hasSensor ? undefined : say('no_sensor'))
          : say('means_logged'))
  if (!channel && !input.hrZones?.length && hasRecording(input, 'heartrate'))
    findings.push({ key: 'zones', title: say('no_zones_title'), text: say('no_zones_text') })
  if (input.isNew) findings.push({ key: 'new', title: say('new_title'), text: say('new_text') })

  return {
    headline,
    summary,
    stats: buildStats(input, say),
    shape: channel ? buildShape(channel, say) : undefined,
    zones: channel ? buildZones(channel, say) : undefined,
    findings: findings
      .filter((finding) => finding !== lead)
      .slice(0, 3)
      .map(({ title, text }) => ({ title, text })),
    efforts:
      efforts.length &&
      efforts.length <= 8 &&
      efforts.every(
        ({ watts, heartRate, speed }) => watts || heartRate || isPace(workout.type, speed ?? 0)
      )
        ? efforts.map((effort, index) => ({
            label: `${index + 1}. ${effortLength(effort.seconds)}`,
            value: [
              effort.watts
                ? `${say.number(Math.round(effort.watts))} ${say('watts')}`
                : isPace(workout.type, effort.speed ?? 0) &&
                  paceOf(workout, effort.speed!, input.distanceUnits),
              effort.heartRate && `${say.number(Math.round(effort.heartRate))} ${say('bpm')}`
            ]
              .filter(Boolean)
              .join(' · ')
          }))
        : undefined,
    plan: verdict ? buildPlan(input, verdict, planParams, lead?.key === 'plan', say) : undefined,
    week: buildWeek(input, say),
    next: buildNext(input, isHard, say),
    event: input.event
      ? say(input.event.inDays === 1 ? 'event_tomorrow' : 'event', {
          title: input.event.title,
          days: input.event.inDays
        })
      : undefined
  }
}
