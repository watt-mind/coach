import { prisma } from './db'
import { formatDateUTC, getStartOfDaysAgoUTC, getUserLocalDate } from './date'
import {
  describeInterruptions,
  isIllOrInjured,
  loadInterruptions,
  type Interruption
} from './plans/interruptions'
import { isPlannedNote } from '../../shared/planned-note'
import { formatStressScore, WORKOUT_LOAD_SELECT } from '../../shared/training-load'
import type { PlanChange } from './plan-proposal-rules'

/**
 * The planned sessions of the days from `firstDay` to `today`, and what became of each. `since` is
 * the instant at which `firstDay` began for the athlete.
 */
async function loadSchedule(userId: string, firstDay: Date, today: Date, since: Date) {
  const [from, until] = [formatDateUTC(firstDay), formatDateUTC(today)]
  const inPeriod = (date: string) => date >= from && date <= until
  const [planned, proposals] = await Promise.all([
    prisma.plannedWorkout.findMany({
      where: { userId, date: { gte: firstDay, lte: today } },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        date: true,
        title: true,
        type: true,
        category: true,
        durationSec: true,
        tss: true,
        completed: true,
        completionStatus: true,
        completedWorkouts: {
          where: { isDuplicate: false },
          select: { type: true, durationSec: true, ...WORKOUT_LOAD_SELECT }
        },
        trainingWeek: {
          select: { block: { select: { plan: { select: { status: true, isTemplate: true } } } } }
        }
      }
    }),
    // Only the moves that the coach proposed are recorded.
    prisma.planProposal.findMany({
      where: { userId, status: 'ACCEPTED', answeredAt: { gte: since } },
      select: { changes: true }
    })
  ])
  const sessions = planned.filter((session) => {
    const plan = session.trainingWeek?.block.plan
    return (
      !isPlannedNote(session) &&
      session.type !== 'Rest' &&
      !plan?.isTemplate &&
      plan?.status !== 'DRAFT'
    )
  })
  const moves = proposals
    .flatMap(({ changes }) => changes as unknown as PlanChange[])
    .flatMap((change) =>
      change.action === 'MOVE' &&
      change.isMade !== false &&
      (inPeriod(change.date) || inPeriod(change.to))
        ? [change]
        : []
    )
  return { sessions, moves }
}

function describeSchedule(
  { sessions, moves }: Awaited<ReturnType<typeof loadSchedule>>,
  today: Date,
  interruptions: Interruption[]
) {
  const lines = sessions.map((session) => {
    const date = formatDateUTC(session.date)
    const done = session.completedWorkouts
    let status = date < formatDateUTC(today) ? 'NOT DONE' : 'STILL OPEN'
    if (session.completed || session.completionStatus === 'COMPLETED' || done.length > 0) {
      const what = done.map((workout) =>
        [workout.type, `${Math.round(workout.durationSec / 60)}min`, formatStressScore(workout)]
          .filter(Boolean)
          .join(' ')
      )
      status = what.length ? `DONE (${what.join(' + ')})` : 'DONE'
    } else if (session.completionStatus === 'SKIPPED') status = 'SKIPPED'
    if (!status.startsWith('DONE') && isIllOrInjured(date, interruptions)) {
      status += ', excused by illness or injury'
    }
    const minutes = session.durationSec ? `, ${Math.round(session.durationSec / 60)}min` : ''
    return `- ${date}: ${session.title} (${session.type}${minutes}) - ${status}`
  })
  for (const move of moves) {
    const title = sessions.find(({ id }) => id === move.workoutId)?.title ?? 'A session'
    lines.push(`- ${title} was MOVED from ${move.date} to ${move.to}`)
  }
  return lines.join('\n')
}

/** The same schema without a score for adherence. */
export function withoutConsistencyScore<T extends { properties: any }>(schema: T): T {
  const scores = (schema.properties as any).scores
  const isKept = (key: string) => !key.startsWith('consistency')
  return {
    ...schema,
    properties: {
      ...schema.properties,
      scores: {
        ...scores,
        properties: Object.fromEntries(
          Object.entries(scores.properties).filter(([key]) => isKept(key))
        ),
        required: scores.required.filter(isKept)
      }
    }
  }
}

/**
 * What the calendar says about the seven days up to `requestedAt`, for the prompt of a weekly
 * report. Without a planned session there is nothing to adhere to.
 */
export async function loadWeekPlan(userId: string, timezone: string, requestedAt: Date) {
  const since = getStartOfDaysAgoUTC(timezone, 6, requestedAt)
  const today = getUserLocalDate(timezone, requestedAt)
  const firstDay = new Date(today)
  firstDay.setUTCDate(firstDay.getUTCDate() - 6)
  const [schedule, interruptions] = await Promise.all([
    loadSchedule(userId, firstDay, today, since),
    loadInterruptions(prisma, userId, firstDay, today)
  ])
  const hasPlan = schedule.sessions.length > 0
  const text = `PLANNED SESSIONS OF THE PERIOD:
${hasPlan ? describeSchedule(schedule, today, interruptions) : 'No sessions were planned. Do not judge adherence to a plan.'}
${interruptions.length ? `\nHOLIDAYS, ILLNESS AND INJURY (from the athlete's calendar):\n${describeInterruptions(interruptions)}\nSessions missed because of illness or injury are excused, not a lack of consistency.\n` : ''}`
  return { hasPlan, text }
}
