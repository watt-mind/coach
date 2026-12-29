import { sportFamily } from '../../../shared/sport-family'
import { getEffectiveTss, WORKOUT_LOAD_SELECT } from '../../../shared/training-load'
import { formatDateUTC, getStartOfLocalDateUTC, getUserLocalDate } from '../date'
import { prisma } from '../db'
import { NOT_COMPLETED } from '../plan-logic'
import { NOT_NOTE_WHERE, NOT_TEMPLATE_WHERE, RACE_CATEGORIES } from '../planned-sessions'
import { VOLUME_TOLERANCE, TSS_TOLERANCE } from './block-volume'
import { weeksOn } from './plan-of-day'
import { sessionLoad } from './session-load'
import { generatedWeekLimits, loadRecentTraining, weeksAhead } from './training-limits'

/**
 * What the coach says after a change in chat that goes beyond the limits of generated training. The
 * change is saved all the same: it is the athlete's decision. (CW-1534)
 */

const DAY_MS = 24 * 60 * 60 * 1000
/** In a week that is over already, only a change of this size is worth another warning. */
const NEW_WARNING_MINUTES = 60

interface Session {
  id: string
  date: Date
  type: string | null
  category?: string | null
  durationSec: number | null
  tss: number | null
}

const weekOf = (date: Date) => {
  const start = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS)
  return { start, end: new Date(start.getTime() + 6 * DAY_MS) }
}

const isRace = ({ type, category }: Session) =>
  type === 'Race' || RACE_CATEGORIES.includes(category ?? '')

// The reasons are worded as in shared/server-messages.ts, so that they can be translated.
const OPENING = 'Saved as asked, but it is far more than the athlete is used to: '

/** The reasons of a warning, for answers that no model writes. */
export function loadWarningReasons(text: unknown): string[] {
  if (typeof text !== 'string' || !text.startsWith(OPENING)) return []
  return text.slice(OPENING.length, text.indexOf('. Tell the athlete')).split('; ')
}

const warning = (reasons: string[]) =>
  `${OPENING}${reasons.join('; ')}. Tell the athlete so in one or two friendly sentences, with these numbers, say that such jumps raise the risk of injury and overload, and offer a lighter version. Don't undo or change it unless they ask.`

/** Nothing here may fail a change that is already saved. */
async function orNothing(find: () => Promise<string | undefined>) {
  try {
    return await find()
  } catch (error) {
    console.warn('Could not compare a change with the recent training:', error)
    return undefined
  }
}

/** Whether a change asks for more: longer, harder, in another week or as a new kind of session. */
function asksForMore(session: Session, before?: Omit<Session, 'id'> | null) {
  if (!before) return true
  return (
    (session.durationSec || 0) > (before.durationSec || 0) ||
    (session.tss || 0) > (before.tss || 0) ||
    sportFamily(session.type) !== sportFamily(before.type) ||
    weekOf(session.date).start.getTime() !== weekOf(before.date).start.getTime()
  )
}

/** What the changes of one turn added, by session. Their calls run side by side. */
export type AddedLoads = Map<string, { week: number; seconds: number; budgetTss: number }>

export function sessionLoadWarning(
  userId: string,
  timezone: string,
  session: Session,
  before?: Omit<Session, 'id'> | null,
  addedInTurn: AddedLoads = new Map()
): Promise<string | undefined> {
  return orNothing(async () => {
    const today = getUserLocalDate(timezone)
    const isTraining = !isRace(session) && !['Rest', 'Note'].includes(session.type ?? '')
    if (session.date < today || !isTraining || !asksForMore(session, before)) return

    const week = weekOf(session.date)
    const now = sessionLoad(session)
    const earlier =
      before && weekOf(before.date).start.getTime() === week.start.getTime()
        ? sessionLoad(before)
        : { seconds: 0, budgetTss: 0 }
    // Noted before anything is read, so that the last of them to get here counts all of them.
    const counted = addedInTurn.get(session.id)
    const kept = counted?.week === week.start.getTime() ? counted : { seconds: 0, budgetTss: 0 }
    addedInTurn.set(session.id, {
      week: week.start.getTime(),
      seconds: kept.seconds + now.seconds - earlier.seconds,
      budgetTss: kept.budgetTss + now.budgetTss - earlier.budgetTss
    })

    const recent = await loadRecentTraining(userId)
    if (!recent) return

    const limits = generatedWeekLimits(recent, {
      weeksAhead: weeksAhead(today, week.end),
      hasPlanTargets: false
    })
    const reasons: string[] = []

    const minutes = Math.round((session.durationSec || 0) / 60)
    const isLongerRun =
      !before ||
      sportFamily(before.type) !== 'Run' ||
      (session.durationSec || 0) > (before.durationSec || 0) ||
      // The limit grows with the weeks until then.
      weekOf(session.date).start < weekOf(before.date).start
    if (sportFamily(session.type) === 'Run' && isLongerRun && minutes > limits.maxRunMinutes!) {
      reasons.push(
        `this run lasts ${minutes} minutes, the longest of the last six weeks ${recent.longestRunMinutes} minutes, and up to ${limits.maxRunMinutes} minutes would be a safe step`
      )
    }

    const [planned, recorded, planWeek] = await Promise.all([
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          date: { gte: week.start > today ? week.start : today, lte: week.end },
          AND: [
            NOT_COMPLETED,
            { completionStatus: { not: 'SKIPPED' } },
            NOT_TEMPLATE_WHERE,
            NOT_NOTE_WHERE
          ]
        },
        select: {
          id: true,
          date: true,
          type: true,
          category: true,
          durationSec: true,
          tss: true
        }
      }),
      prisma.workout.findMany({
        where: {
          userId,
          isDuplicate: false,
          date: {
            gte: getStartOfLocalDateUTC(timezone, formatDateUTC(week.start)),
            lte: new Date()
          }
        },
        select: { type: true, durationSec: true, ...WORKOUT_LOAD_SELECT }
      }),
      prisma.trainingWeek.findFirst({
        where: {
          ...weeksOn(session.date),
          block: { plan: { userId, status: 'ACTIVE', isTemplate: false } }
        },
        orderBy: { startDate: 'desc' },
        select: { volumeTargetMinutes: true, tssTarget: true }
      })
    ])
    const loads = [
      ...planned.filter((row) => !isRace(row) && row.type !== 'Rest').map(sessionLoad),
      ...recorded
        .filter((row) => sportFamily(row.type) !== 'Walk' || getEffectiveTss(row) !== null)
        .map((row) => sessionLoad({ durationSec: null, tss: null, completedWorkouts: [row] }))
    ]
    const weekMinutes = Math.round(loads.reduce((sum, { seconds }) => sum + seconds, 0) / 60)
    const weekTss = Math.round(loads.reduce((sum, { budgetTss }) => sum + budgetTss, 0))
    // A week of a plan may hold what its targets allow.
    const maxMinutes = Math.max(
      limits.maxMinutes!,
      (planWeek?.volumeTargetMinutes || 0) * VOLUME_TOLERANCE
    )
    const maxTss = Math.max(limits.maxTss!, (planWeek?.tssTarget || 0) * TSS_TOLERANCE)

    const stored = new Set([session.id, ...planned.map((row) => row.id)])
    const additions = [...addedInTurn].filter(
      ([id, added]) => stored.has(id) && added.week === week.start.getTime()
    )
    const addedMinutes = additions.reduce((sum, [, { seconds }]) => sum + seconds, 0) / 60
    const addedTss = additions.reduce((sum, [, { budgetTss }]) => sum + budgetTss, 0)
    const isWorthAWarning = (total: number, added: number, max: number, large: number) =>
      total > max && added > 0 && (total - added <= max || added >= large)
    const isTooLong = isWorthAWarning(weekMinutes, addedMinutes, maxMinutes, NEW_WARNING_MINUTES)
    const isTooHard = !isTooLong && isWorthAWarning(weekTss, addedTss, maxTss, NEW_WARNING_MINUTES)
    if (isTooLong) {
      reasons.push(
        `the week from ${formatDateUTC(week.start)} now has ${weekMinutes} minutes of training, against ${Math.round(recent.weeklyMinutes)} minutes a week lately`
      )
    } else if (isTooHard) {
      reasons.push(
        `the week from ${formatDateUTC(week.start)} now has a load of ${weekTss} TSS, against ${Math.round(recent.weeklyTss)} a week lately`
      )
    }
    // Told once: a later change of this turn counts only for what it adds itself.
    if (isTooLong || isTooHard) for (const [id] of additions) addedInTurn.delete(id)
    return reasons.length ? warning(reasons) : undefined
  })
}

/** The same for a higher target of a plan week. */
export function weekTargetWarning(
  userId: string,
  timezone: string,
  week: { endDate: Date; volumeTargetMinutes: number; tssTarget: number },
  before: { volumeTargetMinutes: number; tssTarget: number }
): Promise<string | undefined> {
  return orNothing(async () => {
    const today = getUserLocalDate(timezone)
    const isLonger = week.volumeTargetMinutes > before.volumeTargetMinutes
    const isHarder = week.tssTarget > before.tssTarget
    if (week.endDate < today || (!isLonger && !isHarder)) return
    const recent = await loadRecentTraining(userId)
    if (!recent) return
    const { maxMinutes, maxTss } = generatedWeekLimits(recent, {
      weeksAhead: weeksAhead(today, week.endDate),
      hasPlanTargets: false
    })
    if (isLonger && week.volumeTargetMinutes > maxMinutes!) {
      return warning([
        `the week's target is now ${week.volumeTargetMinutes} minutes, against ${Math.round(recent.weeklyMinutes)} minutes a week lately, and up to ${maxMinutes} minutes would be a safe step`
      ])
    }
    if (isHarder && week.tssTarget > maxTss!) {
      return warning([
        `the week's target is now ${week.tssTarget} TSS, against ${Math.round(recent.weeklyTss)} a week lately, and up to ${maxTss} would be a safe step`
      ])
    }
  })
}
