import { sportFamily } from '../../shared/sport-family'
import { formatDateUTC } from './date'
import { isKeySession } from './proactive-alerts'

export type PlanProposalKind = 'MISSED' | 'UNWELL' | 'LOW_WEEK'

type ChangedSession = {
  fromSec?: number | null
  fromTss?: number | null
  workoutId: string
  title: string
  type: string | null
  date: string
}
export type PlanChange = ChangedSession &
  (
    | { action: 'MOVE'; to: string }
    | { action: 'SKIP' }
    | {
        action: 'SHORTEN'
        fromSec: number
        toSec: number
        fromTss: number | null
        toTss: number | null
      }
  )

export interface PlanSession {
  id: string
  date: Date
  title: string
  type: string | null
  startTime?: string | null
  category: string | null
  durationSec: number | null
  tss: number | null
  workIntensity: number | null
  /** Last day of its training week. */
  weekEnd: Date
}

export interface ProposalInputs {
  /** The athlete's local day, as its UTC midnight. */
  today: Date
  /** Open sessions of the athlete's active plan, from `PAST_DAYS` ago to `NEXT_DAYS` ahead. */
  planSessions: PlanSession[]
  /** Local days with any open planned session but rest, also outside the plan. */
  plannedDays: Set<string>
  /** Days of missed key sessions that no workout stands in for. */
  missedDays: Set<string>
  /** Local days (yyyy-MM-dd) with a visible workout. */
  trainedDays: Set<string>
  /** Local days with a hard workout, or with an open key session ahead, also outside the plan. */
  hardDays: Set<string>
  /** Local days on which the athlete has logged an illness or injury. */
  unwellDays: Set<string>
  /** On holiday at some point in the last week. */
  isAway: boolean
  /** Days with a holiday, illness or injury in the calendar, also those still to begin. */
  blockedDays: Set<string>
  /** Days of races and other events. */
  eventDays: Set<string>
  /** Days of the week (0 = Sunday) the athlete can train; null when they never said. */
  availableWeekdays: Set<number> | null
  localTime?: string
  availability?: {
    dayOfWeek: number
    morning?: boolean
    afternoon?: boolean
    evening?: boolean
    slots?: unknown
  }[]
  /** TSS of the visible workouts of the last 7 and the last 28 days. */
  weekTss: number
  monthTss: number
}

export const PAST_DAYS = 7
export const NEXT_DAYS = 10
const DAY_MS = 24 * 60 * 60 * 1000

const REST_DAYS_WHEN_UNWELL = 3
const MAX_REST_DAYS = 7
const EASY_DAYS_AFTER = 3
const EASY_FACTOR = 0.6
const MISSED_WITHIN_DAYS = 3
const MOVE_WITHIN_DAYS = 3
const LOW_WEEK_SHARE = 0.5
const LOW_WEEK_MISSED = 3
const LOW_WEEK_AHEAD_DAYS = 7
/** The next week may be at most this much harder than the athlete's average week. */
const MAX_RAMP = 1.3
const MIN_SHORTEN_FACTOR = 0.6
const MIN_SESSION_SEC = 30 * 60
const ROUND_SEC = 5 * 60

const day = (date: Date) => formatDateUTC(date)
const plus = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS)
const sum = (values: (number | null)[]) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0)
const isRest = ({ type }: PlanSession) => type === 'Rest'
const isRace = ({ type, category }: PlanSession) => type === 'Race' || /RACE/.test(category ?? '')

const describe = ({ id, title, type, date }: PlanSession): ChangedSession => ({
  workoutId: id,
  title,
  type,
  date: day(date)
})

export const shortenedTss = (tss: number | null, fromSec: number, toSec: number) =>
  tss === null ? null : Math.round((tss * toSec) / fromSec)

function shorten(session: PlanSession, factor: number): PlanChange | null {
  const fromSec = session.durationSec ?? 0
  const toSec = Math.max(MIN_SESSION_SEC, Math.round((fromSec * factor) / ROUND_SEC) * ROUND_SEC)
  if (toSec >= fromSec) return null
  const { tss } = session
  const toTss = shortenedTss(tss, fromSec, toSec)
  return { ...describe(session), action: 'SHORTEN', fromSec, toSec, fromTss: tss, toTss }
}

/** The sessions a proposal may change: not rest, a race, or anything on the day of an event. */
function changeable({ planSessions, eventDays }: ProposalInputs, from: Date, days: number) {
  const until = plus(from, days)
  return planSessions.filter(
    (session) =>
      session.date >= from &&
      session.date < until &&
      !isRest(session) &&
      !isRace(session) &&
      !eventDays.has(day(session.date))
  )
}

function whenUnwell(inputs: ProposalInputs): PlanChange[] {
  const { today, unwellDays, trainedDays } = inputs
  if (!unwellDays.has(day(today)) && !unwellDays.has(day(plus(today, -1)))) return []
  let restDays = REST_DAYS_WHEN_UNWELL
  // An illness entered for longer, up to a week
  while (restDays < MAX_REST_DAYS && unwellDays.has(day(plus(today, restDays)))) restDays++

  const skipped = changeable(inputs, today, restDays)
    .filter(({ date }) => !trainedDays.has(day(date)))
    .map((session): PlanChange => ({ ...describe(session), action: 'SKIP' }))
  const eased = changeable(inputs, plus(today, restDays), EASY_DAYS_AFTER)
    .map((session) => shorten(session, EASY_FACTOR))
    .filter((change) => change !== null)
  return [...skipped, ...eased]
}

function afterLowWeek(inputs: ProposalInputs): PlanChange[] {
  const { today, planSessions, trainedDays, weekTss, monthTss } = inputs
  const missed = planSessions.filter(
    (session) =>
      session.date < today &&
      !isRest(session) &&
      (session.tss ?? 0) > 0 &&
      !trainedDays.has(day(session.date))
  )
  if (missed.length < LOW_WEEK_MISSED) return []
  if (weekTss > (weekTss + sum(missed.map(({ tss }) => tss))) * LOW_WEEK_SHARE) return []

  const next = changeable(inputs, today, LOW_WEEK_AHEAD_DAYS)
  const planned = sum(next.map(({ tss }) => tss))
  const usual = monthTss / 4
  // Someone who has not trained for a month needs a new plan rather than a shorter week.
  if (usual <= 0 || planned <= usual * MAX_RAMP) return []
  const factor = Math.max(MIN_SHORTEN_FACTOR, (usual * MAX_RAMP) / planned)
  return next.map((session) => shorten(session, factor)).filter((change) => change !== null)
}

function minutes(time: string) {
  const [hour, minute] = time.split(':').map(Number)
  return hour! * 60 + minute!
}

/** Moving a session keeps its original local start time. */
function fitsAvailability(inputs: ProposalInputs, target: Date, session: PlanSession) {
  const earliest =
    day(target) === day(inputs.today) && inputs.localTime ? minutes(inputs.localTime) : 0
  const start = session.startTime ? minutes(session.startTime) : null
  const length = (session.durationSec ?? 0) / 60
  if (start !== null && start < earliest) return false
  if ((start ?? earliest) + length > 1440) return false
  const schedule = inputs.availability?.find((d) => d.dayOfWeek === target.getUTCDay())
  if (!schedule) return true
  if (!Array.isArray(schedule.slots) || !schedule.slots.length) {
    return (
      (schedule.morning && (start ?? earliest) < 720) ||
      (schedule.afternoon && (start === null || start >= 720) && (start ?? earliest) < 1020) ||
      (schedule.evening && (start === null || start >= 1020))
    )
  }
  return schedule.slots.some((slot) => {
    if (typeof slot?.startTime !== 'string') return false
    const from = minutes(slot.startTime)
    const at = start ?? Math.max(earliest, from)
    if (!(at >= from && at + length <= from + Number(slot.duration))) return false
    const types = slot.activityTypes
    const family = sportFamily(session.type)
    return (
      !Array.isArray(types) ||
      !types.length ||
      types.some(
        (type: string) =>
          type === session.type ||
          (family && typeof type === 'string' && sportFamily(type) === family)
      )
    )
  })
}

function afterMissedSession(inputs: ProposalInputs): PlanChange[] {
  const { today, planSessions, plannedDays, trainedDays, hardDays, eventDays, availableWeekdays } =
    inputs
  // Without any workout the sync may have stopped, so nothing says that the session was missed.
  if (![0, 1, 2, 3, 4, 5, 6, 7].some((days) => trainedDays.has(day(plus(today, -days))))) return []
  const [missed] = planSessions
    .filter(
      (session) =>
        session.date < today &&
        session.date >= plus(today, -MISSED_WITHIN_DAYS) &&
        inputs.missedDays.has(day(session.date)) &&
        isKeySession(session) &&
        !isRace(session)
    )
    .sort((a, b) => (b.tss ?? 0) - (a.tss ?? 0))
  // Nobody who was ill or away is asked to catch up.
  if (!missed || [...inputs.unwellDays].some((date) => date <= day(today)) || inputs.isAway)
    return []

  const isTaken = (date: Date) => plannedDays.has(day(date)) || trainedDays.has(day(date))
  for (let offset = 0; offset <= MOVE_WITHIN_DAYS; offset++) {
    const target = plus(today, offset)
    // In its own week, so that the week gets no harder than planned
    if (target > missed.weekEnd) break
    if (isTaken(target) || inputs.blockedDays.has(day(target))) continue
    if (!fitsAvailability(inputs, target, missed)) continue
    if (availableWeekdays && !availableWeekdays.has(target.getUTCDay())) continue
    if ([-1, 1].some((days) => hardDays.has(day(plus(target, days))))) continue
    if ([-2, -1, 0, 1, 2].some((days) => eventDays.has(day(plus(target, days))))) continue
    // A day without training stays in the days around it
    if ([-3, -2, -1, 1, 2, 3].every((days) => isTaken(plus(target, days)))) continue
    return [{ ...describe(missed), action: 'MOVE', to: day(target) }]
  }
  return []
}

/** One change of the plan to offer the athlete today, or nothing. Fixed rules, no AI. */
export function buildPlanProposal(
  inputs: ProposalInputs
): { kind: PlanProposalKind; changes: PlanChange[] } | null {
  const rules = [
    ['UNWELL', whenUnwell],
    ['LOW_WEEK', afterLowWeek],
    ['MISSED', afterMissedSession]
  ] as const
  for (const [kind, rule] of rules) {
    const changes = rule(inputs)
    if (changes.length) return { kind, changes }
  }
  return null
}
