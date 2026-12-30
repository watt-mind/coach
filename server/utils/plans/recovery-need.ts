import { prisma } from '../db'
import { formatDateUTC, getUserLocalDate } from '../date'
import {
  formatWellnessEventsForPrompt,
  getWellnessEventOverlaysForUser,
  type WellnessEventOverlay
} from '../services/wellnessEventService'
import { getCurrentFitnessSummary } from '../training-stress'
import type { WeekVolumeTarget } from './block-volume'
import type { RecentTraining } from './training-limits'
import { TSS_PER_HOUR } from './week-targets'

/**
 * Whether the athlete first has to recover: after an illness or injury, or from too much training.
 * A generated week then holds clearly less than usual, whatever the phase of the plan. (CW-1635)
 */

const DAY_MS = 24 * 60 * 60 * 1000
const EVENT_DAYS = 14
/** For so many days after its last day, an illness or injury still counts. */
const RETURN_DAYS = 5
/** Athletes with a high fitness take more, so fatigue is also seen next to it. */
const MIN_FATIGUE_RATIO = 1.3
/** Fatigue of today says little about a week that starts later than this. */
const FATIGUE_DAYS = 3
/** Before this, fitness is still building up from zero and fatigue looks too high next to it. */
const KNOWN_FITNESS_DAYS = 42
/** Muscle pain that isn't called an injury is mostly soreness, so only strong pain counts. */
const MIN_PAIN_SEVERITY = 8
/** The least that stays of a plan week, for athletes whose training is not all recorded. */
const MIN_PLAN_SHARE = 0.3
const MIN_WEEK_MINUTES = 60
const MIN_RUN_MINUTES = 30
/** Smaller differences to the plan are not worth a change. */
const MIN_EASING = 0.1

export interface RecoveryNeed {
  /** For the prompt, as the end of "because of ...". */
  reason: string
  /** How much of the usual week is fine now. */
  share: number
  /** Whether a week with nothing but rest is a full answer. */
  isRestFine: boolean
}

type Fitness = Pick<
  Awaited<ReturnType<typeof getCurrentFitnessSummary>>,
  'ctl' | 'atl' | 'tsb' | 'formStatus' | 'day'
>

const daysBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY_MS

export function findRecoveryNeed(input: {
  events: WellnessEventOverlay[]
  fitness: Pick<Fitness, 'ctl' | 'atl' | 'tsb'>
  today: Date
  firstDay: Date
  hasKnownFitness: boolean
}): RecoveryNeed | null {
  const { events, fitness, today, firstDay } = input
  const isRecent = ({ endDate }: WellnessEventOverlay) =>
    daysBetween(endDate, firstDay) <= RETURN_DAYS
  const isSerious = ({ kind, source, label, startDate, isHarmless }: WellnessEventOverlay) => {
    if (isHarmless) return false
    // An injury noted on every day for two weeks is known, and the training is around it by now.
    if (kind === 'injured' && source === 'wellness_tag')
      return daysBetween(startDate, today) < EVENT_DAYS - 1
    // The titles of other notes can say anything, such as "Recovered from injury".
    if (source === 'calendar_note') return label === 'Sick' || label === 'Injured'
    const pain = /^Injury or muscle pain, severity (\d+)/.exec(label)
    return !pain || Number(pain[1]) >= MIN_PAIN_SEVERITY
  }
  const has = (kind: string) =>
    events.some((event) => event.kind === kind && isRecent(event) && isSerious(event))
  const needs: RecoveryNeed[] = []
  if (has('sick')) needs.push({ reason: 'a recent illness', share: 0.6, isRestFine: true })
  if (has('injured'))
    needs.push({ reason: 'a recent injury or pain', share: 0.7, isRestFine: true })
  if (input.hasKnownFitness && daysBetween(today, firstDay) <= FATIGUE_DAYS) {
    // One hard day is gone after a night or two, so what counts is the form after rest until then.
    const days = Math.max(1, daysBetween(today, firstDay))
    const ctl = fitness.ctl * Math.exp(-days / 42)
    const atl = fitness.atl * Math.exp(-days / 7)
    if (ctl - atl <= -25 && atl > ctl * MIN_FATIGUE_RATIO) {
      if (fitness.tsb <= -40) needs.push({ reason: 'severe fatigue', share: 0.5, isRestFine: true })
      else needs.push({ reason: 'high fatigue', share: 0.7, isRestFine: false })
    }
  }
  if (!needs.length) return null
  return {
    reason: needs.map(({ reason }) => reason).join(' and '),
    share: Math.min(...needs.map(({ share }) => share)),
    isRestFine: needs.some(({ isRestFine }) => isRestFine)
  }
}

/** What the coach has to know about the athlete's state before a week is planned. */
export async function loadRecoveryState(
  userId: string,
  options: { timezone: string; firstDay: Date; fitness?: Fitness }
) {
  const { timezone, firstDay } = options
  const today = getUserLocalDate(timezone)
  const [events, fitness, firstWorkout] = await Promise.all([
    getWellnessEventOverlaysForUser(userId, {
      startDate: new Date(today.getTime() - (EVENT_DAYS - 1) * DAY_MS),
      endDate: today,
      loggedEventsTimezone: timezone
    }),
    options.fitness ??
      getCurrentFitnessSummary(userId, undefined, {
        timezone,
        adjustForTodayUncompletedPlannedTSS: true
      }),
    prisma.workout.findFirst({
      where: { userId, isDuplicate: false },
      orderBy: { date: 'asc' },
      select: { date: true }
    })
  ])
  const need = findRecoveryNeed({
    events,
    fitness,
    today,
    firstDay,
    hasKnownFitness: !!firstWorkout && daysBetween(firstWorkout.date, today) >= KNOWN_FITNESS_DAYS
  })
  return { events, fitness, need }
}

export const formatHealthEvents = (events: WellnessEventOverlay[], timezone: string) =>
  formatWellnessEventsForPrompt(
    events,
    timezone,
    `ILLNESS, INJURY AND OTHER EVENTS (last ${EVENT_DAYS} days, take them into account)`
  )

export function formatFitness(fitness: Fitness) {
  if (!fitness.day) return ''
  const { ctl, atl, tsb, formStatus } = fitness
  return `- Fitness (CTL) ${ctl.toFixed(1)}, fatigue (ATL) ${atl.toFixed(1)}, form (TSB) ${tsb.toFixed(1)} on ${formatDateUTC(fitness.day)}: ${formStatus.description}`
}

/** For the prompt: how little is still a good answer. */
export const formatLeast = ({ isRestFine }: RecoveryNeed) =>
  isRestFine
    ? 'less, or only rest, is a good answer'
    : 'less is a good answer, but keep some easy sessions'

/** The last weeks can be light already, for the same reason. */
const usualMinutes = (recent: RecentTraining) =>
  Math.max(recent.weeklyMinutes, recent.usualWeeklyMinutes ?? 0)

/** Only the first seven days are eased. */
const shareOf = (need: RecoveryNeed, days: number) =>
  days <= 7 ? need.share : (need.share * 7 + days - 7) / days

/** The targets of a plan week, lowered while the athlete recovers. Null when they stay. */
export function easeForRecovery(
  target: { volumeTargetMinutes?: number | null; tssTarget?: number | null },
  recent: RecentTraining | null,
  need: RecoveryNeed | null,
  days = 7
): { volumeTargetMinutes: number | null; tssTarget: number | null } | null {
  const planned = target.volumeTargetMinutes || ((target.tssTarget || 0) / TSS_PER_HOUR) * 60
  if (!need || !planned) return null
  const weeks = days / 7
  const usual = recent ? usualMinutes(recent) * weeks : planned
  const eased = Math.round(
    Math.max(MIN_WEEK_MINUTES * weeks, planned * MIN_PLAN_SHARE, usual * shareOf(need, days))
  )
  // A plan that asks for little already stays as it is.
  if (eased > planned * (1 - MIN_EASING)) return null
  return {
    volumeTargetMinutes: target.volumeTargetMinutes ? eased : null,
    tssTarget: target.tssTarget ? Math.round((target.tssTarget * eased) / planned) : null
  }
}

type Limits = Pick<WeekVolumeTarget, 'maxMinutes' | 'maxTss' | 'maxRunMinutes'>

/** The limits of a generated week, without growth while the athlete recovers. */
export function limitsForRecovery(
  limits: Limits,
  recent: RecentTraining | null,
  need: RecoveryNeed | null,
  days = 7
): Limits {
  if (!need || !recent) return limits
  const weeks = Math.max(1, days / 7)
  // Some room above the target, so that a sensible week passes.
  const share = Math.min(1, shareOf(need, days) + 0.1)
  const usualTss = recent.weeklyMinutes
    ? (recent.weeklyTss * usualMinutes(recent)) / recent.weeklyMinutes
    : 0
  const lower = (limit: number | undefined, value: number) =>
    limit === undefined ? undefined : Math.min(limit, Math.round(value))
  const minutes = Math.max(MIN_WEEK_MINUTES * weeks, usualMinutes(recent) * weeks * share)
  return {
    maxMinutes: lower(limits.maxMinutes, minutes),
    maxTss: lower(
      limits.maxTss,
      Math.max((MIN_WEEK_MINUTES / 60) * TSS_PER_HOUR * weeks, usualTss * weeks * share)
    ),
    maxRunMinutes: lower(
      limits.maxRunMinutes,
      Math.max(MIN_RUN_MINUTES, recent.longestRunMinutes * need.share)
    )
  }
}
