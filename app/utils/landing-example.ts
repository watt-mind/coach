/**
 * The example week on the landing page: one athlete, one planned interval session on Thursday
 * and three mornings that lead to different suggestions. Every number the page shows about the
 * week is calculated from the sessions here, so the sections cannot contradict each other.
 */
export type Morning = 'heavy' | 'short' | 'fresh'
export type SessionKey = 'short' | 'easy' | 'full'
export type Choice = 'accepted' | 'kept' | null
export type DaySession = SessionKey | 'threshold' | 'endurance' | 'long' | null

export interface SessionStep {
  minutes: number
  /** Heart rate or power zone, for the colour. */
  zone: 2 | 3 | 4 | 5
  /** Share of threshold power (1 is 250 W). */
  power: number
}

export const MORNINGS: Morning[] = ['heavy', 'short', 'fresh']

const step = (minutes: number, zone: SessionStep['zone'], power: number): SessionStep => ({
  minutes,
  zone,
  power
})
const repeat = (times: number, ...steps: SessionStep[]) =>
  Array.from({ length: times }, () => steps).flat()

/** Warm-up, an opener with a pause, five efforts with pauses, cool-down. */
const full = [
  step(12, 2, 0.6),
  step(3, 3, 0.85),
  ...repeat(5, step(3, 5, 1.15), step(3, 2, 0.5)),
  step(15, 2, 0.5)
]
/** Same time slots as `full`, so that the bars of one can turn into the other. */
const short = full.map((s, i) => (i >= 8 && i <= 11 ? step(s.minutes, 2, 0.5) : s))
const easy = full.map((s, i) => step(s.minutes, 2, i === 0 ? 0.6 : i > 11 ? 0.55 : 0.65))

export const SESSIONS: Record<Exclude<DaySession, null>, SessionStep[]> = {
  short,
  easy,
  full,
  threshold: [
    step(15, 2, 0.6),
    ...repeat(4, step(8, 4, 1), step(4, 2, 0.5)).slice(0, -1),
    step(16, 2, 0.5)
  ],
  endurance: [step(8, 2, 0.55), step(59, 2, 0.68), step(8, 2, 0.5)],
  long: [
    step(15, 2, 0.55),
    step(50, 2, 0.66),
    step(10, 3, 0.8),
    step(50, 2, 0.66),
    step(10, 3, 0.8),
    step(40, 2, 0.66),
    step(5, 2, 0.5)
  ]
}

export const sessionMinutes = (steps: SessionStep[]) => steps.reduce((sum, s) => sum + s.minutes, 0)

/** Training stress: one hour at threshold power is 100. */
export function sessionTss(steps: SessionStep[]): number {
  const minutes = sessionMinutes(steps)
  const fourthPower = steps.reduce((sum, s) => sum + s.minutes * s.power ** 4, 0) / minutes
  return Math.round(((Math.sqrt(fourthPower) * minutes) / 60) * 100)
}

/** Sleep in minutes, HRV in ms, resting heart rate in bpm. */
export const USUAL_RANGES = [
  [410, 460],
  [56, 66],
  [46, 51]
] as const

export const MORNING_VALUES: Record<Morning, readonly [number, number, number]> = {
  heavy: [440, 60, 49],
  short: [310, 52, 54],
  fresh: [450, 63, 47]
}

/** Whether a value is on the bad side of its usual range. For resting heart rate, high is bad. */
export function isOutOfRange(morning: Morning, signal: number): boolean {
  const value = MORNING_VALUES[morning][signal]!
  const [low, high] = USUAL_RANGES[signal]!
  return signal === 2 ? value > high : value < low
}

/** Where the value sits on a bar whose middle part (45 to 75%) is the usual range. */
export function rangePosition(morning: Morning, signal: number): number {
  const [low, high] = USUAL_RANGES[signal]!
  const share = (MORNING_VALUES[morning][signal]! - low) / (high - low)
  return Math.max(4, Math.min(96, 45 + (signal === 2 ? 1 - share : share) * 30))
}

const SUGGESTIONS: Record<Morning, SessionKey> = { heavy: 'short', short: 'easy', fresh: 'full' }

/** The session the athlete rides: the suggestion, unless they keep their plan. */
export const chosenSession = (morning: Morning, choice: Choice): SessionKey =>
  choice === 'kept' ? 'full' : SUGGESTIONS[morning]

export const WEEKS: Record<SessionKey, DaySession[]> = {
  short: [null, 'threshold', 'endurance', 'short', null, 'easy', 'long'],
  easy: [null, 'threshold', 'endurance', 'easy', null, 'full', 'long'],
  full: [null, 'threshold', 'endurance', 'full', null, 'long', 'easy']
}

/** Day a session comes from, by the day it moved to. */
export const MOVED_FROM: Record<SessionKey, Partial<Record<number, number>>> = {
  short: { 5: 6, 6: 5 },
  easy: { 5: 3, 6: 5 },
  full: {}
}

export const weekTss = (session: SessionKey) =>
  WEEKS[session].reduce((sum, day) => sum + (day ? sessionTss(SESSIONS[day]) : 0), 0)

/** Carbs of the four meals in grams, and when they are eaten. */
export const MEAL_GRAMS: Record<SessionKey, number[]> = {
  short: [80, 85, 70, 65],
  easy: [80, 85, 45, 35],
  full: [80, 85, 85, 80]
}
export const MEAL_HOURS = [7, 12.5, 16, 19.5]
export const RIDE_HOURS = [17.5, 18.5] as const
export const NOW_HOUR = 13 + 10 / 60

export const carbTarget = (session: SessionKey) =>
  MEAL_GRAMS[session].reduce((sum, grams) => sum + grams, 0)

const RIDE_COST: Record<SessionKey, number> = { short: 33, easy: 21, full: 40 }

/** Rough glycogen level in percent: falls all day, rises after a meal, drops during the ride. */
export function glycogenAt(hour: number, session: SessionKey): number {
  const dt = 0.05
  let level = 58
  for (let x = 6; x < hour - 1e-9; x += dt) {
    level -= dt * 1.15
    MEAL_HOURS.forEach((meal, i) => {
      const since = x - meal
      if (since >= 0.25 && since < 2.25) level += ((dt * MEAL_GRAMS[session][i]!) / 2) * 0.21
    })
    if (x >= RIDE_HOURS[0] && x < RIDE_HOURS[1]) level -= dt * RIDE_COST[session]
  }
  return level
}

/** Power of Tuesday's 4 x 8 minutes in watts, by minute, with the last interval fading. */
export function reviewTrace(): [minute: number, watts: number][] {
  let seed = 7
  const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const points: [number, number][] = []
  for (let s = 0; s <= 75 * 6; s++) {
    const minute = s / 6
    let watts = 150
    let inInterval = false
    for (let i = 0; i < 4; i++) {
      if (minute >= 15 + 12 * i && minute < 23 + 12 * i) {
        watts = i === 3 ? 248 - (minute - 51) * 3.2 : [251, 250, 248][i]!
        inInterval = true
      } else if (i < 3 && minute >= 23 + 12 * i && minute < 27 + 12 * i) watts = 125
    }
    if (minute >= 59) watts = 130
    points.push([minute, watts + noise() * (inInterval ? 20 : 26)])
  }
  return points
}
export const REVIEW_INTERVALS = [
  { watts: 251, bpm: 164 },
  { watts: 250, bpm: 166 },
  { watts: 248, bpm: 168 },
  { watts: 236, bpm: 171 }
]
