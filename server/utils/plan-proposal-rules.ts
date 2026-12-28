import { formatDateUTC } from './date'
import { RACE_CATEGORIES } from './planned-sessions'
import { isKeySession } from './proactive-alerts'

export type PlanProposalKind = 'MISSED' | 'UNWELL' | 'LOW_WEEK'

type ChangedSession = {
  fromSec?: number | null
  fromTss?: number | null
  workoutId: string
  title: string
  type: string | null
  date: string
  /** Of an accepted proposal: whether the plan got this change. Older ones do not say. */
  isMade?: boolean
}
export type PlanChange = ChangedSession &
  // The times are only there when the session gets another one.
  (
    | { action: 'MOVE'; to: string; startTime?: string | null; fromTime?: string | null }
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
  category: string | null
  durationSec: number | null
  tss: number | null
  workIntensity: number | null
  startTime: string | null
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
  /** Missed sessions that no workout stands in for. */
  missedIds: Set<string>
  /** Open sessions that a workout which is not linked to them stands in for. */
  doneIds: Set<string>
  /** Local days (yyyy-MM-dd) with a visible workout. */
  trainedDays: Set<string>
  /** Local days with a session that the athlete marked as done without a workout. */
  doneByHandDays: Set<string>
  /** Local days with a hard workout or a key session done by hand, or with an open key session ahead, also outside the plan. */
  hardDays: Set<string>
  /** Local days on which the athlete has logged an illness or injury. */
  unwellDays: Set<string>
  /** Days of the illness and injury notes, also of those still to begin. */
  notedUnwellDays: Set<string>
  /** Last days of the illnesses and injuries that were entered with an end. */
  unwellEnds: Set<string>
  /** On holiday or travelling at some point in the last week. */
  isAway: boolean
  /** Days with a holiday, illness or injury in the calendar, also those still to begin. */
  blockedDays: Set<string>
  /** Days of races and other events. */
  eventDays: Set<string>
  /** The start time of the session on another day; undefined when that day has no room for it. */
  findStart: (session: PlanSession, date: Date) => string | null | undefined
  /** TSS of the visible workouts and the sessions done by hand of the last 7 and the last 28 days. */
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
const isRace = ({ type, category }: PlanSession) =>
  type === 'Race' || RACE_CATEGORIES.includes(category ?? '') || /RACE/.test(category ?? '')

const describe = ({ id, title, type, date }: PlanSession): ChangedSession => ({
  workoutId: id,
  title,
  type,
  date: day(date)
})

const shortenedTss = (tss: number | null, fromSec: number, toSec: number) =>
  tss === null ? null : Math.round((tss * toSec) / fromSec)

function shorten(session: PlanSession, factor: number): PlanChange | null {
  const fromSec = session.durationSec ?? 0
  const toSec = Math.max(MIN_SESSION_SEC, Math.round((fromSec * factor) / ROUND_SEC) * ROUND_SEC)
  if (toSec >= fromSec) return null
  const { tss } = session
  const toTss = shortenedTss(tss, fromSec, toSec)
  return { ...describe(session), action: 'SHORTEN', fromSec, toSec, fromTss: tss, toTss }
}

/** The sessions a proposal may change: not rest, done, a race, or anything on the day of an event. */
function changeable(
  { planSessions, doneIds, eventDays }: ProposalInputs,
  from: Date,
  days: number
) {
  const until = plus(from, days)
  return planSessions.filter(
    (session) =>
      session.date >= from &&
      session.date < until &&
      !doneIds.has(session.id) &&
      !isRest(session) &&
      !isRace(session) &&
      !eventDays.has(day(session.date))
  )
}

/** Whether the athlete is ill or injured, or was until yesterday. */
export const isUnwell = ({ today, unwellDays }: ProposalInputs) =>
  [-1, 0].some((days) => unwellDays.has(day(plus(today, days))))

function whenUnwell(inputs: ProposalInputs): PlanChange[] {
  const { today, unwellEnds } = inputs
  if (!isUnwell(inputs)) return []
  // A known later one rules out a return on its days.
  const unwellDays = new Set([...inputs.unwellDays, ...inputs.notedUnwellDays])
  const isUnwellOn = (days: number) => unwellDays.has(day(plus(today, days)))
  const countOn = (days: number) => {
    while (days < MAX_REST_DAYS && isUnwellOn(days)) days++
    return days
  }
  let restDays = countOn(0)
  // Nobody knows yet how long an illness without an entered end lasts.
  if (!unwellEnds.has(day(plus(today, restDays - 1)))) {
    restDays = countOn(Math.max(restDays, REST_DAYS_WHEN_UNWELL))
  }

  const skipped = changeable(inputs, today, restDays).map((session): PlanChange => ({
    ...describe(session),
    action: 'SKIP'
  }))
  // It goes on after the days off, so the return is not to plan yet.
  if (isUnwellOn(restDays)) return skipped
  const eased = changeable(inputs, plus(today, restDays), EASY_DAYS_AFTER)
    .filter(({ date }) => !unwellDays.has(day(date)))
    .map((session) => shorten(session, EASY_FACTOR))
    .filter((change) => change !== null)
  return [...skipped, ...eased]
}

function afterLowWeek(inputs: ProposalInputs): PlanChange[] {
  const { today, planSessions, missedIds, trainedDays, doneByHandDays, weekTss, monthTss } = inputs
  if (isUnwell(inputs)) return []
  const missed = planSessions.filter(
    (session) =>
      session.date < today &&
      !isRest(session) &&
      (session.tss ?? 0) > 0 &&
      // Not one that the athlete moved by a day
      missedIds.has(session.id) &&
      !trainedDays.has(day(session.date)) &&
      !doneByHandDays.has(day(session.date))
  )
  if (missed.length < LOW_WEEK_MISSED) return []
  const missedTss = sum(missed.map(({ tss }) => tss))
  if (weekTss > (weekTss + missedTss) * LOW_WEEK_SHARE) return []

  const next = changeable(inputs, today, LOW_WEEK_AHEAD_DAYS)
  const planned = sum(next.map(({ tss }) => tss))
  const usual = monthTss / 4
  // Someone who has not trained for a month needs a new plan rather than a shorter week.
  if (usual <= 0 || planned <= usual * MAX_RAMP) return []
  const factor = Math.max(MIN_SHORTEN_FACTOR, (usual * MAX_RAMP) / planned)
  return next.map((session) => shorten(session, factor)).filter((change) => change !== null)
}

function afterMissedSession(inputs: ProposalInputs): PlanChange[] {
  const { today, planSessions, plannedDays, trainedDays, hardDays, eventDays } = inputs
  // Without any workout the sync may have stopped, so nothing says that the session was missed.
  if (![0, 1, 2, 3, 4, 5, 6, 7].some((days) => trainedDays.has(day(plus(today, -days))))) return []
  const candidates = planSessions
    .filter(
      (session) =>
        session.date < today &&
        session.date >= plus(today, -MISSED_WITHIN_DAYS) &&
        // It only moves within its own week.
        session.weekEnd >= today &&
        inputs.missedIds.has(session.id) &&
        isKeySession(session) &&
        !isRace(session)
    )
    .sort((a, b) => (b.tss ?? 0) - (a.tss ?? 0))
  // Nobody who was ill or away is asked to catch up.
  if ([...inputs.unwellDays].some((date) => date <= day(today)) || inputs.isAway) return []

  const isTaken = (date: Date) =>
    [plannedDays, trainedDays, inputs.doneByHandDays].some((days) => days.has(day(date)))
  for (const missed of candidates) {
    for (let offset = 0; offset <= MOVE_WITHIN_DAYS; offset++) {
      const target = plus(today, offset)
      // In its own week, so that the week gets no harder than planned
      if (target > missed.weekEnd) break
      if (isTaken(target) || inputs.blockedDays.has(day(target))) continue
      if ([-1, 1].some((days) => hardDays.has(day(plus(target, days))))) continue
      if ([-2, -1, 0, 1, 2].some((days) => eventDays.has(day(plus(target, days))))) continue
      // A day without training stays in the days around it
      if ([-3, -2, -1, 1, 2, 3].every((days) => isTaken(plus(target, days)))) continue
      const startTime = inputs.findStart(missed, target)
      if (startTime === undefined) continue
      const times = startTime !== missed.startTime && { startTime, fromTime: missed.startTime }
      return [{ ...describe(missed), action: 'MOVE', to: day(target), ...times }]
    }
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
