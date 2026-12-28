import { sportFamily } from '../../../shared/sport-family'
import { getEffectiveTss, WORKOUT_LOAD_SELECT } from '../../../shared/training-load'
import { formatDateUTC, getStartOfLocalDateUTC, getUserLocalDate } from '../date'
import { prisma } from '../db'
import { NOT_COMPLETED } from '../plan-logic'
import { NOT_NOTE_WHERE, NOT_TEMPLATE_WHERE, RACE_CATEGORIES } from '../planned-sessions'
import { VOLUME_TOLERANCE, TSS_TOLERANCE } from './block-volume'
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

const warning = (reasons: string[]) =>
  `Saved as asked, but it is far more than the athlete is used to: ${reasons.join('; ')}. Tell the athlete so in one or two friendly sentences, with these numbers, say that such jumps raise the risk of injury and overload, and offer a lighter version. Don't undo or change it unless they ask.`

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

export function sessionLoadWarning(
  userId: string,
  timezone: string,
  session: Session,
  before?: Omit<Session, 'id'> | null
): Promise<string | undefined> {
  return orNothing(async () => {
    const today = getUserLocalDate(timezone)
    const isTraining = !isRace(session) && !['Rest', 'Note'].includes(session.type ?? '')
    if (session.date < today || !isTraining || !asksForMore(session, before)) return
    const recent = await loadRecentTraining(userId)
    if (!recent) return

    const week = weekOf(session.date)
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
          startDate: { lte: session.date },
          endDate: { gte: session.date },
          block: { plan: { userId, status: 'ACTIVE', isTemplate: false } }
        },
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

    const now = sessionLoad(session)
    const earlier =
      before && weekOf(before.date).start.getTime() === week.start.getTime()
        ? sessionLoad(before)
        : { seconds: 0, budgetTss: 0 }
    const addedMinutes = (now.seconds - earlier.seconds) / 60
    const addedTss = now.budgetTss - earlier.budgetTss
    const isWorthAWarning = (total: number, added: number, max: number, large: number) =>
      total > max && added > 0 && (total - added <= max || added >= large)
    const label = `the week from ${formatDateUTC(week.start)}`
    if (isWorthAWarning(weekMinutes, addedMinutes, maxMinutes, NEW_WARNING_MINUTES)) {
      reasons.push(
        `${label} now has ${weekMinutes} minutes of training, against ${Math.round(recent.weeklyMinutes)} minutes a week lately`
      )
    } else if (isWorthAWarning(weekTss, addedTss, maxTss, NEW_WARNING_MINUTES)) {
      reasons.push(
        `${label} now has a load of ${weekTss} TSS, against ${Math.round(recent.weeklyTss)} a week lately`
      )
    }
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
