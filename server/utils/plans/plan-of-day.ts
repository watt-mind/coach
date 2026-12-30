import { isRestWeek } from '../../../shared/rest-week'
import type { Prisma } from '@prisma/client'
import { formatDateUTC } from '../date'
import { prisma } from '../db'
import { trainingPlanRepository } from '../repositories/trainingPlanRepository'
import { describePlanRaceGap, isPlanOver, planFirstDay, planLastDay } from './plan-span'

/** The weeks of some plans start at the time of day the plan was made at. */
export function weeksOn(day: Date) {
  const endOfDay = new Date(day)
  endOfDay.setUTCHours(23, 59, 59, 999)
  return { startDate: { lte: endOfDay }, endDate: { gte: day } }
}

const planInclude = (userId: string, today: Date) =>
  ({
    goal: {
      select: {
        type: true,
        targetDate: true,
        eventDate: true,
        events: { where: { userId }, select: { date: true, endDate: true } }
      }
    },
    blocks: { orderBy: { order: 'asc' }, include: { weeks: { where: weeksOn(today) } } }
  }) satisfies Prisma.TrainingPlanInclude

/**
 * The multi-week plan that the athlete trains by on `today`. That is the active one, but a plan
 * that starts later leaves the sessions of the one it replaced on the days before. `nextPlan` is
 * the active one then. `startsOn` is the first day of an active plan that lies ahead, and `endedOn`
 * the last day of one that is over: it stays active, so that the athlete can still extend it.
 */
export async function readPlanOfDay(userId: string, today: Date) {
  const include = planInclude(userId, today)
  const active = await trainingPlanRepository.getActive(userId, { include })
  const state = { plan: active, nextPlan: null, startsOn: null, endedOn: null }
  if (!active || active.blocks.some((block) => block.weeks?.length)) return state

  if (isPlanOver(active.blocks, today)) return { ...state, endedOn: planLastDay(active.blocks) }
  const firstDay = planFirstDay(active.blocks)
  if (!firstDay || firstDay <= formatDateUTC(today)) return state

  const findReplaced = (ofWeek: Prisma.TrainingWeekWhereInput = {}) =>
    prisma.trainingPlan.findFirst({
      where: {
        userId,
        status: 'ARCHIVED',
        isTemplate: false,
        blocks: { some: { weeks: { some: { ...weeksOn(today), ...ofWeek } } } }
      },
      include,
      orderBy: { updatedAt: 'desc' }
    })
  // A plan that was replaced earlier lost its coming sessions then, and can be edited since.
  const replaced =
    (await findReplaced({ workouts: { some: { date: { gte: today } } } })) ?? (await findReplaced())
  return replaced
    ? { ...state, plan: replaced, nextPlan: active, startsOn: firstDay }
    : { ...state, startsOn: firstDay }
}

/**
 * The first day of the active plan if it lies after `today`. The sessions of the plan it replaced
 * are still in force until then.
 */
export async function findUpcomingPlanStart(
  client: Pick<Prisma.TransactionClient, 'trainingPlan'>,
  userId: string,
  today: Date
): Promise<Date | null> {
  const active = await client.trainingPlan.findFirst({
    where: { userId, status: 'ACTIVE', isTemplate: false },
    orderBy: { createdAt: 'desc' },
    select: { blocks: { select: { startDate: true, durationWeeks: true } } }
  })
  const firstDay = active && planFirstDay(active.blocks)
  return firstDay && firstDay > formatDateUTC(today) ? new Date(firstDay) : null
}

/** What AI prompts say about the span of the plan of the day; empty when nothing stands out. */
export function describePlanOfDay(
  state: Awaited<ReturnType<typeof readPlanOfDay>>,
  timezone: string,
  today: Date
): string[] {
  const { plan, nextPlan, startsOn, endedOn } = state
  if (!plan) return []
  const name = (of: { name: string | null }) => (of.name ? ` "${of.name}"` : '')
  if (endedOn) {
    return [
      `The training plan${name(plan)} ended on ${endedOn}. The athlete has no current training plan, but this one can still be extended.`
    ]
  }
  const active = nextPlan ?? plan
  const isWeekOff = plan.blocks?.some((block) => block.weeks?.some(isRestWeek))
  return [
    isWeekOff
      ? 'This week is a week off that the athlete planned (0 hours). Respect it like a rest day and suggest no training of your own. Sessions and races that are on the calendar all the same are the wish of the athlete: treat them as planned.'
      : '',
    nextPlan
      ? `The training plan${name(plan)} covers today. It was replaced and runs until the next one starts.`
      : '',
    startsOn ? `The next training plan${name(active)} starts on ${startsOn}.` : '',
    describePlanRaceGap(active, active.goal, timezone, today)
  ].filter(Boolean)
}
