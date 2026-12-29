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
/** Fatigue of today says little about a week that starts later than this. */
const FATIGUE_DAYS = 3
/** Before this, fitness is still building up from zero and fatigue looks too high next to it. */
const KNOWN_FITNESS_DAYS = 42
/** The recovery log stores sore muscles as an injury too, so mild ones don't count. */
const MIN_LOGGED_SEVERITY = 5
const MIN_WEEK_MINUTES = 60
const MIN_RUN_MINUTES = 30
/** Smaller differences to the plan are not worth a change. */
const MIN_EASING = 0.1

export interface RecoveryNeed {
  /** For the prompt, as the end of "because of ...". */
  reason: string
  /** How much of the usual week is fine now. */
  share: number
}

type Fitness = Pick<
  Awaited<ReturnType<typeof getCurrentFitnessSummary>>,
  'ctl' | 'atl' | 'tsb' | 'formStatus' | 'day'
>

const daysBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY_MS

export function findRecoveryNeed(input: {
  events: WellnessEventOverlay[]
  fitness: Pick<Fitness, 'tsb'>
  today: Date
  firstDay: Date
  hasKnownFitness: boolean
}): RecoveryNeed | null {
  const { events, fitness, today, firstDay } = input
  const isRecent = ({ endDate }: WellnessEventOverlay) =>
    daysBetween(endDate, firstDay) <= RETURN_DAYS
  const isSerious = ({ source, label }: WellnessEventOverlay) =>
    source !== 'journey_event' || Number(/severity (\d+)/.exec(label)?.[1]) >= MIN_LOGGED_SEVERITY
  const has = (kind: string) =>
    events.some((event) => event.kind === kind && isRecent(event) && isSerious(event))

  const needs: RecoveryNeed[] = []
  if (has('sick')) needs.push({ reason: 'a recent illness', share: 0.6 })
  if (has('injured')) needs.push({ reason: 'a recent injury or pain', share: 0.7 })
  if (input.hasKnownFitness && daysBetween(today, firstDay) <= FATIGUE_DAYS) {
    if (fitness.tsb <= -40) needs.push({ reason: 'severe fatigue', share: 0.5 })
    else if (fitness.tsb <= -25) needs.push({ reason: 'high fatigue', share: 0.7 })
  }
  if (!needs.length) return null
  return {
    reason: needs.map(({ reason }) => reason).join(' and '),
    share: Math.min(...needs.map(({ share }) => share))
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
  if (!need || !recent || !planned) return null
  const weeks = days / 7
  const eased = Math.round(
    Math.max(MIN_WEEK_MINUTES * weeks, recent.weeklyMinutes * weeks * shareOf(need, days))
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
  const lower = (limit: number | undefined, value: number) =>
    limit === undefined ? undefined : Math.min(limit, Math.round(value))
  const minutes = Math.max(MIN_WEEK_MINUTES * weeks, recent.weeklyMinutes * weeks * share)
  return {
    maxMinutes: lower(limits.maxMinutes, minutes),
    maxTss: lower(
      limits.maxTss,
      Math.max((MIN_WEEK_MINUTES / 60) * TSS_PER_HOUR * weeks, recent.weeklyTss * weeks * share)
    ),
    maxRunMinutes: lower(
      limits.maxRunMinutes,
      Math.max(MIN_RUN_MINUTES, recent.longestRunMinutes * need.share)
    )
  }
}
